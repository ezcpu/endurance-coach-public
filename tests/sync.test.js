const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeGarminPayload,
  normalizeActivities,
  applyDailyHistory,
  computeBaselines,
  computeLiveLoadBalance,
  applyPlanUpdateToSnapshot,
} = require("../server");
const { TODAY, dayIso, activity, baseSnapshot, garminPayload } = require("./fixtures/build");

const sync = (payload, prev = baseSnapshot(), opts) => normalizeGarminPayload(garminPayload(payload), prev, TODAY, opts);

test("a complete sync dates every source and reports ok", () => {
  const s = sync({});
  const { recovery: r, dataStatus: d } = s;
  assert.deepEqual([r.date, r.hrvDate, r.sleepDate, r.summaryDate], [TODAY, TODAY, TODAY, TODAY]);
  assert.deepEqual([r.hrvMs, r.sleepHours, r.restingHrBpm, r.bodyBattery.wake], [66, 7.5, 48, 88]);
  for (const key of ["hrv", "sleep", "dailySummary", "activities", "maxMet"]) assert.equal(d[key].status, "ok", key);
  assert.equal(s.syncedAt, s.updatedAt);
});

test("a sync without wellness keeps the old date and shows nothing as current", () => {
  const s = sync({ hrv: null, sleep: { dailySleepDTO: { calendarDate: TODAY, sleepTimeSeconds: null } }, dailySummary: {} });
  const r = s.recovery;
  assert.equal(r.date, dayIso(-1));
  for (const key of ["hrvMs", "hrvWeeklyAvgMs", "hrvStatus", "sleepHours", "sleepStages", "restingHrBpm", "bodyBattery", "stress", "daily"]) {
    assert.equal(r[key], null, key);
  }
  assert.deepEqual([r.lastKnown.hrv.date, r.lastKnown.hrv.hrvMs, r.lastKnown.sleep.sleepHours], [dayIso(-1), 41, 4.9]);
  assert.deepEqual([r.hrvBaselineLow, r.hrvBaselineHigh], [55, 75]);
  assert.deepEqual([s.dataStatus.hrv.status, s.dataStatus.sleep.status], ["empty", "empty"]);
});

test("a failed source is told apart from an empty one and keeps its last success", () => {
  const first = sync({});
  const s = sync({ sleep: undefined }, first, { failedKeys: ["sleep"] });
  assert.equal(s.dataStatus.sleep.status, "failed");
  assert.equal(s.dataStatus.sleep.lastOkAt, first.dataStatus.sleep.lastOkAt);
  // Same day, so this morning's value is still this morning's value.
  assert.deepEqual([s.recovery.sleepHours, s.recovery.sleepDate], [7.5, TODAY]);
});

test("missing for two syncs keeps the first known date", () => {
  const empty = { hrv: null, sleep: null, dailySummary: null };
  const s = sync(empty, sync(empty));
  assert.equal(s.recovery.lastKnown.hrv.date, dayIso(-1));
  assert.equal(s.recovery.date, dayIso(-1));
});

test("yesterday's reading keeps yesterday's date", () => {
  const p = garminPayload();
  p.hrv.hrvSummary.calendarDate = dayIso(-1);
  assert.equal(normalizeGarminPayload(p, baseSnapshot(), TODAY).recovery.hrvDate, dayIso(-1));
});

test("missing stages, intensity minutes and goal stay missing", () => {
  const p = garminPayload();
  delete p.sleep.dailySleepDTO.remSleepSeconds;
  const { recovery: r } = normalizeGarminPayload(p, baseSnapshot(), TODAY);
  assert.deepEqual([r.sleepStages.deepMin, r.sleepStages.remMin], [90, null]);
  assert.deepEqual([r.daily.moderateMinutes, r.daily.vigorousMinutes, r.daily.intensityGoal], [12, null, null]);
});

test("the morning body battery is never filled from the daily maximum", () => {
  const p = garminPayload();
  delete p.dailySummary.bodyBatteryAtWakeTime;
  assert.equal(normalizeGarminPayload(p, baseSnapshot(), TODAY).recovery.bodyBattery.wake, null);
  const days = applyDailyHistory([], sync({}), { rawSummariesV2: { data: [{ calendarDate: dayIso(-3), bodyBattery: { maxValue: 97 } }] } });
  assert.deepEqual([days[0].bodyBatteryHigh, days[0].bodyBatteryWake], [97, undefined]);
});

test("history only stores wellness that belongs to the day", () => {
  const today = applyDailyHistory([], sync({ hrv: null, sleep: null, dailySummary: null })).at(-1);
  assert.deepEqual([today.date, today.hrvMs, today.sleepHours, today.restingHrBpm], [TODAY, null, null, null]);
  const full = applyDailyHistory([], sync({})).at(-1);
  assert.deepEqual([full.hrvMs, full.sleepHours, full.racePredictionsMethod], [66, 7.5, "vdot_volume_v1"]);
});

test("baselines use calendar days and count their readings", () => {
  const days = [{ date: dayIso(-60), hrvMs: 10 }, { date: dayIso(-2), hrvMs: 60 }, { date: TODAY, hrvMs: 70 }];
  const b = computeBaselines(days);
  assert.deepEqual([b.avgHrvMs, b.windowDays, b.daysRecorded, b.samples.hrvMs], [65, 2, 3, 2]);
});

test("missing distance, duration and dates are not invented", () => {
  const raw = [
    { activityId: 5, activityType: { typeKey: "strength_training" }, startTimeLocal: `${TODAY} 08:00:00` },
    { activityId: 6, activityType: { typeKey: "running" }, distance: 5000, duration: 1500 },
  ];
  const acts = normalizeActivities(raw);
  assert.equal(acts.length, 1);
  assert.deepEqual([acts[0].distanceKm, acts[0].duration, acts[0].durationSeconds, acts[0].avgPacePerKm], [null, null, null, null]);
  assert.equal(sync({ activities: raw }).dataStatus.activities.skippedUndated, 1);
});

test("fallback ids stay the same when the list order changes", () => {
  const a = { activityType: { typeKey: "running" }, startTimeLocal: `${TODAY} 07:00:00`, distance: 5000, duration: 1500 };
  const b = { ...a, startTimeLocal: `${TODAY} 18:00:00` };
  const ids = (list) => normalizeActivities(list).map((x) => x.id);
  assert.deepEqual(ids([a, b]), ids([b, a]).reverse());
  assert.notEqual(ids([a, b])[0], ids([a, b])[1]);
});

test("an impossible load is dropped and flagged", () => {
  const raw = { activityId: 7, activityType: { typeKey: "running" }, startTimeLocal: TODAY, activityTrainingLoad: -5 };
  const [act] = normalizeActivities([raw]);
  assert.deepEqual([act.trainingLoad, act.dataIssues], [null, ["invalid_load"]]);
});

test("load focus needs heart rate zones", () => {
  assert.equal(computeLiveLoadBalance([activity(0, 80)], TODAY).focus, "INSUFFICIENT_DATA");
  assert.equal(computeLiveLoadBalance([], TODAY).aerobicLow, null);
  const zoned = computeLiveLoadBalance([activity(0, 80, { hrZonesSec: [600, 1800, 300, 60, 0], aerobicTe: 3 })], TODAY);
  assert.deepEqual([zoned.focus, zoned.zoneCoverage], ["ANAEROBIC_SHORTAGE", 1]);
});

test("editing the plan does not count as a sync, and keeps other days whole", () => {
  const prev = baseSnapshot({ workouts: [{ id: "a", date: "2099-01-02", sport: "running", title: "Run" }, { id: "b", date: "2099-01-02", sport: "cycling", title: "Ride" }] });
  const todayWorkout = { date: new Date().toISOString().slice(0, 10), sport: "running", title: "Easy" };
  const next = applyPlanUpdateToSnapshot(prev, { workouts: [todayWorkout] });
  assert.equal(next.syncedAt, prev.syncedAt);
  assert.ok(Date.parse(next.updatedAt));
  assert.equal(next.workouts.length, 3);
});
