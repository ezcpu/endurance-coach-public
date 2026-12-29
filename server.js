const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { resolveTrainingLoad, buildLoadSeries, ctlChange14d } = require("./lib/loadProvider");
const { estimateRacePredictions, estimateGoalPredictions } = require("./lib/racePredictions");
const { RULES, num, currentWellness, isLowHrvStatus } = require("./lib/coach/rules");
const { adaptWorkoutsToGarminStats, addDaysIso, weekdayShort, formatZoneBpm } = require("./lib/workoutPlanner");
const { sanitizeProfile, resolveProfile, findSportJumps } = require("./lib/coach/profile");
const { parseGarminActivityZip, SPLITS_VERSION } = require("./lib/fitParser");
const { sessionMetrics, describeSession, summariseSession, comparableSessions } = require("./lib/sessionAnalysis");
const { buildMorningVerdict } = require("./lib/verdictBuilder");
const webPush = require("./lib/webPush");
const {
  getLocalClockParts,
  getLocalTodayIso,
  getLocalIsoForDate,
  formatDateWithWeekday,
  summarizeActivityWindow,
} = require("./lib/coach/contextBuilder");
const { routeChatSkills, routeSyncSkills } = require("./lib/coach/skillRouter");
const {
  buildCoachSystemPrompt,
  buildAutoAdjustUserPrompt,
  buildActivityInsightPrompts,
} = require("./lib/coach/promptBuilder");
const { validatePlanProposal } = require("./lib/coach/planGuardrails");
const { recordGeminiUsage, getMonthlyUsageSummary } = require("./lib/coach/usageTracker");
const {
  auditLog,
  stripDangerousKeys,
  writeJsonAtomic,
  validatePushEndpoint,
  validatePushSubscriptionKeys,
  validateGarminBaseUrl,
  validateCsrfAndContentType,
  getAuthConfig,
  authenticateRequest,
  createRateLimiter,
} = require("./lib/security");

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const SNAPSHOT_PATH = path.join(ROOT_DIR, "data", "snapshot.json");
const SNAPSHOT_EXAMPLE_PATH = path.join(ROOT_DIR, "data", "snapshot.example.json");
const CHATS_PATH = path.join(ROOT_DIR, "data", "chats.json");
const HISTORY_PATH = path.join(ROOT_DIR, "data", "history.json");
const MEMORY_PATH = path.join(ROOT_DIR, "data", "coach-memory.json");
const ARCHIVE_PATH = path.join(ROOT_DIR, "data", "activity-archive.json");
const PUSH_PATH = path.join(ROOT_DIR, "data", "push.json");
const AI_ADJUST_PATH = path.join(ROOT_DIR, "data", "ai-adjust.json");
const ACTIVITY_INSIGHTS_PATH = path.join(ROOT_DIR, "data", "activity-insights.json");
const SPLITS_CACHE_DIR = path.join(ROOT_DIR, "data", "splits-cache");
const DEFAULT_AI_ADJUST_MAX_PER_DAY = 2;

const SNAPSHOT_ACTIVITY_LIMIT = 30;
const ARCHIVE_MAX_ACTIVITIES = 1000;
const ARCHIVE_DEPTH_DAYS = 208; // 180-day chart + 28-day lookback
const ENV_PATH = path.join(ROOT_DIR, ".env");

const MAX_BODY_BYTES = 1024 * 1024;
const JSON_BODY_TIMEOUT_MS = 15_000;
const MAX_CHAT_HISTORY = 8;
const MAX_THREAD_MESSAGES = 200;
const MAX_MESSAGE_CHARS = 4000;
const MAX_WORKOUTS_PER_UPDATE = 200;
const MAX_PUSH_SUBSCRIPTIONS = 20;
const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const DEFAULT_GEMINI_ROUTINE_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_GEMINI_INSIGHT_MODEL = "gemini-3.1-flash-lite";
const DEFAULT_GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite";
const GEMINI_MODEL_RE = /^[a-zA-Z0-9._-]{1,80}$/;
const COMPLEX_CHAT_SKILLS = new Set([
  "training-planner",
  "training-load",
  "performance-analysis",
  "race-strategy",
  "coach-review",
]);

const BASE_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; "),
};

function getSecurityHeaders(req) {
  const proto = String(req?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const isHttps = proto === "https" || process.env.NODE_ENV === "production";
  if (isHttps) {
    return {
      ...BASE_SECURITY_HEADERS,
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    };
  }
  return BASE_SECURITY_HEADERS;
}

const checkRateLimit = createRateLimiter();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

async function loadEnvFile() {
  try {
    const raw = await fs.readFile(ENV_PATH, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let value = trimmed.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (key && !(key in process.env)) {
        process.env[key] = value;
      }
    }
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn("[env] Could not read .env file:", err.message);
    }
  }
}

function isConfiguredValue(val) {
  if (!val || typeof val !== "string") return false;
  const v = val.trim();
  if (!v) return false;
  if (v.startsWith("replace_with_") || v.includes("example.com")) return false;
  return true;
}

function computeAccountKey(req) {
  const email = String(req?.headers?.["cf-access-authenticated-user-email"] || "").trim().toLowerCase();
  const seed =
    email ||
    String(process.env.INSTANCE_ID || "").trim() ||
    String(process.env.GARMIN_READ_ONLY_API_KEY || "").trim() ||
    "local-default";
  return crypto.createHash("sha256").update(`ec-acct:${seed}`).digest("hex").slice(0, 12);
}

function parseClockToSecServer(str) {
  const parts = String(str || "")
    .trim()
    .split(":")
    .map((p) => Number(p));
  if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function formatPace(secPerKm) {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return "";
  const total = Math.round(secPerKm);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}/km`;
}

function sanitizeGoalPayload(raw, idx) {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name || "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 80);
  const date = String(raw.date || "").trim();
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const distKm = Number(raw.distanceKm);
  if (!Number.isFinite(distKm) || distKm < 0.5 || distKm > 500) return null;
  const cleanDistKm = Number(distKm.toFixed(2));
  const defaultDistLabel =
    Math.abs(cleanDistKm - 42.2) < 0.25
      ? "42.2 km"
      : Math.abs(cleanDistKm - 21.1) < 0.15
        ? "21.1 km"
        : `${Number.isInteger(cleanDistKm) ? cleanDistKm : cleanDistKm} km`;
  const distance = String(raw.distance || defaultDistLabel).replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 24) || defaultDistLabel;
  const type = raw.type === "a-race" ? "a-race" : "tune-up";
  const sport = raw.sport === "cycling" ? "cycling" : "running";
  const targetTime = String(raw.targetTime || "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 20);
  const targetSec = parseClockToSecServer(targetTime);
  // Riders think in speed, so a cycling goal carries km/h here
  const targetPacePerKm = !targetSec || !(cleanDistKm > 0)
    ? ""
    : sport === "cycling"
      ? `${((cleanDistKm / targetSec) * 3600).toFixed(1)} km/h`
      : formatPace(targetSec / cleanDistKm);
  const [y, m, d] = date.split("-").map(Number);
  const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
  });
  const rawId = String(raw.id || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  const id = rawId || `race-${Date.now().toString(36)}-${idx}`;
  return {
    id,
    name,
    sport,
    date,
    dayOfWeek,
    distance,
    distanceKm: cleanDistKm,
    type,
    targetTime,
    targetPacePerKm,
  };
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    ...getSecurityHeaders(res._secReq),
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    req.destroy(new Error("Request body timed out."));
  }, JSON_BODY_TIMEOUT_MS);
  try {
    for await (const chunk of req) {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        throw Object.assign(new Error("Request payload too large."), { statusCode: 413 });
      }
      chunks.push(chunk);
    }
  } catch (err) {
    if (timedOut) {
      throw Object.assign(new Error("Request body timed out."), { statusCode: 408 });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return stripDangerousKeys(JSON.parse(raw));
  } catch {
    throw Object.assign(new Error("Invalid JSON body."), { statusCode: 400 });
  }
}

async function readSnapshot() {
  try {
    const raw = await fs.readFile(SNAPSHOT_PATH, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === "ENOENT") {
      const raw = await fs.readFile(SNAPSHOT_EXAMPLE_PATH, "utf8");
      return JSON.parse(raw);
    }
    throw err;
  }
}

async function writeSnapshotAtomically(snapshot) {
  await writeJsonAtomic(SNAPSHOT_PATH, snapshot);
}

// Chat thread persistence (data/chats.json)
async function readChatsStore() {
  try {
    const raw = await fs.readFile(CHATS_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.threads)) {
      return parsed;
    }
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn("[chats] Could not read data/chats.json:", err.message);
    }
  }
  return { threads: [] };
}

async function writeChatsStoreAtomically(store) {
  await writeJsonAtomic(CHATS_PATH, store);
}

function makeThreadTitle(firstMessage) {
  const clean = String(firstMessage || "Coaching Chat").replace(/\s+/g, " ").trim();
  return clean.length > 48 ? `${clean.slice(0, 45).trim()}…` : clean;
}

function sendSse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

// Daily metric history & rolling baselines (data/history.json)
async function readHistoryStore() {
  try {
    const raw = await fs.readFile(HISTORY_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.days)) return parsed;
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn("[history] Could not read data/history.json:", err.message);
    }
  }
  return { days: [] };
}

async function writeHistoryStoreAtomically(store) {
  await writeJsonAtomic(HISTORY_PATH, store);
}

function avgOf(arr) {
  const nums = arr.filter((v) => v != null && Number.isFinite(Number(v))).map(Number);
  if (nums.length === 0) return null;
  return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
}

function computeBaselines(days, { ctlDelta14d = null } = {}) {
  const sorted = [...(days || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const lastDate = sorted.length ? sorted[sorted.length - 1].date : null;
  const recent14 = lastDate ? sorted.filter((d) => d.date > addDaysIso(lastDate, -14)) : [];
  const readings = (key) => recent14.filter((d) => num(d[key]) != null).length;

  return {
    daysRecorded: sorted.length,
    windowDays: recent14.length,
    avgHrvMs: avgOf(recent14.map((d) => d.hrvMs)),
    avgSleepHours: avgOf(recent14.map((d) => d.sleepHours)),
    avgRestingHrBpm: avgOf(recent14.map((d) => d.restingHrBpm)),
    avgStress: avgOf(recent14.map((d) => d.stressAvg)),
    avgBodyBatteryWake: avgOf(recent14.map((d) => d.bodyBatteryWake)),
    avgCtl: avgOf(recent14.map((d) => d.ctl)),
    samples: {
      hrvMs: readings("hrvMs"),
      sleepHours: readings("sleepHours"),
      restingHrBpm: readings("restingHrBpm"),
    },
    ctlDelta14d,
  };
}

function mergeWellnessRangeIntoHistory(days, rawHrvRange, rawSummariesV2) {
  const byDate = new Map((days || []).map((d) => [d.date, { ...d }]));
  const upsert = (date, patch) => {
    if (!date) return;
    const prev = byDate.get(date) || { date };
    const next = { ...prev };
    for (const [k, v] of Object.entries(patch)) {
      if (v != null) next[k] = v;
    }
    byDate.set(date, next);
  };

  for (const h of rawHrvRange?.hrvSummaries || []) {
    upsert(h.calendarDate, {
      hrvMs: h.lastNightAvg ?? null,
      hrvWeeklyAvgMs: h.weeklyAvg ?? null,
    });
  }

  for (const s of rawSummariesV2?.data || []) {
    const bb = s.bodyBattery || {};
    const sleepEv = (bb.activityEvents || []).find((ev) => ev.eventType === "SLEEP");
    upsert(s.calendarDate, {
      restingHrBpm: s.heartRate?.restingValue ?? null,
      stressAvg: s.stress?.avgLevel ?? null,
      bodyBatteryHigh: bb.maxValue ?? null,
      bodyBatteryLatest: bb.latestValue ?? null,
      bodyBatteryLow: bb.minValue ?? null,
      bodyBatterySleepGain: sleepEv?.bodyBatteryImpact ?? null,
      steps: s.movement?.steps?.value ?? null,
    });
  }

  return Array.from(byDate.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// Adds today's values to the history rows. A wellness value is stored only when Garmin dated it
// for that day, so an older reading can never be saved as today's.
function applyDailyHistory(historyDays, snapshot, { rawHrvRange = null, rawSummariesV2 = null } = {}) {
  let days = mergeWellnessRangeIntoHistory(historyDays, rawHrvRange, rawSummariesV2);
  const date = snapshot.asOfDate || getLocalTodayIso();
  const ts = snapshot.trainingStatus || {};
  const rec = snapshot.recovery || {};
  const fit = snapshot.fitness || {};

  const idx = days.findIndex((d) => d.date === date);
  const prev = idx >= 0 ? days[idx] : {};
  const hrv = rec.hrvDate === date ? rec : {};
  const sleep = rec.sleepDate === date ? rec : {};
  const daily = rec.summaryDate === date ? rec : {};
  const hasLoad = ts.ctl != null;
  const entry = {
    ...prev,
    date,
    ctl: ts.ctl ?? prev.ctl ?? null,
    atl: ts.atl ?? prev.atl ?? null,
    acwr: hasLoad ? ts.acwr ?? null : prev.acwr ?? null,
    hrvMs: hrv.hrvMs ?? prev.hrvMs ?? null,
    hrvWeeklyAvgMs: hrv.hrvWeeklyAvgMs ?? prev.hrvWeeklyAvgMs ?? null,
    sleepHours: sleep.sleepHours ?? prev.sleepHours ?? null,
    sleepScore: sleep.sleepScore ?? prev.sleepScore ?? null,
    restingHrBpm: daily.restingHrBpm ?? prev.restingHrBpm ?? null,
    stressAvg: daily.stress?.avg ?? prev.stressAvg ?? null,
    bodyBatteryWake: daily.bodyBattery?.wake ?? prev.bodyBatteryWake ?? null,
    bodyBatteryLatest: daily.bodyBattery?.current ?? prev.bodyBatteryLatest ?? null,
    bodyBatteryLow: daily.bodyBattery?.low ?? prev.bodyBatteryLow ?? null,
    steps: daily.daily?.steps ?? prev.steps ?? null,
    runningVo2Max: fit.runningVo2Max ?? prev.runningVo2Max ?? null,
    cyclingVo2Max: fit.cyclingVo2Max ?? prev.cyclingVo2Max ?? null,
    racePredictions: fit.racePredictions ?? prev.racePredictions ?? null,
    racePredictionsMethod: fit.racePredictions
      ? fit.racePredictionsMeta?.method ?? null
      : prev.racePredictionsMethod ?? null,
  };

  if (idx >= 0) days[idx] = entry;
  else days.push(entry);
  days.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return days.length > 365 ? days.slice(-365) : days;
}

async function recordDailyHistory(snapshot, rawRanges = {}) {
  const store = await readHistoryStore();
  const days = applyDailyHistory(store.days, snapshot, rawRanges);
  await writeHistoryStoreAtomically({ days });
  return days;
}

// Full activity archive (data/activity-archive.json) used for long-range training load
async function readActivityArchive() {
  try {
    const raw = await fs.readFile(ARCHIVE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.activities)) {
      return { activities: parsed.activities, backfillComplete: Boolean(parsed.backfillComplete) };
    }
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn("[archive] Could not read data/activity-archive.json:", err.message);
    }
  }
  return { activities: [], backfillComplete: false };
}

async function writeActivityArchiveAtomically(store) {
  await writeJsonAtomic(ARCHIVE_PATH, store);
}

function mergeIntoArchive(existing, incoming) {
  const byId = new Map();
  for (const a of existing || []) byId.set(String(a.id), a);
  for (const a of incoming || []) byId.set(String(a.id), a);
  return Array.from(byId.values())
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, ARCHIVE_MAX_ACTIVITIES);
}

async function backfillActivityPages({ baseUrl, bearerToken, todayIso, archiveActs }) {
  let acts = archiveActs;
  let complete = false;
  const targetDate = addDaysIso(todayIso, -ARCHIVE_DEPTH_DAYS);

  for (let start = 50; start <= 450; start += 50) {
    const oldest = acts.length ? acts[acts.length - 1].date : todayIso;
    if (oldest <= targetDate) {
      complete = true;
      break;
    }
    try {
      const page = await fetchGarminWithBearer(
        baseUrl,
        bearerToken,
        `/activitylist-service/activities/search/activities?start=${start}&limit=50`
      );
      const list = Array.isArray(page) ? page : Array.isArray(page?.activities) ? page.activities : [];
      if (list.length === 0) {
        complete = true;
        break;
      }
      acts = mergeIntoArchive(acts, normalizeActivities(list));
      if (list.length < 50) {
        complete = true;
        break;
      }
    } catch (err) {
      console.warn("[archive] Activity backfill stopped:", err.message);
      break;
    }
  }
  return { acts, complete };
}

// Persistent athlete notes / coach memory (data/coach-memory.json)
async function readCoachMemory() {
  try {
    const raw = await fs.readFile(MEMORY_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.notes === "string") {
      return { notes: parsed.notes, updatedAt: parsed.updatedAt || null };
    }
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn("[memory] Could not read data/coach-memory.json:", err.message);
    }
  }
  return { notes: "", updatedAt: null };
}

async function writeCoachMemoryAtomically(notes) {
  const payload = {
    notes: String(notes || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, 1500),
    updatedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(MEMORY_PATH, payload);
  return payload;
}

// Web Push store (data/push.json)
const DEFAULT_PUSH_PREFS = {
  morningEnabled: true,
  morningHour: 7,
  morningMinute: 30,
  syncAlerts: true,
};

function sanitizePushPrefs(input, current = DEFAULT_PUSH_PREFS) {
  const src = input && typeof input === "object" ? input : {};
  const hour = Number(src.morningHour ?? current.morningHour);
  const minute = Number(src.morningMinute ?? current.morningMinute);
  return {
    morningEnabled: Boolean(src.morningEnabled ?? current.morningEnabled),
    morningHour: Number.isFinite(hour) ? Math.max(0, Math.min(23, Math.trunc(hour))) : current.morningHour,
    morningMinute: Number.isFinite(minute) ? Math.max(0, Math.min(59, Math.trunc(minute))) : current.morningMinute,
    syncAlerts: Boolean(src.syncAlerts ?? current.syncAlerts),
  };
}

async function readPushStore() {
  try {
    const raw = await fs.readFile(PUSH_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && parsed.vapid?.publicKey && parsed.vapid?.privateKey) {
      const normalizedSubject = webPush.normalizeVapidSubject(
        process.env.VAPID_SUBJECT || parsed.vapid.subject
      );
      const store = {
        vapid: {
          publicKey: parsed.vapid.publicKey,
          privateKey: parsed.vapid.privateKey,
          subject: normalizedSubject,
        },
        prefs: { ...DEFAULT_PUSH_PREFS, ...(parsed.prefs || {}) },
        lastMorningSentDate: parsed.lastMorningSentDate || null,
        subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
      };
      if (parsed.vapid.subject !== normalizedSubject) {
        await writePushStoreAtomically(store);
      }
      return store;
    }
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn("[push] Could not read data/push.json:", err.message);
    }
  }
  const keys = webPush.generateVapidKeys();
  const initial = {
    vapid: {
      ...keys,
      subject: webPush.normalizeVapidSubject(process.env.VAPID_SUBJECT),
    },
    prefs: { ...DEFAULT_PUSH_PREFS },
    lastMorningSentDate: null,
    subscriptions: [],
  };
  await writePushStoreAtomically(initial);
  return initial;
}

async function writePushStoreAtomically(store) {
  await writeJsonAtomic(PUSH_PATH, store, { mode: 0o600 });
}

function buildMorningBriefingPush(snapshot, todayIso = getLocalTodayIso()) {
  const wellness = currentWellness(snapshot.recovery, todayIso);
  const ts = snapshot.trainingStatus || {};
  const open = (Array.isArray(snapshot.workouts) ? snapshot.workouts : [])
    .filter((w) => !w.completed && (!w.date || w.date >= todayIso))
    .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  const nextWk = open[0] || null;

  const tracking = resolveProfile(snapshot.athlete, todayIso).mode === "track";
  let title = tracking ? "Morning summary" : "Morning Training Briefing";
  if (nextWk && !tracking) {
    title = nextWk.date === todayIso ? `Today: ${nextWk.title}` : `Next: ${nextWk.title}`;
    if (nextWk.date && nextWk.date !== todayIso) title += ` (${weekdayShort(nextWk.date)})`;
  }
  const bits = [];
  if (wellness.hrvMs != null) bits.push(`HRV last night ${wellness.hrvMs} ms`);
  else if (wellness.hrvWeeklyAvgMs != null) bits.push(`HRV 7-day avg ${wellness.hrvWeeklyAvgMs} ms`);
  if (wellness.sleepHours != null) bits.push(`Sleep ${wellness.sleepHours.toFixed(1)}h`);
  if (ts.acwr != null) bits.push(`Load ratio ${ts.acwr}`);
  if (nextWk?.target && !tracking) bits.push(nextWk.target);

  return {
    title,
    body: bits.length > 0 ? bits.join(" · ") : tracking ? "Open Endurance Coach to see how you are doing." : "Open Endurance Coach to view your readiness and plan.",
    url: "/#overview",
    tag: "morning-briefing",
  };
}

async function sendPushToSubscriptions(payload, { onlyEndpoint = null } = {}) {
  const store = await readPushStore();
  const targets = onlyEndpoint
    ? store.subscriptions.filter((s) => s.endpoint === onlyEndpoint)
    : store.subscriptions;

  if (targets.length === 0) {
    return { sent: 0, failed: 0, pruned: 0, errors: [] };
  }

  let sent = 0;
  let failed = 0;
  const expired = new Set();
  const errors = [];

  await Promise.all(
    targets.map(async (sub) => {
      try {
        await webPush.sendWebPush(sub, payload, store.vapid);
        sent += 1;
      } catch (err) {
        failed += 1;
        errors.push(err.message);
        if (err.statusCode === 404 || err.statusCode === 410) {
          expired.add(sub.endpoint);
        }
      }
    })
  );

  if (expired.size > 0) {
    store.subscriptions = store.subscriptions.filter((s) => !expired.has(s.endpoint));
    await writePushStoreAtomically(store);
  }

  return { sent, failed, pruned: expired.size, errors };
}

async function maybeSendMorningBriefingPush() {
  const store = await readPushStore();
  if (!store.prefs?.morningEnabled || store.subscriptions.length === 0) return;

  const clock = getLocalClockParts();
  if (store.lastMorningSentDate === clock.isoDate) return;

  const nowMin = clock.hour * 60 + clock.minute;
  const targetMin = Number(store.prefs.morningHour ?? 7) * 60 + Number(store.prefs.morningMinute ?? 30);
  // 3h window prevents evening restarts from firing a stale morning push
  if (nowMin < targetMin || nowMin > targetMin + 180) return;

  const snapshot = await readSnapshot();
  const payload = buildMorningBriefingPush(snapshot);
  const result = await sendPushToSubscriptions(payload);
  if (result.sent > 0) {
    const fresh = await readPushStore();
    fresh.lastMorningSentDate = clock.isoDate;
    await writePushStoreAtomically(fresh);
    console.log(`[push] Sent morning briefing to ${result.sent} device(s)`);
  }
}

function mapGarminFeel(rawFeel) {
  if (rawFeel == null) return null;
  const n = Number(rawFeel);
  if (!Number.isFinite(n)) return typeof rawFeel === "string" ? rawFeel : null;
  if (n <= 12) return "Very Weak";
  if (n <= 37) return "Weak";
  if (n <= 62) return "Normal";
  if (n <= 87) return "Strong";
  return "Very Strong";
}

function mapGarminRpe(rawRpe) {
  if (rawRpe == null) return null;
  const n = Number(rawRpe);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 10 ? Math.round(n / 10) : Math.round(n);
}

// Garmin Connect Personal API sync (POST /api/sync)
const DEFAULT_GARMIN_BASE_URL = "https://personal.connectapi.garmin.com";
const GARMIN_TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

let cachedGarminToken = {
  token: null,
  expiresAt: 0,
};

let syncState = {
  inProgress: false,
  lastSyncAt: null,
  lastSyncOk: null,
  lastSyncError: null,
};

function formatSecondsToClock(totalSec) {
  const sec = Math.max(0, Math.round(Number(totalSec) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatPacePerKm(durationSec, distanceMeters) {
  if (!durationSec || !distanceMeters || distanceMeters <= 0) return null;
  return formatPace(durationSec / (distanceMeters / 1000)) || null;
}

function mapGarminSport(typeKey) {
  const k = String(typeKey || "").toLowerCase();
  if (k.includes("run") || k.includes("treadmill") || k.includes("track")) return "running";
  if (k.includes("cycl") || k.includes("bik") || k.includes("indoor_cycling") || k.includes("virtual_ride")) {
    return "cycling";
  }
  return k || "other";
}

async function exchangeGarminPersonalToken(baseUrl, apiKey) {
  if (cachedGarminToken.token && Date.now() < cachedGarminToken.expiresAt) {
    return cachedGarminToken.token;
  }

  const url = `${baseUrl.replace(/\/+$/, "")}${GARMIN_TOKEN_PATH}`;
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: `ApiKey ${apiKey}`,
      Accept: "text/plain, application/json",
    },
    signal: AbortSignal.timeout(15000),
  });

  const rawText = (await response.text()).trim();
  if (!response.ok) {
    throw Object.assign(
      new Error(`Garmin token exchange failed (${response.status}): ${rawText.slice(0, 180)}`),
      { statusCode: response.status }
    );
  }

  let token = rawText.replace(/^"|"$/g, "");
  if (token.startsWith("{")) {
    try {
      const parsed = JSON.parse(token);
      token = parsed.token || parsed.access_token || parsed.jwt || "";
    } catch {
      // Keep raw string fallback
    }
  }

  if (!token) {
    throw new Error("Garmin token exchange returned an empty token.");
  }

  cachedGarminToken = {
    token,
    expiresAt: Date.now() + 20 * 60 * 60 * 1000, // Cache for 20 hours
  };
  return token;
}

async function fetchGarminWithBearer(baseUrl, bearerToken, endpointPath) {
  const url = `${baseUrl.replace(/\/+$/, "")}${endpointPath}`;
  const response = await fetch(url, {
    method: "GET",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw Object.assign(
      new Error(`GET ${endpointPath} failed (${response.status}): ${text.slice(0, 160)}`),
      { statusCode: response.status }
    );
  }
  return response.json();
}

function buildGarminEndpoints(dateStr) {
  const start14 = addDaysIso(dateStr, -13);
  return {
    maxMet: `/metrics-service/metrics/maxmet/daily/${dateStr}/${dateStr}`,
    hrv: `/hrv-service/hrv/${dateStr}`,
    sleep: `/sleep-service/sleep/dailySleep?date=${dateStr}`,
    dailySummary: `/usersummary-service/usersummary/daily?calendarDate=${dateStr}`,
    activities: `/activitylist-service/activities/search/activities?start=0&limit=50`,
    hrZones: `/biometric-service/heartRateZones/v2`,
    hrvRange: `/hrv-service/hrv/daily/${start14}/${dateStr}`,
    dailySummariesV2: `/usersummary-service/v2/dailysummaries?startDate=${start14}&endDate=${dateStr}`,
  };
}

function normalizeHrZones(rawZones) {
  if (!Array.isArray(rawZones) || rawZones.length === 0) return null;
  const parseEntry = (z) => {
    if (!z || z.zone1Floor == null || z.zone5Floor == null) return null;
    const f1 = Math.round(Number(z.zone1Floor));
    const f2 = Math.round(Number(z.zone2Floor));
    const f3 = Math.round(Number(z.zone3Floor));
    const f4 = Math.round(Number(z.zone4Floor));
    const f5 = Math.round(Number(z.zone5Floor));
    const maxHr = z.maxHeartRateUsed != null ? Math.round(Number(z.maxHeartRateUsed)) : null;
    return {
      method: z.trainingMethod || "HR",
      lthr: z.lactateThresholdHeartRateUsed != null ? Math.round(Number(z.lactateThresholdHeartRateUsed)) : null,
      maxHr,
      restingHr: z.restingHeartRateUsed != null ? Math.round(Number(z.restingHeartRateUsed)) : null,
      zones: [
        { z: 1, label: "Warm Up", min: f1, max: f2 - 1 },
        { z: 2, label: "Easy / Base", min: f2, max: f3 - 1 },
        { z: 3, label: "Aerobic / Tempo", min: f3, max: f4 - 1 },
        { z: 4, label: "Threshold", min: f4, max: f5 - 1 },
        { z: 5, label: "VO2 / Max", min: f5, max: maxHr },
      ],
    };
  };

  const bySport = new Map(rawZones.map((z) => [String(z.sport || "").toUpperCase(), z]));
  const running = parseEntry(bySport.get("RUNNING") || bySport.get("DEFAULT"));
  const cycling = parseEntry(bySport.get("CYCLING") || bySport.get("DEFAULT"));
  const fallback = parseEntry(bySport.get("DEFAULT"));
  if (!running && !cycling && !fallback) return null;
  return { running, cycling, default: fallback };
}

function computeLiveLoadBalance(activities, todayIso) {
  const cutoffIso = addDaysIso(todayIso, -27);
  const recent28 = (activities || []).filter((a) => a.date && a.date >= cutoffIso && a.date <= todayIso);

  const zoneTotals = [0, 0, 0, 0, 0];
  let aerobicLow = 0;
  let aerobicHigh = 0;
  let anaerobic = 0;
  let hasData = false;
  let loadTotal = 0;
  let loadWithZones = 0;

  for (const a of recent28) {
    const load = Number(a.trainingLoad) || 0;
    const zones = Array.isArray(a.hrZonesSec) && a.hrZonesSec.length === 5 ? a.hrZonesSec.map(Number) : null;
    if (zones) {
      for (let i = 0; i < 5; i++) zoneTotals[i] += Math.max(0, zones[i] || 0);
    }
    if (load <= 0) continue;
    hasData = true;
    loadTotal += load;

    const aeroTe = Number(a.aerobicTe) || 0;
    const anaeroTe = Number(a.anaerobicTe) || 0;
    const label = String(a.trainingEffectLabel || "").toUpperCase();

    let anaShare = anaeroTe > 0 ? Math.min(0.45, anaeroTe / (aeroTe + anaeroTe + 0.8)) : 0;
    if (label.includes("ANAEROBIC") || label.includes("SPRINT")) anaShare = Math.max(anaShare, 0.35);

    const aeroPool = load * (1 - anaShare);
    anaerobic += load * anaShare;

    if (zones) {
      const zLow = (zones[0] || 0) + (zones[1] || 0);
      const zHigh = (zones[2] || 0) + (zones[3] || 0) + (zones[4] || 0);
      const zSum = zLow + zHigh;
      if (zSum > 0) {
        loadWithZones += load;
        aerobicLow += aeroPool * (zLow / zSum);
        aerobicHigh += aeroPool * (zHigh / zSum);
        continue;
      }
    }
    if (label.includes("THRESHOLD") || label.includes("TEMPO") || label.includes("VO2") || aeroTe >= 3.5) {
      aerobicLow += aeroPool * 0.35;
      aerobicHigh += aeroPool * 0.65;
    } else {
      aerobicLow += aeroPool * 0.8;
      aerobicHigh += aeroPool * 0.2;
    }
  }

  if (!hasData) {
    return {
      aerobicLow: null,
      aerobicHigh: null,
      anaerobic: null,
      focus: "INSUFFICIENT_DATA",
      hrZoneMinutes: null,
      hrZonePct: null,
      zoneCoverage: null,
      source: "calculated_28d_zones",
    };
  }

  // Without heart rate zones the split is only a fixed assumption, so it cannot support a label.
  const zoneCoverage = Number((loadWithZones / loadTotal).toFixed(2));
  const totalLoad = aerobicLow + aerobicHigh + anaerobic || 1;
  const lowRatio = aerobicLow / totalLoad;
  const highRatio = aerobicHigh / totalLoad;
  const anaRatio = anaerobic / totalLoad;

  let focus = "BALANCED";
  if (zoneCoverage < RULES.loadFocus.minZoneCoverage) focus = "INSUFFICIENT_DATA";
  else if (anaRatio < 0.08) focus = "ANAEROBIC_SHORTAGE";
  else if (lowRatio < 0.45) focus = "LOW_AEROBIC_SHORTAGE";
  else if (highRatio < 0.22) focus = "HIGH_AEROBIC_SHORTAGE";

  const totalZoneSec = zoneTotals.reduce((s, v) => s + v, 0);
  const hrZonePct =
    totalZoneSec > 0 ? zoneTotals.map((v) => Math.round((v / totalZoneSec) * 100)) : null;

  return {
    aerobicLow: Number(aerobicLow.toFixed(1)),
    aerobicHigh: Number(aerobicHigh.toFixed(1)),
    anaerobic: Number(anaerobic.toFixed(1)),
    focus,
    hrZoneMinutes: totalZoneSec > 0 ? zoneTotals.map((v) => Math.round(v / 60)) : null,
    hrZonePct,
    zoneCoverage,
    source: "calculated_28d_zones",
  };
}

function activityDate(item) {
  const iso = String(item?.startTimeLocal ?? item?.date ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

// Without a Garmin ID, build one from the session itself so the same session keeps the same ID.
function fallbackActivityId(item, sport) {
  const start = String(item.startTimeLocal ?? item.date).replace(/\D/g, "");
  const size = [item.duration ?? item.durationSeconds, item.distance ?? item.distanceKm]
    .map((v) => Math.round(num(v) ?? 0))
    .join("-");
  return `garmin-${start}-${sport}-${size}`;
}

// Missing values stay null. An activity without a date is left out, because any date would be a guess.
function normalizeActivities(rawActivities) {
  return rawActivities.filter((item) => activityDate(item)).map((item) => {
    const sport = mapGarminSport(item.activityType?.typeKey || item.sport);
    const rawMeters = num(item.distance);
    const rawKm = num(item.distanceKm);
    const distMeters = rawMeters > 0 ? rawMeters : rawKm > 0 ? rawKm * 1000 : null;
    const distKm = distMeters != null ? Number((distMeters / 1000).toFixed(2)) : null;
    const rawSec = num(item.duration ?? item.durationSeconds);
    const durSec = rawSec > 0 ? Math.round(rawSec) : null;
    const deviceName =
      item.deviceName ||
      (typeof item.manufacturer === "string" && item.manufacturer !== "GARMIN" ? item.manufacturer : null);
    const rawCadence =
      sport === "running"
        ? item.averageRunningCadenceInStepsPerMinute ?? item.avgCadenceSpm
        : item.averageBikingCadenceInRevPerMinute ?? item.avgCadenceRpm;
    const cadence = rawCadence != null && Number(rawCadence) > 0 ? Math.round(Number(rawCadence)) : null;
    const elevRaw = item.elevationGain ?? item.elevationGainM;
    const elevationGainM = elevRaw != null && Number(elevRaw) > 0 ? Math.round(Number(elevRaw)) : null;
    const avgPowerRaw = item.avgPower ?? item.avgPowerW;
    const normPowerRaw = item.normPower ?? item.normPowerW;
    const loadRaw = item.activityTrainingLoad ?? item.trainingLoad;
    const aeroRaw = item.aerobicTrainingEffect ?? item.aerobicTe;
    const anaeroRaw = item.anaerobicTrainingEffect ?? item.anaerobicTe;
    const rawZones = [
      item.hrTimeInZone_1,
      item.hrTimeInZone_2,
      item.hrTimeInZone_3,
      item.hrTimeInZone_4,
      item.hrTimeInZone_5,
    ];
    const hasZones = rawZones.some((v) => v != null && Number(v) > 0);
    const hrZonesSec = hasZones
      ? rawZones.map((v) => Math.max(0, Math.round(Number(v) || 0)))
      : Array.isArray(item.hrZonesSec)
        ? item.hrZonesSec
        : null;
    const gctRaw = item.avgGroundContactTime ?? item.groundContactTimeMs;
    const strideRaw = item.avgStrideLength ?? item.strideLengthCm;
    const vertOscRaw = item.avgVerticalOscillation ?? item.verticalOscillationCm;
    const vertRatioRaw = item.avgVerticalRatio ?? item.verticalRatioPct;
    const waterRaw = item.waterEstimated ?? item.waterEstimatedMl;
    const fastestSplits = {};
    if (item.fastestSplit_1000 > 0) fastestSplits["1k"] = formatSecondsToClock(item.fastestSplit_1000);
    if (item.fastestSplit_1609 > 0) fastestSplits["1mi"] = formatSecondsToClock(item.fastestSplit_1609);
    if (item.fastestSplit_5000 > 0) fastestSplits["5k"] = formatSecondsToClock(item.fastestSplit_5000);
    const splitsObj =
      Object.keys(fastestSplits).length > 0 ? fastestSplits : item.fastestSplits || null;
    return {
      id: String(item.activityId ?? item.id ?? fallbackActivityId(item, sport)),
      date: activityDate(item),
      sport,
      title: item.activityName ?? item.title ?? "Garmin Activity",
      distanceKm: distKm,
      duration: durSec != null ? formatSecondsToClock(durSec) : null,
      durationSeconds: durSec,
      avgHrBpm:
        item.averageHR != null
          ? Math.round(Number(item.averageHR))
          : item.avgHrBpm != null
            ? Number(item.avgHrBpm)
            : null,
      maxHrBpm:
        item.maxHR != null
          ? Math.round(Number(item.maxHR))
          : item.maxHrBpm != null
            ? Number(item.maxHrBpm)
            : null,
      avgPacePerKm:
        sport === "running" ? formatPacePerKm(durSec, distMeters) : item.avgPacePerKm ?? null,
      elevationGainM,
      calories:
        item.calories != null && Number(item.calories) > 0 ? Math.round(Number(item.calories)) : null,
      avgPowerW: avgPowerRaw != null && Number(avgPowerRaw) > 0 ? Math.round(Number(avgPowerRaw)) : null,
      normPowerW: normPowerRaw != null && Number(normPowerRaw) > 0 ? Math.round(Number(normPowerRaw)) : null,
      cadence,
      trainingLoad: num(loadRaw) > 0 ? Math.round(num(loadRaw)) : null,
      ...(loadRaw != null && !(num(loadRaw) >= 0) ? { dataIssues: ["invalid_load"] } : {}),
      aerobicTe: aeroRaw != null && Number(aeroRaw) > 0 ? Number(Number(aeroRaw).toFixed(1)) : null,
      anaerobicTe: anaeroRaw != null && Number(anaeroRaw) >= 0 ? Number(Number(anaeroRaw).toFixed(1)) : null,
      trainingEffectLabel: item.trainingEffectLabel || null,
      hrZonesSec,
      groundContactTimeMs: gctRaw != null && Number(gctRaw) > 0 ? Number(Number(gctRaw).toFixed(1)) : null,
      strideLengthCm: strideRaw != null && Number(strideRaw) > 0 ? Number(Number(strideRaw).toFixed(1)) : null,
      verticalOscillationCm:
        vertOscRaw != null && Number(vertOscRaw) > 0 ? Number(Number(vertOscRaw).toFixed(2)) : null,
      verticalRatioPct:
        vertRatioRaw != null && Number(vertRatioRaw) > 0 ? Number(Number(vertRatioRaw).toFixed(1)) : null,
      waterEstimatedMl: waterRaw != null && Number(waterRaw) > 0 ? Math.round(Number(waterRaw)) : null,
      fastestSplits: splitsObj,
      device: deviceName,
      feel: mapGarminFeel(item.directWorkoutFeel ?? item.workoutFeel ?? item.feel),
      rpe: mapGarminRpe(item.directWorkoutRpe ?? item.workoutRpe ?? item.rpe),
      notes: item.description ?? "",
    };
  });
}

const HRV_KEYS = ["hrvMs", "hrvWeeklyAvgMs", "hrvStatus"];
const SLEEP_KEYS = [
  "sleepHours",
  "sleepScore",
  "sleepQuality",
  "sleepStages",
  "sleepNeedHours",
  "nextSleepNeedHours",
  "sleepAvgStress",
  "sleepAvgHrBpm",
  "sleepFeedback",
];
const DAILY_KEYS = ["restingHrBpm", "restingHr7dAvg", "bodyBattery", "stress", "daily"];

// Garmin sends negative numbers for "not measured" in some wellness fields.
function nonNegative(value) {
  const n = num(value);
  return n != null && n >= 0 ? n : null;
}

function readHrv(rawHrv) {
  const h = rawHrv?.hrvSummary || rawHrv || {};
  if (num(h.lastNightAvg) == null && num(h.weeklyAvg) == null) return null;
  return {
    date: h.calendarDate || null,
    values: { hrvMs: num(h.lastNightAvg), hrvWeeklyAvgMs: num(h.weeklyAvg), hrvStatus: h.status ?? null },
  };
}

function readSleep(rawSleep) {
  const s = rawSleep?.dailySleepDTO || (Array.isArray(rawSleep) ? rawSleep[0] : rawSleep) || {};
  const seconds = num(s.sleepTimeSeconds ?? s.durationInSeconds);
  if (!(seconds > 0)) return null;
  const minutes = (sec) => (nonNegative(sec) != null ? Math.round(nonNegative(sec) / 60) : null);
  const hours = (min) => (num(min) != null ? Number((num(min) / 60).toFixed(2)) : null);
  const hasStages = s.deepSleepSeconds != null || s.remSleepSeconds != null || s.lightSleepSeconds != null;
  const score = s.sleepScores?.overall ?? s.overallSleepScore;
  return {
    date: s.calendarDate || null,
    values: {
      sleepHours: Number((seconds / 3600).toFixed(2)),
      sleepScore: score?.value ?? null,
      sleepQuality: score?.qualifierKey ?? null,
      sleepStages: hasStages
        ? {
            deepMin: minutes(s.deepSleepSeconds),
            remMin: minutes(s.remSleepSeconds),
            lightMin: minutes(s.lightSleepSeconds),
            awakeMin: minutes(s.awakeSleepSeconds),
            awakeCount: num(s.awakeCount),
          }
        : null,
      sleepNeedHours: hours(s.sleepNeed?.actual),
      nextSleepNeedHours: hours(s.nextSleepNeed?.actual),
      sleepAvgStress: nonNegative(s.avgSleepStress),
      sleepAvgHrBpm: num(s.avgHeartRate),
      sleepFeedback: s.sleepScoreFeedback ?? null,
    },
  };
}

function readDailySummary(raw) {
  const d = raw || {};
  const rounded = (value) => (nonNegative(value) != null ? Math.round(nonNegative(value)) : null);
  const stressAvg = rounded(d.averageStressLevel);
  const hasBattery = d.bodyBatteryMostRecentValue != null || d.bodyBatteryHighestValue != null;
  const hasActivity = d.totalSteps != null || d.moderateIntensityMinutes != null;
  if (num(d.restingHeartRate) == null && stressAvg == null && !hasBattery && !hasActivity) return null;
  return {
    date: d.calendarDate || null,
    values: {
      restingHrBpm: num(d.restingHeartRate),
      restingHr7dAvg: num(d.lastSevenDaysAvgRestingHeartRate),
      bodyBattery: hasBattery
        ? {
            current: num(d.bodyBatteryMostRecentValue),
            wake: num(d.bodyBatteryAtWakeTime),
            high: num(d.bodyBatteryHighestValue),
            low: num(d.bodyBatteryLowestValue),
            charged: num(d.bodyBatteryChargedValue),
            drained: num(d.bodyBatteryDrainedValue),
            sleepGain: num(d.bodyBatteryDuringSleep),
          }
        : null,
      stress:
        stressAvg != null
          ? {
              avg: stressAvg,
              max: rounded(d.maxStressLevel),
              qualifier: d.stressQualifier || null,
              restPct: rounded(d.restStressPercentage),
              lowPct: rounded(d.lowStressPercentage),
              mediumPct: rounded(d.mediumStressPercentage),
              highPct: rounded(d.highStressPercentage),
            }
          : null,
      daily: hasActivity
        ? {
            steps: num(d.totalSteps),
            stepGoal: num(d.dailyStepGoal),
            moderateMinutes: num(d.moderateIntensityMinutes),
            vigorousMinutes: num(d.vigorousIntensityMinutes),
            intensityGoal: num(d.intensityMinutesGoal),
            activeCalories: num(d.activeKilocalories),
            wakingResp: num(d.avgWakingRespirationValue),
          }
        : null,
    },
  };
}

/**
 * Builds the recovery block. Each source keeps its own Garmin date. When a source returns nothing,
 * values already synced today stay; older ones move to `lastKnown` with their date and the
 * current value becomes null, so an old reading is never shown as last night's.
 */
function mergeRecovery(prevRec, raw, todayIso) {
  const prev = prevRec || {};
  const lastKnown = { ...(prev.lastKnown || {}) };
  const out = {};

  const resolve = (name, dateKey, keys, fresh) => {
    if (fresh) {
      Object.assign(out, fresh.values);
      // These endpoints are asked for one date, so a reply without a date is for that date.
      out[dateKey] = fresh.date || todayIso;
      delete lastKnown[name];
      return;
    }
    const prevDate = prev[dateKey] ?? prev.date ?? null;
    const prevValues = Object.fromEntries(keys.map((k) => [k, prev[k] ?? null]));
    const hadValues = keys.some((k) => prevValues[k] != null);
    if (hadValues && prevDate === todayIso) {
      Object.assign(out, prevValues);
      out[dateKey] = prevDate;
      return;
    }
    if (hadValues && prevDate) lastKnown[name] = { date: prevDate, ...prevValues };
    for (const k of keys) out[k] = null;
    out[dateKey] = null;
  };

  resolve("hrv", "hrvDate", HRV_KEYS, readHrv(raw.hrv));
  resolve("sleep", "sleepDate", SLEEP_KEYS, readSleep(raw.sleep));
  resolve("daily", "summaryDate", DAILY_KEYS, readDailySummary(raw.dailySummary));

  const band = raw.hrv?.hrvSummary?.baseline || raw.hrv?.baseline || {};
  const overnightDates = [out.hrvDate, out.sleepDate].filter(Boolean).sort();
  return {
    // The latest night with real data. It stays on the old date when nothing new arrived.
    date: overnightDates[overnightDates.length - 1] ?? prev.date ?? null,
    ...out,
    // The athlete's normal range is a reference, not a reading, so it carries over.
    hrvBaselineLow: num(band.balancedLow) ?? num(prev.hrvBaselineLow),
    hrvBaselineHigh: num(band.balancedUpper) ?? num(prev.hrvBaselineHigh),
    lastKnown,
  };
}

function listRawActivities(raw) {
  if (Array.isArray(raw)) return raw;
  return Array.isArray(raw?.activities) ? raw.activities : null;
}

// What each Garmin source returned in this sync: `ok`, `empty` (answered without data) or `failed`.
function buildDataStatus(raw, failedKeys, prevStatus, { nowIso, recovery, activities }) {
  const rawActs = listRawActivities(raw.activities);
  const hasMaxMet = [raw.maxMet].flat().some((m) => m?.generic || m?.cycling);
  const sources = {
    hrv: { has: Boolean(readHrv(raw.hrv)), dataDate: recovery.hrvDate },
    sleep: { has: Boolean(readSleep(raw.sleep)), dataDate: recovery.sleepDate },
    dailySummary: { has: Boolean(readDailySummary(raw.dailySummary)), dataDate: recovery.summaryDate },
    activities: { has: Boolean(rawActs?.length), dataDate: activities[0]?.date ?? null },
    maxMet: { has: hasMaxMet },
    hrZones: { has: Boolean(normalizeHrZones(raw.hrZones)) },
    hrvRange: { has: Boolean(raw.hrvRange?.hrvSummaries?.length) },
    dailySummariesV2: { has: Boolean(raw.dailySummariesV2?.data?.length) },
  };
  const out = {};
  for (const [key, src] of Object.entries(sources)) {
    const status = failedKeys.includes(key) ? "failed" : src.has ? "ok" : "empty";
    out[key] = {
      status,
      ...("dataDate" in src ? { dataDate: src.dataDate ?? prevStatus?.[key]?.dataDate ?? null } : {}),
      lastOkAt: status === "ok" ? nowIso : prevStatus?.[key]?.lastOkAt ?? null,
    };
  }
  const undated = (rawActs || []).filter((item) => !activityDate(item)).length;
  if (undated > 0) out.activities.skippedUndated = undated;
  return out;
}

function normalizeGarminPayload(raw, existingSnapshot, todayIso, { failedKeys = [] } = {}) {
  const nowIso = new Date().toISOString();
  const maxMetLatest = [raw.maxMet].flat()[0] || {};
  const rawActivities = listRawActivities(raw.activities);
  const activities = rawActivities ? normalizeActivities(rawActivities) : existingSnapshot.activities || [];
  const recovery = mergeRecovery(existingSnapshot.recovery, raw, todayIso);
  const prevFitness = existingSnapshot.fitness || {};

  // Garmin only updates VO2 max after a qualifying session, so the last value stays valid.
  const vo2 = (sport, prevValue) =>
    maxMetLatest[sport]?.vo2MaxPreciseValue ?? maxMetLatest[sport]?.vo2MaxValue ?? prevValue ?? null;

  return withDerivedTraining(
    {
      ...existingSnapshot,
      asOfDate: todayIso,
      syncedAt: nowIso,
      updatedAt: nowIso,
      source: "garmin-personal-api",
      dataStatus: buildDataStatus(raw, failedKeys, existingSnapshot.dataStatus, { nowIso, recovery, activities }),
      athlete: {
        ...(existingSnapshot.athlete || {}),
        device: "Garmin Connect",
      },
      hrZones: normalizeHrZones(raw.hrZones) || existingSnapshot.hrZones || null,
      fitness: {
        ...prevFitness,
        runningVo2Max: vo2("generic", prevFitness.runningVo2Max),
        cyclingVo2Max: vo2("cycling", prevFitness.cyclingVo2Max),
      },
      recovery,
      activities,
    },
    activities,
    todayIso,
    raw.trainingStatus
  );
}

// Load, load focus and race estimates, all from the same list of activities.
function withDerivedTraining(snapshot, activities, todayIso, garminPayload = null) {
  const sportLoad = { asOf: todayIso, jumps: findSportJumps(activities, todayIso, snapshot.athlete?.profile?.experience) };
  const estimate = estimateRacePredictions(snapshot.fitness?.runningVo2Max, activities, todayIso);
  return {
    ...snapshot,
    trainingStatus: resolveTrainingLoad({
      provider: (process.env.LOAD_PROVIDER || "calculated").trim().toLowerCase(),
      activities,
      todayIso,
      existingTs: snapshot.trainingStatus,
      garminPayload,
    }),
    loadBalance: computeLiveLoadBalance(activities, todayIso),
    sportLoad,
    fitness: {
      ...snapshot.fitness,
      ...(estimate
        ? {
            racePredictions: estimate.predictions,
            racePredictionsMeta: estimate.meta,
            racePredictionsSource: "vdot_volume_adjusted",
          }
        : {}),
    },
  };
}

async function runGarminSync({ trigger = "manual" } = {}) {
  const rawBaseUrl = isConfiguredValue(process.env.GARMIN_API_BASE_URL)
    ? process.env.GARMIN_API_BASE_URL.trim()
    : DEFAULT_GARMIN_BASE_URL;
  const baseUrlCheck = validateGarminBaseUrl(rawBaseUrl, DEFAULT_GARMIN_BASE_URL);
  if (!baseUrlCheck.ok) {
    console.warn("[garmin-sync] Invalid GARMIN_API_BASE_URL:", baseUrlCheck.error);
    return {
      statusCode: 500,
      payload: {
        ok: false,
        status: "invalid_config",
        message: "Garmin API base URL configuration is invalid.",
      },
    };
  }
  const baseUrl = baseUrlCheck.baseUrl;
  const apiKey = process.env.GARMIN_READ_ONLY_API_KEY;

  if (!isConfiguredValue(apiKey)) {
    return {
      statusCode: 400,
      payload: {
        ok: false,
        status: "not_configured",
        message:
          "Garmin sync is not configured on the server.",
      },
    };
  }

  if (syncState.inProgress) {
    return {
      statusCode: 409,
      payload: {
        ok: false,
        status: "sync_in_progress",
        message: "A Garmin sync is already running. Try again in a few seconds.",
      },
    };
  }

  syncState.inProgress = true;
  try {
    let bearerToken;
    try {
      bearerToken = await exchangeGarminPersonalToken(baseUrl, apiKey.trim());
    } catch (err) {
      cachedGarminToken = { token: null, expiresAt: 0 };
      syncState.lastSyncOk = false;
      syncState.lastSyncError = "Garmin token exchange failed.";
      console.warn("[garmin-sync] Token exchange failed:", err.message);
      return {
        statusCode: 502,
        payload: {
          ok: false,
          status: "token_exchange_failed",
          message: "Failed to authenticate with Garmin Connect.",
        },
      };
    }

    const todayIso = getLocalTodayIso();
    const endpoints = buildGarminEndpoints(todayIso);
    const entries = Object.entries(endpoints);

    let settled = await Promise.allSettled(
      entries.map(([, endpointPath]) => fetchGarminWithBearer(baseUrl, bearerToken, endpointPath))
    );

    // Clear cached token and retry once if Garmin rejected the cached bearer with 401
    const hadUnauthorized = settled.some((r) => r.status === "rejected" && r.reason?.statusCode === 401);
    if (hadUnauthorized) {
      cachedGarminToken = { token: null, expiresAt: 0 };
      try {
        bearerToken = await exchangeGarminPersonalToken(baseUrl, apiKey.trim());
        settled = await Promise.allSettled(
          entries.map(([, endpointPath]) => fetchGarminWithBearer(baseUrl, bearerToken, endpointPath))
        );
      } catch (err) {
        console.warn("[garmin-sync] Token re-exchange after 401 failed:", err.message);
      }
    }

    const raw = {};
    const succeeded = [];
    const failed = [];

    settled.forEach((result, idx) => {
      const [key] = entries[idx];
      if (result.status === "fulfilled") {
        raw[key] = result.value;
        succeeded.push(key);
      } else {
        console.warn(`[garmin-sync] Endpoint "${key}" failed:`, result.reason?.message || "Unknown error");
        failed.push({ endpoint: key, status: result.reason?.statusCode || 502 });
      }
    });

    if (succeeded.length === 0) {
      syncState.lastSyncOk = false;
      syncState.lastSyncError = "All Garmin endpoints failed.";
      return {
        statusCode: 502,
        payload: {
          ok: false,
          status: "sync_failed",
          message: "Could not retrieve data from Garmin Connect. Check server logs for details.",
          diagnostics: { succeeded, failed },
        },
      };
    }

    const existingSnapshot = await readSnapshot();
    let normalized = normalizeGarminPayload(raw, existingSnapshot, todayIso, {
      failedKeys: failed.map((f) => f.endpoint),
    });

    // Keep every synced activity, and backfill older pages once so long-range load charts have real data
    const archive = await readActivityArchive();
    let archiveActs = mergeIntoArchive(archive.activities, normalized.activities);
    let backfillComplete = archive.backfillComplete;
    if (succeeded.includes("activities") && !backfillComplete) {
      const result = await backfillActivityPages({ baseUrl, bearerToken, todayIso, archiveActs });
      archiveActs = result.acts;
      backfillComplete = result.complete;
    }
    await writeActivityArchiveAtomically({
      updatedAt: new Date().toISOString(),
      backfillComplete,
      activities: archiveActs,
    });

    // Load, load focus and race estimates use the full archive; the snapshot keeps recent sessions for the UI
    normalized = withDerivedTraining(normalized, archiveActs, todayIso, raw.trainingStatus || null);
    normalized.activities = archiveActs.slice(0, SNAPSHOT_ACTIVITY_LIMIT);
    const historyDays = await recordDailyHistory(normalized, {
      rawHrvRange: raw.hrvRange || null,
      rawSummariesV2: raw.dailySummariesV2 || null,
    });
    normalized.baselines = computeBaselines(historyDays, { ctlDelta14d: ctlChange14d(archiveActs, todayIso) });
    // The sync takes a while, so pick up any plan edits saved since it started
    const latest = await readSnapshot();
    normalized.workouts = latest.workouts;
    normalized.planMeta = latest.planMeta;
    normalized.dismissedWorkoutDates = latest.dismissedWorkoutDates;
    let finalSnapshot = adaptWorkoutsToGarminStats(normalized, todayIso, { historyDays });
    await writeSnapshotAtomically(finalSnapshot);

    // Event-driven plan auto-adjust on sync (capped per day)
    let aiAdjustResult = { ran: false, adjusted: false, reason: "skipped" };
    try {
      aiAdjustResult = await maybeRunAiAutoAdjustOnSync(existingSnapshot, finalSnapshot, todayIso);
      if (aiAdjustResult.adjusted && aiAdjustResult.snapshot) {
        finalSnapshot = aiAdjustResult.snapshot;
      }
    } catch (err) {
      console.warn("[ai-auto-adjust] Unexpected error:", err.message);
    }

    const prevIds = new Set((existingSnapshot.activities || []).map((a) => String(a.id)));
    const newestSyncedAct = (finalSnapshot.activities || []).find((a) => a.id && !prevIds.has(String(a.id)));
    if (newestSyncedAct && isConfiguredValue(process.env.GEMINI_API_KEY)) {
      // Pre-generate workout insight cache for the newly synced activity
      getOrCreateActivityInsight(newestSyncedAct, finalSnapshot, { force: false }).catch((err) =>
        console.warn("[activity-insight] Auto-generate failed:", err.message)
      );
    }

    syncState.lastSyncAt = finalSnapshot.syncedAt;
    syncState.lastSyncOk = true;
    syncState.lastSyncError = null;
    if (trigger === "auto") {
      console.log(
        `[garmin-auto-sync] Synced ${succeeded.length}/${entries.length} endpoints at ${finalSnapshot.syncedAt}${
          aiAdjustResult.adjusted ? ` (AI adjusted plan: ${aiAdjustResult.trigger})` : ""
        }`
      );
      if (newestSyncedAct) {
        readPushStore()
          .then((pushStore) => {
            if (!pushStore.prefs?.syncAlerts || pushStore.subscriptions.length === 0) return;
            const stats = [
              newestSyncedAct.distanceKm ? `${Number(newestSyncedAct.distanceKm).toFixed(2)} km` : null,
              newestSyncedAct.duration || null,
              newestSyncedAct.avgHrBpm != null ? `avg HR ${newestSyncedAct.avgHrBpm} bpm` : null,
            ]
              .filter(Boolean)
              .join(" · ");
            const bodyText = aiAdjustResult.adjusted && aiAdjustResult.summary
              ? `${stats ? `${stats} · ` : ""}Coach updated your plan: ${aiAdjustResult.summary}`
              : stats
                ? `${stats}. Tap to go over it with Coach.`
                : "Tap to inspect in Endurance Coach.";
            return sendPushToSubscriptions({
              title: `Synced: ${newestSyncedAct.title}`,
              body: bodyText,
              url: aiAdjustResult.adjusted ? "/#training" : "/#activities",
              tag: `sync-${newestSyncedAct.id}`,
            });
          })
          .catch((err) => console.warn("[push] Sync alert failed:", err.message));
      } else if (aiAdjustResult.adjusted && aiAdjustResult.summary) {
        readPushStore()
          .then((pushStore) => {
            if (!pushStore.prefs?.syncAlerts || pushStore.subscriptions.length === 0) return;
            return sendPushToSubscriptions({
              title: "Coach adjusted your plan",
              body: aiAdjustResult.summary,
              url: "/#training",
              tag: `ai-adjust-${todayIso}`,
            });
          })
          .catch((err) => console.warn("[push] AI adjust alert failed:", err.message));
      }
    }

    const baseMsg =
      failed.length === 0
        ? "Synced Garmin data and updated your workout plan."
        : `Synced ${succeeded.length}/${entries.length} Garmin endpoints and updated your workout plan.`;
    return {
      statusCode: 200,
      payload: {
        ok: true,
        message: aiAdjustResult.adjusted ? `Synced Garmin · Coach adjusted your plan.` : baseMsg,
        aiAdjusted: Boolean(aiAdjustResult.adjusted),
        aiAdjustSummary: aiAdjustResult.summary || null,
        diagnostics: { succeeded, failed },
        snapshot: finalSnapshot,
      },
    };
  } finally {
    syncState.inProgress = false;
  }
}

// Adds everything that depends on today's date or on stored history. None of it is saved.
async function withVerdict(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return snapshot;
  const todayIso = getLocalTodayIso();
  const [historyStore, archive] = await Promise.all([readHistoryStore(), readActivityArchive()]);
  const activities = archive.activities.length ? archive.activities : snapshot.activities || [];
  let verdict = null;
  try {
    verdict = buildMorningVerdict(snapshot, historyStore.days, todayIso);
  } catch (err) {
    console.warn("[verdict] Could not compute morning verdict:", err.message);
  }
  const totals = (days) => summarizeActivityWindow(activities, todayIso, days);
  return {
    ...snapshot,
    fitness: {
      ...(snapshot.fitness || {}),
      goalPredictions: estimateGoalPredictions(
        snapshot.athlete?.goals,
        snapshot.fitness?.runningVo2Max,
        activities,
        todayIso
      ),
    },
    activityTotals: { asOfDate: todayIso, days7: totals(7), days28: totals(28), days30: totals(30) },
    verdict,
  };
}

async function handleSync(res) {
  const result = await runGarminSync({ trigger: "manual" });
  if (result.payload && result.payload.snapshot) {
    result.payload.snapshot = await withVerdict(result.payload.snapshot);
  }
  return sendJson(res, result.statusCode, result.payload);
}

// Coach chat & insight endpoints (Gemini API with intent routing & fallback)
function resolveGeminiModel() {
  const raw = String(process.env.GEMINI_CHAT_MODEL || DEFAULT_GEMINI_MODEL).trim();
  return GEMINI_MODEL_RE.test(raw) ? raw : DEFAULT_GEMINI_MODEL;
}

function resolveGeminiRoutineModel() {
  const raw = String(process.env.GEMINI_ROUTINE_MODEL || DEFAULT_GEMINI_ROUTINE_MODEL).trim();
  return GEMINI_MODEL_RE.test(raw) ? raw : DEFAULT_GEMINI_ROUTINE_MODEL;
}

function resolveGeminiInsightModel() {
  const raw = String(process.env.GEMINI_INSIGHT_MODEL || DEFAULT_GEMINI_INSIGHT_MODEL).trim();
  return GEMINI_MODEL_RE.test(raw) ? raw : DEFAULT_GEMINI_INSIGHT_MODEL;
}

function resolveGeminiFallbackModel() {
  const raw = String(process.env.GEMINI_FALLBACK_MODEL ?? DEFAULT_GEMINI_FALLBACK_MODEL).trim();
  if (!raw || raw.toLowerCase() === "none" || raw.toLowerCase() === "false") return null;
  return GEMINI_MODEL_RE.test(raw) ? raw : DEFAULT_GEMINI_FALLBACK_MODEL;
}

function selectChatModel(userText, activeSkills, usageSummary) {
  const budgetMode = usageSummary?.budgetMode || "normal";
  if (budgetMode === "budget_cap") {
    return resolveGeminiInsightModel();
  }
  if (budgetMode === "budget_fallback") {
    return resolveGeminiRoutineModel();
  }
  const skillIds = Array.isArray(activeSkills?.skillIds) ? activeSkills.skillIds : [];
  const isComplex =
    skillIds.length >= 2 ||
    skillIds.some((id) => COMPLEX_CHAT_SKILLS.has(id)) ||
    String(userText || "").trim().length > 180;
  return isComplex ? resolveGeminiModel() : resolveGeminiRoutineModel();
}

async function callGeminiGenerate({
  apiKey,
  model = resolveGeminiModel(),
  fallbackModel = resolveGeminiFallbackModel(),
  feature = "chat",
  systemInstruction,
  contents,
  generationConfig = {},
  timeoutMs = 30_000,
}) {
  const attempt = async (targetModel) => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      targetModel
    )}:generateContent`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(new Error("Request timed out")), timeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig,
        }),
      });
      const data = await res.json().catch(() => ({}));
      return { res, data };
    } finally {
      clearTimeout(timeoutId);
    }
  };

  try {
    let usedModel = model;
    let { res, data } = await attempt(usedModel);
    if ((res.status === 429 || res.status === 503) && fallbackModel && fallbackModel !== usedModel) {
      console.warn(`[gemini] ${usedModel} returned HTTP ${res.status}; falling back to ${fallbackModel}`);
      usedModel = fallbackModel;
      ({ res, data } = await attempt(usedModel));
    }
    if (!res.ok) {
      const detail = data?.error?.message || `HTTP ${res.status}`;
      console.warn(`[gemini] Upstream error on ${usedModel} (${res.status}): ${detail}`);
      const err = new Error(
        res.status === 429
          ? "Coach AI rate limit reached. Wait a moment and retry."
          : "Coach AI service returned an error. Try again shortly."
      );
      err.statusCode = res.status === 429 ? 429 : 502;
      throw err;
    }
    if (data?.usageMetadata) {
      recordGeminiUsage({ model: usedModel, feature, usageMetadata: data.usageMetadata }).catch(() => {});
    }
    return (data?.candidates?.[0]?.content?.parts || [])
      .map((p) => p?.text || "")
      .join("")
      .trim();
  } catch (err) {
    if (err.statusCode) throw err;
    console.warn("[gemini] Request failed:", err.message);
    const wrapped = new Error("Could not reach Coach AI service. Try again.");
    wrapped.statusCode = 502;
    throw wrapped;
  }
}

async function serveStaticFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const content = await fs.readFile(filePath);
  const name = path.basename(filePath);
  const isSw = name === "sw.js";
  const isIconOrManifest = name === "manifest.json" || ext === ".png" || ext === ".svg" || ext === ".ico";
  const headers = {
    ...getSecurityHeaders(res._secReq),
    "Content-Type": contentType,
    "Cache-Control": isSw ? "no-store, no-cache, must-revalidate" : isIconOrManifest ? "public, max-age=3600" : "no-store",
  };
  if (isSw) {
    headers["Service-Worker-Allowed"] = "/";
  }
  res.writeHead(200, headers);
  res.end(content);
}

async function handleChatStream(req, res) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!isConfiguredValue(apiKey)) {
    return sendJson(res, 503, {
      ok: false,
      error: "Coach AI is not configured on the server.",
    });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
  }

  const userText = typeof body.message === "string" ? body.message.trim() : "";
  if (!userText) {
    return sendJson(res, 400, { ok: false, error: "Message cannot be empty." });
  }
  if (userText.length > MAX_MESSAGE_CHARS) {
    return sendJson(res, 400, { ok: false, error: "Message is too long." });
  }

  let snapshot;
  try {
    snapshot = await readSnapshot();
  } catch (err) {
    console.warn("[chat] Failed to read snapshot:", err.message);
    return sendJson(res, 500, { ok: false, error: "Could not load training snapshot." });
  }

  const store = await readChatsStore();
  const nowIso = new Date().toISOString();
  const requestedThreadId = typeof body.threadId === "string" ? body.threadId.trim().slice(0, 80) : "";
  let thread = requestedThreadId ? store.threads.find((t) => t.id === requestedThreadId) : null;
  if (!thread) {
    thread = {
      id: `chat-${crypto.randomUUID()}`,
      title: makeThreadTitle(userText),
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: [],
    };
    store.threads.unshift(thread);
  }

  const lastMsg = thread.messages[thread.messages.length - 1];
  const isRetryDuplicate =
    Boolean(body.retry) &&
    lastMsg &&
    lastMsg.role === "user" &&
    String(lastMsg.content || "").trim() === userText;
  if (!isRetryDuplicate) {
    thread.messages.push({ role: "user", content: userText, timestamp: nowIso });
    if (thread.messages.length > MAX_THREAD_MESSAGES) {
      thread.messages = thread.messages.slice(-MAX_THREAD_MESSAGES);
    }
  }
  thread.updatedAt = nowIso;
  // Keep threads sorted most-recent first (cap at 40 threads)
  store.threads.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  if (store.threads.length > 40) store.threads = store.threads.slice(0, 40);
  await writeChatsStoreAtomically(store);

  const todayLocalIso = getLocalTodayIso();
  const recentWindow = thread.messages.slice(-MAX_CHAT_HISTORY);
  const contents = recentWindow.map((m) => {
    let text = m.content.trim();
    if (m.role === "user" && m.timestamp) {
      const msgIso = getLocalIsoForDate(m.timestamp);
      if (msgIso && msgIso !== todayLocalIso) {
        text = `[Sent earlier on ${formatDateWithWeekday(msgIso, { long: true })}]: ${text}`;
      }
    }
    return {
      role: m.role === "user" ? "user" : "model",
      parts: [{ text }],
    };
  });

  res.writeHead(200, {
    ...getSecurityHeaders(res._secReq),
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const [coachMemory, historyStore, archiveStore, usageSummary] = await Promise.all([
    readCoachMemory(),
    readHistoryStore(),
    readActivityArchive(),
    getMonthlyUsageSummary(),
  ]);
  const activeSkills = routeChatSkills(userText, recentWindow);
  const routedModel = selectChatModel(userText, activeSkills, usageSummary);
  const sessionNotes = await chatSessionNotes(snapshot, {
    fetchRecent: activeSkills.skillIds.includes("performance-analysis"),
  }).catch(() => new Map());
  const systemPromptText = buildCoachSystemPrompt(snapshot, {
    sessionNotes,
    coachMemoryNotes: coachMemory.notes,
    historyDays: historyStore.days,
    archiveActivities: archiveStore.activities,
    activeSkills,
  });

  const fallbackModel = resolveGeminiFallbackModel();
  const openStream = (targetModel, signal) => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      targetModel
    )}:streamGenerateContent?alt=sse`;
    return fetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPromptText }],
        },
        contents,
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 4096,
        },
      }),
      signal,
    });
  };

  const abortCtrl = new AbortController();
  const timeoutId = setTimeout(() => abortCtrl.abort(new Error("Request timed out")), 90_000);
  const onClientClose = () => {
    if (!res.writableEnded) abortCtrl.abort(new Error("Client disconnected"));
  };
  req.on("close", onClientClose);

  try {
    let activeModel = routedModel;
    let geminiRes = await openStream(activeModel, abortCtrl.signal);
    if ((geminiRes.status === 429 || geminiRes.status === 503) && fallbackModel && fallbackModel !== activeModel) {
      console.warn(`[chat] ${activeModel} returned HTTP ${geminiRes.status}; falling back to ${fallbackModel}`);
      await geminiRes.body?.cancel?.().catch(() => {});
      activeModel = fallbackModel;
      geminiRes = await openStream(activeModel, abortCtrl.signal);
    }

    sendSse(res, "meta", { threadId: thread.id, title: thread.title, model: activeModel, skills: activeSkills.skillIds });

    if (!geminiRes.ok || !geminiRes.body) {
      const errData = await geminiRes.json().catch(() => ({}));
      console.warn(`[chat] Gemini stream error on ${activeModel} (${geminiRes.status}):`, errData?.error?.message || "Unknown");
      if (!res.writableEnded) {
        sendSse(res, "error", {
          error:
            geminiRes.status === 429
              ? "Coach AI rate limit reached. Wait a moment and retry."
              : "Coach AI service returned an error. Try again.",
        });
        res.end();
      }
      return;
    }

    const reader = geminiRes.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let fullReply = "";
    let finishReason = null;
    let streamUsageMetadata = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr || jsonStr === "[DONE]") continue;
        try {
          const chunk = JSON.parse(jsonStr);
          if (chunk?.usageMetadata) streamUsageMetadata = chunk.usageMetadata;
          const candidate = chunk?.candidates?.[0];
          if (candidate?.finishReason) finishReason = candidate.finishReason;
          const parts = candidate?.content?.parts;
          if (Array.isArray(parts)) {
            const deltaText = parts.map((p) => p.text || "").join("");
            if (deltaText) {
              fullReply += deltaText;
              if (!res.writableEnded) sendSse(res, "delta", { text: deltaText });
            }
          }
        } catch {
          // Ignore partial/keepalive frames
        }
      }
    }

    if (streamUsageMetadata) {
      recordGeminiUsage({ model: activeModel, feature: "chat", usageMetadata: streamUsageMetadata }).catch(() => {});
    }

    const truncated = finishReason === "MAX_TOKENS";
    if (truncated) {
      console.warn(`[chat] ${activeModel} response hit MAX_TOKENS (${fullReply.length} chars)`);
    }

    fullReply = fullReply.trim();
    if (!fullReply) {
      if (!res.writableEnded) {
        sendSse(res, "error", { error: "Coach returned an empty response. Try again." });
        res.end();
      }
      return;
    }

    const doneIso = new Date().toISOString();
    thread.messages.push({ role: "assistant", content: fullReply, timestamp: doneIso });
    if (thread.messages.length > MAX_THREAD_MESSAGES) {
      thread.messages = thread.messages.slice(-MAX_THREAD_MESSAGES);
    }
    thread.updatedAt = doneIso;
    await writeChatsStoreAtomically(store);

    let appliedSnapshot = null;
    let undoState = null;
    let planSkippedReason = null;
    if (body.autoApply !== false) {
      const proposal = extractPlanProposalServer(fullReply);
      if (proposal) {
        try {
          const currentSnap = await readSnapshot();
          const proseOnly = fullReply.replace(/```plan-update\s*[\s\S]*?```/i, "").trim();
          const guard = validatePlanProposal(proposal, {
            proseText: proseOnly,
            snapshot: currentSnap,
            todayIso: todayLocalIso,
            mode: "chat-auto",
          });
          if (!guard.ok) {
            planSkippedReason = guard.message;
            console.warn(`[coach-guardrail] Skipped chat auto-apply (${guard.reason}): ${guard.message}`);
          } else {
            const prevWorkouts = Array.isArray(currentSnap.workouts)
              ? currentSnap.workouts.map((w) => ({ ...w }))
              : [];
            const prevPlanMeta = currentSnap.planMeta ? { ...currentSnap.planMeta } : null;
            const nextSnap = applyPlanUpdateToSnapshot(currentSnap, { ...proposal, source: "coach-chat" });
            if (nextSnap) {
              await writeSnapshotAtomically(nextSnap);
              appliedSnapshot = await withVerdict(nextSnap);
              undoState = { workouts: prevWorkouts, planMeta: prevPlanMeta };
            }
          }
        } catch (err) {
          console.warn("[chat] Auto-apply plan update failed:", err.message);
        }
      }
    }

    if (!res.writableEnded) {
      sendSse(res, "done", { thread, appliedSnapshot, undoState, truncated, planSkippedReason });
      res.end();
    }
  } catch (err) {
    console.warn("[chat] Stream request failed:", err.message);
    if (!res.writableEnded && !res.destroyed) {
      sendSse(res, "error", { error: "Could not reach Coach AI service. Try again." });
      res.end();
    }
  } finally {
    clearTimeout(timeoutId);
    req.off("close", onClientClose);
  }
}

function extractPlanProposalServer(rawText) {
  const match = String(rawText || "").match(/```plan-update\s*([\s\S]*?)```/i);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1].trim());
    if (parsed && Array.isArray(parsed.workouts) && parsed.workouts.length > 0) {
      return parsed;
    }
  } catch {
    // Ignore malformed blocks
  }
  return null;
}

async function readAiAdjustState() {
  const envEnabled = String(process.env.AI_AUTO_ADJUST_ON_SYNC ?? "true").toLowerCase() !== "false";
  const envCap = Number(process.env.AI_AUTO_ADJUST_MAX_PER_DAY ?? DEFAULT_AI_ADJUST_MAX_PER_DAY);
  const defaultCap = Number.isFinite(envCap) && envCap >= 1 ? Math.min(5, Math.round(envCap)) : DEFAULT_AI_ADJUST_MAX_PER_DAY;
  const fallback = {
    enabled: envEnabled,
    maxPerDay: defaultCap,
    dailyCounts: {},
    lastFingerprint: null,
    lastActivityId: null,
    lastMorningDate: null,
    lastRunAt: null,
    lastTrigger: null,
    lastOutcome: null,
    lastSummary: null,
  };
  try {
    const raw = await fs.readFile(AI_ADJUST_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return {
      ...fallback,
      ...parsed,
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : fallback.enabled,
      maxPerDay:
        Number.isFinite(Number(parsed.maxPerDay)) && Number(parsed.maxPerDay) >= 1
          ? Math.min(5, Math.round(Number(parsed.maxPerDay)))
          : fallback.maxPerDay,
      dailyCounts: parsed.dailyCounts && typeof parsed.dailyCounts === "object" ? parsed.dailyCounts : {},
    };
  } catch {
    return fallback;
  }
}

async function writeAiAdjustStateAtomically(aiState) {
  const prunedCounts = {};
  const keys = Object.keys(aiState.dailyCounts || {}).sort().slice(-7);
  for (const k of keys) prunedCounts[k] = aiState.dailyCounts[k];
  const payload = { ...aiState, dailyCounts: prunedCounts };
  await writeJsonAtomic(AI_ADJUST_PATH, payload);
}

function buildSyncFingerprint(snap) {
  const rec = snap?.recovery || {};
  const ts = snap?.trainingStatus || {};
  const latestAct = Array.isArray(snap?.activities) ? snap.activities[0] : null;
  const sleepRounded = Number.isFinite(Number(rec.sleepHours)) ? Number(rec.sleepHours).toFixed(1) : "";
  return [
    latestAct?.id || "",
    rec.date || "",
    sleepRounded,
    rec.hrvWeeklyAvgMs ?? rec.hrvMs ?? "",
    rec.hrvStatus || "",
    rec.bodyBattery?.wake ?? "",
    ts.acwr ?? "",
  ].join("|");
}

function detectAiAdjustTrigger(prevSnap, nextSnap, aiState, todayIso) {
  if (!aiState.enabled) return { shouldRun: false, reason: "disabled" };
  if (!isConfiguredValue(process.env.GEMINI_API_KEY)) return { shouldRun: false, reason: "no_gemini_key" };

  const usedToday = Number(aiState.dailyCounts?.[todayIso] || 0);
  if (usedToday >= aiState.maxPerDay) {
    return { shouldRun: false, reason: "daily_cap_reached" };
  }

  const fingerprint = buildSyncFingerprint(nextSnap);
  if (fingerprint && fingerprint === aiState.lastFingerprint) {
    return { shouldRun: false, reason: "no_data_change" };
  }

  const prevIds = new Set((prevSnap?.activities || []).map((a) => String(a.id)));
  const newestAct = (nextSnap?.activities || []).find(
    (a) => a.id && !prevIds.has(String(a.id)) && String(a.id) !== String(aiState.lastActivityId || "")
  );
  if (newestAct) {
    return {
      shouldRun: true,
      trigger: "new_activity",
      fingerprint,
      activity: newestAct,
      detail: `New Garmin activity synced: ${newestAct.title} (${newestAct.sport}, ${newestAct.distanceKm > 0 ? `${Number(newestAct.distanceKm).toFixed(2)} km` : "no distance"}, ${newestAct.duration || "—"}, avg HR ${newestAct.avgHrBpm ?? "—"} bpm, load ${newestAct.trainingLoad ?? "—"}).`,
    };
  }

  const prevRec = prevSnap?.recovery || {};
  const nextRec = nextSnap?.recovery || {};
  const newRecoveryDate = Boolean(nextRec.date && nextRec.date !== prevRec.date);
  const today = currentWellness(nextRec, todayIso);
  const sleepNum = today.sleepHours;
  const wakeBb = today.bodyBatteryWake;
  const hrvDropped = isLowHrvStatus(today.hrvStatus) && !isLowHrvStatus(prevRec.hrvStatus);
  const poorSleep = newRecoveryDate && sleepNum != null && sleepNum < RULES.sleep.veryShortHours;
  const lowWakeBb = newRecoveryDate && wakeBb != null && wakeBb < RULES.bodyBattery.lowWake;

  if (hrvDropped || poorSleep || lowWakeBb) {
    const flags = [
      hrvDropped ? `HRV status is ${nextRec.hrvStatus}` : null,
      poorSleep ? `sleep was ${sleepNum.toFixed(1)}h` : null,
      lowWakeBb ? `wake Body Battery was ${wakeBb}` : null,
    ].filter(Boolean);
    return {
      shouldRun: true,
      trigger: "recovery_red_flag",
      fingerprint,
      detail: `Recovery red flag detected on ${nextRec.date || todayIso}: ${flags.join(", ")}.`,
    };
  }

  const hasFreshMorningRecovery =
    aiState.lastMorningDate !== todayIso &&
    (sleepNum != null || today.hrvMs != null || today.hrvWeeklyAvgMs != null);

  if (hasFreshMorningRecovery) {
    // Local green-light pre-filter: skip morning LLM call when HRV, sleep, and ACWR are all green
    const acwrNum = num(nextSnap?.trainingStatus?.acwr);
    const hrvBalanced = String(today.hrvStatus || "").toUpperCase() === "BALANCED";
    const sleepGood = sleepNum != null && sleepNum >= RULES.sleep.goodHours;
    const acwrNormal = acwrNum == null || (acwrNum >= RULES.load.low && acwrNum <= RULES.load.autoGreenMax);
    if (hrvBalanced && sleepGood && acwrNormal) {
      return { shouldRun: false, reason: "green_recovery_no_change" };
    }
    return {
      shouldRun: true,
      trigger: "morning_recovery",
      fingerprint,
      detail: `First morning recovery sync for ${todayIso}: sleep ${sleepNum != null ? `${sleepNum.toFixed(1)}h` : "—"}, HRV last night ${today.hrvMs ?? "—"} ms, 7-day average ${today.hrvWeeklyAvgMs ?? "—"} ms (${today.hrvStatus || "—"}), Body Battery wake ${wakeBb ?? "—"}.`,
    };
  }

  return { shouldRun: false, reason: "no_trigger" };
}

async function maybeRunAiAutoAdjustOnSync(prevSnap, adaptedSnap, todayIso) {
  const [aiState, usageSummary] = await Promise.all([readAiAdjustState(), getMonthlyUsageSummary()]);
  if (usageSummary.budgetMode === "budget_cap") {
    return { ran: false, adjusted: false, reason: "budget_cap" };
  }
  if (resolveProfile(adaptedSnap.athlete, todayIso).mode === "track") {
    return { ran: false, adjusted: false, reason: "tracking_only" };
  }
  const check = detectAiAdjustTrigger(prevSnap, adaptedSnap, aiState, todayIso);
  if (!check.shouldRun) {
    return { ran: false, adjusted: false, reason: check.reason };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const model = resolveGeminiRoutineModel();
  const [memory, historyStore, archiveStore] = await Promise.all([
    readCoachMemory(),
    readHistoryStore(),
    readActivityArchive(),
  ]);
  const activeSkills = routeSyncSkills(check.trigger);
  const systemInstruction = buildCoachSystemPrompt(adaptedSnap, {
    coachMemoryNotes: memory.notes,
    historyDays: historyStore.days,
    archiveActivities: archiveStore.activities,
    activeSkills,
  });
  const prompt = buildAutoAdjustUserPrompt(check);

  const replyText = await callGeminiGenerate({
    apiKey,
    model,
    feature: "auto-adjust",
    systemInstruction,
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.25, maxOutputTokens: 2048 },
    timeoutMs: 30_000,
  });

  // Record quota usage + fingerprint immediately so we never re-call on identical data
  aiState.dailyCounts = aiState.dailyCounts || {};
  aiState.dailyCounts[todayIso] = Number(aiState.dailyCounts[todayIso] || 0) + 1;
  aiState.lastFingerprint = check.fingerprint;
  if (check.activity?.id) aiState.lastActivityId = String(check.activity.id);
  if (check.trigger === "morning_recovery" || check.trigger === "recovery_red_flag") {
    aiState.lastMorningDate = todayIso;
  }
  aiState.lastRunAt = new Date().toISOString();
  aiState.lastTrigger = check.trigger;

  const proposal = extractPlanProposalServer(replyText);
  if (!proposal || /^NO_CHANGE\b/i.test(replyText)) {
    aiState.lastOutcome = "kept";
    aiState.lastSummary = replyText.replace(/^NO_CHANGE:?\s*/i, "").slice(0, 220) || "Current plan still fits today's Garmin data.";
    await writeAiAdjustStateAtomically(aiState);
    return { ran: true, adjusted: false, trigger: check.trigger, summary: aiState.lastSummary };
  }

  const proseOnly = replyText.replace(/```plan-update\s*[\s\S]*?```/i, "").trim();
  const guard = validatePlanProposal(proposal, {
    proseText: proseOnly,
    snapshot: adaptedSnap,
    todayIso,
    mode: "sync-auto",
  });
  if (!guard.ok) {
    console.warn(`[coach-guardrail] Blocked sync auto-adjust (${guard.reason}): ${guard.message}`);
    aiState.lastOutcome = "kept";
    aiState.lastSummary = `Kept current plan (${guard.message})`;
    await writeAiAdjustStateAtomically(aiState);
    return { ran: true, adjusted: false, trigger: check.trigger, summary: aiState.lastSummary };
  }

  const updated = applyPlanUpdateToSnapshot(adaptedSnap, { ...proposal, source: "coach-auto" });
  if (!updated) {
    aiState.lastOutcome = "kept";
    aiState.lastSummary = "No valid workout changes returned.";
    await writeAiAdjustStateAtomically(aiState);
    return { ran: true, adjusted: false, trigger: check.trigger };
  }

  await writeSnapshotAtomically(updated);
  aiState.lastOutcome = "adjusted";
  aiState.lastSummary = updated.planMeta?.summary || proposal.summary || "Coach adjusted your upcoming workouts.";
  await writeAiAdjustStateAtomically(aiState);
  return {
    ran: true,
    adjusted: true,
    trigger: check.trigger,
    summary: aiState.lastSummary,
    snapshot: updated,
  };
}

// The parsed .fit file for one activity: from the cache, else fetched from Garmin and cached.
// A copy from an older parser is still returned if a fresh one cannot be had.
async function loadActivityFile(actId, { fetchMissing = true } = {}) {
  if (!/^\d{4,20}$/.test(String(actId))) return null;
  const cacheFile = path.join(SPLITS_CACHE_DIR, `${actId}.json`);
  let older = null;
  try {
    const data = JSON.parse(await fs.readFile(cacheFile, "utf8"));
    if (data.version === SPLITS_VERSION) return { data, cached: true };
    older = { data, cached: true };
  } catch {
    // Not cached yet
  }

  const apiKey = process.env.GARMIN_READ_ONLY_API_KEY;
  if (!fetchMissing || !isConfiguredValue(apiKey)) return older;
  try {
    const rawBaseUrl = isConfiguredValue(process.env.GARMIN_API_BASE_URL)
      ? process.env.GARMIN_API_BASE_URL.trim()
      : DEFAULT_GARMIN_BASE_URL;
    const baseUrlCheck = validateGarminBaseUrl(rawBaseUrl, DEFAULT_GARMIN_BASE_URL);
    if (!baseUrlCheck.ok) return older || "bad-base-url";
    const baseUrl = baseUrlCheck.baseUrl;
    const bearerToken = await exchangeGarminPersonalToken(baseUrl, apiKey.trim());
    const zipRes = await fetch(`${baseUrl.replace(/\/+$/, "")}/download-service/files/activity/${actId}`, {
      method: "GET",
      redirect: "error",
      headers: { Authorization: `Bearer ${bearerToken}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!zipRes.ok) {
      console.warn(`[splits] Garmin returned ${zipRes.status} for activity ${actId}`);
      return older;
    }
    const parsed = parseGarminActivityZip(Buffer.from(await zipRes.arrayBuffer()));
    if (parsed.laps.length > 0 || parsed.series.length > 0) {
      try {
        await fs.mkdir(SPLITS_CACHE_DIR, { recursive: true });
        await writeJsonAtomic(cacheFile, parsed);
      } catch (cacheErr) {
        console.warn(`[splits] Cache write skipped for ${actId}:`, cacheErr.message);
      }
    }
    return { data: parsed, cached: false };
  } catch (err) {
    console.warn(`[splits] Failed to fetch/parse FIT for activity ${actId}:`, err.message);
    return older;
  }
}

async function activityMetrics(actId, options) {
  const found = await loadActivityFile(actId, options);
  return found && found !== "bad-base-url" ? sessionMetrics(found.data) : null;
}

// What the coach is told about one session's file, with earlier similar sessions beside it.
// Only files already on this server are read for the comparison.
async function sessionDetailFor(act, snapshot) {
  const detail = describeSession(await activityMetrics(act.id));
  if (!detail) return "";
  const archive = await readActivityArchive();
  const byId = new Map(
    [...(archive.activities || []), ...(snapshot.activities || [])].map((a) => [String(a.id), a])
  );
  const earlier = [];
  for (const other of comparableSessions(act, [...byId.values()], 12)) {
    const summary = summariseSession(await activityMetrics(other.id, { fetchMissing: false }));
    if (!summary) continue;
    earlier.push(
      `- ${other.date}: ${other.duration || "—"}, ${other.avgPowerW ? `${other.avgPowerW}W` : other.avgPacePerKm || "—"} at ${other.avgHrBpm ?? "—"} bpm, ${summary}`
    );
    if (earlier.length === 4) break;
  }
  return earlier.length ? `${detail}\nEarlier similar sessions:\n${earlier.join("\n")}` : detail;
}

// Session lines for the chat: the latest few activities, fetching their files when the
// question is about performance
async function chatSessionNotes(snapshot, { fetchRecent = false } = {}) {
  const notes = new Map();
  const recent = (snapshot.activities || []).slice(0, 8);
  await Promise.all(
    recent.map(async (act, i) => {
      const metrics = await activityMetrics(act.id, { fetchMissing: fetchRecent && i < 3 });
      // The newest gets the full picture, the rest one line
      const text = i === 0 ? describeSession(metrics).replace(/\n/g, " | ") : summariseSession(metrics);
      if (text) notes.set(String(act.id), text);
    })
  );
  return notes;
}

async function readActivityInsightsStore() {
  try {
    const raw = await fs.readFile(ACTIVITY_INSIGHTS_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.insights === "object" && parsed.insights !== null
      ? { insights: parsed.insights }
      : { insights: {} };
  } catch {
    return { insights: {} };
  }
}

async function writeActivityInsightsStoreAtomically(store) {
  const entries = Object.entries(store.insights || {})
    .sort((a, b) => String(b[1]?.generatedAt || "").localeCompare(String(a[1]?.generatedAt || "")))
    .slice(0, 200);
  const pruned = { insights: Object.fromEntries(entries) };
  await writeJsonAtomic(ACTIVITY_INSIGHTS_PATH, pruned);
}

async function getOrCreateActivityInsight(act, snapshot, { force = false } = {}) {
  const actId = String(act.id);
  const store = await readActivityInsightsStore();
  if (!force && store.insights[actId]) {
    return { insight: store.insights[actId], cached: true };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!isConfiguredValue(apiKey)) {
    const err = new Error("Coach AI is not configured on the server.");
    err.statusCode = 503;
    throw err;
  }

  const model = resolveGeminiInsightModel();
  const memory = await readCoachMemory();
  const sessionDetail = await sessionDetailFor(act, snapshot).catch(() => "");
  const { systemInstruction, userPrompt } = buildActivityInsightPrompts(act, snapshot, memory.notes, sessionDetail);

  const rawText = await callGeminiGenerate({
    apiKey,
    model,
    fallbackModel: resolveGeminiFallbackModel(),
    feature: "activity-insight",
    systemInstruction,
    contents: [{ role: "user", parts: [{ text: userPrompt }] }],
    generationConfig: {
      temperature: 0.55,
      maxOutputTokens: 280,
      responseMimeType: "application/json",
    },
    timeoutMs: 25_000,
  });

  let parsed;
  try {
    const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
    parsed = stripDangerousKeys(JSON.parse(cleaned));
  } catch {
    throw Object.assign(new Error("Could not parse insight response."), { statusCode: 502 });
  }

  const tone = ["success", "info", "warning"].includes(parsed.tone) ? parsed.tone : "info";
  const insight = {
    headline: String(parsed.headline || "Session analyzed").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 110),
    summary: String(parsed.summary || "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 420),
    highlights: Array.isArray(parsed.highlights)
      ? parsed.highlights
          .map((h) => String(h || "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 180))
          .filter(Boolean)
          .slice(0, 3)
      : [],
    nextStep: String(parsed.nextStep || "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 220),
    tone,
    generatedAt: new Date().toISOString(),
  };

  store.insights[actId] = insight;
  await writeActivityInsightsStoreAtomically(store);
  return { insight, cached: false };
}

function cleanTextField(val, maxLen) {
  return String(val ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function isReasonableWorkoutDate(dateStr, todayIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const parsedMs = Date.parse(`${dateStr}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  if (!Number.isFinite(parsedMs) || !Number.isFinite(todayMs)) return false;
  // Must round-trip validly (rejects e.g. 2026-02-31) and stay within +-400 days
  if (new Date(parsedMs).toISOString().slice(0, 10) !== dateStr) return false;
  return Math.abs(parsedMs - todayMs) <= 400 * 86_400_000;
}

function sanitizePlanMetaPatch(raw) {
  if (!raw || typeof raw !== "object") return {};
  const out = {};
  if (typeof raw.phase === "string" && raw.phase.trim()) {
    out.phase = cleanTextField(raw.phase, 48);
  }
  if (typeof raw.summary === "string" && raw.summary.trim()) {
    out.summary = cleanTextField(raw.summary, 240);
  }
  return out;
}

const WORKOUT_SPORTS = ["running", "cycling", "swimming", "strength", "walking", "recovery"];

// The optional fields from the workout form. Anything empty or out of range is left out.
function workoutDetails(input) {
  const within = (value, max) => {
    const n = num(value);
    return n != null && n > 0 && n <= max ? Number(n.toFixed(2)) : null;
  };
  const distanceKm = within(input?.distanceKm, 500);
  const durationMin = within(input?.durationMin, 1440);
  const zone = [1, 2, 3, 4, 5].includes(num(input?.zone)) ? num(input.zone) : null;
  const notes = cleanTextField(input?.notes, 200);
  return {
    ...(distanceKm ? { distanceKm } : {}),
    ...(durationMin ? { durationMin } : {}),
    ...(zone ? { zone } : {}),
    ...(notes ? { notes } : {}),
  };
}

// The one-line summary shown under a workout, built from those fields.
function describeWorkout(details, sport, hrZones) {
  const zoneText =
    details.zone && (sport === "running" || sport === "cycling")
      ? formatZoneBpm(hrZones, sport, details.zone)
      : details.zone
        ? `Z${details.zone}`
        : null;
  return [
    details.distanceKm ? `${details.distanceKm} km` : null,
    details.durationMin ? `${details.durationMin} min` : null,
    zoneText,
    details.notes || null,
  ]
    .filter(Boolean)
    .join(" \u00b7 ");
}

function applyPlanUpdateToSnapshot(snapshot, body) {
  const incoming = Array.isArray(body?.workouts) ? body.workouts.slice(0, MAX_WORKOUTS_PER_UPDATE) : [];
  if (incoming.length === 0) return null;

  const todayIso = getLocalTodayIso();
  const mode = body.mode === "replace" ? "replace" : "merge";
  const summary =
    typeof body.summary === "string" && body.summary.trim()
      ? cleanTextField(body.summary, 240)
      : "Updated from Coach recommendation.";

  const fromCoach = body.source === "coach-chat" || body.source === "coach-auto";

  const normalizedIncoming = incoming
    .filter((w) => w && typeof w.title === "string" && cleanTextField(w.title, 140))
    .map((w, idx) => {
      const candidateDate = String(w.date || "").trim();
      const dateStr = isReasonableWorkoutDate(candidateDate, todayIso) ? candidateDate : todayIso;
      const rawSport = String(w.sport || "running").toLowerCase();
      const sport = WORKOUT_SPORTS.includes(rawSport)
        ? rawSport
        : rawSport.includes("cycl") || rawSport.includes("bik")
          ? "cycling"
          : rawSport.includes("rec") || rawSport.includes("rest")
            ? "recovery"
            : "running";
      return {
        id: w.id ? cleanTextField(w.id, 64) : `wk-coach-${dateStr}-${idx}`,
        date: dateStr,
        day: weekdayShort(dateStr),
        sport,
        title: cleanTextField(w.title, 140),
        target: typeof w.target === "string" ? cleanTextField(w.target, 240) : "",
        why: typeof w.why === "string" ? cleanTextField(w.why, 320) : "Recommended by Coach.",
        completed: Boolean(w.completed),
        ...workoutDetails(w),
        // Coach proposals cannot claim a workout as the athlete's own
        ...(w.custom === true && (body.restoreExact || !fromCoach) ? { custom: true } : {}),
        ...(w.loggedActivityId ? { loggedActivityId: cleanTextField(w.loggedActivityId, 64) } : {}),
      };
    });

  if (normalizedIncoming.length === 0) return null;

  const existing = Array.isArray(snapshot.workouts) ? snapshot.workouts : [];
  let nextWorkouts;
  if (body.restoreExact) {
    nextWorkouts = normalizedIncoming;
  } else if (mode === "replace") {
    const incomingDates = new Set(normalizedIncoming.map((w) => w.date));
    const keptCompleted = existing.filter(
      (w) => (w.completed || (fromCoach && w.custom)) && !incomingDates.has(w.date)
    );
    nextWorkouts = [...keptCompleted, ...normalizedIncoming];
  } else {
    const removeSet = new Set(
      Array.isArray(body.removeDates)
        ? body.removeDates.filter((d) => isReasonableWorkoutDate(String(d || ""), todayIso))
        : []
    );
    const incomingByDate = new Map(normalizedIncoming.map((w) => [w.date, w]));
    const untouched = existing.filter(
      (w) => !incomingByDate.has(w.date) && !(removeSet.has(w.date) && !w.completed)
    );
    nextWorkouts = [...untouched, ...incomingByDate.values()];
  }

  // Nobody reviews a background adjustment first, so it never replaces the athlete's own workouts
  if (body.source === "coach-auto") {
    const own = existing.filter((w) => w.custom);
    const ownDates = new Set(own.map((w) => w.date));
    nextWorkouts = [...nextWorkouts.filter((w) => !ownDates.has(w.date)), ...own];
  }

  nextWorkouts.sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));

  const nextSource =
    body.source === "coach-chat" || body.source === "coach-auto" || body.source === "garmin-auto"
      ? body.source
      : snapshot.planMeta?.source || "garmin-auto";

  const previousPlan =
    !body.restoreExact &&
    (body.source === "coach-chat" || body.source === "coach-auto") &&
    Array.isArray(snapshot.workouts) &&
    snapshot.workouts.length > 0
      ? {
          workouts: snapshot.workouts.map((w) => ({ ...w })),
          planMeta: snapshot.planMeta ? { ...snapshot.planMeta } : null,
          savedAt: new Date().toISOString(),
        }
      : snapshot.previousPlan || null;

  return {
    ...snapshot,
    updatedAt: new Date().toISOString(),
    planMeta: {
      ...(body.restoreExact ? sanitizePlanMetaPatch(body.planMeta) : {}),
      adaptedAt: new Date().toISOString(),
      source: nextSource,
      summary,
    },
    workouts: nextWorkouts,
    ...(previousPlan ? { previousPlan } : {}),
  };
}

const byDate = (a, b) => String(a.date || "").localeCompare(String(b.date || ""));

// A suggestion still waiting to be done, which a hand-made workout on the same day replaces.
const isOpenSuggestion = (w) => !w.custom && !w.completed && !w.loggedActivityId;

// Adds a workout, or changes the one with the same id. The result belongs to the athlete.
function saveCustomWorkout(snapshot, input, todayIso = getLocalTodayIso()) {
  const title = cleanTextField(input?.title, 140);
  const date = String(input?.date || "");
  if (!title || !isReasonableWorkoutDate(date, todayIso)) return null;
  const existing = Array.isArray(snapshot.workouts) ? snapshot.workouts : [];
  const id = input.id ? String(input.id) : null;
  const old = id ? existing.find((w) => w.id === id) : null;
  if (id && !old) return null;
  // Logged entries mirror a Garmin activity and are rebuilt from it
  if (old && old.loggedActivityId && !old.custom) return null;

  const sport = WORKOUT_SPORTS.includes(input.sport) ? input.sport : "running";
  const details = workoutDetails(input);
  // Fields emptied in the form must not linger from the previous version
  const { distanceKm, durationMin, zone, notes, ...base } = old || { completed: false };
  const workout = {
    ...base,
    ...details,
    id: old?.custom ? old.id : `wk-custom-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`,
    date,
    day: weekdayShort(date),
    sport,
    title,
    target: cleanTextField(describeWorkout(details, sport, snapshot.hrZones) || input.target, 240),
    why: old?.custom ? old.why : old ? "Edited by you." : "Custom planned session.",
    custom: true,
  };

  const dismissed = new Set(snapshot.dismissedWorkoutDates || []);
  // Moving a suggestion away must not make it reappear on its old day
  if (old && !old.custom && old.date !== date && old.date >= todayIso) dismissed.add(old.date);
  dismissed.delete(date);

  const others = existing.filter((w) => w !== old && !(w.date === date && isOpenSuggestion(w)));
  return {
    ...snapshot,
    updatedAt: new Date().toISOString(),
    dismissedWorkoutDates: [...dismissed],
    workouts: [...others, workout].sort(byDate),
  };
}

function deleteWorkout(snapshot, id, todayIso = getLocalTodayIso()) {
  const existing = Array.isArray(snapshot.workouts) ? snapshot.workouts : [];
  const old = existing.find((w) => w.id === id);
  if (!old || (old.loggedActivityId && !old.custom)) return null;
  const dismissed = new Set(snapshot.dismissedWorkoutDates || []);
  if (old.date >= todayIso) dismissed.add(old.date);
  return {
    ...snapshot,
    updatedAt: new Date().toISOString(),
    dismissedWorkoutDates: [...dismissed],
    workouts: existing.filter((w) => w !== old),
  };
}

// The suggested sessions make way for what the athlete has just changed
async function replanAround(snapshot) {
  const history = await readHistoryStore();
  return adaptWorkoutsToGarminStats(snapshot, getLocalTodayIso(), { historyDays: history.days });
}

async function handleWorkoutItem(req, res, parsedUrl) {
  try {
    const body = req.method === "PUT" ? await readJsonBody(req) : null;
    const snapshot = await readSnapshot();
    const changed =
      req.method === "PUT"
        ? saveCustomWorkout(snapshot, body?.workout)
        : deleteWorkout(snapshot, parsedUrl.searchParams.get("id"));
    if (!changed) return sendJson(res, 400, { ok: false, error: "That workout could not be changed." });
    const updated = await replanAround(changed);
    await writeSnapshotAtomically(updated);
    auditLog(req.method === "PUT" ? "workout_saved" : "workout_deleted", req);
    return sendJson(res, 200, { ok: true, snapshot: await withVerdict(updated) });
  } catch (err) {
    console.warn("[workouts] Change failed:", err.message);
    return sendJson(res, err.statusCode || 500, { ok: false, error: "Could not change the workout." });
  }
}

async function handleUpdateWorkouts(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
  }

  if (!Array.isArray(body.workouts) || body.workouts.length === 0) {
    return sendJson(res, 400, { ok: false, error: "Provide at least one workout to update." });
  }

  try {
    const snapshot = await readSnapshot();
    const updatedSnapshot = applyPlanUpdateToSnapshot(snapshot, body);
    if (!updatedSnapshot) {
      return sendJson(res, 400, { ok: false, error: "No valid workouts found in payload." });
    }
    await writeSnapshotAtomically(updatedSnapshot);
    auditLog("workouts_updated", req, { count: updatedSnapshot.workouts.length, source: updatedSnapshot.planMeta?.source });
    return sendJson(res, 200, { ok: true, snapshot: await withVerdict(updatedSnapshot) });
  } catch (err) {
    console.warn("[workouts] Update failed:", err.message);
    return sendJson(res, 500, { ok: false, error: "Failed to update workouts." });
  }
}

const JSON_REQUIRED_EXACT = new Set([
  "PUT /api/memory",
  "PUT /api/watch-status",
  "PUT /api/profile",
  "PUT /api/workouts",
  "PUT /api/workouts/item",
  "PUT /api/ai-adjust/prefs",
  "POST /api/chat/stream",
  "POST /api/push/subscribe",
  "PUT /api/push/prefs",
  "DELETE /api/push/subscribe",
  "POST /api/push/test",
]);

function requiresJsonBody(method, pathname) {
  if (JSON_REQUIRED_EXACT.has(`${method} ${pathname}`)) return true;
  if (method === "POST" && /^\/api\/activities\/[^/]+\/insight$/.test(pathname)) return true;
  return false;
}

async function handleRequest(req, res) {
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || "/", "http://localhost");
  } catch {
    return sendJson(res, 400, { ok: false, error: "Malformed request URL." });
  }
  const pathname = parsedUrl.pathname;

  // Liveness endpoint for Docker healthchecks
  if (req.method === "GET" && pathname === "/healthz") {
    return sendJson(res, 200, { ok: true });
  }

  // Auth and CSRF checks for API routes
  if (pathname.startsWith("/api/")) {
    const auth = await authenticateRequest(req);
    if (!auth.ok) {
      auditLog("auth_rejected", req, { status: auth.statusCode, reason: auth.reason });
      return sendJson(res, auth.statusCode, { ok: false, error: auth.error });
    }

    const csrf = validateCsrfAndContentType(req, {
      requireJsonContentType: requiresJsonBody(req.method, pathname),
    });
    if (!csrf.ok) {
      auditLog("csrf_or_ctype_rejected", req, { status: csrf.statusCode, reason: csrf.reason });
      return sendJson(res, csrf.statusCode, { ok: false, error: csrf.error });
    }
  }

  if (req.method === "GET" && pathname === "/api/health") {
    const intervalMin = Number(process.env.GARMIN_SYNC_INTERVAL_MINUTES ?? 60);
    const usage = await getMonthlyUsageSummary();
    // The in-memory time is lost on restart, so fall back to the saved snapshot
    const savedSyncedAt = syncState.lastSyncAt || (await readSnapshot().catch(() => null))?.syncedAt || null;
    return sendJson(res, 200, {
      ok: true,
      accountKey: computeAccountKey(req),
      geminiConfigured: isConfiguredValue(process.env.GEMINI_API_KEY),
      garminConfigured: isConfiguredValue(process.env.GARMIN_READ_ONLY_API_KEY),
      autoSyncMinutes: Number.isFinite(intervalMin) && intervalMin > 0 ? intervalMin : 0,
      lastSyncAt: savedSyncedAt,
      chatModel: resolveGeminiModel(),
      routineModel: resolveGeminiRoutineModel(),
      insightModel: resolveGeminiInsightModel(),
      usage: {
        month: usage.month,
        calls: usage.calls,
        totalUsd: usage.totalUsd,
        totalCad: usage.totalCad,
        budgetUsd: usage.budgetUsd,
        pctUsed: usage.pctUsed,
        budgetMode: usage.budgetMode,
      },
    });
  }

  if (req.method === "GET" && pathname === "/api/snapshot") {
    try {
      const snapshot = await readSnapshot();
      const enriched = await withVerdict(snapshot);
      return sendJson(res, 200, enriched, { "X-Account-Key": computeAccountKey(req) });
    } catch (err) {
      console.warn("[snapshot] Failed to read snapshot:", err.message);
      return sendJson(res, 500, { ok: false, error: "Could not read training snapshot." });
    }
  }

  if (req.method === "GET" && pathname === "/api/load-history") {
    const archive = await readActivityArchive();
    let acts = archive.activities;
    if (acts.length === 0) {
      const snap = await readSnapshot();
      acts = Array.isArray(snap.activities) ? snap.activities : [];
    }
    const { series, coverage } = buildLoadSeries(acts, getLocalTodayIso(), 180);
    return sendJson(res, 200, { ok: true, provider: "calculated_7d_28d", series, coverage });
  }

  if (req.method === "GET" && pathname === "/api/history") {
    const [store, archive] = await Promise.all([readHistoryStore(), readActivityArchive()]);
    return sendJson(res, 200, {
      ok: true,
      days: store.days,
      baselines: computeBaselines(store.days, {
        ctlDelta14d: ctlChange14d(archive.activities, getLocalTodayIso()),
      }),
    });
  }

  if (req.method === "GET" && pathname === "/api/memory") {
    const mem = await readCoachMemory();
    return sendJson(res, 200, { ok: true, ...mem });
  }

  if (req.method === "PUT" && pathname === "/api/memory") {
    if (!checkRateLimit(req, "writes", 60, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const saved = await writeCoachMemoryAtomically(body.notes || "");
    auditLog("memory_updated", req, { length: saved.notes.length });
    return sendJson(res, 200, { ok: true, ...saved });
  }

  if (req.method === "PUT" && pathname === "/api/watch-status") {
    if (!checkRateLimit(req, "writes", 60, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const allowed = new Set([
      "UNPRODUCTIVE",
      "MAINTAINING",
      "PRODUCTIVE",
      "RECOVERY",
      "PEAKING",
      "DETRAINING",
      "STRAINED",
      "OVERREACHING",
    ]);
    const nextStatus = String(body.status || "").trim().toUpperCase();
    if (!allowed.has(nextStatus)) {
      return sendJson(res, 400, { ok: false, error: "Invalid watch training status." });
    }
    const snapshot = await readSnapshot();
    const updated = {
      ...snapshot,
      updatedAt: new Date().toISOString(),
      trainingStatus: {
        ...(snapshot.trainingStatus || {}),
        status: nextStatus,
        sources: {
          ...(snapshot.trainingStatus?.sources || {}),
          status: "watch_manual",
        },
      },
    };
    await writeSnapshotAtomically(updated);
    auditLog("watch_status_updated", req, { status: nextStatus });
    return sendJson(res, 200, { ok: true, snapshot: await withVerdict(updated) });
  }

  if (req.method === "PUT" && pathname === "/api/workouts") {
    if (!checkRateLimit(req, "writes", 60, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    return handleUpdateWorkouts(req, res);
  }

  if ((req.method === "PUT" || req.method === "DELETE") && pathname === "/api/workouts/item") {
    if (!checkRateLimit(req, "writes", 60, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    return handleWorkoutItem(req, res, parsedUrl);
  }

  if (req.method === "PUT" && pathname === "/api/profile") {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const profile = sanitizeProfile(body);
    const [snapshot, history] = await Promise.all([readSnapshot(), readHistoryStore()]);
    const todayIso = getLocalTodayIso();
    const changed = {
      ...snapshot,
      updatedAt: new Date().toISOString(),
      athlete: { ...(snapshot.athlete || {}), profile },
    };
    // A new goal replaces the suggested plan; hand-added workouts are kept
    const planShape = (athlete) => {
      const p = resolveProfile(athlete, todayIso);
      const sports = p.sports.length ? p.sports : ["running", "cycling"];
      return `${p.mode} ${sports.join()} ${p.days || 5}`;
    };
    if (planShape(snapshot.athlete) !== planShape(changed.athlete)) changed.planMeta = null;
    const updated = adaptWorkoutsToGarminStats(changed, todayIso, { historyDays: history.days });
    await writeSnapshotAtomically(updated);
    auditLog("profile_updated", req, { mode: profile.mode });
    return sendJson(res, 200, { ok: true, snapshot: await withVerdict(updated) });
  }

  if (req.method === "PUT" && pathname === "/api/goals") {
    if (!checkRateLimit(req, "writes", 60, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    if (!Array.isArray(body.goals) || body.goals.length > 12) {
      return sendJson(res, 400, { ok: false, error: "goals must be an array of at most 12 races." });
    }
    const cleanGoals = [];
    for (let i = 0; i < body.goals.length; i++) {
      const g = sanitizeGoalPayload(body.goals[i], i);
      if (!g) {
        return sendJson(res, 400, { ok: false, error: `Invalid race goal at index ${i}.` });
      }
      cleanGoals.push(g);
    }
    cleanGoals.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const snapshot = await readSnapshot();
    const changed = {
      ...snapshot,
      updatedAt: new Date().toISOString(),
      athlete: {
        ...(snapshot.athlete || {}),
        goals: cleanGoals,
      },
    };
    // A different race calls for a different plan; hand-added workouts are kept
    const raceShape = (goals) =>
      JSON.stringify((goals || []).map((g) => [g.date, g.sport || "running", g.distanceKm, g.type]));
    if (raceShape(snapshot.athlete?.goals) !== raceShape(cleanGoals)) changed.planMeta = null;
    const updated = await replanAround(changed);
    await writeSnapshotAtomically(updated);
    auditLog("goals_updated", req, { count: cleanGoals.length });
    return sendJson(res, 200, { ok: true, snapshot: await withVerdict(updated) });
  }

  if (req.method === "GET" && pathname === "/api/activities/insights") {
    const store = await readActivityInsightsStore();
    return sendJson(res, 200, { ok: true, insights: store.insights });
  }

  const splitsMatch = pathname.match(/^\/api\/activities\/(\d{4,20})\/splits$/);
  if (req.method === "GET" && splitsMatch) {
    const actId = splitsMatch[1];
    const found = await loadActivityFile(actId);
    if (found === "bad-base-url") {
      return sendJson(res, 500, { ok: false, error: "Invalid Garmin API base URL." });
    }
    if (!found) {
      return sendJson(res, 200, { ok: true, activityId: actId, cached: false, source: "unavailable", laps: [], series: [] });
    }
    return sendJson(res, 200, { ok: true, activityId: actId, cached: found.cached, source: "fit", ...found.data });
  }

  const insightMatch = pathname.match(/^\/api\/activities\/([^/]+)\/insight$/);
  if (req.method === "POST" && insightMatch) {
    if (!checkRateLimit(req, "insight", 15, 60_000)) {
      auditLog("rate_limited", req, { bucket: "insight" });
      return sendJson(res, 429, { ok: false, error: "Too many insight requests. Wait a moment and retry." });
    }
    let actId;
    try {
      actId = decodeURIComponent(insightMatch[1]);
    } catch {
      return sendJson(res, 400, { ok: false, error: "Invalid activity ID." });
    }
    if (!actId || actId.length > 80) {
      return sendJson(res, 400, { ok: false, error: "Invalid activity ID." });
    }
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    try {
      const snapshot = await readSnapshot();
      let act = (snapshot.activities || []).find((a) => String(a.id) === actId);
      if (!act) {
        const archive = await readActivityArchive();
        act = (archive.activities || []).find((a) => String(a.id) === actId);
      }
      if (!act) {
        return sendJson(res, 404, { ok: false, error: "Activity not found." });
      }
      const { insight, cached } = await getOrCreateActivityInsight(act, snapshot, {
        force: Boolean(body.force),
      });
      return sendJson(res, 200, { ok: true, insight, cached });
    } catch (err) {
      console.warn("[activity-insight] Generation failed:", err.message);
      const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
      const safeMsg = status === 503 || status === 502 ? err.message : "Could not generate activity insight.";
      return sendJson(res, status, { ok: false, error: safeMsg });
    }
  }

  if (req.method === "GET" && pathname === "/api/ai-adjust/prefs") {
    const aiState = await readAiAdjustState();
    const todayIso = getLocalTodayIso();
    return sendJson(res, 200, {
      ok: true,
      enabled: aiState.enabled,
      maxPerDay: aiState.maxPerDay,
      usedToday: aiState.dailyCounts?.[todayIso] || 0,
      lastRunAt: aiState.lastRunAt || null,
      lastTrigger: aiState.lastTrigger || null,
      lastOutcome: aiState.lastOutcome || null,
      lastSummary: aiState.lastSummary || null,
    });
  }

  if (req.method === "PUT" && pathname === "/api/ai-adjust/prefs") {
    if (!checkRateLimit(req, "writes", 60, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const aiState = await readAiAdjustState();
    if (typeof body.enabled === "boolean") aiState.enabled = body.enabled;
    if (body.maxPerDay != null && Number.isFinite(Number(body.maxPerDay))) {
      aiState.maxPerDay = Math.max(1, Math.min(5, Math.round(Number(body.maxPerDay))));
    }
    await writeAiAdjustStateAtomically(aiState);
    auditLog("ai_adjust_prefs_updated", req, { enabled: aiState.enabled, maxPerDay: aiState.maxPerDay });
    const todayIso = getLocalTodayIso();
    return sendJson(res, 200, {
      ok: true,
      enabled: aiState.enabled,
      maxPerDay: aiState.maxPerDay,
      usedToday: aiState.dailyCounts?.[todayIso] || 0,
      lastRunAt: aiState.lastRunAt || null,
      lastTrigger: aiState.lastTrigger || null,
      lastOutcome: aiState.lastOutcome || null,
      lastSummary: aiState.lastSummary || null,
    });
  }

  if (req.method === "POST" && pathname === "/api/plan/reset-auto") {
    if (!checkRateLimit(req, "writes", 30, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    try {
      const snapshot = await readSnapshot();
      const previousPlan =
        Array.isArray(snapshot.workouts) && snapshot.workouts.length > 0
          ? {
              workouts: snapshot.workouts.map((w) => ({ ...w })),
              planMeta: snapshot.planMeta ? { ...snapshot.planMeta } : null,
              savedAt: new Date().toISOString(),
            }
          : snapshot.previousPlan || null;
      const resetBase = {
        ...snapshot,
        planMeta: { ...(snapshot.planMeta || {}), source: "garmin-auto" },
        // A reset brings back suggestions on cleared days. Hand-made workouts stay.
        dismissedWorkoutDates: [],
      };
      const { days: historyDays } = await readHistoryStore();
      const adapted = adaptWorkoutsToGarminStats(resetBase, getLocalTodayIso(), { historyDays });
      adapted.updatedAt = new Date().toISOString();
      adapted.planMeta = { ...(adapted.planMeta || {}), source: "garmin-auto" };
      if (previousPlan) adapted.previousPlan = previousPlan;
      await writeSnapshotAtomically(adapted);
      auditLog("plan_reset_auto", req);
      return sendJson(res, 200, { ok: true, snapshot: await withVerdict(adapted) });
    } catch (err) {
      console.warn("[plan] Reset auto-plan failed:", err.message);
      return sendJson(res, 500, { ok: false, error: "Could not reset auto-plan." });
    }
  }

  if (req.method === "POST" && pathname === "/api/plan/revert") {
    if (!checkRateLimit(req, "writes", 30, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    try {
      const snapshot = await readSnapshot();
      const prev = snapshot.previousPlan;
      if (!prev || !Array.isArray(prev.workouts) || prev.workouts.length === 0) {
        return sendJson(res, 400, { ok: false, error: "No previous plan saved to revert to." });
      }
      const nextPrevious = {
        workouts: Array.isArray(snapshot.workouts) ? snapshot.workouts.map((w) => ({ ...w })) : [],
        planMeta: snapshot.planMeta ? { ...snapshot.planMeta } : null,
        savedAt: new Date().toISOString(),
      };
      const reverted = {
        ...snapshot,
        updatedAt: new Date().toISOString(),
        planMeta: prev.planMeta
          ? { ...prev.planMeta, adaptedAt: new Date().toISOString() }
          : {
              source: "garmin-auto",
              adaptedAt: new Date().toISOString(),
              summary: "Restored previous plan.",
            },
        workouts: prev.workouts,
        previousPlan: nextPrevious,
      };
      await writeSnapshotAtomically(reverted);
      auditLog("plan_reverted", req);
      return sendJson(res, 200, { ok: true, snapshot: await withVerdict(reverted) });
    } catch (err) {
      console.warn("[plan] Revert failed:", err.message);
      return sendJson(res, 500, { ok: false, error: "Could not revert plan." });
    }
  }

  if (req.method === "POST" && pathname === "/api/sync") {
    if (!checkRateLimit(req, "sync", 6, 60_000)) {
      auditLog("rate_limited", req, { bucket: "sync" });
      return sendJson(res, 429, { ok: false, error: "Too many sync requests. Try again shortly." });
    }
    auditLog("garmin_sync_requested", req);
    return handleSync(res);
  }

  if (req.method === "POST" && pathname === "/api/chat/stream") {
    if (!checkRateLimit(req, "chat", 20, 60_000)) {
      auditLog("rate_limited", req, { bucket: "chat" });
      return sendJson(res, 429, { ok: false, error: "Rate limit reached. Wait a moment and retry." });
    }
    return handleChatStream(req, res);
  }

  if (req.method === "GET" && pathname === "/api/chats") {
    const store = await readChatsStore();
    return sendJson(res, 200, { ok: true, threads: store.threads });
  }

  if (req.method === "DELETE" && pathname.startsWith("/api/chats/")) {
    if (!checkRateLimit(req, "writes", 60, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    let id;
    try {
      id = decodeURIComponent(pathname.slice("/api/chats/".length));
    } catch {
      return sendJson(res, 400, { ok: false, error: "Invalid chat ID." });
    }
    if (!id || id.length > 80) {
      return sendJson(res, 400, { ok: false, error: "Invalid chat ID." });
    }
    const store = await readChatsStore();
    const before = store.threads.length;
    store.threads = store.threads.filter((t) => t.id !== id);
    if (store.threads.length !== before) {
      await writeChatsStoreAtomically(store);
      auditLog("chat_deleted", req, { threadId: id });
    }
    return sendJson(res, 200, { ok: true, threads: store.threads });
  }

  if (req.method === "GET" && pathname === "/api/push/config") {
    const store = await readPushStore();
    return sendJson(res, 200, {
      ok: true,
      publicKey: store.vapid.publicKey,
      subscriptionCount: store.subscriptions.length,
      prefs: store.prefs,
    });
  }

  if (req.method === "POST" && pathname === "/api/push/subscribe") {
    if (!checkRateLimit(req, "push-sub", 15, 60_000)) {
      auditLog("rate_limited", req, { bucket: "push-sub" });
      return sendJson(res, 429, { ok: false, error: "Too many subscription requests. Wait a moment." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const sub = body.subscription;
    const endpointCheck = await validatePushEndpoint(sub?.endpoint, { checkDns: true });
    if (!endpointCheck.ok) {
      auditLog("ssrf_blocked_push_endpoint", req, { reason: endpointCheck.error });
      return sendJson(res, 400, { ok: false, error: endpointCheck.error });
    }
    const keyCheck = validatePushSubscriptionKeys(sub?.keys);
    if (!keyCheck.ok) {
      return sendJson(res, 400, { ok: false, error: keyCheck.error });
    }
    const store = await readPushStore();
    const safeEndpoint = endpointCheck.url.toString();
    const record = {
      endpoint: safeEndpoint,
      keys: { p256dh: keyCheck.p256dh, auth: keyCheck.auth },
      addedAt: new Date().toISOString(),
    };
    const idx = store.subscriptions.findIndex((s) => s.endpoint === record.endpoint);
    if (idx >= 0) {
      store.subscriptions[idx] = record;
    } else {
      if (store.subscriptions.length >= MAX_PUSH_SUBSCRIPTIONS) {
        return sendJson(res, 400, { ok: false, error: "Maximum push subscription limit reached." });
      }
      store.subscriptions.push(record);
    }
    if (body.prefs && typeof body.prefs === "object") {
      store.prefs = sanitizePushPrefs(body.prefs, store.prefs);
    }
    await writePushStoreAtomically(store);
    auditLog("push_subscribed", req, { host: endpointCheck.hostname, count: store.subscriptions.length });
    return sendJson(res, 200, {
      ok: true,
      subscriptionCount: store.subscriptions.length,
      prefs: store.prefs,
    });
  }

  if (req.method === "PUT" && pathname === "/api/push/prefs") {
    if (!checkRateLimit(req, "writes", 60, 60_000)) {
      auditLog("rate_limited", req, { bucket: "writes" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment and retry." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const store = await readPushStore();
    store.prefs = sanitizePushPrefs(body, store.prefs);
    await writePushStoreAtomically(store);
    auditLog("push_prefs_updated", req);
    return sendJson(res, 200, { ok: true, prefs: store.prefs });
  }

  if (req.method === "DELETE" && pathname === "/api/push/subscribe") {
    if (!checkRateLimit(req, "push-sub", 15, 60_000)) {
      auditLog("rate_limited", req, { bucket: "push-sub" });
      return sendJson(res, 429, { ok: false, error: "Too many requests. Wait a moment." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
    if (!endpoint && body.all !== true) {
      return sendJson(res, 400, { ok: false, error: "Provide a subscription endpoint to unsubscribe." });
    }
    const store = await readPushStore();
    store.subscriptions =
      body.all === true ? [] : store.subscriptions.filter((s) => s.endpoint !== endpoint);
    await writePushStoreAtomically(store);
    auditLog("push_unsubscribed", req, { all: body.all === true, remaining: store.subscriptions.length });
    return sendJson(res, 200, { ok: true, subscriptionCount: store.subscriptions.length });
  }

  if (req.method === "POST" && pathname === "/api/push/test") {
    if (!checkRateLimit(req, "push-test", 5, 60_000)) {
      auditLog("rate_limited", req, { bucket: "push-test" });
      return sendJson(res, 429, { ok: false, error: "Too many test notifications. Wait a minute." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const onlyEndpoint = typeof body.endpoint === "string" && body.endpoint.trim() ? body.endpoint.trim() : null;
    if (onlyEndpoint) {
      const endpointCheck = await validatePushEndpoint(onlyEndpoint, { checkDns: false });
      if (!endpointCheck.ok) {
        return sendJson(res, 400, { ok: false, error: "Invalid push subscription endpoint." });
      }
    }
    const snapshot = await readSnapshot();
    const payload = buildMorningBriefingPush(snapshot);
    payload.tag = `test-${Date.now()}`;
    const result = await sendPushToSubscriptions(payload, { onlyEndpoint });
    if (result.sent === 0) {
      return sendJson(res, 400, {
        ok: false,
        error:
          result.failed > 0
            ? "Push delivery failed. Check server logs or re-enable notifications."
            : "No active push subscriptions found. Enable notifications first.",
      });
    }
    return sendJson(res, 200, { ok: true, sent: result.sent, failed: result.failed, pruned: result.pruned });
  }

  if (pathname.startsWith("/api/")) {
    return sendJson(res, 404, { ok: false, error: "API endpoint not found." });
  }

  if (req.method === "GET") {
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      return sendJson(res, 400, { ok: false, error: "Malformed path." });
    }
    if (decodedPath.includes("\0")) {
      return sendJson(res, 400, { ok: false, error: "Invalid path." });
    }
    const relativePath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
    const resolved = path.resolve(PUBLIC_DIR, relativePath);
    if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
      return sendJson(res, 403, { ok: false, error: "Forbidden" });
    }
    try {
      const [realPublic, realTarget] = await Promise.all([
        fs.realpath(PUBLIC_DIR),
        fs.realpath(resolved),
      ]);
      if (!realTarget.startsWith(realPublic + path.sep) && realTarget !== realPublic) {
        return sendJson(res, 403, { ok: false, error: "Forbidden" });
      }
      const stat = await fs.stat(realTarget);
      if (!stat.isFile()) {
        return sendJson(res, 404, { ok: false, error: "Not found" });
      }
      await serveStaticFile(res, realTarget);
      return;
    } catch (err) {
      if (err.code === "ENOENT" || err.code === "ENOTDIR") {
        return sendJson(res, 404, { ok: false, error: "Not found" });
      }
      console.warn("[static] Failed to serve file:", err.message);
      return sendJson(res, 500, { ok: false, error: "Internal server error" });
    }
  }

  return sendJson(res, 405, { ok: false, error: "Method not allowed" });
}

function createAppServer() {
  const server = http.createServer((req, res) => {
    res._secReq = req;
    handleRequest(req, res).catch((err) => {
      console.error("[server] Unhandled error:", err);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: "Internal server error" });
      }
    });
  });
  server.requestTimeout = 60_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

async function main() {
  await loadEnvFile();
  const port = Number(process.env.PORT) || 3000;
  const host = (process.env.HOST || "127.0.0.1").trim() || "127.0.0.1";
  const server = createAppServer();

  server.listen(port, host, () => {
    const authCfg = getAuthConfig();
    console.log(`Endurance Coach Dashboard running at http://${host}:${port}`);
    console.log(
      `  Auth: ${
        authCfg.cfMisconfigured
          ? "MISCONFIGURED (set both CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD; APIs blocked)"
          : authCfg.cfConfigured
            ? `Cloudflare Access JWT verification enabled (${authCfg.teamDomain})`
            : authCfg.appToken
              ? "Bearer token auth enabled"
              : authCfg.requireAuth
                ? "REQUIRE_AUTH=true with no provider configured (APIs blocked)"
                : "WARNING: unauthenticated (set CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD in .env for Cloudflare Access verification)"
      }`
    );
    console.log(
      `  Gemini Coach: ${
        isConfiguredValue(process.env.GEMINI_API_KEY)
          ? `configured (chat: ${resolveGeminiModel()} | routine: ${resolveGeminiRoutineModel()} | insights: ${resolveGeminiInsightModel()} | fallback: ${resolveGeminiFallbackModel() || "off"})`
          : "not configured (set GEMINI_API_KEY in .env)"
      }`
    );
    console.log(
      `  Garmin Sync: ${
        isConfiguredValue(process.env.GARMIN_READ_ONLY_API_KEY)
          ? "configured (Garmin Connect Personal API)"
          : "not configured (set GARMIN_READ_ONLY_API_KEY in .env)"
      }`
    );

    const intervalMin = Number(process.env.GARMIN_SYNC_INTERVAL_MINUTES ?? 60);
    if (isConfiguredValue(process.env.GARMIN_READ_ONLY_API_KEY) && Number.isFinite(intervalMin) && intervalMin > 0) {
      console.log(`  Garmin Auto-Sync: every ${intervalMin} min`);
      // Run an initial background sync shortly after boot, then on interval
      setTimeout(() => {
        runGarminSync({ trigger: "auto" }).catch((err) =>
          console.warn("[garmin-auto-sync] Startup sync failed:", err.message)
        );
      }, 10000);
      setInterval(() => {
        runGarminSync({ trigger: "auto" }).catch((err) =>
          console.warn("[garmin-auto-sync] Scheduled sync failed:", err.message)
        );
      }, intervalMin * 60 * 1000);
    }

    setInterval(() => {
      maybeSendMorningBriefingPush().catch((err) =>
        console.warn("[push] Morning briefing check failed:", err.message)
      );
    }, 60 * 1000);
  });
}

if (require.main === module) {
  main();
}

module.exports = {
  applyPlanUpdateToSnapshot,
  loadActivityFile,
  saveCustomWorkout,
  deleteWorkout,
  buildCoachSystemPrompt,
  // Pure functions, exported for tests
  normalizeActivities,
  normalizeGarminPayload,
  computeLiveLoadBalance,
  computeBaselines,
  applyDailyHistory,
  buildMorningBriefingPush,
};
