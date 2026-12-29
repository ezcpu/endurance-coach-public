// Structured 3-slot morning coach verdict and today's suggested session.
// Phrases stay short (<= 16 chars) so they do not wrap, and only describe data that exists.

const { addDaysIso, formatZoneBpm, countConsecutiveTrainingDays, recoveryReason } = require("./workoutPlanner");
const { RULES, num, daysBetweenIso, describeIntensity, assessLoad, assessRecovery, isHardSession, restReasons } = require("./coach/rules");
const { resolveProfile, phaseFor, sportJumpsFor } = require("./coach/profile");

const EARLY_NIGHT = "Tonight, aim for an earlier bedtime than usual.";
const USUAL_NIGHT = "Keep your usual sleep routine tonight.";

function formatHoursClock(hours) {
  const h = num(hours);
  if (h == null) return null;
  const totalMin = Math.round(h * 60);
  return `${Math.floor(totalMin / 60)} h ${String(totalMin % 60).padStart(2, "0")}`;
}

// Slot 1: completes "You’re …". The ratio compares this week with the last four.
// It does not say that fitness improved.
const SIGNALS = {
  sleep: "short sleep",
  hrvTrend: "low HRV",
  hrvNight: "low HRV last night",
  restingHr: "a raised resting heart rate",
  bodyBattery: "low Body Battery",
  stress: "high stress",
};

// A high ratio is read with everything else, never as a finding on its own.
function weighHighLoad(recovery, streak) {
  const agree = recovery.drivers.map((d) => SIGNALS[d.key]).filter(Boolean);
  if (streak >= RULES.streak.easeDays) agree.push(`${streak} training days in a row`);
  if (agree.length) {
    const list = agree.length > 1 ? `${agree.slice(0, -1).join(", ")} and ${agree.at(-1)}` : agree[0];
    return `It comes with ${list}, so keep today easy.`;
  }
  return recovery.state === "complete"
    ? "Sleep and HRV are not flagging, so this only holds back hard sessions. It is not a warning by itself."
    : "There is not enough recovery data to check it against, so keep today easy.";
}

// A high ratio after a break is not overreaching: two light weeks shrink the 28-day base, and then
// an ordinary week looks steep. True when the last 7 days are no bigger than a week from before
// the break, and the two break weeks were under half of it.
function isBackAfterLightWeeks(activities, todayIso) {
  const total = (from, days) => {
    const newest = addDaysIso(todayIso, -from);
    const oldest = addDaysIso(todayIso, -(from + days - 1));
    return activities
      .filter((a) => a.date >= oldest && a.date <= newest)
      .reduce((sum, a) => sum + (num(a.trainingLoad) || 0), 0);
  };
  const lastWeek = total(0, 7);
  // The break can have ended anywhere in the last two weeks
  for (let end = 1; end <= 14; end++) {
    const before = [0, 1, 2, 3].map((week) => total(end + 14 + week * 7, 7));
    const usual = before.reduce((a, b) => a + b, 0) / before.length;
    if (usual > 0 && total(end, 14) / 2 < usual / 2 && lastWeek <= Math.max(...before)) return true;
  }
  return false;
}

function describeLoad(ts, load, atl, ctl, { recovery, streak, phase, comeback }) {
  let out;
  if (load.state === "unknown") {
    const days = num(ts.historyDays);
    let body = "Sync more activities to compare this week with the last four.";
    if (days > 0 && days < RULES.load.minHistoryDays) {
      body = `Comparing weeks needs ${RULES.load.minHistoryDays} days of training. You have ${days} so far.`;
    } else if (ctl === 0) {
      body = "No training load in the last 28 days, so there is no base to compare with. Restart gently.";
    }
    out = { phrase: "not yet rated", heading: "Not enough load data yet.", body };
  } else if (load.state === "high") {
    const context = comeback ? "The weeks just before were light, which lowers that base. " : "";
    out = {
      phrase: comeback ? "back up fast" : "loading steeply",
      heading: comeback ? "Back up fast after two light weeks." : "Load is climbing steeply.",
      body: `7-day load (${atl}) is ${load.acwr.toFixed(2)}× your 28-day base (${ctl}). ${context}${weighHighLoad(recovery, streak)}`,
    };
  } else if (load.state === "normal") {
    out = {
      phrase: "holding steady",
      heading: "Load is in line with your base.",
      body: `7-day load (${atl}) vs. 28-day base (${ctl}) , ratio ${load.acwr.toFixed(2)}×.`,
    };
  } else if (phase === "Taper") {
    out = {
      phrase: "tapering",
      heading: "Load is easing for your taper.",
      body: `7-day load (${atl}) is below your 28-day base (${ctl}), which is what a taper is for.`,
    };
  } else {
    out = {
      phrase: "training less",
      heading: "Less load than usual.",
      body: `7-day load (${atl}) is below your 28-day base (${ctl}).`,
    };
  }
  return out;
}

function describeHrv(w) {
  if (w.hrvMs == null) {
    return w.hrvWeeklyAvgMs != null
      ? `Your 7-day HRV average is ${w.hrvWeeklyAvgMs} ms. Last night has no reading.`
      : "Last night has no HRV reading.";
  }
  if (w.hrvBaselineLow == null || w.hrvBaselineHigh == null) return `Overnight HRV was ${w.hrvMs} ms.`;
  const place = w.hrvMs < w.hrvBaselineLow ? "below" : w.hrvMs > w.hrvBaselineHigh ? "above" : "inside";
  return `Overnight HRV (${w.hrvMs} ms) is ${place} your ${w.hrvBaselineLow}–${w.hrvBaselineHigh} ms range.`;
}

// Slot 2: completes "You …". Leads with the most important reading and always lists what it used.
function describeRecovery({ wellness: w, drivers, state, lowNights }) {
  if (state === "stale") {
    return {
      phrase: "need a sync",
      heading: "Last night’s data is missing.",
      body: "No sleep or HRV from last night yet, so today stays easy.",
      cue: "Sync your watch to update this.",
    };
  }
  if (state === "none") {
    return {
      phrase: "have no new data",
      heading: "No recovery data for last night.",
      body: "Garmin sent no sleep or HRV for last night. Go by how you feel and keep today easy.",
      cue: "Wear your watch overnight to get a reading.",
    };
  }

  const sleepText = w.sleepHours != null ? `You slept ${formatHoursClock(w.sleepHours)}.` : "Last night has no sleep data.";
  const both = `${sleepText} ${describeHrv(w)}`;
  const lowRun = `HRV has been low for ${lowNights} nights.`;
  const find = (key) => drivers.find((d) => d.key === key);

  if (find("hrvTrend")) {
    const avg = w.hrvWeeklyAvgMs != null && w.hrvMs != null ? ` Your 7-day average is ${w.hrvWeeklyAvgMs} ms.` : "";
    return {
      phrase: "have low HRV",
      heading: lowNights > 1 ? lowRun : "HRV is below your normal.",
      body: `${both}${avg} Take it easy until it recovers.`,
      cue: EARLY_NIGHT,
    };
  }
  if (find("sleep")) return { phrase: "slept short", heading: "Sleep ran short.", body: both, cue: EARLY_NIGHT };
  if (find("bodyBattery")) {
    return {
      phrase: "woke up drained",
      heading: "You started the day low on energy.",
      body: `Body Battery was ${w.bodyBatteryWake} when you woke up. ${both}`,
      cue: EARLY_NIGHT,
    };
  }
  const rhr = find("restingHr");
  if (rhr) {
    return {
      phrase: "have a raised HR",
      heading: "Resting heart rate is up.",
      body: `Resting heart rate is ${rhr.value} bpm. Your recent average is ${Math.round(rhr.baseline)} bpm. ${both}`,
      cue: EARLY_NIGHT,
    };
  }
  if (find("stress")) {
    return {
      phrase: "have high stress",
      heading: "Stress is running high.",
      body: `Garmin stress averages ${w.stressAvg} today. ${both}`,
      cue: EARLY_NIGHT,
    };
  }
  if (find("hrvNight")) {
    return {
      phrase: "had an HRV dip",
      heading: lowNights > 1 ? lowRun : "One low night, not a trend.",
      body: `${both} Ease off intensity until it rebounds.`,
      cue: EARLY_NIGHT,
    };
  }
  if (state === "partial") {
    return w.sleepHours != null
      ? { phrase: "slept enough", heading: "Sleep looks fine. HRV is missing.", body: both, cue: USUAL_NIGHT }
      : { phrase: "have steady HRV", heading: "HRV looks fine. Sleep is missing.", body: both, cue: USUAL_NIGHT };
  }
  if (w.hrvMs != null && w.hrvBaselineHigh != null && w.hrvMs >= w.hrvBaselineHigh - RULES.hrv.nearTopMs) {
    return {
      phrase: "recovered well",
      heading: "HRV is at the high end of your range.",
      body: both,
      cue: "Good day to execute cleanly and refuel early.",
    };
  }
  return { phrase: "rested well", heading: "Recovery is holding steady.", body: both, cue: USUAL_NIGHT };
}

// Every reading behind the message, including the missing ones.
function listDrivers(recovery, load, streak) {
  const w = recovery.wellness;
  const limits = (...keys) => recovery.drivers.some((d) => keys.includes(d.key));
  const row = (key, label, value, unit, limiting) => ({
    key,
    label,
    value,
    ...(unit ? { unit } : {}),
    state: value == null ? "missing" : limiting ? "limits" : "ok",
  });
  return [
    row("load", "Load ratio", load.acwr, null, load.state === "high"),
    row("hrv", "HRV last night", w.hrvMs, "ms", limits("hrvTrend", "hrvNight")),
    row("sleep", "Sleep", w.sleepHours, "h", limits("sleep")),
    row("bodyBattery", "Body Battery on waking", w.bodyBatteryWake, null, limits("bodyBattery")),
    row("restingHr", "Resting heart rate", w.restingHrBpm, "bpm", limits("restingHr")),
    row("stress", "Stress today", w.stressAvg, null, limits("stress")),
    row("streak", "Training days in a row", streak, null, streak >= RULES.streak.easeDays),
  ];
}

function rateConfidence(recovery, load, activitiesCurrent) {
  const noRecovery = recovery.state === "stale" || recovery.state === "none";
  const missing = [];
  if (noRecovery) missing.push("last night’s sleep and HRV");
  else if (recovery.state === "partial") {
    missing.push(recovery.wellness.sleepHours == null ? "last night’s sleep" : "last night’s HRV");
  }
  if (load.state === "unknown") missing.push("a 28-day load history");
  if (!activitiesCurrent) missing.push("today’s activity sync");
  return { level: missing.length === 0 ? "high" : noRecovery || missing.length > 1 ? "low" : "medium", missing };
}

const SUGGESTIONS = {
  swimming: { title: "Easy swim, 20–30 min", target: "Relaxed, with rests as needed." },
  strength: { title: "Strength, 30 min", target: "Controlled, stopping short of failure." },
  walking: { title: "Walk, 30–45 min", target: "Comfortable pace." },
};

function buildMorningVerdict(snapshot, historyDays, todayIso) {
  const ts = snapshot?.trainingStatus || {};
  const profile = resolveProfile(snapshot?.athlete, todayIso);
  const phase = phaseFor(snapshot?.athlete, todayIso);
  const jumps = sportJumpsFor(snapshot, todayIso);
  const runJump = jumps.find((j) => j.sport === "running");
  const daysToRace = phase.race ? daysBetweenIso(todayIso, phase.race.date) : null;

  const ctl = num(ts.ctl) != null ? Math.round(num(ts.ctl)) : null;
  const atl = num(ts.atl) != null ? Math.round(num(ts.atl)) : null;
  const load = assessLoad(ts);
  const recovery = assessRecovery(snapshot, historyDays, todayIso);
  const w = recovery.wellness;
  const staleSync = recovery.state === "stale" || recovery.state === "none";
  const rest = describeRecovery(recovery);

  // Today: what has been done, and what the plan or a suggestion says
  const activities = snapshot?.activities || [];
  const ranYesterday = activities.some((a) => a.date === addDaysIso(todayIso, -1) && a.sport === "running");
  const trainedToday = activities.some((a) => a.date === todayIso);
  let streak = 0;
  while (streak < 7 && activities.some((a) => a.date === addDaysIso(todayIso, -1 - streak))) streak++;
  const fitness = describeLoad(ts, load, atl, ctl, { recovery, streak, phase: phase.name, comeback: isBackAfterLightWeeks(activities, todayIso) });
  // Without today's activity list there is no telling whether yesterday was a run.
  const activitiesCurrent = snapshot?.asOfDate === todayIso && snapshot?.dataStatus?.activities?.status !== "failed";

  const zone = (sport, n) => {
    const text = formatZoneBpm(snapshot?.hrZones, sport, n);
    return text === `Z${n}` ? `Zone ${n}` : `Zone ${n}, ${text.slice(text.indexOf(" ") + 1)}`;
  };

  const todaysWorkouts = (snapshot?.workouts || []).filter((wk) => wk.date === todayIso);
  const todayWorkout = todaysWorkouts.find((wk) => !wk.completed) || todaysWorkouts[0] || null;
  const titleLower = String(todayWorkout?.title || "").toLowerCase();
  const plannedHard = /threshold|tempo|interval|vo2|race/.test(titleLower) && !titleLower.includes("easy");
  const goEasy =
    load.state === "high" || load.state === "unknown" || recovery.needsEase || streak >= RULES.streak.easeDays;

  // Never suggest a run the day after a run, or without recovery data.
  const available = profile.sports.length ? profile.sports : ["running", "cycling"];
  const noRun = ranYesterday || !activitiesCurrent || staleSync;
  const preferred = noRun ? "cycling" : "running";
  const sport = available.includes(preferred) ? preferred : available.find((s) => !noRun || s !== "running") || "walking";
  const zoneNum = sport === "cycling" && goEasy ? 1 : 2;
  const yesterdayHard = activities.some((a) => a.date === addDaysIso(todayIso, -1) && isHardSession(a));
  const consecutiveDays = countConsecutiveTrainingDays(activities, todayIso);
  const [restReason] = restReasons({ load, recovery, yesterdayHard, consecutiveDays });
  const notes = [];
  if (noRun && available.includes("running")) {
    notes.push(
      ranYesterday ? "You ran yesterday, so no run today." : "Today’s sync or recovery data is missing, so no run."
    );
  }
  if (goEasy) notes.push("Load or recovery calls for an easy day.");

  const session = SUGGESTIONS[sport]
    ? { sport, ...SUGGESTIONS[sport], zone: "Zone 1" }
    : {
        sport,
        title: sport === "cycling" ? "Easy spin, 30–40 min" : "Easy run, 30–40 min",
        target: `${zone(sport, zoneNum)} · ${streak >= RULES.streak.easeDays ? "Easy or rest." : "Conversational."}`,
        zone: `Zone ${zoneNum}`,
      };
  const suggestion = restReason
    ? { sport: "recovery", title: "Rest today", target: "No session.", zone: null, why: recoveryReason(restReason, w).why }
    : { ...session, why: notes.join(" ") };

  let caution = null;
  if (todayWorkout && !todayWorkout.completed) {
    if (todayWorkout.sport === "running" && ranYesterday) {
      caution = "You ran yesterday. Consider riding instead, or moving this run to tomorrow.";
    } else if (todayWorkout.sport === "running" && runJump && (plannedHard || titleLower.includes("long"))) {
      caution = "Your running is well up on recent weeks. Keep this one short and easy.";
    } else if (plannedHard && goEasy) {
      caution = staleSync
        ? "This is a hard session and last night’s recovery data is missing. Consider an easy one."
        : "This is a hard session and your recovery or load says go easy. Consider a shorter, easy one.";
    }
  }

  // Slot 3: Today action phrase (<= 14 chars)
  let todayPhrase = "easy";
  if (titleLower.includes("rest") || (!todayWorkout && restReason)) todayPhrase = "rest";
  else if (todayWorkout?.sport === "recovery") todayPhrase = "light";
  else if (plannedHard) todayPhrase = goEasy ? "cautious" : "quality";
  else if (titleLower.includes("long") && !titleLower.includes("easy")) todayPhrase = "steady";

  const tracking = profile.mode === "track";
  let nextStep = tracking ? "" : suggestion.title;
  if (caution) nextStep = caution;
  else if (todayWorkout && !todayWorkout.completed) nextStep = todayWorkout.title;
  else if (trainedToday) nextStep = "Already trained today.";

  // Numbers summary line (shown when "Show numbers" is toggled on)
  const range = w.hrvBaselineLow != null && w.hrvBaselineHigh != null ? ` (${w.hrvBaselineLow}–${w.hrvBaselineHigh})` : "";
  const numbersLine = [
    ctl != null ? `28d load ${ctl}` : null,
    atl != null ? `7d load ${atl}` : null,
    load.acwr != null ? `Load ratio ${load.acwr.toFixed(2)}×` : null,
    w.hrvMs != null ? `HRV ${w.hrvMs} ms${range}` : null,
    w.sleepHours != null ? `Sleep ${formatHoursClock(w.sleepHours)}` : null,
  ]
    .filter(Boolean)
    .join(". ");

  return {
    todayIso,
    staleSync,
    recoveryState: recovery.state,
    recoveryDataDate: snapshot?.recovery?.date || null,
    ranYesterday,
    trainedToday,
    suggestion,
    caution,
    zone1: { running: zone("running", 1), cycling: zone("cycling", 1) },
    daysToRace,
    raceName: phase.race?.name || null,
    phase: phase.name,
    profile,
    sportJumps: jumps,
    intensity: describeIntensity(snapshot?.loadBalance?.focus, phase.name, snapshot?.workouts, todayIso),
    fitnessPhrase: fitness.phrase,
    recoveryPhrase: rest.phrase,
    todayPhrase,
    fitnessDetail: { heading: fitness.heading, body: fitness.body },
    recoveryDetail: { heading: rest.heading, body: rest.body, cue: rest.cue },
    drivers: listDrivers(recovery, load, streak),
    why: `${fitness.body} ${rest.body}`,
    nextStep,
    confidence: rateConfidence(recovery, load, activitiesCurrent),
    numbersLine,
  };
}

module.exports = {
  buildMorningVerdict,
};
