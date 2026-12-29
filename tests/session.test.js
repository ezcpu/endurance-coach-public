const test = require("node:test");
const assert = require("node:assert");
const { sessionMetrics, describeSession, comparableSessions } = require("../lib/sessionAnalysis");
const { buildActivityInsightPrompts, buildCoachSystemPrompt } = require("../lib/coach/promptBuilder");

// Forty minutes at one pace, with heart rate 10 bpm higher in the second half
const steady = (hrLate = 154) => ({
  sport: "running",
  splitUnitM: 1000,
  splits: [],
  laps: [],
  series: Array.from({ length: 241 }, (_, i) => ({ t: i * 10, spd: 3, hr: i <= 120 ? 140 : hrLate, cad: 170, alt: 10, x: 500, y: 500 })),
});

test("drift is the loss of output per heartbeat in the second half", () => {
  const metrics = sessionMetrics(steady());
  assert.strictEqual(metrics.driftPct, 9.1);
  assert.match(describeSession(metrics), /First half: 5:33\/km at 140 bpm.*Second half: 5:33\/km at 154 bpm/);
  assert.strictEqual(sessionMetrics(steady(140)).driftPct, 0);
});

test("drift is not judged for short or uneven sessions", () => {
  const short = steady();
  short.series = short.series.slice(0, 60);
  assert.strictEqual(sessionMetrics(short).driftPct, null);
  const intervals = steady();
  intervals.series.forEach((p, i) => (p.spd = i % 12 < 6 ? 4.5 : 2));
  assert.match(sessionMetrics(intervals).driftSkipped, /uneven/);
});

test("comparisons are earlier sessions of the same sport and similar length", () => {
  const act = { id: "1", sport: "running", date: "2026-12-20", durationSeconds: 2400 };
  const list = [
    act,
    { id: "2", sport: "running", date: "2026-12-10", durationSeconds: 2600 },
    { id: "3", sport: "running", date: "2026-12-22", durationSeconds: 2400 },
    { id: "4", sport: "cycling", date: "2026-12-10", durationSeconds: 2400 },
    { id: "5", sport: "running", date: "2026-12-12", durationSeconds: 6000 },
  ];
  assert.deepStrictEqual(comparableSessions(act, list).map((a) => a.id), ["2"]);
});

test("the coach is given the file figures and nothing about the route", () => {
  const act = { id: "1", sport: "running", date: "2026-12-20", title: "Run", durationSeconds: 2400 };
  const detail = describeSession(sessionMetrics(steady()));
  const { userPrompt, systemInstruction } = buildActivityInsightPrompts(act, {}, "", detail);
  assert.match(userPrompt, /Heart rate drift.*9\.1%/);
  assert.doesNotMatch(userPrompt, /"x"|500,500/);
  assert.match(systemInstruction, /session file/);
  const chat = buildCoachSystemPrompt({ activities: [act] }, { sessionNotes: new Map([["1", "HR drift 9.1%"]]) });
  assert.match(chat, /from the file: HR drift 9\.1%/);
});
