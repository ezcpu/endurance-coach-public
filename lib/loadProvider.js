// Training load calculation and provider adapter (ATL, CTL, TSB, ACWR).

const { RULES, num } = require("./coach/rules");

const DAY = 86400000;
const CALCULATED = "calculated_7d_28d";

function parseIsoUtc(dateStr) {
  const [y, m, d] = String(dateStr || "").split("-").map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d);
}

const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Groups activities by day up to `endIso`. Later dates are ignored, and an activity without a
 * load value is counted as missing instead of as a zero-load session.
 */
function groupLoadByDay(activities, endIso) {
  const byDate = new Map();
  let firstDate = null;
  let activityCount = 0;
  let missingLoadCount = 0;

  for (const a of activities || []) {
    if (!a?.date || parseIsoUtc(a.date) == null || a.date > endIso) continue;
    activityCount += 1;
    if (!firstDate || a.date < firstDate) firstDate = a.date;
    const row = byDate.get(a.date) || { run: 0, bike: 0, other: 0, count: 0, missing: 0 };
    row.count += 1;
    const load = num(a.trainingLoad);
    if (load == null || load <= 0) {
      row.missing += 1;
      missingLoadCount += 1;
    } else if (a.sport === "running") row.run += load;
    else if (a.sport === "cycling") row.bike += load;
    else row.other += load;
    byDate.set(a.date, row);
  }
  return { byDate, firstDate, activityCount, missingLoadCount };
}

// The one place ATL and CTL are calculated: 7-day sum, and 28-day sum / 4 (weekly units).
function loadWindow(byDate, endMs) {
  let sum7 = 0;
  let sum28 = 0;
  let missingLoad = 0;
  for (let k = 0; k < 28; k++) {
    const r = byDate.get(isoOf(endMs - k * DAY));
    if (!r) continue;
    const v = r.run + r.bike + r.other;
    sum28 += v;
    if (k < 7) sum7 += v;
    missingLoad += r.missing;
  }
  return { atl: Math.round(sum7), ctl: Math.round(sum28 / 4), missingLoad };
}

/**
 * Rolling 7-day acute load vs. 28-day weekly average baseline.
 * The ratio is only given when there is a full 28-day history to compare against.
 */
function calculateRolling7d28d(activities, todayIso, existingTs = {}) {
  const { byDate, firstDate, activityCount, missingLoadCount } = groupLoadByDay(activities, todayIso);
  const endMs = parseIsoUtc(todayIso);
  const historyDays = firstDate && endMs != null ? Math.round((endMs - parseIsoUtc(firstDate)) / DAY) + 1 : 0;
  const partial = historyDays < RULES.load.minHistoryDays;
  const hasLoads = activityCount > missingLoadCount;
  const win = hasLoads ? loadWindow(byDate, endMs) : { atl: null, ctl: null, missingLoad: missingLoadCount };

  const acwr = !partial && win.ctl > 0 ? Number((win.atl / win.ctl).toFixed(2)) : null;
  const acwrStatus =
    acwr == null ? "INSUFFICIENT_DATA" : acwr < RULES.load.low ? "LOW" : acwr <= RULES.load.high ? "OPTIMAL" : "HIGH";

  return {
    ...existingTs,
    atl: win.atl,
    ctl: win.ctl,
    acwr,
    acwrStatus,
    partial,
    historyDays,
    missingLoad28d: win.missingLoad,
    sources: {
      atl: CALCULATED,
      ctl: CALCULATED,
      acwr: CALCULATED,
      status: existingTs.sources?.status || "watch_manual",
    },
  };
}

/**
 * Placeholder adapter for a future direct Garmin-sourced training status payload.
 */
function resolveGarminDirect(garminStatusPayload, existingTs = {}) {
  if (!garminStatusPayload) return existingTs;
  return {
    ...existingTs,
    ...garminStatusPayload,
    sources: {
      atl: "garmin",
      ctl: "garmin",
      acwr: "garmin",
      status: "garmin",
    },
  };
}

function resolveTrainingLoad({ provider = "calculated", activities, todayIso, existingTs, garminPayload }) {
  if (provider === "garmin" && garminPayload) {
    return resolveGarminDirect(garminPayload, existingTs);
  }
  return calculateRolling7d28d(activities, todayIso, existingTs);
}

/**
 * Loads far outside the athlete's own range (Tukey's outer fence: Q3 + 3 × IQR), for review.
 * They stay in every total, because a long event is a valid reason for one.
 */
function findUnusualLoads(activities) {
  const loaded = (activities || []).filter((a) => a?.date && num(a.trainingLoad) > 0);
  if (loaded.length < 20) return [];
  const sorted = loaded.map((a) => num(a.trainingLoad)).sort((a, b) => a - b);
  const q = (p) => sorted[Math.floor(p * (sorted.length - 1))];
  const fence = q(0.75) + 3 * (q(0.75) - q(0.25));
  return loaded
    .filter((a) => num(a.trainingLoad) > fence)
    .map((a) => ({ id: a.id, date: a.date, title: a.title || null, trainingLoad: num(a.trainingLoad) }));
}

/**
 * Daily ATL / CTL / TSB series built only from real activity load. TSB = CTL - ATL.
 * Rows are flagged `partial` until a full 28-day lookback exists, so nothing is extrapolated.
 */
function buildLoadSeries(activities, endIso, days = 180) {
  const { byDate, firstDate, activityCount, missingLoadCount } = groupLoadByDay(activities, endIso);
  const coverage = {
    firstActivityDate: firstDate,
    activityCount,
    missingLoadCount,
    days,
    unusualLoads: findUnusualLoads(activities),
  };
  const endMs = parseIsoUtc(endIso);
  if (!firstDate || endMs == null) return { series: [], coverage };

  const fullStartMs = parseIsoUtc(firstDate) + (RULES.load.minHistoryDays - 1) * DAY;
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const ms = endMs - i * DAY;
    const { atl, ctl } = loadWindow(byDate, ms);
    const day = byDate.get(isoOf(ms)) || { run: 0, bike: 0, other: 0, count: 0, missing: 0 };
    series.push({
      date: isoOf(ms),
      atl,
      ctl,
      tsb: ctl - atl,
      runLoad: Math.round(day.run),
      bikeLoad: Math.round(day.bike),
      otherLoad: Math.round(day.other),
      activityCount: day.count,
      missingLoad: day.missing,
      partial: ms < fullStartMs,
    });
  }
  return { series, coverage };
}

// Change in the 28-day base over 14 calendar days, or null without full history on both days.
function ctlChange14d(activities, todayIso) {
  const { series } = buildLoadSeries(activities, todayIso, 15);
  if (series.length < 15 || series[0].partial) return null;
  return series[14].ctl - series[0].ctl;
}

module.exports = {
  resolveTrainingLoad,
  calculateRolling7d28d,
  buildLoadSeries,
  ctlChange14d,
};
