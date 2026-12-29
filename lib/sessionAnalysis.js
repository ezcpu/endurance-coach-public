// Turns a parsed .fit file into the numbers a coach would look at. Only figures are returned:
// nothing about the route or where the session took place.

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const clock = (sec) => {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// Heart rate drift compares output per heartbeat between the two halves. It only means
// something for a long enough, evenly paced effort.
const MIN_DRIFT_SECONDS = 20 * 60;
const MAX_UNEVENNESS = 0.15;

function climbed(points) {
  let gain = 0;
  let from = null;
  for (const p of points) {
    if (p.alt == null) continue;
    if (from == null || p.alt < from) from = p.alt;
    // Small wobbles are barometer noise
    else if (p.alt - from >= 2) {
      gain += p.alt - from;
      from = p.alt;
    }
  }
  return Math.round(gain);
}

function halves(series, usePower) {
  const output = (p) => (usePower ? p.pwr : p.spd);
  const moving = series.filter((p) => output(p) > (usePower ? 0 : 0.5));
  if (!moving.length) return null;
  const middle = (series[0].t + series[series.length - 1].t) / 2;
  const side = (first) => {
    const list = moving.filter((p) => (first ? p.t <= middle : p.t > middle));
    const beating = list.filter((p) => p.hr > 0);
    return {
      points: beating.length,
      output: mean(beating.map(output)),
      hr: mean(beating.map((p) => p.hr)),
      cadence: mean(list.map((p) => p.cad).filter((c) => c > 0)),
      climbM: climbed(series.filter((p) => (first ? p.t <= middle : p.t > middle))),
    };
  };
  const values = moving.map(output);
  const avg = mean(values);
  const unevenness = Math.sqrt(mean(values.map((v) => (v - avg) ** 2))) / avg;
  return { first: side(true), second: side(false), unevenness };
}

function sessionMetrics(parsed) {
  const series = Array.isArray(parsed?.series) ? parsed.series : [];
  if (series.length < 10) return null;
  const sport = parsed.sport;
  const usePower = sport === "cycling" && series.some((p) => p.pwr > 0);
  const seconds = series[series.length - 1].t - series[0].t;
  const half = halves(series, usePower);

  let driftPct = null;
  let driftSkipped = null;
  if (!half || half.first.points < 10 || half.second.points < 10) driftSkipped = "not enough heart rate data";
  else if (seconds < MIN_DRIFT_SECONDS) driftSkipped = "session under 20 minutes";
  else if (half.unevenness > MAX_UNEVENNESS) driftSkipped = "effort too uneven (intervals, hills or stops)";
  else {
    const before = half.first.output / half.first.hr;
    const after = half.second.output / half.second.hr;
    driftPct = Number((((before - after) / before) * 100).toFixed(1));
  }

  const unit = parsed.splitUnitM || 1000;
  const fullSplits = (parsed.splits || []).filter((s) => s.distanceM >= unit - 5);
  const laps = parsed.laps || [];
  // Auto laps of one length say nothing the splits do not
  const ownLaps =
    laps.length > 1 && laps.length <= 30 && !laps.slice(0, -1).every((l) => Math.abs(l.distanceM - laps[0].distanceM) < 30);

  return {
    sport,
    seconds,
    usePower,
    driftPct,
    driftSkipped,
    half,
    splitUnitM: unit,
    splits: fullSplits,
    laps: ownLaps ? laps : [],
    ride: parsed.ride || null,
  };
}

const speedText = (mps, sport) => (sport === "cycling" ? `${(mps * 3.6).toFixed(1)} km/h` : `${clock(1000 / mps)}/km`);

// The detailed block for one session
function describeSession(metrics) {
  if (!metrics) return "";
  const { sport, half, usePower, splits, laps, ride } = metrics;
  const lines = [];
  if (half && half.first.hr && half.second.hr) {
    const out = (side) => (usePower ? `${Math.round(side.output)}W` : speedText(side.output, sport));
    const cadence = (side) => (side.cadence ? `, cadence ${Math.round(side.cadence)}` : "");
    const climb = (side) => (side.climbM >= 15 ? `, climbed ${side.climbM}m` : "");
    const show = (side) => `${out(side)} at ${Math.round(side.hr)} bpm${cadence(side)}${climb(side)}`;
    lines.push(`First half: ${show(half.first)} | Second half: ${show(half.second)}`);
  }
  lines.push(
    metrics.driftPct != null
      ? `Heart rate drift (output per beat, first half vs second): ${metrics.driftPct}%`
      : `Heart rate drift: not judged, ${metrics.driftSkipped}`
  );
  if (sport !== "cycling" && splits.length) {
    lines.push(
      `${metrics.splitUnitM / 1000} km splits: ${splits
        .slice(0, 45)
        .map((s) => `${clock(metrics.splitUnitM / s.speedMps)}${s.avgHrBpm ? ` (${s.avgHrBpm})` : ""}`)
        .join(", ")}`
    );
  }
  if (ride?.efforts?.length) {
    const best = ride.efforts
      .filter((e) => [5, 60, 300, 1200, 3600].includes(e.sec))
      .map((e) => `${e.sec < 60 ? `${e.sec}s` : `${e.sec / 60}min`} ${e.watts != null ? `${e.watts}W` : speedText(e.speedMps, sport)}`);
    lines.push(`Best efforts: ${best.join(", ")}`);
    if (ride.normalisedW) {
      lines.push(`Variability index ${ride.variability}, coasting ${ride.coastingPct ?? "—"}% of moving time`);
    }
  }
  if (laps.length) {
    lines.push(
      `Watch laps: ${laps
        .map((l) => `${l.distanceM}m in ${clock(l.durationSec)}${l.avgPowerW ? ` ${l.avgPowerW}W` : ""}${l.avgHrBpm ? ` HR ${l.avgHrBpm}` : ""}`)
        .join("; ")}`
    );
  }
  return lines.join("\n");
}

// One line, for lists of sessions
function summariseSession(metrics) {
  if (!metrics) return "";
  const bits = [];
  if (metrics.driftPct != null) bits.push(`HR drift ${metrics.driftPct}%`);
  const twenty = metrics.ride?.efforts?.find((e) => e.sec === 1200 && e.watts != null);
  if (twenty) bits.push(`best 20min ${twenty.watts}W`);
  if (metrics.sport !== "cycling" && metrics.splits.length > 2) {
    const paces = metrics.splits.map((s) => metrics.splitUnitM / s.speedMps);
    bits.push(`splits ${clock(Math.min(...paces))} to ${clock(Math.max(...paces))}`);
  }
  return bits.join(", ");
}

// Earlier sessions of the same sport and a similar length, newest first
function comparableSessions(act, activities, limit = 6) {
  const length = Number(act.durationSeconds) || 0;
  return (activities || [])
    .filter(
      (a) =>
        a.sport === act.sport &&
        String(a.id) !== String(act.id) &&
        a.date &&
        a.date <= act.date &&
        length > 0 &&
        Math.abs((Number(a.durationSeconds) || 0) - length) / length <= 0.35
    )
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, limit);
}

module.exports = { sessionMetrics, describeSession, summariseSession, comparableSessions };
