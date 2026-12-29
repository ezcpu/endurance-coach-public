// Validation checks for coach plan-update proposals before auto-applying.

const { addDaysIso } = require("../workoutPlanner");
const { weekdayLong } = require("./contextBuilder");
const { RULES, assessLoad, assessRecovery } = require("./rules");
const { isDemanding, near } = require("./hardness");

const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const HIGH_INTENSITY_RUN_RE =
  /\b(tempo|threshold|interval|vo2|vo₂|race[- ]?pace|speed ?work|fartlek|hill repeat|track|hard run|lactate|z4|z5|zone 4|zone 5)\b/i;

function isValidIso(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str || ""))) return false;
  const ms = Date.parse(`${str}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === str;
}

// Extract ISO dates referenced in prose (YYYY-MM-DD, month+day, relative words, weekdays).
function extractMentionedDatesFromProse(proseText, todayIso) {
  const prose = String(proseText || "");
  const mentioned = new Set();
  let hasExplicitReference = false;

  for (const m of prose.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) {
    if (isValidIso(m[1])) {
      mentioned.add(m[1]);
      hasExplicitReference = true;
    }
  }

  // Month + day ("Dec 27", "December 27th")
  const [todayY] = String(todayIso).split("-").map(Number);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const addMonthDay = (monStr, dayStr, yearStr = null) => {
    const mon = MONTHS[String(monStr || "").toLowerCase()];
    const day = Number(dayStr);
    if (!mon || !Number.isInteger(day) || day < 1 || day > 31) return;
    if (yearStr) {
      const iso = `${yearStr}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (isValidIso(iso)) {
        mentioned.add(iso);
        hasExplicitReference = true;
      }
      return;
    }
    // Resolve ambiguous year to whichever of [todayY-1, todayY, todayY+1] is closest to todayIso
    let bestIso = null;
    let bestDist = Infinity;
    for (const y of [todayY - 1, todayY, todayY + 1]) {
      const iso = `${y}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (!isValidIso(iso)) continue;
      const dist = Math.abs(Date.parse(`${iso}T00:00:00Z`) - todayMs);
      if (dist < bestDist) {
        bestDist = dist;
        bestIso = iso;
      }
    }
    if (bestIso) {
      mentioned.add(bestIso);
      hasExplicitReference = true;
    }
  };

  for (const m of prose.matchAll(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/gi
  )) {
    addMonthDay(m[1], m[2], m[3] || null);
  }

  // Relative words & weekdays within the 14-day calendar window
  if (/\btoday\b/i.test(prose)) {
    mentioned.add(todayIso);
    hasExplicitReference = true;
  }
  if (/\btomorrow\b/i.test(prose)) {
    mentioned.add(addDaysIso(todayIso, 1));
    hasExplicitReference = true;
  }

  for (let offset = 0; offset < 14; offset++) {
    const iso = addDaysIso(todayIso, offset);
    const fullDay = weekdayLong(iso);
    const shortDay = fullDay.slice(0, 3);
    if (new RegExp(`\\b(${fullDay}|${shortDay})\\b`, "i").test(prose)) {
      mentioned.add(iso);
      hasExplicitReference = true;
    }
  }

  return { mentioned, hasExplicitReference };
}

// Uses the same rules as the plan and the Today message.
function readTrainingLimits(snapshot, todayIso) {
  const load = assessLoad(snapshot?.trainingStatus);
  const recovery = assessRecovery(snapshot, [], todayIso);
  const limited = load.state === "high" || recovery.needsRest;
  return {
    limited,
    noRecoveryData: recovery.state === "stale" || recovery.state === "none",
    // An unknown load counts as elevated here, because nobody reviews these changes first.
    protectRunDays: limited || load.state === "unknown" || load.acwr > RULES.load.autoElevated,
  };
}

// Validate a plan-update proposal before auto-applying ("chat-auto" | "sync-auto").
function validatePlanProposal(proposal, { proseText = "", snapshot = {}, todayIso, mode = "chat-auto" } = {}) {
  if (!proposal || !Array.isArray(proposal.workouts) || proposal.workouts.length === 0) {
    return { ok: false, reason: "empty_proposal", message: "Proposal contained no workouts." };
  }

  for (const w of proposal.workouts) {
    if (!isValidIso(w?.date)) {
      return {
        ok: false,
        reason: "invalid_date",
        message: `Proposed workout has invalid date "${String(w?.date || "")}".`,
      };
    }
  }

  // Check prose-to-JSON date alignment (skipped for full "replace" week rebuilds)
  const isReplace = proposal.mode === "replace";
  if (!isReplace && proseText && todayIso) {
    const { mentioned, hasExplicitReference } = extractMentionedDatesFromProse(proseText, todayIso);
    if (hasExplicitReference) {
      const strayDates = proposal.workouts
        .map((w) => w.date)
        .filter((d) => !mentioned.has(d));
      if (strayDates.length > 0) {
        return {
          ok: false,
          reason: "date_mismatch_with_prose",
          strayDates,
          message: `Skipped auto-apply because plan JSON included date(s) (${strayDates.join(", ")}) not mentioned in the reply.`,
        };
      }
    }
  }

  // Fatigue and load safeguards for background sync auto-adjustments
  if (mode === "sync-auto") {
    const limits = readTrainingLimits(snapshot, todayIso);

    const ownHard = (snapshot?.workouts || []).filter((w) => w.custom && isDemanding(w)).map((w) => w.date);
    if (proposal.workouts.some((w) => isDemanding(w) && near(w.date, ownHard))) {
      return {
        ok: false,
        reason: "blocked_next_to_own_hard_session",
        message: "Blocked an autonomous hard session next to one the athlete added.",
      };
    }

    for (const w of proposal.workouts) {
      const sport = String(w.sport || "").toLowerCase();
      const text = `${w.title || ""} ${w.target || ""}`;
      const blocked = limits.limited || (limits.noRecoveryData && w.date === todayIso);
      if (sport.includes("run") && blocked && HIGH_INTENSITY_RUN_RE.test(text)) {
        return {
          ok: false,
          reason: "blocked_high_intensity_under_fatigue",
          message: limits.limited
            ? "Blocked autonomous high-intensity run while ACWR/recovery flags are active."
            : "Blocked autonomous high-intensity run today because last night's recovery data is missing.",
        };
      }
    }

    // Prevent autonomous sync from scheduling back-to-back running days when load is elevated or stressed
    if (limits.protectRunDays) {
      const yesterdayIso = addDaysIso(todayIso, -1);
      const ranYesterday = (snapshot?.activities || []).some(
        (a) => a.date === yesterdayIso && a.sport === "running"
      );
      const runDates = new Set(
        proposal.workouts
          .filter((w) => String(w.sport || "").toLowerCase().includes("run"))
          .map((w) => w.date)
      );
      if (ranYesterday && runDates.has(todayIso)) {
        return {
          ok: false,
          reason: "blocked_back_to_back_run",
          message: "Blocked autonomous back-to-back run today after yesterday's run under elevated load.",
        };
      }
      const sortedRunDates = [...runDates].sort();
      for (let i = 1; i < sortedRunDates.length; i++) {
        if (addDaysIso(sortedRunDates[i - 1], 1) === sortedRunDates[i]) {
          return {
            ok: false,
            reason: "blocked_consecutive_runs",
            message: `Blocked autonomous consecutive running days (${sortedRunDates[i - 1]} and ${sortedRunDates[i]}).`,
          };
        }
      }
    }
  }

  return { ok: true };
}

module.exports = {
  validatePlanProposal,
};
