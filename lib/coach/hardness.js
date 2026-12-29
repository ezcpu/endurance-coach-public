// Which sessions are demanding, whatever the sport, and keeping suggested hard work away from them.

const { RULES, num, daysBetweenIso } = require("./rules");

const HARD_WORDS = /\b(long|tempo|threshold|intervals?|sweet spot|vo2|vo₂|race|hard|hill|fartlek|z4|z5|zone [45])\b/i;
const EASY_WORDS = /\b(openers|shakeout|recovery)\b|^easy\b/i;
const LONG_KM = { running: 14, cycling: 50 };

function isDemanding(w) {
  if (!w || w.sport === "recovery") return false;
  if (num(w.zone) >= 4) return true;
  if (num(w.durationMin) >= 90) return true;
  if (LONG_KM[w.sport] && num(w.distanceKm) >= LONG_KM[w.sport]) return true;
  if (EASY_WORDS.test(String(w.title || ""))) return false;
  return HARD_WORDS.test(`${w.title || ""} ${w.target || ""} ${w.notes || ""}`);
}

function wasDemanding(a) {
  return (
    num(a.trainingLoad) >= RULES.hardSession.load ||
    num(a.aerobicTe) >= RULES.hardSession.aerobicTe ||
    num(a.rpe) >= RULES.hardSession.rpe
  );
}

const near = (date, dates) => dates.some((d) => Math.abs(daysBetweenIso(d, date)) <= 1);

// A suggested hard session next to one the athlete added, or has just done, becomes an easy one.
// The original is remembered, and comes back if the reason goes away.
function easeAroundHard(workouts, activities, todayIso) {
  const restored = (workouts || []).map((w) => {
    if (!w.easedFrom) return w;
    const { easedFrom, ...rest } = w;
    return { ...rest, ...easedFrom };
  });
  const recent = (d) => d && daysBetweenIso(todayIso, d) >= -1;
  const hardDates = [
    ...restored.filter((w) => w.custom && recent(w.date) && isDemanding(w)).map((w) => w.date),
    ...(activities || []).filter((a) => recent(a.date) && wasDemanding(a)).map((a) => a.date),
  ];
  return restored.map((w) => {
    if (w.custom || w.completed || w.date < todayIso || /^Race Day/.test(w.title || "")) return w;
    if (!isDemanding(w) || !near(w.date, hardDates)) return w;
    const ride = w.sport === "cycling";
    return {
      ...w,
      title: ride ? "Easy Spin" : w.sport === "running" ? "Easy Aerobic Run" : "Easy Session",
      target: ride ? "40–45 min light, conversational" : "30–40 min very easy, conversational",
      why: "Kept easy because there is a demanding session on a neighbouring day.",
      easedFrom: { title: w.title, target: w.target, why: w.why },
    };
  });
}

module.exports = { isDemanding, near, easeAroundHard };
