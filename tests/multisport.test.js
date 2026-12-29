const test = require("node:test");
const assert = require("node:assert");
const { adaptWorkoutsToGarminStats: plan, addDaysIso } = require("../lib/workoutPlanner");
const { easeAroundHard, isDemanding } = require("../lib/coach/hardness");
const { validatePlanProposal } = require("../lib/coach/planGuardrails");

const TODAY = "2026-12-29"; // a Tuesday
const day = (n) => addDaysIso(TODAY, n);

function athlete({ sports = ["running", "cycling"], sport = "running", days = 5, workouts = [] } = {}) {
  const activities = [];
  for (let i = 2; i < 40; i += 3) {
    activities.push({ id: `h${i}`, date: day(-i), sport: i % 2 ? "running" : "cycling", distanceKm: 6, durationSeconds: 2400, trainingLoad: 80, title: "x" });
  }
  return {
    athlete: {
      profile: { mode: "race", sports, days },
      goals: [{ type: "a-race", name: "Target", sport, date: day(60), distanceKm: sport === "cycling" ? 100 : 21.1, distance: "d", targetTime: sport === "cycling" ? "3:45:00" : "1:59:00" }],
    },
    activities,
    workouts,
    trainingStatus: { atl: 300, ctl: 300, acwr: 1.0, historyDays: 40 },
    recovery: { date: TODAY, sleepHours: 8, hrvStatus: "BALANCED", hrvMs: 60, hrvWeeklyAvgMs: 60 },
  };
}
const suggested = (s) => plan(s, TODAY).workouts.filter((w) => !w.custom && !w.loggedActivityId && w.date >= TODAY);
const hard = (list) => list.filter(isDemanding);
const apart = (dates) => dates.sort().every((d, i) => i === 0 || addDaysIso(dates[i - 1], 1) < d);

test("a race week has one long and one quality session, not on consecutive days", () => {
  const week = suggested(athlete());
  assert.equal(hard(week).length, 2);
  assert.ok(apart(hard(week).map((w) => w.date)));
});

test("a cycling race gets the long and quality rides, with running in support", () => {
  const week = suggested(athlete({ sport: "cycling" }));
  assert.deepEqual(hard(week).map((w) => w.sport), ["cycling", "cycling"]);
  assert.ok(week.some((w) => w.sport === "running" && !isDemanding(w)));
});

test("strength is scheduled when the athlete does it", () => {
  assert.ok(suggested(athlete({ sports: ["running", "cycling", "strength"] })).some((w) => w.sport === "strength"));
});

test("an added hard session is counted and kept clear of", () => {
  const ride = { id: "c1", date: day(2), sport: "cycling", title: "Hard group ride", custom: true };
  const result = plan(athlete({ workouts: [ride] }), TODAY).workouts;
  const ours = result.filter((w) => !w.custom && !w.loggedActivityId && w.date >= TODAY);
  assert.equal(ours.length, 4);
  assert.equal(hard(ours).length, 1);
  assert.ok(apart([ride.date, ...hard(ours).map((w) => w.date)]));
  assert.ok(result.some((w) => w.id === "c1" && w.title === "Hard group ride"));
});

test("a coach plan eases beside an added session and restores without it", () => {
  const tempo = { id: "a", date: day(3), sport: "running", title: "Tempo Intervals", target: "t", why: "w" };
  const ride = { id: "c", date: day(2), sport: "cycling", title: "Hard group ride", custom: true };
  const eased = easeAroundHard([ride, tempo], [], TODAY);
  assert.equal(eased[1].title, "Easy Aerobic Run");
  assert.equal(easeAroundHard([eased[1]], [], TODAY)[0].title, "Tempo Intervals");
});

test("the automatic review may not put a hard session beside an added one", () => {
  const snapshot = athlete({ workouts: [{ date: day(2), sport: "cycling", title: "Hard group ride", custom: true }] });
  const proposal = { workouts: [{ date: day(3), sport: "cycling", title: "Sweet Spot Intervals" }] };
  assert.equal(validatePlanProposal(proposal, { snapshot, todayIso: TODAY, mode: "sync-auto" }).reason, "blocked_next_to_own_hard_session");
});
