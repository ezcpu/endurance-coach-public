const test = require("node:test");
const assert = require("node:assert");
const { buildMorningVerdict } = require("../lib/verdictBuilder");
const { buildCompactSnapshotSummary } = require("../lib/coach/contextBuilder");

const today = "2026-12-29";
const snapshot = (sleepHours, workouts = []) => ({
  asOfDate: today,
  athlete: { goals: [{ date: "2027-05-02", type: "a-race", sport: "running", name: "Half" }] },
  trainingStatus: { acwr: 1, ctl: 40, atl: 40 },
  recovery: { date: today, hrvDate: today, sleepDate: today, hrvMs: 60, sleepHours },
  activities: [],
  workouts,
});

test("an open day after short sleep suggests rest, with the reason", () => {
  const verdict = buildMorningVerdict(snapshot(4.5), [], today);
  assert.strictEqual(verdict.suggestion.title, "Rest today");
  assert.strictEqual(verdict.suggestion.sport, "recovery");
  assert.match(verdict.suggestion.why, /Sleep was 4\.5/);
  assert.strictEqual(verdict.todayPhrase, "rest");
});

test("an open day after good sleep still suggests a session", () => {
  assert.notStrictEqual(buildMorningVerdict(snapshot(8), [], today).suggestion.sport, "recovery");
});

test("Coach is given the card shown on Today", () => {
  const open = buildCompactSnapshotSummary(snapshot(4.5), { todayIso: today });
  assert.match(open, /Today's card in the app \(suggested by app rules[^)]*\): "Rest today"/);
  const planned = snapshot(8, [{ id: "a", date: today, sport: "running", title: "Tempo Run" }]);
  assert.match(buildCompactSnapshotSummary(planned, { todayIso: today }), /\(from their calendar\): "Tempo Run"/);
});
