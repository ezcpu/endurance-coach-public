const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveProfile, sanitizeProfile, findSportJumps } = require("../lib/coach/profile");
const { adaptWorkoutsToGarminStats, addDaysIso } = require("../lib/workoutPlanner");
const { buildMorningVerdict } = require("../lib/verdictBuilder");

const today = "2026-12-28";
const day = (n) => addDaysIso(today, n);
const race = { id: "r", type: "a-race", name: "Half", date: day(125), distanceKm: 21.1 };
const athlete = (profile, goals = []) => ({ goals, profile });
const plan = (profile, goals = [], activities = []) =>
  adaptWorkoutsToGarminStats({ athlete: athlete(profile, goals), activities, workouts: [] }, today).workouts;

test("with nothing chosen, a race means race training and no race means tracking", () => {
  assert.equal(resolveProfile(athlete(undefined, [race]), today).mode, "race");
  assert.equal(resolveProfile(athlete(undefined), today).mode, "track");
  assert.equal(resolveProfile(athlete({ mode: "race" }), today).mode, "fitness");
});

test("bad settings are dropped", () => {
  assert.deepEqual(sanitizeProfile({ mode: "x", sports: ["rowing", "swimming"], days: 40, experience: 1 }), {
    mode: null,
    sports: ["swimming"],
    days: null,
    experience: null,
  });
});

test("tracking suggests nothing and never talks about a phase or race", () => {
  assert.deepEqual(plan({ mode: "track" }, [race]), []);
  const v = buildMorningVerdict({ athlete: athlete({ mode: "track" }, [race]), activities: [], workouts: [] }, [], today);
  assert.equal(v.phase, "Tracking");
  assert.equal(v.raceName, null);
  assert.equal(v.nextStep, "");
});

test("a swim and strength athlete is never given a run or ride", () => {
  const sports = new Set(plan({ mode: "fitness", sports: ["swimming", "strength"], days: 4 }).map((w) => w.sport));
  assert.deepEqual([...sports].filter((s) => !["swimming", "strength", "recovery"].includes(s)), []);
});

test("the number of days is respected", () => {
  assert.equal(plan({ mode: "fitness", days: 3 }).length, 3);
});

const runs = (recentKm) => [
  { date: day(-27), sport: "running", distanceKm: 4 },
  { date: day(-20), sport: "running", distanceKm: 4 },
  { date: day(-13), sport: "running", distanceKm: 4 },
  { date: day(-3), sport: "running", distanceKm: recentKm },
  { date: day(-2), sport: "cycling", durationSeconds: 3600 },
];

test("a running jump is found, and small or short histories are left alone", () => {
  assert.deepEqual(findSportJumps(runs(17), today).map((j) => [j.sport, j.level]), [["running", "limit"]]);
  assert.deepEqual(findSportJumps(runs(9), today), []);
  assert.deepEqual(findSportJumps(runs(17).slice(1), today), []);
});

test("a running jump keeps runs easy and leaves rides alone", () => {
  const workouts = plan({ mode: "race" }, [race], runs(17));
  const running = workouts.filter((w) => w.sport === "running" && !w.completed);
  assert.ok(running.length);
  for (const w of running) assert.equal(w.title, "Easy Aerobic Run");
  assert.ok(workouts.some((w) => w.sport === "cycling"));
});
