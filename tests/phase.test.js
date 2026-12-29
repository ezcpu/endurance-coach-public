const test = require("node:test");
const assert = require("node:assert/strict");
const { describeIntensity } = require("../lib/coach/rules");
const { buildMorningVerdict } = require("../lib/verdictBuilder");

const today = "2026-12-28";
const hard = [{ date: "2026-12-30", title: "Tempo Intervals" }];

test("an easy-heavy mix is expected in base and never flagged there", () => {
  for (const focus of ["ANAEROBIC_SHORTAGE", "HIGH_AEROBIC_SHORTAGE"]) {
    const r = describeIntensity(focus, "Base", hard, today);
    assert.equal(r.concern, false);
    assert.match(r.note, /base phase is for/);
  }
});

test("in peak it is raised only when the plan intends harder work", () => {
  assert.equal(describeIntensity("HIGH_AEROBIC_SHORTAGE", "Peak", [], today).concern, false);
  assert.equal(describeIntensity("HIGH_AEROBIC_SHORTAGE", "Peak", hard, today).concern, true);
  assert.equal(describeIntensity("LOW_AEROBIC_SHORTAGE", "Base", [], today).concern, true);
});

const snapshot = (more) => ({
  asOfDate: today,
  trainingStatus: { atl: 420, ctl: 278, acwr: 1.51, status: "UNPRODUCTIVE" },
  recovery: { date: today, hrvDate: today, sleepDate: today, hrvMs: 82, sleepHours: 7.5, hrvBaselineLow: 74, hrvBaselineHigh: 94 },
  activities: [],
  workouts: [],
  ...more,
});

test("a high ratio with good recovery is not presented as a warning, and Garmin's label is not repeated", () => {
  const text = JSON.stringify(buildMorningVerdict(snapshot(), [], today));
  assert.match(text, /not a warning by itself/);
  assert.doesNotMatch(text, /Unproductive/i);
});

test("a high ratio names the other signals that agree", () => {
  const s = snapshot();
  s.recovery.sleepHours = 5;
  assert.match(JSON.stringify(buildMorningVerdict(s, [], today)), /comes with short sleep/);
});
