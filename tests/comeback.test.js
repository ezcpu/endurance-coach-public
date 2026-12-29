const test = require("node:test");
const assert = require("node:assert");
const { buildMorningVerdict } = require("../lib/verdictBuilder");

const today = "2026-12-29";
const daysAgo = (n) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
// One activity a day, with a daily load per week, newest week first
const heading = (weeks) =>
  buildMorningVerdict(
    {
      asOfDate: today,
      athlete: { goals: [] },
      trainingStatus: { acwr: 1.6, ctl: 250, atl: 400 },
      activities: weeks.flatMap((load, w) =>
        [0, 1, 2, 3, 4, 5, 6].map((d) => ({ date: daysAgo(w * 7 + d), sport: "cycling", trainingLoad: load }))
      ),
    },
    [],
    today
  ).fitnessDetail.heading;

test("a return to a usual week after two light ones is named as that", () => {
  assert.strictEqual(heading([55, 15, 15, 55, 60, 60, 60]), "Back up fast after two light weeks.");
});

test("a steady build past earlier weeks is still a steep climb", () => {
  assert.strictEqual(heading([80, 55, 55, 55, 55, 55, 55]), "Load is climbing steeply.");
});

test("a week bigger than any before the break is still a steep climb", () => {
  assert.strictEqual(heading([90, 15, 15, 55, 55, 55, 55]), "Load is climbing steeply.");
});
