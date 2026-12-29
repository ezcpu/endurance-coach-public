// Coach's briefing: what the synced data says today. No AI call, so it is instant and works offline.
(function (root) {
  const DAY = 86400000;
  const toMs = (iso) => {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    return y && m && d ? Date.UTC(y, m - 1, d) : NaN;
  };
  const gap = (from, to) => Math.round((toMs(to) - toMs(from)) / DAY);
  const shift = (iso, days) => new Date(toMs(iso) + days * DAY).toISOString().slice(0, 10);
  const weekday = (iso) => new Date(toMs(iso)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const family = (sport) => {
    const s = String(sport || "");
    if (s === "running") return "run";
    if (/cycl|bik/.test(s)) return "ride";
    if (/swim/.test(s)) return "swim";
    if (/strength/.test(s)) return "strength session";
    if (/walk|hik/.test(s)) return "walk";
    return "session";
  };
  const rest = (sport) => sport === "recovery" || sport === "rest";
  const sleepText = (hours) => {
    const min = Math.round(hours * 60);
    return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
  };

  // A planned session counts as done when ticked off, or when that sport was recorded that day.
  function workoutDone(workout, activities) {
    return Boolean(workout.completed) || (activities || []).some((a) => a.date === workout.date && family(a.sport) === family(workout.sport));
  }

  function buildBriefing(snap, todayIso) {
    const v = snap?.verdict;
    const activities = snap?.activities || [];
    if (!v || (!snap.syncedAt && !activities.length)) {
      return { title: "No training data yet", session: "Sync Garmin and Coach can read your load and recovery.", detail: "", reasons: [], facts: [] };
    }
    const today = v.todayIso || todayIso;
    const mode = v.profile?.mode || "race";
    const workouts = (snap.workouts || []).filter((w) => w.date);
    const todays = workouts.filter((w) => w.date === today);
    const session = todays.find((w) => !w.completed) || todays[0] || (mode === "track" ? null : v.suggestion) || null;

    const say = {
      load: (n) => `Your load is ${n.toFixed(2)}× your usual`,
      sleep: (n) => `You slept ${sleepText(n)}`,
      hrv: (n) => `Overnight HRV is ${n} ms`,
      restingHr: (n) => `Resting heart rate is ${n} bpm`,
      streak: (n) => `${n} training days in a row`,
    };
    const reasons = (v.drivers || []).filter((d) => d.state === "limits" && d.value != null && say[d.key]).map((d) => say[d.key](d.value));

    const call = v.todayPhrase === "rest" ? "Rest today" : `Keep today ${v.todayPhrase || "easy"}`;
    let title = mode === "track" ? "How you are doing" : call;
    if (v.staleSync) title = "Last night’s data is missing";
    else if (v.trainedToday) title = "You have trained today";

    const facts = [];
    const rec = snap.recovery || {};
    const low = Number(rec.hrvBaselineLow);
    const high = Number(rec.hrvBaselineHigh);
    if (!v.staleSync && rec.hrvMs != null && low && high) {
      const where = rec.hrvMs < low ? "below" : rec.hrvMs > high ? "above" : "inside";
      facts.push({ label: "Recovery", text: `HRV ${rec.hrvMs} ms, ${where} your ${low}–${high} range` });
    }

    const last = [...activities].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    if (last) {
      const ago = gap(last.date, today);
      const when = ago <= 0 ? "today" : ago === 1 ? "yesterday" : `${ago} days ago`;
      const km = Number(last.distanceKm) > 0 ? `, ${Number(last.distanceKm).toFixed(1)} km` : "";
      facts.push({ label: "Last session", text: `${family(last.sport).replace(/^./, (c) => c.toUpperCase())} ${when}${km}` });
    }

    const monday = shift(today, -((new Date(toMs(today)).getUTCDay() + 6) % 7));
    const week = workouts.filter((w) => w.date >= monday && w.date <= shift(monday, 6) && !rest(w.sport));
    if (week.length && mode !== "track") {
      const done = week.filter((w) => workoutDone(w, activities)).length;
      const missed = week.filter((w) => w.date < today && !workoutDone(w, activities)).length;
      facts.push({ label: "Plan", text: `${done} of ${week.length} sessions done this week${missed ? `, ${missed} missed` : ""}` });
    }

    const next = workouts.filter((w) => w.date > today && !w.completed && !rest(w.sport)).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (next && mode !== "track") facts.push({ label: "Next", text: `${next.title}, ${gap(today, next.date) === 1 ? "tomorrow" : weekday(next.date)}` });

    // The priority race leads; a tune-up within two weeks is mentioned first because it is closer.
    const ahead = (snap.athlete?.goals || []).filter((g) => g.date && gap(today, g.date) >= 0).sort((a, b) => a.date.localeCompare(b.date));
    const priority = ahead.find((g) => g.type === "a-race");
    const soon = ahead.find((g) => g !== priority && gap(today, g.date) <= 14);
    const race = soon || priority || ahead[0];
    for (const j of v.sportJumps || []) {
      facts.push({ label: j.sport === "running" ? "Running" : "Riding", text: `${j.recent} ${j.unit} in 7 days, usually about ${j.usual}` });
    }
    if (race && mode === "race") {
      const days = gap(today, race.date);
      const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
      const target = race.targetTime ? `, target ${race.targetTime}` : "";
      facts.push({ label: "Race", text: `${race.name} ${when}${v.phase ? ` (${v.phase.toLowerCase()} phase)` : ""}${target}${days > 0 && days <= 14 ? ". Keep sessions short and fresh" : ""}` });
    }

    return {
      title,
      session: session ? (session.completed ? `Done: ${session.title}` : session.title) : mode === "track" ? "Tracking only. Set a goal in Settings for a plan." : "Nothing planned",
      detail: session && !session.completed ? session.target || "" : "",
      reasons,
      facts,
      date: today,
    };
  }

  const api = { buildBriefing, workoutDone };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CoachBriefing = api;
})(typeof window !== "undefined" ? window : globalThis);
