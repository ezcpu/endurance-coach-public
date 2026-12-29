const test = require("node:test");
const assert = require("node:assert/strict");
const { buildBriefing } = require("../public/briefing");

const snap = () => ({
  syncedAt: "2026-12-28T16:00:00Z",
  verdict: { todayIso: "2026-12-30", todayPhrase: "light", drivers: [{ key: "load", value: 1.51, state: "limits" }] },
  recovery: { hrvMs: 82, hrvBaselineLow: 74, hrvBaselineHigh: 94 },
  activities: [{ date: "2026-12-29", sport: "running", distanceKm: 5 }],
  workouts: [
    { date: "2026-12-28", sport: "cycling", title: "Spin" },
    { date: "2026-12-29", sport: "running", title: "Run" },
    { date: "2026-12-31", sport: "cycling", title: "Easy spin" },
  ],
  athlete: { goals: [{ type: "a-race", name: "Half", date: "2027-05-02", targetTime: "2:00:00" }] },
});
const facts = (b) => Object.fromEntries(b.facts.map((f) => [f.label, f.text]));

test("the briefing covers recovery, the last session, the plan, what is next and the race", () => {
  const b = buildBriefing(snap(), "2026-12-30");
  assert.equal(b.title, "Keep today light");
  assert.deepEqual(b.reasons, ["Your load is 1.51× your usual"]);
  assert.deepEqual(facts(b), {
    Recovery: "HRV 82 ms, inside your 74–94 range",
    "Last session": "Run yesterday, 5.0 km",
    Plan: "1 of 3 sessions done this week, 1 missed",
    Next: "Easy spin, tomorrow",
    Race: "Half in 123 days, target 2:00:00",
  });
});

test("a close tune-up race comes before the priority race", () => {
  const s = snap();
  s.athlete.goals.push({ type: "tune-up", name: "10K", date: "2027-01-05" });
  assert.equal(facts(buildBriefing(s, "2026-12-30")).Race, "10K in 6 days. Keep sessions short and fresh");
});

test("the briefing changes with the synced data and says when last night is missing", () => {
  const s = snap();
  s.verdict.staleSync = true;
  s.activities.unshift({ date: "2026-12-30", sport: "cycling" });
  const b = buildBriefing(s, "2026-12-30");
  assert.equal(b.title, "Last night’s data is missing");
  assert.equal(facts(b).Recovery, undefined);
  assert.equal(facts(b)["Last session"], "Ride today");
});
