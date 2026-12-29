const test = require("node:test");
const assert = require("node:assert/strict");
const { saveCustomWorkout, deleteWorkout, applyPlanUpdateToSnapshot } = require("../server");
const { adaptWorkoutsToGarminStats, addDaysIso } = require("../lib/workoutPlanner");
const { getLocalTodayIso } = require("../lib/coach/contextBuilder");

const TODAY = getLocalTodayIso();
const day = (n) => addDaysIso(TODAY, n);
const rebuild = (snap) => adaptWorkoutsToGarminStats(snap, TODAY);
const start = () => rebuild({ athlete: { goals: [], profile: { mode: "fitness" } }, activities: [], workouts: [] });
const on = (snap, date) => snap.workouts.filter((w) => w.date === date);
const add = (snap, date, title = "My run") => saveCustomWorkout(snap, { date, sport: "running", title }, TODAY);

test("a hand-made workout replaces the suggestion and survives rebuilds", () => {
  const s = rebuild(rebuild(add(start(), day(1))));
  assert.deepEqual(on(s, day(1)).map((w) => w.title), ["My run"]);
});

test("an edited suggestion keeps the edit, and moving it does not bring it back", () => {
  const first = start();
  const [wk] = on(first, day(1));
  const s = rebuild(saveCustomWorkout(first, { ...wk, date: day(2), title: "Moved" }, TODAY));
  assert.deepEqual(on(s, day(1)), []);
  assert.deepEqual(on(s, day(2)).map((w) => w.title), ["Moved"]);
});

test("a deleted suggestion stays deleted until something is added there", () => {
  const first = start();
  const s = rebuild(deleteWorkout(first, on(first, day(1))[0].id, TODAY));
  assert.deepEqual(on(s, day(1)), []);
  assert.equal(on(rebuild(add(s, day(1))), day(1)).length, 1);
});

test("a workout ticked off by hand survives a rebuild", () => {
  const first = start();
  on(first, TODAY)[0].completed = true;
  const s = rebuild(first);
  assert.equal(on(s, TODAY).length, 1);
  assert.equal(on(s, TODAY)[0].completed, true);
});

test("a matching activity completes a hand-made workout without renaming it", () => {
  const snap = add(start(), TODAY);
  snap.activities = [{ id: "a1", date: TODAY, sport: "running", title: "Morning Run", distanceKm: 5 }];
  const s = rebuild(snap);
  assert.deepEqual(
    on(s, TODAY).map((w) => [w.title, w.completed, w.loggedActivityId]),
    [["My run", true, "a1"]]
  );
});

test("a background adjustment cannot replace a hand-made workout", () => {
  const s = applyPlanUpdateToSnapshot(add(start(), day(1)), {
    source: "coach-auto",
    mode: "replace",
    workouts: [{ date: day(1), sport: "cycling", title: "Coach ride" }],
  });
  assert.deepEqual(on(s, day(1)).map((w) => w.title), ["My run"]);
});

test("saving the whole list keeps the hand-made flag", () => {
  const snap = add(start(), day(1));
  const s = applyPlanUpdateToSnapshot(snap, { mode: "replace", workouts: snap.workouts });
  assert.equal(on(s, day(1))[0].custom, true);
});

test("form details are kept, summarised and can be cleared again", () => {
  const first = saveCustomWorkout(start(), { date: day(1), sport: "swimming", title: "Swim", distanceKm: "1.5", durationMin: "40", zone: "2", notes: "Drills" }, TODAY);
  const [wk] = on(first, day(1));
  assert.deepEqual([wk.sport, wk.distanceKm, wk.durationMin, wk.zone, wk.notes], ["swimming", 1.5, 40, 2, "Drills"]);
  assert.equal(wk.target, "1.5 km \u00b7 40 min \u00b7 Z2 \u00b7 Drills");
  const resaved = applyPlanUpdateToSnapshot(first, { mode: "replace", workouts: first.workouts });
  assert.deepEqual([on(resaved, day(1))[0].sport, on(resaved, day(1))[0].distanceKm], ["swimming", 1.5]);
  const [cleared] = on(saveCustomWorkout(first, { id: wk.id, date: day(1), sport: "swimming", title: "Swim", distanceKm: "", notes: "" }, TODAY), day(1));
  assert.deepEqual([cleared.distanceKm, cleared.notes, cleared.target], [undefined, undefined, ""]);
});

test("a Garmin lap swim completes a planned swim", () => {
  const snap = saveCustomWorkout(start(), { date: TODAY, sport: "swimming", title: "Swim" }, TODAY);
  snap.activities = [{ id: "s1", date: TODAY, sport: "lap_swimming", title: "Pool Swim" }];
  assert.equal(on(rebuild(snap), TODAY).find((w) => w.title === "Swim").loggedActivityId, "s1");
});
