// Race time estimates from VO2 max (Daniels' VDOT formula), slowed when running volume is low.
// These are the app's own estimates, not Garmin's race predictor.

const { num } = require("./coach/rules");

// Change this whenever the calculation changes, so trends never compare two methods.
const PREDICTION_METHOD = "vdot_volume_v1";

// Weekly km that needs no adjustment, and the largest slowdown at zero volume.
const ANCHORS = [
  { key: "5k", km: 5, fullWeeklyKm: 25, maxPenalty: 0.12 },
  { key: "10k", km: 10, fullWeeklyKm: 35, maxPenalty: 0.2 },
  { key: "halfMarathon", km: 21.0975, fullWeeklyKm: 50, maxPenalty: 0.32 },
  { key: "marathon", km: 42.195, fullWeeklyKm: 75, maxPenalty: 0.42 },
];

// Outside this range the formula or the volume adjustment has nothing to stand on.
const MIN_KM = 3;
const MAX_KM = 43;

function formatClock(totalSec) {
  const sec = Math.max(0, Math.round(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function vdotRaceSeconds(vo2Max, distanceMeters) {
  let lo = 10;
  let hi = 480;
  for (let i = 0; i < 42; i++) {
    const mid = (lo + hi) / 2;
    const v = distanceMeters / mid;
    const vo2 = -4.6 + 0.182258 * v + 0.000104 * v * v;
    const pct = 0.8 + 0.1894393 * Math.exp(-0.012778 * mid) + 0.2989558 * Math.exp(-0.1932605 * mid);
    if (vo2 / pct > vo2Max) lo = mid;
    else hi = mid;
  }
  return ((lo + hi) / 2) * 60;
}

// Between two standard distances, blend their volume settings by log distance.
function volumeSettings(km) {
  if (km <= ANCHORS[0].km) return ANCHORS[0];
  const last = ANCHORS[ANCHORS.length - 1];
  if (km >= last.km) return last;
  const i = ANCHORS.findIndex((a) => a.km > km);
  const a = ANCHORS[i - 1];
  const b = ANCHORS[i];
  const t = Math.log(km / a.km) / Math.log(b.km / a.km);
  return {
    fullWeeklyKm: a.fullWeeklyKm + t * (b.fullWeeklyKm - a.fullWeeklyKm),
    maxPenalty: a.maxPenalty + t * (b.maxPenalty - a.maxPenalty),
  };
}

function runningVolume(activities, todayIso) {
  const [y, m, d] = String(todayIso).split("-").map(Number);
  const cutoffIso = new Date(Date.UTC(y, m - 1, d - 27)).toISOString().slice(0, 10);
  let km = 0;
  let runs = 0;
  let missingDistance = 0;
  for (const a of activities || []) {
    if (a.sport !== "running" || !a.date || a.date < cutoffIso || a.date > todayIso) continue;
    runs += 1;
    const dist = num(a.distanceKm);
    if (dist > 0) km += dist;
    else missingDistance += 1;
  }
  return { weeklyRunKm: km / 4, runs, missingDistance };
}

function estimateSeconds(vo2Max, km, weeklyRunKm) {
  // "10" and "21.1" typed into a race form mean the standard distances.
  const standard = ANCHORS.find((a) => Math.abs(a.km - km) / a.km <= 0.005);
  const dist = standard ? standard.km : km;
  const { fullWeeklyKm, maxPenalty } = standard || volumeSettings(dist);
  const shortfall = Math.max(0, 1 - weeklyRunKm / fullWeeklyKm);
  const adjustment = maxPenalty * Math.pow(shortfall, 1.15);
  return {
    seconds: vdotRaceSeconds(vo2Max, dist * 1000) * (1 + adjustment),
    adjustmentPct: Number((adjustment * 100).toFixed(1)),
  };
}

function validVo2Max(vo2Max) {
  const v = num(vo2Max);
  return v != null && v >= 20 && v <= 90 ? v : null;
}

/** Times for the four standard distances, with the inputs behind them. */
function estimateRacePredictions(vo2Max, activities, todayIso) {
  const v = validVo2Max(vo2Max);
  if (v == null) return null;
  const vol = runningVolume(activities, todayIso);
  const predictions = {};
  for (const a of ANCHORS) predictions[a.key] = formatClock(estimateSeconds(v, a.km, vol.weeklyRunKm).seconds);
  return {
    predictions,
    meta: {
      method: PREDICTION_METHOD,
      vo2Max: v,
      weeklyRunKm: Number(vol.weeklyRunKm.toFixed(1)),
      runs28d: vol.runs,
      runsMissingDistance: vol.missingDistance,
    },
  };
}

/** One estimate per race, for that race's real distance. */
function estimateGoalPredictions(goals, vo2Max, activities, todayIso) {
  const v = validVo2Max(vo2Max);
  const vol = runningVolume(activities, todayIso);
  const out = {};
  for (const g of goals || []) {
    const km = num(g?.distanceKm);
    // Estimates come from running fitness, so they say nothing about a ride
    if (!g?.id || km == null || km <= 0 || g.sport === "cycling") continue;
    const inputs = { vo2Max: v, weeklyRunKm: Number(vol.weeklyRunKm.toFixed(1)) };
    const none = (sufficiency) => ({ time: null, seconds: null, method: PREDICTION_METHOD, inputs, sufficiency });
    if (v == null) out[g.id] = none("no_vo2max");
    else if (km < MIN_KM || km > MAX_KM) out[g.id] = none("distance_out_of_range");
    else {
      const { seconds, adjustmentPct } = estimateSeconds(v, km, vol.weeklyRunKm);
      out[g.id] = {
        time: formatClock(seconds),
        seconds: Math.round(seconds),
        method: PREDICTION_METHOD,
        inputs,
        volumeAdjustmentPct: adjustmentPct,
        sufficiency: adjustmentPct > 0 ? "low_volume" : "ok",
      };
    }
  }
  return out;
}

module.exports = { estimateRacePredictions, estimateGoalPredictions };
