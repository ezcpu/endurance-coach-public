// Adaptive 7-day workout planner based on race phase, recovery, load ratio, and sport balance.

const {
  RULES,
  num,
  assessLoad,
  assessRecovery,
  isHardSession,
  restReasons,
  matchActivitiesToWorkouts,
} = require("./coach/rules");
const { resolveProfile, phaseFor, sportJumpsFor } = require("./coach/profile");
const { isDemanding, near, easeAroundHard } = require("./coach/hardness");

function addDaysIso(isoDate, deltaDays) {
  const [y, m, d] = String(isoDate).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function weekdayShort(isoDate) {
  const [y, m, d] = String(isoDate).split("-").map(Number);
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return names[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function formatActivitySummaryTarget(act) {
  const parts = [];
  if (act.distanceKm && Number(act.distanceKm) > 0) parts.push(`${Number(act.distanceKm).toFixed(2)} km`);
  if (act.duration) parts.push(act.duration);
  if (act.avgHrBpm != null) parts.push(`avg HR ${act.avgHrBpm} bpm`);
  if (act.avgPacePerKm) parts.push(act.avgPacePerKm);
  return parts.join(" · ");
}

// Target paces come from the athlete's own race goal. Without a usable goal, sessions use effort.
function describeGoal(race) {
  const goalClock = String(race?.targetPacePerKm || "").match(/(\d{1,2}):(\d{2})/);
  const paceSec = goalClock ? Number(goalClock[1]) * 60 + Number(goalClock[2]) : null;
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  const km = num(race?.distanceKm);
  // These offsets around goal pace only suit goals close to half marathon distance.
  const nearHalf = paceSec != null && km >= 15 && km <= 25;
  return {
    name: race?.name || "your race",
    date: race?.date
      ? new Date(`${race.date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })
      : null,
    pace: paceSec != null ? `${clock(paceSec)}/km` : null,
    steady: nearHalf ? `~${clock(paceSec + 9)}/km` : "a steady effort",
    tempo: nearHalf ? `~${clock(paceSec - 6)}–${clock(paceSec + 4)}/km` : "a comfortably hard effort",
  };
}

function countConsecutiveTrainingDays(acts, todayIso) {
  const activeDates = new Set((acts || []).map((a) => a.date).filter(Boolean));
  let streak = 0;
  for (let i = 1; i <= 10; i++) {
    const iso = addDaysIso(todayIso, -i);
    if (activeDates.has(iso)) streak += 1;
    else break;
  }
  return streak;
}

function formatZoneBpm(hrZones, sport, zoneNum) {
  const sportObj = hrZones?.[sport] || hrZones?.default;
  const z = sportObj?.zones?.find((x) => x.z === zoneNum);
  if (!z) return `Z${zoneNum}`;
  return `Z${zoneNum} ${z.min}${z.max ? `–${z.max}` : "+"} bpm`;
}

function buildPhaseRunSession(phase, { role, keepEasy, easyWhy, hrZones }) {
  const keyQuality = role === "quality";
  const long = role === "long";
  const z2 = formatZoneBpm(hrZones, "running", 2);
  const goal = describeGoal(phase.race);
  if (keepEasy) {
    return {
      title: "Easy Aerobic Run",
      target: `4–5 km very easy (${z2}, conversational)`,
      why: easyWhy,
    };
  }

  if (phase.name === "Taper") {
    if (keyQuality) {
      return {
        title: "Race-Pace Openers",
        target: `5 km easy + 3×1 min @ ${goal.pace ? `${goal.pace} goal pace` : "goal race effort"}`,
        why: "Keeps legs crisp for race day without adding fatigue during taper.",
      };
    }
    return long
      ? { title: "Short Easy Run", target: `7–8 km easy (${z2})`, why: "Holds your endurance while fatigue drains away." }
      : { title: "Short Shakeout Run", target: `4 km very easy (${z2})`, why: "Maintains blood flow and rhythm while shedding fatigue." };
  }

  if (phase.name === "Peak") {
    if (keyQuality) {
      return {
        title: "Race-Pace Intervals",
        target: `2 km warm-up + 3×2 km @ ${goal.pace || "goal race effort"} (2 min jog) + 1 km cool-down`,
        why: `Practises your goal pace for ${goal.name} in your peak phase.`,
      };
    }
    return long
      ? { title: "Long Run", target: `10–12 km easy (${z2})`, why: `Keeps your endurance for ${goal.name}.` }
      : { title: "Easy Aerobic Run", target: `6–7 km easy (${z2})`, why: "Supports recovery between peak race-specific sessions." };
  }

  if (phase.name === "Build") {
    const longKm = Math.min(15, Math.max(9, Math.round(16 - phase.weeksOut)));
    if (long) {
      return {
        title: "Progressive Long Run",
        target: `${longKm} km easy (${z2}, last 2 km steady @ ${goal.steady})`,
        why: `Build phase (${Math.round(phase.weeksOut)}w out): progressively extends your endurance for ${goal.name}.`,
      };
    }
    return keyQuality
      ? {
          title: "Tempo Intervals",
          target: `1.5 km warm-up + 2×10 min @ ${goal.tempo} (3 min easy) + 1 km cool-down`,
          why: goal.pace
            ? `Raises lactate threshold so ${goal.pace} feels sustainable on ${goal.date}.`
            : `Raises lactate threshold for ${goal.name}.`,
        }
      : { title: "Easy Aerobic Run", target: `5–6 km easy (${z2})`, why: "Easy volume between the harder days." };
  }

  if (phase.name === "General fitness") {
    if (phase.easierWeek) {
      return { title: "Easy Run", target: `20–30 min conversational (${z2})`, why: "An easier week, so your body can catch up." };
    }
    return keyQuality
      ? {
          title: "Steady Run",
          target: `30–40 min, mostly easy (${z2}), a few minutes a little quicker if you feel good`,
          why: "Keeps fitness moving without chasing a target.",
        }
      : { title: "Easy Run", target: `30 min conversational (${z2})`, why: "Regular easy running is what builds general fitness." };
  }

  // Base phase: the intent is easy volume, so a Zone 2-heavy block needs no added intensity.
  if (long) {
    return { title: "Long Easy Run", target: `7–9 km conversational pace (${z2})`, why: "The week's longer run builds endurance in your base phase." };
  }
  return keyQuality
    ? {
        title: "Steady Aerobic Run",
        target: `6–7 km easy conversational pace (${z2})`,
        why: "Builds steady aerobic running durability in your base phase.",
      }
    : {
        title: "Easy Aerobic Run",
        target: `5–6 km conversational pace (${z2})`,
        why: "Gradually builds running durability for the harder blocks ahead.",
      };
}

// Rides when cycling is what the athlete is racing
function buildBikeRaceSession(phase, { role, keepEasy, easyWhy, hrZones }) {
  const z2 = formatZoneBpm(hrZones, "cycling", 2);
  const z3 = formatZoneBpm(hrZones, "cycling", 3);
  const race = phase.race || {};
  const name = race.name || "your event";
  const clock = String(race.targetTime || "").match(/(\d{1,2}):(\d{2})(?::\d{2})?/);
  const expected = clock ? Number(clock[1]) * 60 + Number(clock[2]) : ((num(race.distanceKm) || 50) / 25) * 60;
  const eventMin = Math.min(360, Math.max(60, expected));
  const minutes = (share, cap) => Math.min(cap, Math.max(90, Math.round((eventMin * share) / 5) * 5));

  if (keepEasy || role === "easy") {
    return { title: "Easy Ride", target: `45–60 min easy (${z2})`, why: keepEasy ? easyWhy : "Easy time on the bike between the harder days." };
  }
  if (phase.name === "Taper") {
    return role === "quality"
      ? { title: "Event-Effort Openers", target: "40 min easy + 3×2 min at event effort", why: `Keeps legs sharp for ${name}.` }
      : { title: "Short Easy Ride", target: `60 min easy (${z2})`, why: "Holds endurance while fatigue drains away." };
  }
  if (role === "long") {
    const length = phase.name === "Peak" ? minutes(0.85, 240) : phase.name === "Build" ? minutes(0.7, 180) : 90;
    return { title: "Long Ride", target: `${length} min steady (${z2})`, why: `Builds the time in the saddle ${name} asks for.` };
  }
  if (phase.name === "Peak") {
    return { title: "Event-Effort Intervals", target: `15 min easy + 3×15 min at event effort (${z3}, 5 min easy) + 10 min easy`, why: `Practises the effort you need on the day of ${name}.` };
  }
  if (phase.name === "Build") {
    return { title: "Sweet Spot Intervals", target: `15 min easy + 3×12 min comfortably hard (${z3}, 5 min easy) + 10 min easy`, why: `Raises the power you can hold for ${name}.` };
  }
  return { title: "Steady Endurance Ride", target: `60–75 min steady (${z2})`, why: `Builds the aerobic base for ${name}.` };
}

// Why a second sport is in the week, said for what it supports
const SUPPORT_WHY = {
  cycling: {
    running: "Running loads bones and tendons that riding does not, and keeps aerobic fitness on a short day.",
    strength: "Builds force for climbs and the trunk strength to hold your position.",
    swimming: "Aerobic work that rests your legs and opens up your back and shoulders.",
  },
  running: {
    cycling: "Adds aerobic volume without extra leg pounding.",
    strength: "Stronger hips and legs help you hold form late in a run.",
    swimming: "Aerobic work with no impact while your legs recover.",
  },
};

function buildPhaseBikeSession(phase, { easySpin, hrZones }) {
  const z1 = formatZoneBpm(hrZones, "cycling", 1);
  const z2 = formatZoneBpm(hrZones, "cycling", 2);
  if (easySpin || phase.name === "Taper") {
    return {
      title: "Easy Recovery Spin",
      target: `35–40 min light spin (${z1}, high cadence)`,
      why: "Keeps aerobic rhythm with no impact while your legs recover.",
    };
  }

  if (phase.name === "Build" || phase.name === "Peak") {
    return {
      title: "Zone 2 Aerobic Ride",
      target: `50–60 min steady ${z2}`,
      why: "Adds aerobic volume alongside key running workouts without extra leg pounding.",
    };
  }

  return {
    title: "Zone 2 Trainer Ride",
    target: `50–60 min steady ${z2}`,
    why: "Builds aerobic engine cleanly between running sessions.",
  };
}

const OTHER_SESSIONS = {
  swimming: { title: "Easy Swim", target: "20–40 min relaxed, rest as needed", why: "Aerobic work with no impact." },
  strength: { title: "Strength Session", target: "30–40 min, stop a few reps short of failure", why: "Strength supports everything else you do." },
  walking: { title: "Walk", target: "30–45 min comfortable pace", why: "Easy movement that costs very little to recover from." },
};

// Offsets from today for the number of training days asked for.
const SLOT_OFFSETS = {
  1: [0],
  2: [0, 3],
  3: [0, 2, 4],
  4: [0, 1, 3, 5],
  5: [0, 1, 3, 5, 6],
  6: [0, 1, 2, 3, 5, 6],
  7: [0, 1, 2, 3, 4, 5, 6],
};

function recoveryReason(driver, w) {
  switch (driver.key) {
    case "sleep":
      return {
        note: `${w.sleepHours}h sleep`,
        why: `Sleep was ${w.sleepHours} hrs (score ${w.sleepScore ?? "—"}); resting protects adaptation.`,
      };
    case "bodyBattery":
      return {
        note: `wake Body Battery ${driver.value}`,
        why: `Body Battery was ${driver.value} on waking; an easy day lets it recharge.`,
      };
    case "stress":
      return {
        note: `elevated stress (${driver.value})`,
        why: `Daily stress averaged ${driver.value}; dialing back protects recovery.`,
      };
    case "load":
      return { note: `ACWR ${driver.value}`, why: `Load ratio is ${driver.value}; an easy day lets your recent load settle.` };
    case "streak":
      return {
        note: `${driver.value} straight training days`,
        why: `You've trained ${driver.value} days in a row; a rest day lets your body absorb the work.`,
      };
    case "restingHr":
      return {
        note: `resting HR ${driver.value} bpm`,
        why: `Resting HR is ${driver.value} bpm against an average of ${Math.round(driver.baseline)}; recovery comes first today.`,
      };
    default:
      return {
        note: `7-day HRV ${driver.value} ms`,
        why: `Your 7-day HRV is ${driver.value} ms, below your normal; recovery comes before intensity.`,
      };
  }
}

// How long finished or hand-made workouts stay in the plan.
const KEEP_OWN_DAYS = 60;

// Workouts the athlete owns: added or edited by hand, or ticked off without a Garmin activity.
// A rebuild of the suggested plan must never drop or replace these.
function collectOwnWorkouts(workouts, activities, todayIso) {
  const oldest = addDaysIso(todayIso, -KEEP_OWN_DAYS);
  const own = (workouts || [])
    .filter((w) => w.date && w.date >= oldest && (w.custom || (w.completed && !w.loggedActivityId)))
    .map((w) => ({ ...w }));
  for (const [wk, match] of matchActivitiesToWorkouts(own, activities)) {
    if (!wk.custom) {
      wk.title = match.title;
      wk.target = formatActivitySummaryTarget(match);
      wk.why = "Completed and synced from Garmin Connect.";
    }
    wk.completed = true;
    wk.loggedActivityId = match.id;
  }
  return own;
}

// Adds the athlete's own workouts to a freshly suggested plan. Suggestions give way on their
// dates and on dates the athlete cleared. Logged activities are always shown.
function mergeOwnWorkouts(suggested, own, dismissed) {
  const taken = new Set([...own.map((w) => w.date), ...dismissed]);
  const claimed = new Set(own.map((w) => w.loggedActivityId).filter(Boolean));
  const kept = suggested.filter((w) =>
    w.loggedActivityId ? !claimed.has(w.loggedActivityId) : !taken.has(w.date)
  );
  const ids = new Set(own.map((w) => w.id));
  for (const w of kept) {
    while (ids.has(w.id)) w.id = `${w.id}-s`;
    ids.add(w.id);
  }
  return [...own, ...kept].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function adaptWorkoutsToGarminStats(snapshot, todayIso, { historyDays = [] } = {}) {
  const ts = snapshot.trainingStatus || {};
  const hrZones = snapshot.hrZones || null;
  const acts = Array.isArray(snapshot.activities) ? snapshot.activities : [];
  const goals = Array.isArray(snapshot.athlete?.goals) ? snapshot.athlete.goals : [];

  // Preserve an explicit Coach-applied or AI-adjusted plan for future dates, while auto-marking logged Garmin days
  if (
    (snapshot.planMeta?.source === "coach-chat" || snapshot.planMeta?.source === "coach-auto") &&
    Array.isArray(snapshot.workouts) &&
    snapshot.workouts.some((w) => w.date && w.date >= todayIso)
  ) {
    const kept = snapshot.workouts.map((w) => ({ ...w }));
    for (const [wk, match] of matchActivitiesToWorkouts(kept, acts)) {
      wk.title = match.title;
      wk.target = formatActivitySummaryTarget(match);
      wk.why = "Completed and synced from Garmin Connect.";
      wk.completed = true;
      wk.loggedActivityId = match.id;
    }
    return { ...snapshot, workouts: easeAroundHard(kept, acts, todayIso) };
  }

  const own = collectOwnWorkouts(snapshot.workouts, acts, todayIso);
  const dismissed = (snapshot.dismissedWorkoutDates || []).filter((d) => d >= todayIso);
  const profile = resolveProfile(snapshot.athlete, todayIso);
  // General fitness repeats one week, with every fourth a little easier.
  const phase = { ...phaseFor(snapshot.athlete, todayIso), easierWeek: Math.floor(Date.parse(`${todayIso}T00:00:00Z`) / 604800000) % 4 === 3 };
  const runLimited = sportJumpsFor(snapshot, todayIso).some((j) => j.sport === "running");
  const load = assessLoad(ts);
  const recovery = assessRecovery(snapshot, historyDays, todayIso);
  const highAcwr = load.state === "high";
  const lowAcwr = load.state === "low";

  const yesterdayIso = addDaysIso(todayIso, -1);
  const yesterdayActs = acts.filter((a) => a.date === yesterdayIso);
  const ranYesterday = yesterdayActs.some((a) => a.sport === "running");
  const yesterdayHard = yesterdayActs.some(isHardSession);
  const consecutiveDays = countConsecutiveTrainingDays(acts, todayIso);

  const cutoff7 = addDaysIso(todayIso, -6);
  const recent7 = acts.filter((a) => a.date && a.date >= cutoff7 && a.date <= todayIso);
  const runs7 = recent7.filter((a) => a.sport === "running").length;
  const rides7 = recent7.filter((a) => a.sport === "cycling").length;

  const restDrivers = restReasons({ load, recovery, yesterdayHard, consecutiveDays });
  const needsRecoveryToday = restDrivers.length > 0;
  const mainReason = needsRecoveryToday ? recoveryReason(restDrivers[0], recovery.wellness) : null;
  const todayLogged = acts.find((a) => a.date === todayIso);

  // With an unknown load, or no recovery reading for today, plan easy instead of guessing
  const loadUnknown = load.state === "unknown";
  const keepEasyOn = (idx) => highAcwr || loadUnknown || (idx === 0 && recovery.needsEase);
  const easyWhyOn = (idx, sport = "running") => {
    if (runLimited && sport === "running") return "Your running is well up on recent weeks, so this run stays easy.";
    if (highAcwr) return `Shorter easy ${sport === "cycling" ? "ride" : "run"} protects legs while recent load settles back into range.`;
    if (loadUnknown) return "There is not enough load history to judge harder work yet, so this stays easy.";
    return recovery.lowNights > 0
      ? "Last night's HRV was below your range, so today stays easy."
      : "There is no recovery data for last night, so today stays easy.";
  };

  // Tracking only: show what happened and what the athlete added, and suggest nothing
  if (profile.mode === "track") {
    const logged = acts
      .filter((a) => a.date === todayIso)
      .map((a, n) => ({
        id: n === 0 ? `wk-${todayIso}` : `wk-${todayIso}-${n + 1}`,
        date: todayIso,
        day: weekdayShort(todayIso),
        sport: a.sport,
        title: a.title,
        target: formatActivitySummaryTarget(a),
        why: "Completed and synced from Garmin Connect.",
        completed: true,
        loggedActivityId: a.id,
      }));
    return {
      ...snapshot,
      planMeta: { adaptedAt: new Date().toISOString(), phase: phase.name, summary: "Tracking only. Set a goal in Settings to get a plan." },
      dismissedWorkoutDates: dismissed,
      workouts: mergeOwnWorkouts(logged, own, dismissed),
    };
  }

  const notes = [profile.mode === "race" ? `${phase.name} phase` : phase.name];
  if (todayLogged) {
    notes.push(`logged ${todayLogged.title} today`);
  } else if (needsRecoveryToday) {
    notes.push(`recovery prioritized today (${mainReason.note})`);
  } else if (ranYesterday || yesterdayHard) {
    notes.push(
      ranYesterday
        ? "switched today to low-impact cycling after yesterday's run"
        : "kept today light after yesterday's demanding session"
    );
  } else if (runs7 === 0 && rides7 >= 2) {
    notes.push("prioritizing easy running to balance recent cycling volume");
  } else if (loadUnknown || recovery.needsEase) {
    notes.push(loadUnknown ? "kept easy until there is enough load history" : "kept today easy until recovery is clear");
  }
  if (lowAcwr) notes.push(`gradual aerobic build (ACWR ${ts.acwr})`);

  const race = profile.mode === "race" ? phase.race : null;
  const slots = SLOT_OFFSETS[profile.days || 5].map((offset) => addDaysIso(todayIso, offset));
  const weekEnd = addDaysIso(todayIso, 6);
  const chosen = profile.sports.length ? profile.sports : ["running", "cycling"];
  const endurance = chosen.filter((sport) => sport === "running" || sport === "cycling");
  // The race decides the main sport. Without one, whichever has had less lately goes first.
  const main = race
    ? race.sport || "running"
    : endurance.length > 1
      ? runs7 <= rides7 ? "running" : "cycling"
      : endurance[0] || chosen[0];
  const available = chosen.includes(main) ? chosen : [main, ...chosen];
  const supports = [...available]
    .filter((sport) => sport !== main)
    .sort((a, b) => (b === "running" || b === "cycling") - (a === "running" || a === "cycling"));

  const plan = [];
  const session = (date, sport, fields) => ({ id: `wk-${date}`, date, day: weekdayShort(date), sport, ...fields, completed: false });

  // Days already spoken for: the athlete's own sessions, the race, what is logged, a rest day
  const ownWeek = own.filter((w) => w.date >= todayIso && w.date <= weekEnd && w.sport !== "recovery");
  const ownDates = new Set(ownWeek.map((w) => w.date));
  const hardDates = [
    ...own.filter((w) => w.date >= yesterdayIso && isDemanding(w)).map((w) => w.date),
    ...(yesterdayHard ? [yesterdayIso] : []),
  ];
  const runDates = new Set([
    ...acts.filter((a) => a.sport === "running" && a.date >= yesterdayIso).map((a) => a.date),
    ...own.filter((w) => w.sport === "running" && w.date >= yesterdayIso).map((w) => w.date),
  ]);
  const open = [];
  let taken = ownWeek.length;

  for (const g of goals.filter((goal) => goal.date >= todayIso && goal.date <= weekEnd)) {
    const sport = g.sport || "running";
    plan.push(
      session(g.date, sport, {
        title: `Race Day: ${g.name}`,
        target: `${g.distance} · Target ${g.targetTime} (${g.targetPacePerKm})`,
        why: g.notes || "Scheduled target race.",
      })
    );
    hardDates.push(g.date);
    if (sport === "running") runDates.add(g.date);
    taken += 1;
  }

  for (const [idx, date] of slots.entries()) {
    if (goals.some((g) => g.date === date)) continue;
    const loggedActs = acts.filter((a) => a.date === date);
    if (loggedActs.length > 0) {
      loggedActs.forEach((logged, n) => {
        plan.push({
          id: n === 0 ? `wk-${date}` : `wk-${date}-${n + 1}`,
          date,
          day: weekdayShort(date),
          sport: logged.sport,
          title: logged.title,
          target: formatActivitySummaryTarget(logged),
          why:
            idx === 0 && needsRecoveryToday
              ? "Completed via Garmin Connect (replaced scheduled recovery)."
              : "Completed and synced from Garmin Connect.",
          completed: true,
          loggedActivityId: logged.id,
        });
      });
      taken += 1;
      continue;
    }
    if (ownDates.has(date) || dismissed.includes(date)) continue;
    if (idx === 0 && needsRecoveryToday) {
      plan.push(
        session(date, "recovery", {
          title: "Recovery + 20m Mobility",
          target: "7.5+ hrs sleep tonight, light mobility",
          why: mainReason.why,
        })
      );
      taken += 1;
      continue;
    }
    open.push(date);
  }

  // What the week should hold, most important first. Races get a long and a quality session.
  const support = (i) => (supports.length ? { kind: "support", sport: supports[i % supports.length] } : { kind: "easy", sport: main });
  const easy = { kind: "easy", sport: main };
  const wanted = race
    ? [{ kind: "long", sport: main }, { kind: "quality", sport: main }, support(0), easy, support(1), easy, support(2)]
    : [{ kind: "quality", sport: main }, support(0), easy, support(1), support(2), easy, support(3)];
  // A demanding session the athlete added stands in for one of ours
  const added = ownWeek.filter(isDemanding).length;
  const roles = wanted.map((role) =>
    (role.kind === "quality" && added >= 1) || (role.kind === "long" && added >= 2) ? { kind: "easy", sport: role.sport } : role
  );
  const pool = roles.slice(0, Math.max(0, (profile.days || 5) - taken));

  const assigned = new Map();
  const runFree = (date) => !near(date, [...runDates]);
  const give = (date, role) => {
    assigned.set(date, role);
    pool.splice(pool.indexOf(role), 1);
    if (role.sport === "running") runDates.add(date);
    if (role.kind === "long" || role.kind === "quality") hardDates.push(date);
  };

  // Hard sessions first: the long one at the weekend, quality midweek, never next to another
  const PREFER = { long: ["Sun", "Sat"], quality: ["Tue", "Wed", "Thu"] };
  for (const kind of ["long", "quality"]) {
    const role = pool.find((r) => r.kind === kind);
    if (!role) continue;
    const rank = (date) => (PREFER[kind].indexOf(weekdayShort(date)) + 1 || 9);
    const date = open
      .filter((d) => !assigned.has(d) && !near(d, hardDates) && (role.sport !== "running" || runFree(d)))
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0];
    if (date) give(date, role);
    else pool[pool.indexOf(role)] = { kind: "easy", sport: role.sport };
  }

  for (const date of open) {
    if (assigned.has(date) || !pool.length) continue;
    const beforeHard = hardDates.includes(addDaysIso(date, 1));
    const fits = pool.filter((r) => r.sport !== "running" || runFree(date));
    // Heavy legs the day before a key session help nobody
    const role = fits.find((r) => !(beforeHard && r.sport === "strength")) || fits[0];
    if (role) {
      give(date, role);
      continue;
    }
    // Only runs are left and this day is next to one: ride instead, if they ride
    const other = available.find((sport) => sport !== "running");
    if (other) {
      const spare = pool[pool.length - 1];
      assigned.set(date, { kind: "easy", sport: other });
      pool.splice(pool.indexOf(spare), 1);
    }
  }

  for (const [date, role] of assigned) {
    const idx = slots.indexOf(date);
    const tired = keepEasyOn(idx);
    const afterHard = idx === 0 && (ranYesterday || yesterdayHard);
    const { sport } = role;
    let built;
    if (OTHER_SESSIONS[sport]) {
      built = { ...OTHER_SESSIONS[sport], why: SUPPORT_WHY[main]?.[sport] || OTHER_SESSIONS[sport].why };
    } else if (sport === "running" && role.kind !== "support") {
      built = buildPhaseRunSession(phase, {
        role: role.kind,
        keepEasy: tired || runLimited,
        easyWhy: easyWhyOn(idx),
        hrZones,
      });
    } else if (sport === "running") {
      built = {
        title: "Easy Run",
        target: `25–35 min conversational (${formatZoneBpm(hrZones, "running", 2)})`,
        why: runLimited ? easyWhyOn(idx) : SUPPORT_WHY.cycling.running,
      };
    } else if (race && main === "cycling") {
      built = buildBikeRaceSession(phase, { role: role.kind, keepEasy: tired, easyWhy: easyWhyOn(idx, sport), hrZones });
    } else {
      built = buildPhaseBikeSession(phase, { easySpin: tired || afterHard, hrZones });
      if (afterHard && ranYesterday) built.why = "Low-impact cycling absorbs yesterday's run without back-to-back impact stress.";
    }
    plan.push(session(date, sport, { title: built.title, target: built.target, why: built.why }));
  }
  plan.sort((a, b) => a.date.localeCompare(b.date));
  if (added) notes.push(`planned around your own hard session${added > 1 ? "s" : ""}`);

  return {
    ...snapshot,
    planMeta: {
      adaptedAt: new Date().toISOString(),
      phase: phase.name,
      summary: `${notes.join(" · ")}.`,
    },
    dismissedWorkoutDates: dismissed,
    workouts: easeAroundHard(mergeOwnWorkouts(plan, own, dismissed), acts, todayIso),
  };
}

module.exports = {
  countConsecutiveTrainingDays,
  recoveryReason,
  adaptWorkoutsToGarminStats,
  addDaysIso,
  weekdayShort,
  formatZoneBpm,
};
