const test = require("node:test");
const assert = require("node:assert/strict");
const { buildMorningVerdict } = require("../lib/verdictBuilder");
const { adaptWorkoutsToGarminStats } = require("../lib/workoutPlanner");
const { validatePlanProposal } = require("../lib/coach/planGuardrails");
const { determinePhase } = require("../lib/coach/rules");
const { buildCompactSnapshotSummary } = require("../lib/coach/contextBuilder");
const { buildMorningBriefingPush } = require("../server");
const { TODAY, dayIso, activity, baseSnapshot } = require("./fixtures/build");

const rec = (over = {}) => ({
  date: TODAY, hrvDate: TODAY, sleepDate: TODAY, summaryDate: TODAY,
  hrvMs: 65, hrvWeeklyAvgMs: 64, hrvBaselineLow: 55, hrvBaselineHigh: 75, hrvStatus: "BALANCED",
  sleepHours: 7.6, restingHrBpm: 48, bodyBattery: { wake: 85 }, stress: { avg: 25 }, ...over,
});
const snap = (recovery, over = {}) => baseSnapshot({ asOfDate: TODAY, recovery, ...over });
const verdict = (s, history = []) => buildMorningVerdict(s, history, TODAY);
const noHrv = { hrvMs: null, hrvWeeklyAvgMs: null, hrvStatus: null, hrvDate: null };
const noSleep = { sleepHours: null, sleepDate: null };

test("recovery states never claim rest without data", () => {
  const cases = [
    [snap(rec()), "complete", "rested well", "high"],
    [snap(rec(noHrv)), "partial", "slept enough", "medium"],
    [snap(rec(noSleep)), "partial", "have steady HRV", "medium"],
    [snap(rec({ ...noHrv, ...noSleep, date: dayIso(-1) })), "none", "have no new data", "low"],
    [snap(rec({ date: dayIso(-1), hrvDate: dayIso(-1), sleepDate: dayIso(-1) }), { asOfDate: dayIso(-1) }), "stale", "need a sync", "low"],
  ];
  for (const [s, state, phrase, level] of cases) {
    const v = verdict(s);
    assert.deepEqual([v.recoveryState, v.recoveryPhrase, v.confidence.level], [state, phrase, level]);
    assert.equal(v.staleSync, state === "stale" || state === "none");
    assert.ok(v.recoveryPhrase.length <= 16 && v.fitnessPhrase.length <= 16);
    assert.ok(v.drivers.length >= 6 && v.why && v.nextStep);
  }
});

test("yesterday's snapshot without per-source dates is stale", () => {
  assert.equal(verdict(baseSnapshot()).recoveryState, "stale");
});

test("missing REM is not reported as zero", () => {
  const v = verdict(snap(rec({ sleepStages: { deepMin: 90, remMin: null } })));
  assert.doesNotMatch(JSON.stringify(v), /REM/);
});

test("one low night is told apart from three", () => {
  const low = rec({ hrvMs: 50 });
  const history = [1, 2, 3].map((d) => ({ date: dayIso(-d), hrvMs: d <= 2 ? 50 : 70 }));
  const one = verdict(snap(low));
  assert.equal(one.recoveryDetail.heading, "One low night, not a trend.");
  const three = verdict(snap(low), history);
  assert.deepEqual([three.recoveryPhrase, three.recoveryDetail.heading], ["have low HRV", "HRV has been low for 3 nights."]);
});

test("every limiting reading has a short phrase, and the plan rests on the same reading", () => {
  const baselines = { daysRecorded: 14, avgRestingHrBpm: 48, avgSleepHours: 7.5, avgHrvMs: 64 };
  const cases = [{ sleepHours: 5.8 }, { sleepHours: 6.4 }, { bodyBattery: { wake: 30 } }, { stress: { avg: 50 } }, { restingHrBpm: 53 }, { hrvStatus: "UNBALANCED" }];
  for (const c of cases) {
    const s = snap(rec(c), { baselines, activities: [activity(-3, 50)] });
    const v = verdict(s);
    assert.ok(!["rested well", "recovered well"].includes(v.recoveryPhrase), JSON.stringify(c));
    assert.ok(v.recoveryPhrase.length <= 16, v.recoveryPhrase);
    assert.equal(adaptWorkoutsToGarminStats(s, TODAY).workouts[0].sport, "recovery", JSON.stringify(c));
  }
});

test("unknown load keeps the whole plan easy", () => {
  const s = snap(rec(), { trainingStatus: { atl: 80, ctl: 20, acwr: null, acwrStatus: "INSUFFICIENT_DATA", historyDays: 5, partial: true }, athlete: { goals: [{ type: "a-race", name: "R", date: dayIso(60), distanceKm: 10 }] } });
  for (const w of adaptWorkoutsToGarminStats(s, TODAY).workouts) assert.match(w.title, /Easy/);
  assert.match(verdict(s).fitnessDetail.body, /You have 5 so far/);
});

test("missing recovery data keeps today easy without calling a rest day", () => {
  const s = snap(rec({ ...noHrv, ...noSleep, date: dayIso(-1) }), { athlete: { goals: [{ type: "a-race", name: "R", date: dayIso(60), distanceKm: 10 }] } });
  assert.match(adaptWorkoutsToGarminStats(s, TODAY).workouts[0].title, /^Easy/);
});

test("planner text comes from the athlete's goal", () => {
  const goal = { type: "a-race", name: "City Half", date: dayIso(60), distanceKm: 21.0975, targetPacePerKm: "5:13/km" };
  const text = (goals) => JSON.stringify(adaptWorkoutsToGarminStats(snap(rec(), { athlete: { goals } }), TODAY).workouts);
  assert.match(text([goal]), /~5:07–5:17\/km/);
  assert.doesNotMatch(text([goal]), /5:41|May 2|Sub-2/);
  assert.match(text([{ ...goal, distanceKm: 5, targetPacePerKm: "" }]), /comfortably hard effort/);
});

test("run and ride on one day each match their own workout", () => {
  const activities = [activity(0, 60, { sport: "cycling", title: "Lunch Ride" }), activity(0, 70, { title: "Morning Run" })];
  const kept = snap(rec(), { activities, planMeta: { source: "coach-chat" }, workouts: [
    { id: "r", date: TODAY, sport: "running", title: "Easy Run" },
    { id: "b", date: TODAY, sport: "cycling", title: "Spin" },
    { id: "x", date: TODAY, sport: "recovery", title: "Mobility" },
  ] });
  assert.deepEqual(adaptWorkoutsToGarminStats(kept, TODAY).workouts.map((w) => w.title), ["Morning Run", "Lunch Ride", "Mobility"]);
  const auto = adaptWorkoutsToGarminStats({ ...kept, planMeta: null }, TODAY).workouts.filter((w) => w.date === TODAY);
  assert.deepEqual(auto.map((w) => w.title), ["Lunch Ride", "Morning Run"]);
  assert.equal(new Set(auto.map((w) => w.id)).size, 2);
});

test("a past race does not set the phase", () => {
  const goals = [{ type: "a-race", name: "Old", date: dayIso(-10) }, { type: "tune-up", name: "Next", date: dayIso(70) }];
  assert.deepEqual([determinePhase(goals, TODAY).name, determinePhase(goals, TODAY).race.name], ["Build", "Next"]);
  assert.equal(determinePhase([], TODAY).name, "Base");
});

test("the push only says Today for a workout today", () => {
  const s = snap(rec(), { workouts: [{ date: dayIso(-1), title: "Missed" }, { date: dayIso(1), title: "Easy Run" }] });
  assert.match(buildMorningBriefingPush(s, TODAY).title, /^Next: Easy Run \(\w{3}\)$/);
  assert.equal(buildMorningBriefingPush({ ...s, workouts: [{ date: TODAY, title: "Easy Run" }] }, TODAY).title, "Today: Easy Run");
  assert.doesNotMatch(buildMorningBriefingPush(baseSnapshot(), TODAY).body, /HRV|Sleep/);
});

test("guardrails block a hard run today without recovery data", () => {
  const proposal = { mode: "replace", workouts: [{ date: TODAY, sport: "running", title: "Tempo run" }] };
  const check = (r) => validatePlanProposal(proposal, { snapshot: snap(r), todayIso: TODAY, mode: "sync-auto" });
  assert.equal(check(rec()).ok, true);
  assert.equal(check(rec({ ...noHrv, ...noSleep, date: dayIso(-1) })).ok, false);
});

test("the coach prompt never turns missing values into zero", () => {
  const s = snap(rec({ ...noHrv, ...noSleep, date: null }), {
    trainingStatus: { atl: null, ctl: null, acwr: null },
    activities: [activity(0, null, { distanceKm: null, duration: null, aerobicTe: 2, anaerobicTe: null })],
    dataStatus: { hrv: { status: "failed", dataDate: dayIso(-1) } },
  });
  const text = buildCompactSnapshotSummary(s, { todayIso: TODAY });
  assert.doesNotMatch(text, /TSB|null|undefined|NaN|optimal \d|Invalid/);
  assert.match(text, /HRV could not be fetched/);
});

test("the coach may return every sport a plan can hold", () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../lib/coach/promptBuilder.js"), "utf8");
  assert.ok(source.includes('"sport":"running|cycling|swimming|strength|walking|recovery"'));
});
