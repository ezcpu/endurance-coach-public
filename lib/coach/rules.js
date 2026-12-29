// Shared coaching rules. Every threshold that can change a suggestion lives here with its purpose.
// These are app rules for deciding how hard to train today. They are not Garmin values, medical
// limits or injury predictions. Personal baselines are used first where enough readings exist.

const RULES = {
  load: {
    // 7-day load compared with the 28-day weekly average.
    high: 1.3, // Above this: no hard session is suggested.
    low: 0.8, // Below this: build up gradually.
    // Unattended changes only. Stricter on purpose: nobody reviews them before they apply.
    autoElevated: 1.2, // No back-to-back run days.
    autoGreenMax: 1.25, // At or below this, a good morning needs no coach review.
    minHistoryDays: 28, // A 28-day average needs 28 days of history.
  },
  sleep: {
    shortHours: 6.0, // Rest day when there is no personal baseline.
    belowBaselineHours: 1.0, // Rest day when this far below the personal average.
    veryShortHours: 5.5, // Starts an automatic plan review.
    goodHours: 6.5, // Enough for "no review needed".
  },
  hrv: {
    belowBaselineRatio: 0.88, // 7-day average against the personal average.
    nearTopMs: 4, // Distance from the top of the athlete's own Garmin range.
    lowNightsForTrend: 3, // Low nights in a row that count as a trend.
  },
  restingHr: { aboveBaselineBpm: 4 },
  bodyBattery: { lowWake: 45 },
  stress: { highAvg: 45 },
  streak: { easeDays: 3, restDays: 4 }, // Training days in a row.
  hardSession: { load: 110, aerobicTe: 3.5, rpe: 7 }, // Yesterday counted as demanding.
  baseline: { minReadings: 3 },
  // One sport's last 7 days against its own recent weeks. Running carries the most impact.
  sportJump: {
    running: { ratio: 1.3, min: 15, increase: 5, newScale: 0.6, level: "limit" }, // km
    cycling: { ratio: 2, min: 5, increase: 2, newScale: 0.6, level: "caution" }, // hours
  },
  loadFocus: { minZoneCoverage: 0.5 }, // Share of 28-day load that must have heart rate zones.
  phaseWeeks: { base: 12, build: 4.5, peak: 2 }, // More weeks to race than this.
};

const LOW_HRV_STATUSES = new Set(["LOW", "POOR", "UNBALANCED", "STRAINED"]);

// Number() turns null and "" into 0, which would present missing data as a real zero.
function num(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function daysBetweenIso(fromIso, toIso) {
  const parse = (iso) => {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    return y && m && d ? Date.UTC(y, m - 1, d) : null;
  };
  const a = parse(fromIso);
  const b = parse(toIso);
  return a == null || b == null ? null : Math.round((b - a) / 86400000);
}

function shiftIso(iso, days) {
  const [y, m, d] = String(iso).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// The next A-race, or the next race of any kind. Past races never drive the plan.
function pickTargetRace(goals, todayIso) {
  const upcoming = (goals || [])
    .filter((g) => g?.date && daysBetweenIso(todayIso, g.date) >= 0)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return upcoming.find((g) => g.type === "a-race") || upcoming[0] || null;
}

function determinePhase(goals, todayIso) {
  const race = pickTargetRace(goals, todayIso);
  const days = race ? daysBetweenIso(todayIso, race.date) : null;
  if (days == null) return { name: "Base", weeksOut: null, race: null };
  const weeksOut = days / 7;
  const p = RULES.phaseWeeks;
  const name = weeksOut > p.base ? "Base" : weeksOut > p.build ? "Build" : weeksOut > p.peak ? "Peak" : "Taper";
  return { name, weeksOut, race };
}

const HARD_TITLE = /threshold|tempo|interval|vo2|race/i;

// Reads the 28-day intensity mix against what the current phase and plan intend. The mix itself is
// calculated elsewhere and is not changed here. `concern` is true only when training differs from intent.
function describeIntensity(focus, phaseName, workouts, todayIso) {
  const note = (text, concern = false) => ({ note: text, concern });
  const phase = String(phaseName || "Base");
  if (!focus || focus === "INSUFFICIENT_DATA") return note("Not enough heart-rate zone data to judge the mix.");
  if (phase === "Taper" || phase === "Tracking" || focus === "BALANCED") return note("");
  if (focus === "LOW_AEROBIC_SHORTAGE") {
    return note(`Less of your training is easy than ${phase === "General fitness" ? "general fitness" : `a ${phase.toLowerCase()} phase`} needs. More Zone 2 would balance it.`, true);
  }
  if (phase === "General fitness") return note("Mostly easy training, which suits general fitness.");
  if (phase === "Base") return note("Mostly easy, Zone 2 training. That is what a base phase is for.");
  if (phase === "Build" && focus === "ANAEROBIC_SHORTAGE") return note("Few very hard efforts, which is expected while building.");
  const planned = (workouts || []).some(
    (w) => w.date >= todayIso && HARD_TITLE.test(w.title || "") && !/easy/i.test(w.title || "")
  );
  return planned
    ? note(`Your plan has harder sessions coming, and the last 28 days held few. Ease into them.`, true)
    : note("Mostly easy training, which matches your current plan.");
}

// HRV, sleep and daily values that belong to today. Anything older is returned as missing.
// Snapshots saved before per-source dates existed fall back to the single recovery date.
function currentWellness(rec, todayIso) {
  const r = rec || {};
  const isToday = (key) => (r[key] ?? r.date ?? null) === todayIso;
  const hrvOk = isToday("hrvDate");
  const sleepOk = isToday("sleepDate");
  const dailyOk = isToday("summaryDate");
  return {
    hrvMs: hrvOk ? num(r.hrvMs) : null,
    hrvWeeklyAvgMs: hrvOk ? num(r.hrvWeeklyAvgMs) : null,
    hrvStatus: hrvOk ? r.hrvStatus ?? null : null,
    hrvBaselineLow: num(r.hrvBaselineLow),
    hrvBaselineHigh: num(r.hrvBaselineHigh),
    sleepHours: sleepOk && num(r.sleepHours) > 0 ? num(r.sleepHours) : null,
    sleepScore: sleepOk ? num(r.sleepScore) : null,
    restingHrBpm: dailyOk ? num(r.restingHrBpm) : null,
    bodyBatteryWake: dailyOk ? num(r.bodyBattery?.wake) : null,
    stressAvg: dailyOk ? num(r.stress?.avg) : null,
  };
}

function baselineOf(baselines, avgKey, sampleKey) {
  const readings = num(baselines?.samples?.[sampleKey]) ?? num(baselines?.daysRecorded) ?? 0;
  return readings >= RULES.baseline.minReadings ? num(baselines?.[avgKey]) : null;
}

function isShortSleep(hours, baselines) {
  const h = num(hours);
  if (h == null) return false;
  if (h < RULES.sleep.shortHours) return true;
  const avg = baselineOf(baselines, "avgSleepHours", "sleepHours");
  return avg != null && h < avg - RULES.sleep.belowBaselineHours;
}

function isLowHrvStatus(status) {
  return LOW_HRV_STATUSES.has(String(status || "").toUpperCase());
}

// Low nights in a row, ending last night. A night without a reading ends the count.
function countLowHrvNights(historyDays, w, todayIso) {
  if (w.hrvMs == null || w.hrvBaselineLow == null || w.hrvMs >= w.hrvBaselineLow) return 0;
  const byDate = new Map((historyDays || []).map((d) => [d.date, num(d.hrvMs)]));
  let nights = 1;
  while (nights < 14) {
    const v = byDate.get(shiftIso(todayIso, -nights));
    if (v == null || v >= w.hrvBaselineLow) break;
    nights += 1;
  }
  return nights;
}

function assessLoad(ts) {
  const acwr = num(ts?.acwr);
  if (acwr == null) return { state: "unknown", acwr: null };
  const state = acwr > RULES.load.high ? "high" : acwr < RULES.load.low ? "low" : "normal";
  return { state, acwr };
}

/**
 * One reading of recovery, shared by the plan and the Today message so they cannot disagree.
 * `rest` drivers replace today's session with recovery. `ease` drivers keep it easy.
 */
function assessRecovery(snapshot, historyDays, todayIso) {
  const w = currentWellness(snapshot?.recovery, todayIso);
  const base = snapshot?.baselines || {};
  const hasHrv = w.hrvMs != null || w.hrvWeeklyAvgMs != null;
  const hasSleep = w.sleepHours != null;
  const lowNights = countLowHrvNights(historyDays, w, todayIso);
  const drivers = [];

  if (isShortSleep(w.sleepHours, base)) drivers.push({ key: "sleep", level: "rest", value: w.sleepHours });

  const avgHrv = baselineOf(base, "avgHrvMs", "hrvMs");
  const hrvTrendLow =
    isLowHrvStatus(w.hrvStatus) ||
    lowNights >= RULES.hrv.lowNightsForTrend ||
    (w.hrvWeeklyAvgMs != null && w.hrvBaselineLow != null && w.hrvWeeklyAvgMs < w.hrvBaselineLow) ||
    (w.hrvWeeklyAvgMs != null && avgHrv != null && w.hrvWeeklyAvgMs < avgHrv * RULES.hrv.belowBaselineRatio);
  if (hrvTrendLow) drivers.push({ key: "hrvTrend", level: "rest", value: w.hrvWeeklyAvgMs ?? w.hrvMs, nights: lowNights });
  else if (lowNights > 0) drivers.push({ key: "hrvNight", level: "ease", value: w.hrvMs, nights: lowNights });

  const avgRhr = baselineOf(base, "avgRestingHrBpm", "restingHrBpm");
  if (w.restingHrBpm != null && avgRhr != null && w.restingHrBpm >= avgRhr + RULES.restingHr.aboveBaselineBpm) {
    drivers.push({ key: "restingHr", level: "rest", value: w.restingHrBpm, baseline: avgRhr });
  }
  if (w.bodyBatteryWake != null && w.bodyBatteryWake < RULES.bodyBattery.lowWake) {
    drivers.push({ key: "bodyBattery", level: "rest", value: w.bodyBatteryWake });
  }
  if (w.stressAvg != null && w.stressAvg >= RULES.stress.highAvg) {
    drivers.push({ key: "stress", level: "rest", value: w.stressAvg });
  }

  let state = "complete";
  if (!hasHrv || !hasSleep) state = hasHrv || hasSleep ? "partial" : "none";
  if (state === "none") {
    const lastDate = snapshot?.recovery?.date || null;
    const syncedToday = snapshot?.asOfDate === todayIso;
    if (!syncedToday && (lastDate || snapshot?.syncedAt)) state = "stale";
    drivers.push({ key: "noRecoveryData", level: "ease", value: null });
  }

  return {
    state,
    wellness: w,
    drivers,
    needsRest: drivers.some((d) => d.level === "rest"),
    needsEase: drivers.length > 0,
    hrvTrendLow,
    lowNights,
  };
}

// Garmin has several names for one kind of session, such as lap and open water swimming.
function sportFamily(sport) {
  const s = String(sport || "");
  if (/swim/.test(s)) return "swimming";
  if (/strength/.test(s)) return "strength";
  if (/walk|hik/.test(s)) return "walking";
  return s;
}

function isHardSession(activity) {
  const r = RULES.hardSession;
  return num(activity.trainingLoad) >= r.load || num(activity.aerobicTe) >= r.aerobicTe || num(activity.rpe) >= r.rpe;
}

// Reasons to rest today, most important first. The weekly plan and the Today suggestion both use this.
function restReasons({ load, recovery, yesterdayHard, consecutiveDays }) {
  const byKey = (key) => recovery.drivers.find((d) => d.key === key && d.level === "rest");
  return [
    byKey("sleep"),
    byKey("bodyBattery"),
    byKey("stress"),
    // The ratio never calls a rest day on its own: something else has to agree.
    load.state === "high" &&
    (recovery.drivers.some((d) => d.key !== "noRecoveryData") || yesterdayHard || consecutiveDays >= RULES.streak.easeDays)
      ? { key: "load", value: load.acwr }
      : null,
    consecutiveDays >= RULES.streak.restDays ? { key: "streak", value: consecutiveDays } : null,
    byKey("restingHr"),
    byKey("hrvTrend"),
  ].filter(Boolean);
}

// Pairs each open workout with an unused activity of the same sport on the same day.
function matchActivitiesToWorkouts(workouts, activities) {
  const used = new Set((workouts || []).map((w) => w.loggedActivityId).filter(Boolean).map(String));
  const matches = new Map();
  for (const wk of workouts || []) {
    if (wk.loggedActivityId) continue;
    const act = (activities || []).find(
      (a) => a.date && a.date === wk.date && sportFamily(a.sport) === sportFamily(wk.sport) && !used.has(String(a.id))
    );
    if (!act) continue;
    used.add(String(act.id));
    matches.set(wk, act);
  }
  return matches;
}

module.exports = {
  RULES,
  num,
  daysBetweenIso,
  determinePhase,
  describeIntensity,
  currentWellness,
  isLowHrvStatus,
  assessLoad,
  assessRecovery,
  isHardSession,
  restReasons,
  matchActivitiesToWorkouts,
};
