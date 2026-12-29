// What the athlete is training for, and sport-by-sport changes in volume.

const { RULES, num, determinePhase, daysBetweenIso } = require("./rules");

const MODES = ["track", "fitness", "race"];
const SPORTS = ["running", "cycling", "swimming", "strength", "walking"];
const EXPERIENCE = ["new", "some", "years"];

function sanitizeProfile(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const days = Math.round(Number(p.days));
  return {
    mode: MODES.includes(p.mode) ? p.mode : null,
    sports: SPORTS.filter((s) => Array.isArray(p.sports) && p.sports.includes(s)),
    days: days >= 1 && days <= 7 ? days : null,
    experience: EXPERIENCE.includes(p.experience) ? p.experience : null,
  };
}

// Nothing chosen: a race on the calendar means race training, otherwise the app only tracks.
function resolveProfile(athlete, todayIso) {
  const chosen = sanitizeProfile(athlete?.profile);
  const hasRace = (athlete?.goals || []).some((g) => g?.date && daysBetweenIso(todayIso, g.date) >= 0);
  let mode = chosen.mode || (hasRace ? "race" : "track");
  if (mode === "race" && !hasRace) mode = "fitness";
  return { ...chosen, mode, explicit: chosen.mode != null };
}

// Only race training has phases.
function phaseFor(athlete, todayIso) {
  const profile = resolveProfile(athlete, todayIso);
  if (profile.mode === "race") return determinePhase(athlete?.goals, todayIso);
  return { name: profile.mode === "fitness" ? "General fitness" : "Tracking", weeksOut: null, race: null };
}

const SPORT_MEASURE = {
  running: { value: (a) => num(a.distanceKm) ?? 0, unit: "km" },
  cycling: { value: (a) => (num(a.durationSeconds) ?? 0) / 3600, unit: "h" },
};

// Last 7 days of one sport against the athlete's own weekly average over the 21 days before.
// Nothing is said without 28 days of history, or below a minimum amount.
function findSportJumps(activities, todayIso, experience) {
  const dated = (activities || []).filter((a) => a?.date && daysBetweenIso(a.date, todayIso) >= 0);
  if (!dated.some((a) => daysBetweenIso(a.date, todayIso) >= 27)) return [];
  const out = [];
  for (const [sport, measure] of Object.entries(SPORT_MEASURE)) {
    const rule = RULES.sportJump[sport];
    let recent = 0;
    let earlier = 0;
    for (const a of dated) {
      if (a.sport !== sport) continue;
      const age = daysBetweenIso(a.date, todayIso);
      if (age < 7) recent += measure.value(a);
      else if (age < 28) earlier += measure.value(a);
    }
    const usual = earlier / 3;
    const scale = experience === "new" ? rule.newScale : 1;
    if (recent < rule.min * scale || recent - usual < rule.increase * scale || recent <= usual * rule.ratio) continue;
    out.push({
      sport,
      recent: Number(recent.toFixed(1)),
      usual: Number(usual.toFixed(1)),
      unit: measure.unit,
      level: rule.level,
    });
  }
  return out;
}

// The sync works from the full activity archive; the recent list is the fallback.
function sportJumpsFor(snapshot, todayIso) {
  if (snapshot?.sportLoad?.asOf === todayIso) return snapshot.sportLoad.jumps;
  return findSportJumps(snapshot?.activities, todayIso, snapshot?.athlete?.profile?.experience);
}

module.exports = { sanitizeProfile, resolveProfile, phaseFor, findSportJumps, sportJumpsFor };
