const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateRolling7d28d, buildLoadSeries, ctlChange14d } = require("../lib/loadProvider");
const { TODAY, dayIso, activity, steadyArchive } = require("./fixtures/build");

// Independent recompute: plain date-window sums, no shared code with the app.
function sumWindow(acts, endOffset, days) {
  const from = dayIso(endOffset - days + 1);
  const to = dayIso(endOffset);
  return acts.filter((a) => a.date >= from && a.date <= to).reduce((s, a) => s + (a.trainingLoad || 0), 0);
}

test("180-day ATL, CTL and TSB match an independent recompute", () => {
  const acts = steadyArchive();
  const { series, coverage } = buildLoadSeries(acts, TODAY, 180);
  assert.equal(series.length, 180);
  assert.equal(coverage.missingLoadCount, 1);
  series.forEach((row, i) => {
    const offset = i - 179;
    const atl = Math.round(sumWindow(acts, offset, 7));
    const ctl = Math.round(sumWindow(acts, offset, 28) / 4);
    assert.equal(row.date, dayIso(offset));
    assert.deepEqual([row.atl, row.ctl, row.tsb], [atl, ctl, ctl - atl], row.date);
  });
});

test("live figures equal the last day of the chart", () => {
  const acts = steadyArchive();
  const live = calculateRolling7d28d(acts, TODAY, {});
  const last = buildLoadSeries(acts, TODAY, 180).series.at(-1);
  assert.deepEqual([live.atl, live.ctl], [last.atl, last.ctl]);
  assert.equal(live.acwr, Number((live.atl / live.ctl).toFixed(2)));
});

test("two activities on one day are both counted", () => {
  const { series } = buildLoadSeries([activity(-40, 10), activity(0, 50), activity(0, 30, { sport: "cycling", n: 2 })], TODAY, 1);
  assert.equal(series[0].atl, 80);
  assert.deepEqual([series[0].runLoad, series[0].bikeLoad], [50, 30]);
});

test("under 28 days of history gives no ratio", () => {
  const first = calculateRolling7d28d([activity(0, 80)], TODAY, {});
  assert.deepEqual([first.atl, first.acwr, first.acwrStatus, first.partial], [80, null, "INSUFFICIENT_DATA", true]);
  const week = calculateRolling7d28d(Array.from({ length: 7 }, (_, i) => activity(-i, 60)), TODAY, {});
  assert.deepEqual([week.atl, week.acwr, week.historyDays], [420, null, 7]);
  const full = calculateRolling7d28d(Array.from({ length: 28 }, (_, i) => activity(-i, 60)), TODAY, {});
  assert.deepEqual([full.acwr, full.acwrStatus, full.partial], [1, "OPTIMAL", false]);
});

test("after a long break the old ratio is not kept", () => {
  const r = calculateRolling7d28d([activity(-90, 100), activity(-60, 100)], TODAY, { acwr: 1.1, acwrStatus: "OPTIMAL", atl: 300, ctl: 280 });
  assert.deepEqual([r.atl, r.ctl, r.acwr, r.acwrStatus], [0, 0, null, "INSUFFICIENT_DATA"]);
});

test("no load values at all is unknown, not zero and not the previous value", () => {
  for (const acts of [[], [activity(0, null)]]) {
    const r = calculateRolling7d28d(acts, TODAY, { atl: 300, ctl: 280, acwr: 1.07, status: "MAINTAINING" });
    assert.deepEqual([r.atl, r.ctl, r.acwr, r.status], [null, null, null, "MAINTAINING"]);
  }
});

test("future activities are ignored by the live figures and the chart", () => {
  const acts = [activity(-40, 10), activity(0, 50), activity(1, 70)];
  assert.equal(calculateRolling7d28d(acts, TODAY, {}).atl, 50);
  assert.equal(buildLoadSeries(acts, TODAY, 1).series[0].atl, 50);
});

test("swim and missing-load days are visible per day", () => {
  const acts = [activity(-40, 10), activity(0, 70, { sport: "lap_swimming" }), activity(-1, null)];
  const { series } = buildLoadSeries(acts, TODAY, 2);
  assert.deepEqual([series[1].otherLoad, series[1].activityCount, series[1].missingLoad], [70, 1, 0]);
  assert.deepEqual([series[0].atl, series[0].activityCount, series[0].missingLoad], [0, 1, 1]);
});

test("an extreme load is flagged and still counted", () => {
  const acts = [...steadyArchive(), activity(0, 5000, { n: 9 })];
  const { series, coverage } = buildLoadSeries(acts, TODAY, 1);
  assert.deepEqual(coverage.unusualLoads.map((u) => u.trainingLoad), [5000]);
  assert.ok(series[0].atl >= 5000);
  assert.deepEqual(buildLoadSeries(steadyArchive(), TODAY, 1).coverage.unusualLoads, []);
});

test("the 14-day CTL change needs full history on both days", () => {
  const s = buildLoadSeries(steadyArchive(), TODAY, 15).series;
  assert.equal(ctlChange14d(steadyArchive(), TODAY), s[14].ctl - s[0].ctl);
  assert.equal(ctlChange14d([activity(-20, 50), activity(0, 50)], TODAY), null);
});
