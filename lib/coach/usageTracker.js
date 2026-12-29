// Monthly Gemini API token & spend ledger with budget fallback thresholds.

const fs = require("node:fs/promises");
const path = require("node:path");
const { writeJsonAtomic } = require("../security");

const USAGE_PATH = path.join(__dirname, "..", "..", "data", "usage.json");
const USD_TO_CAD = 1.435;
const DEFAULT_MONTHLY_BUDGET_USD = 2.0;

// Published Gemini API Paid Standard Tier pricing per 1M tokens (USD).
// Output rate covers both response text and internal thinking tokens.
const MODEL_PRICING_PER_M = Object.freeze({
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5 },
  "gemini-2.5-pro": { input: 1.25, output: 10.0 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
  "gemini-3.1-flash-lite-preview": { input: 0.25, output: 1.5 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-3-flash-preview": { input: 0.5, output: 3.0 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75 },
  "gemini-3.7-flash": { input: 0.75, output: 3.75 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash": { input: 1.5, output: 9.0 },
  "gemini-4-hydrogen": { input: 1.5, output: 7.5 },
  "gemini-3.1-pro-preview": { input: 2.0, output: 12.0 },
  "gemini-4-neon": { input: 3.0, output: 15.0 },
  "gemini-4-carbon": { input: 4.0, output: 20.0 },
});

function getModelRates(modelName) {
  const key = String(modelName || "").trim().toLowerCase();
  if (MODEL_PRICING_PER_M[key]) return MODEL_PRICING_PER_M[key];
  if (key.includes("flash-lite")) return { input: 0.3, output: 2.5 };
  if (key.includes("pro")) return { input: 2.0, output: 12.0 };
  return { input: 0.75, output: 3.75 };
}

function getCurrentMonthKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function resolveMonthlyBudgetUsd() {
  const raw = process.env.GEMINI_MONTHLY_BUDGET_USD;
  if (raw == null || String(raw).trim() === "") return DEFAULT_MONTHLY_BUDGET_USD;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_MONTHLY_BUDGET_USD;
  return n; // 0 disables budget fallback/cap
}

async function readUsageStore() {
  try {
    const raw = await fs.readFile(USAGE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.months && typeof parsed.months === "object") {
      return parsed;
    }
  } catch {
    // Missing or unreadable file starts fresh
  }
  return { months: {} };
}

function calculateCostUsd(model, promptTokens, outputTokens) {
  const rates = getModelRates(model);
  return (promptTokens / 1_000_000) * rates.input + (outputTokens / 1_000_000) * rates.output;
}

async function recordGeminiUsage({ model, feature = "chat", usageMetadata = null }) {
  if (!usageMetadata || typeof usageMetadata !== "object") return null;
  const promptTokens = Math.max(0, Number(usageMetadata.promptTokenCount || 0));
  const candidateTokens = Math.max(0, Number(usageMetadata.candidatesTokenCount || 0));
  const thoughtTokens = Math.max(0, Number(usageMetadata.thoughtsTokenCount || 0));
  const totalOutputTokens = candidateTokens + thoughtTokens;
  if (promptTokens === 0 && totalOutputTokens === 0) return null;

  const costUsd = calculateCostUsd(model, promptTokens, totalOutputTokens);
  const month = getCurrentMonthKey();

  try {
    const store = await readUsageStore();
    const bucket = store.months[month] || {
      calls: 0,
      promptTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      totalUsd: 0,
      byModel: {},
      byFeature: {},
    };

    bucket.calls += 1;
    bucket.promptTokens += promptTokens;
    bucket.outputTokens += totalOutputTokens;
    bucket.thoughtTokens += thoughtTokens;
    bucket.totalUsd = +(bucket.totalUsd + costUsd).toFixed(6);

    const mKey = String(model || "unknown");
    const mRow = bucket.byModel[mKey] || { calls: 0, promptTokens: 0, outputTokens: 0, usd: 0 };
    mRow.calls += 1;
    mRow.promptTokens += promptTokens;
    mRow.outputTokens += totalOutputTokens;
    mRow.usd = +(mRow.usd + costUsd).toFixed(6);
    bucket.byModel[mKey] = mRow;

    const fKey = String(feature || "chat");
    const fRow = bucket.byFeature[fKey] || { calls: 0, usd: 0 };
    fRow.calls += 1;
    fRow.usd = +(fRow.usd + costUsd).toFixed(6);
    bucket.byFeature[fKey] = fRow;

    store.months[month] = bucket;

    // Keep last 12 months
    const keys = Object.keys(store.months).sort();
    if (keys.length > 12) {
      for (const oldKey of keys.slice(0, keys.length - 12)) {
        delete store.months[oldKey];
      }
    }

    await writeJsonAtomic(USAGE_PATH, store);
    return { month, costUsd, totalUsd: bucket.totalUsd };
  } catch (err) {
    console.warn("[usage] Failed to record Gemini usage:", err.message);
    return null;
  }
}

async function getMonthlyUsageSummary() {
  const month = getCurrentMonthKey();
  const budgetUsd = resolveMonthlyBudgetUsd();
  const store = await readUsageStore();
  const bucket = store.months[month] || {
    calls: 0,
    promptTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalUsd: 0,
    byModel: {},
    byFeature: {},
  };

  const totalUsd = +Number(bucket.totalUsd || 0).toFixed(4);
  const totalCad = +(totalUsd * USD_TO_CAD).toFixed(4);
  const pctUsed = budgetUsd > 0 ? Math.round((totalUsd / budgetUsd) * 100) : 0;

  let budgetMode = "normal";
  if (budgetUsd > 0) {
    if (totalUsd >= budgetUsd) {
      budgetMode = "budget_cap";
    } else if (totalUsd >= budgetUsd * 0.8) {
      budgetMode = "budget_fallback";
    }
  }

  return {
    month,
    calls: bucket.calls || 0,
    promptTokens: bucket.promptTokens || 0,
    outputTokens: bucket.outputTokens || 0,
    thoughtTokens: bucket.thoughtTokens || 0,
    totalUsd,
    totalCad,
    budgetUsd,
    pctUsed,
    budgetMode,
    byModel: bucket.byModel || {},
    byFeature: bucket.byFeature || {},
  };
}

module.exports = {
  recordGeminiUsage,
  getMonthlyUsageSummary,
};
