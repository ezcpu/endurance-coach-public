const test = require("node:test");
const assert = require("node:assert/strict");
const { estimateRacePredictions, estimateGoalPredictions } = require("../lib/racePredictions");
const parseClock = (t) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);
const { TODAY, activity } = require("./fixtures/build");

const runs = [activity(0, 50, { distanceKm: 11 }), activity(-9, 50, { distanceKm: 11 }), activity(-12, 50, { distanceKm: null })];
const EXPECTED = {"5k":"22:30","10k":"49:50","halfMarathon":"2:01:20","marathon":"4:33:14"};
const goal = (id, km) => ({ id, distanceKm: km });
const goals = (list, vo2 = 48) => estimateGoalPredictions(list, vo2, runs, TODAY);

// Produced by the original code before it moved out of server.js.
test("standard distances are unchanged", () => {
  assert.deepEqual(estimateRacePredictions(48, runs, TODAY).predictions, EXPECTED);
});

test("in-between distances have paces between their neighbours", () => {
  const p = goals([5, 10, 15, 21.0975, 30, 42.195].map((km) => goal(String(km), km)));
  const paces = Object.entries(p).sort((a, b) => a[0] - b[0]).map(([km, r]) => r.seconds / Number(km));
  assert.deepEqual(paces, [...paces].sort((a, b) => a - b));
  assert.equal(parseClock(p["10"].time), parseClock(EXPECTED["10k"]));
});

test("rounded race distances use the standard one", () => {
  assert.equal(goals([goal("hm", 21.1)]).hm.time, EXPECTED.halfMarathon);
});

test("reasons are given when there is no estimate or it is volume-limited", () => {
  const p = goals([goal("ultra", 50), goal("mile", 1.6), goal("three", 3), goal("hm", 21.1)]);
  assert.deepEqual([p.ultra.time, p.ultra.sufficiency, p.mile.sufficiency], [null, "distance_out_of_range", "distance_out_of_range"]);
  assert.ok(p.three.time);
  assert.deepEqual([p.hm.sufficiency, p.hm.inputs.weeklyRunKm], ["low_volume", 5.5]);
  assert.equal(goals([goal("x", 10)], null).x.sufficiency, "no_vo2max");
  assert.equal(estimateRacePredictions(48, runs, TODAY).meta.runsMissingDistance, 1);
});
