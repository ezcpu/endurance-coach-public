// Formats athlete metrics, multi-week trends, and a 14-day schedule table for coach context.

const { buildMorningVerdict } = require("../verdictBuilder");
const { addDaysIso, weekdayShort } = require("../workoutPlanner");
const { num, describeIntensity } = require("./rules");
const { resolveProfile, phaseFor, sportJumpsFor } = require("./profile");

// "8.20 km, 48:00", with missing parts named instead of printed as 0 or null.
function formatDistanceDuration(act) {
  const km = num(act?.distanceKm);
  return `${km > 0 ? `${km} km` : "no distance"}, ${act?.duration || "no duration"}`;
}

function computeTsb(ts) {
  const atl = num(ts?.atl);
  const ctl = num(ts?.ctl);
  return atl != null && ctl != null ? Math.round(ctl - atl) : null;
}

const SOURCE_LABELS = { hrv: "HRV", sleep: "sleep", dailySummary: "daily summary", activities: "activities" };

// Names what is missing from the last sync, so the coach does not treat old values as current.
function formatMissingSources(dataStatus) {
  const missing = Object.entries(SOURCE_LABELS)
    .filter(([key]) => dataStatus?.[key] && dataStatus[key].status !== "ok")
    .map(([key, label]) => {
      const { status, dataDate } = dataStatus[key];
      return `${label} ${status === "failed" ? "could not be fetched" : "returned nothing"}${dataDate ? ` (latest ${dataDate})` : ""}`;
    });
  return missing.length ? `Missing from the last sync: ${missing.join("; ")}. Do not present older values as today's.` : null;
}

function formatLastKnown(rec) {
  const known = rec.lastKnown || {};
  const bits = [
    known.hrv ? `HRV ${known.hrv.hrvMs ?? "—"} ms (${known.hrv.date})` : null,
    known.sleep ? `sleep ${known.sleep.sleepHours ?? "—"} h (${known.sleep.date})` : null,
    known.daily ? `resting HR ${known.daily.restingHrBpm ?? "—"} bpm (${known.daily.date})` : null,
  ].filter(Boolean);
  return bits.length ? `Older readings, for reference only: ${bits.join(", ")}` : null;
}

function getTimezone() {
  return (process.env.TZ || "UTC").trim() || "UTC";
}

function getLocalClockParts(now = new Date()) {
  const tz = getTimezone();
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const pick = (t) => parts.find((p) => p.type === t)?.value;
    return {
      isoDate: `${pick("year")}-${pick("month")}-${pick("day")}`,
      hour: Number(pick("hour")) % 24,
      minute: Number(pick("minute")),
      tz,
    };
  } catch {
    return {
      isoDate: now.toISOString().slice(0, 10),
      hour: now.getUTCHours(),
      minute: now.getUTCMinutes(),
      tz: "UTC",
    };
  }
}

function getLocalTodayIso(now = new Date()) {
  const tz = getTimezone();
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function getLocalIsoForDate(dateObj) {
  const dt = dateObj instanceof Date ? dateObj : new Date(dateObj);
  if (Number.isNaN(dt.getTime())) return null;
  return getLocalTodayIso(dt);
}

function weekdayLong(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!m) return "";
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return names[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()];
}

function formatDateWithWeekday(isoDate, { long = false } = {}) {
  const raw = String(isoDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw || "unknown";
  const day = long ? weekdayLong(raw) : weekdayShort(raw);
  return day ? `${day}, ${raw}` : raw;
}

function getLocalNowContext(now = new Date()) {
  const clock = getLocalClockParts(now);
  const hh = String(clock.hour).padStart(2, "0");
  const mm = String(clock.minute).padStart(2, "0");
  return {
    isoDate: clock.isoDate,
    weekdayLong: weekdayLong(clock.isoDate),
    weekdayShort: weekdayShort(clock.isoDate),
    timeStr: `${hh}:${mm}`,
    tz: clock.tz,
  };
}

function daysUntil(dateStr, fromIso = getLocalTodayIso()) {
  const [fy, fm, fd] = String(fromIso || "").split("-").map(Number);
  const [y, m, d] = String(dateStr || "").split("-").map(Number);
  if (!fy || !fm || !fd || !y || !m || !d) return null;
  const todayUtc = Date.UTC(fy, fm - 1, fd);
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}

function formatDurationHm(totalSeconds) {
  const mins = Math.round((Number(totalSeconds) || 0) / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

function formatPaceFromSecPerKm(secPerKm) {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return "—";
  const s = Math.round(secPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}/km`;
}

function formatSyncFreshness(syncedAt, recoveryDate, todayIso) {
  const bits = [];
  if (syncedAt) {
    const ms = Date.parse(syncedAt);
    if (Number.isFinite(ms)) {
      const ageMin = Math.max(0, Math.round((Date.now() - ms) / 60_000));
      if (ageMin < 60) bits.push(`synced ${ageMin}m ago`);
      else if (ageMin < 24 * 60) bits.push(`synced ${(ageMin / 60).toFixed(1)}h ago`);
      else bits.push(`STALE: synced ${(ageMin / 1440).toFixed(1)}d ago`);
    }
  } else {
    bits.push("STALE: never synced");
  }
  if (recoveryDate && /^\d{4}-\d{2}-\d{2}$/.test(recoveryDate) && recoveryDate < todayIso) {
    const lag = daysUntil(todayIso, recoveryDate);
    if (lag != null && lag >= 1) {
      bits.push(`recovery date lags today by ${lag}d (latest ${recoveryDate})`);
    }
  }
  return bits.join(" | ");
}

function formatHrZoneSummaryLine(label, zoneObj) {
  if (!zoneObj || !Array.isArray(zoneObj.zones)) return null;
  const zStr = zoneObj.zones
    .map((z) => `Z${z.z} ${z.min}${z.max ? `–${z.max}` : "+"}`)
    .join(", ");
  const meta = [
    zoneObj.lthr ? `LTHR ${zoneObj.lthr}` : null,
    zoneObj.maxHr ? `Max ${zoneObj.maxHr}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return `- ${label}${meta ? ` (${meta} bpm)` : ""}: ${zStr} bpm`;
}

function summarizeActivityWindow(activities, endIso, windowDays, offsetDays = 0) {
  const windowEnd = addDaysIso(endIso, -offsetDays);
  const windowStart = addDaysIso(windowEnd, -(windowDays - 1));
  const matched = (activities || []).filter(
    (a) => a?.date && a.date >= windowStart && a.date <= windowEnd
  );

  let runCount = 0;
  let runKm = 0;
  let runSec = 0;
  let bikeCount = 0;
  let bikeKm = 0;
  let bikeSec = 0;
  let totalSec = 0;
  let totalLoad = 0;

  let runEffSum = 0;
  let runEffCount = 0;
  let runPaceSecSum = 0;
  let runHrSum = 0;

  let bikeEffSum = 0;
  let bikeEffCount = 0;
  let bikeWattSum = 0;
  let bikeHrSum = 0;

  for (const a of matched) {
    const km = Number(a.distanceKm) || 0;
    const sec = Number(a.durationSeconds) || 0;
    const load = Number(a.trainingLoad) || 0;
    const hr = Number(a.avgHrBpm) || 0;
    const watts = Number(a.avgPowerW) || 0;
    totalSec += sec;
    totalLoad += load;

    if (a.sport === "running") {
      runCount += 1;
      runKm += km;
      runSec += sec;
      if (km >= 2 && sec > 0 && hr >= 90 && hr <= 210) {
        const speedMPerMin = (km * 1000) / (sec / 60);
        runEffSum += speedMPerMin / hr;
        runPaceSecSum += sec / km;
        runHrSum += hr;
        runEffCount += 1;
      }
    } else if (a.sport === "cycling") {
      bikeCount += 1;
      bikeKm += km;
      bikeSec += sec;
      if (watts >= 40 && sec >= 600 && hr >= 80 && hr <= 210) {
        bikeEffSum += watts / hr;
        bikeWattSum += watts;
        bikeHrSum += hr;
        bikeEffCount += 1;
      }
    }
  }

  return {
    startIso: windowStart,
    endIso: windowEnd,
    count: matched.length,
    runCount,
    runKm: Number(runKm.toFixed(1)),
    runSec,
    bikeCount,
    bikeKm: Number(bikeKm.toFixed(1)),
    bikeSec,
    totalSec,
    totalLoad: Math.round(totalLoad),
    runEff: runEffCount > 0
      ? {
          n: runEffCount,
          avgPaceSec: runPaceSecSum / runEffCount,
          avgHr: Math.round(runHrSum / runEffCount),
          ef: Number((runEffSum / runEffCount).toFixed(3)),
        }
      : null,
    bikeEff: bikeEffCount > 0
      ? {
          n: bikeEffCount,
          avgW: Math.round(bikeWattSum / bikeEffCount),
          avgHr: Math.round(bikeHrSum / bikeEffCount),
          ef: Number((bikeEffSum / bikeEffCount).toFixed(2)),
        }
      : null,
  };
}

function buildMultiWeekTrendsSection(activities, todayIso) {
  const list = Array.isArray(activities) ? activities : [];
  if (list.length === 0) return null;

  const w7 = summarizeActivityWindow(list, todayIso, 7, 0);
  const prev7 = summarizeActivityWindow(list, todayIso, 7, 7);
  const w28 = summarizeActivityWindow(list, todayIso, 28, 0);
  const prev28 = summarizeActivityWindow(list, todayIso, 28, 28);

  const lines = [];
  const loadDelta7 = prev7.totalLoad > 0 ? w7.totalLoad - prev7.totalLoad : null;
  const loadDelta7Str = loadDelta7 != null ? ` (${loadDelta7 >= 0 ? "+" : ""}${loadDelta7} vs prior 7d)` : "";
  lines.push(
    `- Last 7d: ${w7.count} sessions (${formatDurationHm(w7.totalSec)}), Run ${w7.runKm} km (${w7.runCount}), Bike ${w7.bikeKm} km (${w7.bikeCount}), Load ${w7.totalLoad}${loadDelta7Str}`
  );

  const sportTimeTotal = w28.runSec + w28.bikeSec;
  const splitStr = sportTimeTotal > 0
    ? ` | Time split: Run ${Math.round((w28.runSec / sportTimeTotal) * 100)}% / Bike ${Math.round((w28.bikeSec / sportTimeTotal) * 100)}%`
    : "";
  const weeklyRunAvg = (w28.runKm / 4).toFixed(1);
  const weeklyBikeAvg = (w28.bikeKm / 4).toFixed(1);
  lines.push(
    `- Last 28d: ${w28.count} sessions (${formatDurationHm(w28.totalSec)}), Run ${w28.runKm} km (${weeklyRunAvg} km/wk, ${w28.runCount} runs), Bike ${w28.bikeKm} km (${weeklyBikeAvg} km/wk, ${w28.bikeCount} rides), Load ${w28.totalLoad}${splitStr}`
  );

  if (prev28.count > 0) {
    const runDeltaPct = prev28.runKm > 0 ? Math.round(((w28.runKm - prev28.runKm) / prev28.runKm) * 100) : null;
    const loadDeltaPct = prev28.totalLoad > 0 ? Math.round(((w28.totalLoad - prev28.totalLoad) / prev28.totalLoad) * 100) : null;
    const runCmp = runDeltaPct != null ? `, Run km ${runDeltaPct >= 0 ? "+" : ""}${runDeltaPct}%` : "";
    const loadCmp = loadDeltaPct != null ? `, Load ${loadDeltaPct >= 0 ? "+" : ""}${loadDeltaPct}%` : "";
    lines.push(
      `- Prior 28d (weeks 5–8 ago): ${prev28.count} sessions (${formatDurationHm(prev28.totalSec)}), Run ${prev28.runKm} km, Bike ${prev28.bikeKm} km, Load ${prev28.totalLoad} -> 4w trend:${runCmp}${loadCmp}`
    );
  }

  // Aerobic efficiency trends (real recorded HR-backed runs/rides only)
  const effBits = [];
  if (w28.runEff) {
    let cmp = "";
    if (prev28.runEff) {
      const pct = (((w28.runEff.ef - prev28.runEff.ef) / prev28.runEff.ef) * 100).toFixed(1);
      cmp = ` vs prior 28d ${formatPaceFromSecPerKm(prev28.runEff.avgPaceSec)} @ ${prev28.runEff.avgHr} bpm (EF ${prev28.runEff.ef}, ${Number(pct) >= 0 ? "+" : ""}${pct}%)`;
    }
    effBits.push(
      `Run (n=${w28.runEff.n}): avg ${formatPaceFromSecPerKm(w28.runEff.avgPaceSec)} @ ${w28.runEff.avgHr} bpm (EF ${w28.runEff.ef} m/min/bpm)${cmp}`
    );
  }
  if (w28.bikeEff) {
    let cmp = "";
    if (prev28.bikeEff) {
      const pct = (((w28.bikeEff.ef - prev28.bikeEff.ef) / prev28.bikeEff.ef) * 100).toFixed(1);
      cmp = ` vs prior 28d ${prev28.bikeEff.avgW}W @ ${prev28.bikeEff.avgHr} bpm (${prev28.bikeEff.ef} W/bpm, ${Number(pct) >= 0 ? "+" : ""}${pct}%)`;
    }
    effBits.push(
      `Bike (n=${w28.bikeEff.n}): avg ${w28.bikeEff.avgW}W @ ${w28.bikeEff.avgHr} bpm (${w28.bikeEff.ef} W/bpm)${cmp}`
    );
  }
  if (effBits.length > 0) {
    lines.push(`- Aerobic Efficiency (28d): ${effBits.join(" | ")}`);
  }

  return `Volume, Multisport & Efficiency Trends (calculated from ${list.length} archived activities):\n${lines.join("\n")}`;
}

function buildRecoveryTrajectorySection(historyDays) {
  const sorted = [...(historyDays || [])]
    .filter((d) => d?.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(-7);
  if (sorted.length < 2) return null;

  const lines = sorted.map((d) => {
    const bits = [
      d.hrvMs != null ? `HRV ${d.hrvMs}ms` : null,
      d.sleepHours != null ? `Sleep ${Number(d.sleepHours).toFixed(1)}h` : null,
      d.restingHrBpm != null ? `RHR ${d.restingHrBpm}` : null,
      d.bodyBatteryWake != null ? `WakeBB ${d.bodyBatteryWake}` : null,
      d.stressAvg != null ? `Stress ${d.stressAvg}` : null,
      d.ctl != null && d.atl != null ? `TSB ${Math.round(Number(d.ctl) - Number(d.atl))}` : null,
    ].filter(Boolean);
    return `- ${formatDateWithWeekday(d.date)}: ${bits.length ? bits.join(", ") : "no metrics"}`;
  });

  return `Recent 7-Day Recovery & Form Trajectory (chronological):\n${lines.join("\n")}`;
}

function buildAuthoritativeCalendarLines(snapshot, todayIso, numDays = 14) {
  const workouts = Array.isArray(snapshot.workouts) ? snapshot.workouts : [];
  const activities = Array.isArray(snapshot.activities) ? snapshot.activities : [];
  const goals = Array.isArray(snapshot.athlete?.goals) ? snapshot.athlete.goals : [];

  const workoutsByDate = new Map();
  for (const w of workouts) {
    if (!w?.date) continue;
    if (!workoutsByDate.has(w.date)) workoutsByDate.set(w.date, []);
    workoutsByDate.get(w.date).push(w);
  }
  const actsByDate = new Map();
  for (const a of activities) {
    if (!a?.date) continue;
    if (!actsByDate.has(a.date)) actsByDate.set(a.date, []);
    actsByDate.get(a.date).push(a);
  }
  const raceByDate = new Map(goals.filter((g) => g?.date).map((g) => [g.date, g]));

  const lines = [];
  for (let offset = 0; offset < numDays; offset++) {
    const iso = addDaysIso(todayIso, offset);
    const dayName = weekdayLong(iso);
    const relTag = offset === 0 ? " [TODAY]" : offset === 1 ? " [TOMORROW]" : "";
    const entries = [];

    const race = raceByDate.get(iso);
    if (race) {
      entries.push(`RACE: ${race.name} (${race.distance}, target ${race.targetTime})`);
    }

    const dayActs = actsByDate.get(iso) || [];
    const loggedIds = new Set(dayActs.map((a) => String(a.id)));
    for (const a of dayActs) {
      entries.push(
        `LOGGED [${a.sport}] ${a.title} (${formatDistanceDuration(a)}${a.avgHrBpm ? `, avg HR ${a.avgHrBpm} bpm` : ""})`
      );
    }

    const dayWks = (workoutsByDate.get(iso) || []).filter(
      (w) => !(w.loggedActivityId && loggedIds.has(String(w.loggedActivityId)))
    );
    for (const w of dayWks) {
      const stateTag = w.completed ? "COMPLETED" : "PLANNED";
      entries.push(`${stateTag} [${w.sport}] ${w.title}${w.target ? ` (${w.target})` : ""}`);
    }

    const body = entries.length > 0 ? entries.join(" ; ") : "REST / OPEN (no workout scheduled)";
    lines.push(`- ${dayName}, ${iso}${relTag}: ${body}`);
  }
  return lines;
}

// What the athlete is training for, so advice fits it.
function describePurpose(snapshot, todayIso, lb) {
  const profile = resolveProfile(snapshot.athlete, todayIso);
  const phase = phaseFor(snapshot.athlete, todayIso).name;
  const lines = [];
  if (profile.mode === "track") {
    lines.push(
      "Purpose: TRACKING ONLY. Explain their data and recovery. Do not propose a plan, sessions, targets or a plan-update block unless they ask for one. You may mention once in a conversation that choosing a goal in Settings unlocks a plan."
    );
  } else {
    lines.push(
      profile.mode === "race"
        ? `Purpose: race training. Training phase: ${phase}.`
        : "Purpose: general fitness, with no race. Aim for consistency, mostly easy work and an easier week now and then. Do not use race phases or race language."
    );
    const mix = describeIntensity(lb.focus, phase, snapshot.workouts, todayIso).note;
    lines.push(`Intensity mix read against that: ${mix || "no difference from intent"}`);
  }
  if (profile.sports.length) lines.push(`Sports they do: ${profile.sports.join(", ")}. Do not suggest other sports.`);
  if (profile.days) lines.push(`Training days a week wanted: ${profile.days}.`);
  if (profile.mode === "race") {
    const mainSport = phaseFor(snapshot.athlete, todayIso).race?.sport || "running";
    lines.push(`Main sport for the target race: ${mainSport}. Other sports support it; say in a few words what each supporting session is for.`);
  }
  if (profile.mode !== "track") {
    lines.push("Sessions the athlete added themselves are fixed. Plan the rest of the week around them and count them towards it.");
  }
  if (profile.experience === "new") lines.push("New to training: use plain words and gentle steps.");
  for (const j of sportJumpsFor(snapshot, todayIso)) {
    lines.push(
      `${j.sport} is well up: ${j.recent} ${j.unit} in 7 days against a usual ${j.usual}. ${
        j.level === "limit" && profile.mode !== "track" ? "Do not add hard or long sessions in this sport; other sports are unaffected." : "Mention it as a caution."
      }`
    );
  }
  return lines.join("\n");
}

// The session on the app's Today screen, so chat starts from the same place.
function describeTodayCard(snapshot, historyDays, todayIso) {
  const verdict = buildMorningVerdict(snapshot, historyDays, todayIso);
  if (verdict.profile.mode === "track") return null;
  const todays = (snapshot.workouts || []).filter((w) => w.date === todayIso);
  const planned = todays.find((w) => !w.completed) || todays[0];
  const card = planned || verdict.suggestion;
  const source = planned ? "from their calendar" : "suggested by app rules, not on their calendar";
  const reason = card.why ? ` Reason: ${card.why}` : "";
  const caution = verdict.caution ? ` Caution shown: ${verdict.caution}` : "";
  const done = planned?.completed || verdict.trainedToday ? " They have already trained or completed it today." : "";
  return `Today's card in the app (${source}): "${card.title}"${card.target ? `, ${card.target}` : ""}.${reason}${caution}${done} Start from this. If you recommend something else for today, say that it differs from the card and why.`;
}

function buildCompactSnapshotSummary(
  snapshot,
  { todayIso = getLocalTodayIso(), historyDays = [], archiveActivities = null, sessionNotes = null } = {}
) {
  const ts = snapshot.trainingStatus || {};
  const lb = snapshot.loadBalance || {};
  const fit = snapshot.fitness || {};
  const pred = fit.racePredictions || {};
  const rec = snapshot.recovery || {};
  const hz = snapshot.hrZones || {};
  const goals = Array.isArray(snapshot.athlete?.goals) ? snapshot.athlete.goals : [];
  const activities = Array.isArray(snapshot.activities) ? snapshot.activities.slice(0, 8) : [];
  const workouts = Array.isArray(snapshot.workouts) ? snapshot.workouts : [];
  const trendActs = Array.isArray(archiveActivities) && archiveActivities.length > 0 ? archiveActivities : snapshot.activities || [];

  const freshness = formatSyncFreshness(snapshot.syncedAt, rec.date, todayIso);

  const tsbVal = computeTsb(ts);
  const tsbStr = tsbVal != null ? `, TSB ${tsbVal >= 0 ? "+" : ""}${tsbVal} (CTL − ATL)` : "";

  const goalLines = goals.map((g) => {
    const days = daysUntil(g.date, todayIso);
    const countdown = days != null ? `${days}d (${(days / 7).toFixed(1)}w) away` : g.date;
    return `- ${String(g.type || "race").toUpperCase()}: ${g.name} (${g.sport || "running"}, ${g.distance}) on ${formatDateWithWeekday(g.date, { long: true })} [${countdown}] | Target: ${g.targetTime} (${g.targetPacePerKm})`;
  });

  const zoneLines = [
    formatHrZoneSummaryLine("Running HR Zones", hz.running),
    formatHrZoneSummaryLine("Cycling HR Zones", hz.cycling),
  ].filter(Boolean);

  const activityLines = activities.map((a) => {
    const pace = a.avgPacePerKm ? `, pace ${a.avgPacePerKm}` : "";
    const hr = a.avgHrBpm ? `, avg HR ${a.avgHrBpm}${a.maxHrBpm ? `/${a.maxHrBpm}` : ""} bpm` : "";
    const pwr = a.avgPowerW ? `, ${a.avgPowerW}W` : "";
    const load = a.trainingLoad ? `, load ${a.trainingLoad}` : "";
    const te = a.aerobicTe != null ? `, TE ${a.aerobicTe}/${a.anaerobicTe ?? "—"}${a.trainingEffectLabel ? ` (${a.trainingEffectLabel})` : ""}` : "";
    const zones =
      Array.isArray(a.hrZonesSec) && a.hrZonesSec.some((s) => s > 0)
        ? `, HR zones(m) [${a.hrZonesSec.map((s, i) => `Z${i + 1}:${Math.round(s / 60)}`).join(" ")}]`
        : "";
    const dynBits = [
      a.cadence ? `${a.cadence}${a.sport === "running" ? "spm" : "rpm"}` : null,
      a.groundContactTimeMs ? `GCT ${a.groundContactTimeMs}ms` : null,
      a.strideLengthCm ? `stride ${a.strideLengthCm}cm` : null,
      a.fastestSplits?.["1k"] ? `best 1K ${a.fastestSplits["1k"]}` : null,
    ].filter(Boolean);
    const dyn = dynBits.length ? `, ${dynBits.join("/")}` : "";
    const feel = a.feel ? `, feel ${a.feel}` : "";
    const rpe = a.rpe != null ? `, RPE ${a.rpe}/10` : "";
    return `- ${formatDateWithWeekday(a.date)} [${a.sport}] ${a.title}: ${formatDistanceDuration(a)}${hr}${pace}${pwr}${load}${te}${zones}${dyn}${feel}${rpe}${sessionNotes?.get(String(a.id)) ? `\n  from the file: ${sessionNotes.get(String(a.id))}` : ""}`;
  });

  const base = snapshot.baselines || {};
  const baselineLine =
    base.daysRecorded >= 2
      ? `Personal ${base.windowDays}d Baselines: avg HRV ${base.avgHrvMs ?? "—"} ms, avg Sleep ${
          base.avgSleepHours ?? "—"
        } hrs, avg RHR ${base.avgRestingHrBpm ?? "—"} bpm${
          base.avgStress != null ? `, avg Stress ${base.avgStress}` : ""
        }${
          base.avgBodyBatteryWake != null ? `, avg Wake BB ${base.avgBodyBatteryWake}` : ""
        }${
          base.ctlDelta14d != null ? `, CTL 14d delta ${base.ctlDelta14d >= 0 ? "+" : ""}${base.ctlDelta14d}` : ""
        }`
      : null;

  const calendarLines = buildAuthoritativeCalendarLines(snapshot, todayIso, 14);
  const horizonIso = addDaysIso(todayIso, 13);
  const laterWorkouts = workouts
    .filter((w) => w?.date && w.date > horizonIso)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(0, 6)
    .map(
      (w) =>
        `- ${formatDateWithWeekday(w.date, { long: true })} [${w.sport}] ${w.title}${w.target ? ` (${w.target})` : ""} [${
          w.completed ? "completed" : "planned"
        }]`
    );
  const completedCount = workouts.filter((w) => w.completed).length;

  const hrvParts = [
    rec.hrvWeeklyAvgMs != null ? `7d avg ${rec.hrvWeeklyAvgMs} ms` : null,
    rec.hrvMs != null ? `last night ${rec.hrvMs} ms` : null,
    rec.hrvBaselineLow != null && rec.hrvBaselineHigh != null
      ? `baseline ${rec.hrvBaselineLow}–${rec.hrvBaselineHigh} ms`
      : null,
  ].filter(Boolean);

  const stageStr = rec.sleepStages
    ? ` (${[["Deep", "deepMin"], ["REM", "remMin"], ["Light", "lightMin"], ["Awake", "awakeMin"]]
        .map(([label, key]) => `${label} ${rec.sleepStages[key] != null ? `${rec.sleepStages[key]}m` : "—"}`)
        .join(", ")})`
    : "";
  const sleepNeedStr = rec.nextSleepNeedHours != null ? `, tonight's sleep need ${rec.nextSleepNeedHours}h` : "";
  const bb = rec.bodyBattery;
  const bbLine = bb
    ? `Body Battery: current ${bb.current ?? "—"}, wake ${bb.wake ?? "—"}, high/low ${bb.high ?? "—"}/${bb.low ?? "—"}, charged +${bb.charged ?? "—"} / drained -${bb.drained ?? "—"}${bb.sleepGain != null ? ` (sleep +${bb.sleepGain})` : ""}`
    : null;
  const st = rec.stress;
  const stressLine = st
    ? `Daily Stress: avg ${st.avg} (${st.qualifier || "—"}), max ${st.max ?? "—"}, rest ${st.restPct ?? "—"}%, high stress ${st.highPct ?? "—"}%`
    : null;
  const daily = rec.daily;
  const dailyLine = daily
    ? `Daily Activity: ${daily.steps ?? "—"} steps (goal ${daily.stepGoal ?? "—"}), intensity min ${daily.moderateMinutes ?? "—"} mod / ${daily.vigorousMinutes ?? "—"} vig`
    : null;
  const zoneDistStr =
    Array.isArray(lb.hrZonePct) && lb.hrZonePct.length === 5
      ? ` | 28d HR Zone Split: ${lb.hrZonePct.map((p, i) => `Z${i + 1} ${p}%`).join(", ")}`
      : "";

  const trendsSection = buildMultiWeekTrendsSection(trendActs, todayIso);
  const recoveryTrajectory = buildRecoveryTrajectorySection(historyDays);

  return [
    `Athlete Snapshot (as of ${formatDateWithWeekday(snapshot.asOfDate, { long: true })}, ${freshness}, device: ${snapshot.athlete?.device || "Garmin"}, plan source: ${snapshot.planMeta?.source || "garmin-auto"})`,
    goalLines.length ? `Goals:\n${goalLines.join("\n")}` : "Goals: none configured",
    zoneLines.length ? `Garmin Biometric HR Zones (ALWAYS use these exact bpm ranges when prescribing zones):\n${zoneLines.join("\n")}` : null,
    `Training Load (app-calculated; Garmin watch status "${ts.status ?? "—"}" is reference only, never base advice on it): ATL ${ts.atl ?? "—"}, CTL ${ts.ctl ?? "—"}${tsbStr}, ACWR ${ts.acwr ?? "—"} (${ts.acwrStatus ?? "—"}, load source: ${ts.sources?.acwr || "calculated_7d_28d"})${
      ts.partial ? `. Only ${ts.historyDays} days of history: 28 are needed, so CTL is understated and there is no ratio` : ""
    }`,
    `Load Balance (28d, calculated_28d_zones): Aerobic Low ${lb.aerobicLow ?? "—"}, Aerobic High ${lb.aerobicHigh ?? "—"}, Anaerobic ${lb.anaerobic ?? "—"}${zoneDistStr}`,
    describePurpose(snapshot, todayIso, lb),
    `Fitness: Run VO2 ${fit.runningVo2Max ?? "—"}, Bike VO2 ${fit.cyclingVo2Max ?? "—"} | App race estimates from VO2 max${
      fit.racePredictionsMeta ? ` and ${fit.racePredictionsMeta.weeklyRunKm} km/week running` : ""
    } (not Garmin's predictor): 5K ${pred["5k"] ?? "—"}, 10K ${pred["10k"] ?? "—"}, HM ${pred.halfMarathon ?? "—"}, M ${pred.marathon ?? "—"}`,
    formatMissingSources(snapshot.dataStatus),
    `Latest Recovery (${rec.date ? formatDateWithWeekday(rec.date, { long: true }) : "no data yet"}): HRV ${hrvParts.join(", ") || "—"} (${rec.hrvStatus ?? "—"}), Sleep ${rec.sleepHours ?? "—"} hrs${stageStr} (score ${rec.sleepScore ?? "—"}, ${rec.sleepQuality ?? "—"}${sleepNeedStr}), Resting HR ${rec.restingHrBpm ?? "—"} bpm${rec.restingHr7dAvg ? ` (7d avg ${rec.restingHr7dAvg})` : ""}`,
    formatLastKnown(rec),
    bbLine,
    stressLine,
    dailyLine,
    baselineLine,
    recoveryTrajectory,
    trendsSection,
    activityLines.length ? `Recent Activities (latest 8):\n${activityLines.join("\n")}` : "Recent Activities: none synced",
    `Authoritative 14-Day Calendar & Schedule (${completedCount}/${workouts.length} plan sessions completed; EVERY day is listed; NEVER invent workouts on REST / OPEN days and ALWAYS copy weekday + YYYY-MM-DD verbatim from this list):\n${calendarLines.join("\n")}`,
    describeTodayCard(snapshot, historyDays, todayIso),
    laterWorkouts.length ? `Later Planned Workouts (>14d out):\n${laterWorkouts.join("\n")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

function formatActivityForInsightPrompt(act, snapshot) {
  const zones = Array.isArray(act.hrZonesSec) && act.hrZonesSec.some((s) => s > 0)
    ? (() => {
        const tot = act.hrZonesSec.reduce((a, b) => a + b, 0) || 1;
        return act.hrZonesSec
          .map((s, i) => `Z${i + 1} ${Math.round(s / 60)}m (${Math.round((s / tot) * 100)}%)`)
          .join(", ");
      })()
    : "not available";
  const splits = act.fastestSplits
    ? Object.entries(act.fastestSplits)
        // Skip a split longer than the whole activity (Garmin sends some that are)
        .filter(([, v]) => !act.durationSeconds || !(String(v).split(":").reduce((s, p) => s * 60 + Number(p), 0) > act.durationSeconds))
        .map(([k, v]) => `${k.toUpperCase()} ${v}`).join(", ")
    : "none";
  const sportZoneCfg = act.sport === "cycling" ? snapshot?.hrZones?.cycling : snapshot?.hrZones?.running;
  const biometZones = sportZoneCfg
    ? `LTHR ${sportZoneCfg.lthr ?? "—"} bpm, Z1–Z5: ${(sportZoneCfg.zones || []).map((z, i) => `Z${i + 1}:${z.min}-${z.max}`).join(", ")}`
    : "not configured";

  return [
    `Activity: ${act.title || "Session"} (${act.sport || "unknown"}) on ${formatDateWithWeekday(act.date, { long: true })}`,
    `Core: ${num(act.distanceKm) > 0 ? `${num(act.distanceKm).toFixed(2)} km` : "distance —"}, duration ${act.duration || "—"}, pace ${act.avgPacePerKm || "—"}, avg HR ${act.avgHrBpm ?? "—"} bpm, max HR ${act.maxHrBpm ?? "—"} bpm`,
    `Load & Effect: Exercise Load ${act.trainingLoad ?? "—"}, Aerobic TE ${act.aerobicTe ?? "—"}, Anaerobic TE ${act.anaerobicTe ?? "—"}, label ${act.trainingEffectLabel || "—"}`,
    `Power/Cadence/Dynamics: Power ${act.avgPowerW ?? "—"}W (NP ${act.normPowerW ?? "—"}W), Cadence ${act.cadence ?? "—"}, GCT ${act.groundContactTimeMs ?? "—"}ms, Stride ${act.strideLengthCm ?? "—"}cm, VertOsc ${act.verticalOscillationCm ?? "—"}cm`,
    `HR Zone Split: ${zones}`,
    `Athlete Garmin Biometric HR Zones (${act.sport || "running"}): ${biometZones}`,
    `Fastest Splits: ${splits}`,
    `Elevation: ${act.elevationGainM ?? "—"} m | Calories: ${act.calories ?? "—"} | Feel: ${act.feel || "—"} | Notes: ${act.notes || "none"}`,
  ].join("\n");
}

module.exports = {
  getLocalClockParts,
  getLocalTodayIso,
  getLocalIsoForDate,
  getLocalNowContext,
  weekdayLong,
  formatDateWithWeekday,
  daysUntil,
  buildCompactSnapshotSummary,
  computeTsb,
  formatActivityForInsightPrompt,
  summarizeActivityWindow,
};
