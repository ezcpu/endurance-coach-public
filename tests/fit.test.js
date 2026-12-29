const test = require("node:test");
const assert = require("node:assert");
const { parseFitBuffer, SPLITS_VERSION } = require("../lib/fitParser");

// Record messages only: time, position, distance, heart rate, speed, altitude
function buildFit(records) {
  const fields = [
    [253, 4, 0x86],
    [0, 4, 0x85],
    [1, 4, 0x85],
    [5, 4, 0x86],
    [3, 1, 0x02],
    [6, 2, 0x84],
    [2, 2, 0x84],
  ];
  const definition = Buffer.from([0x40, 0, 0, 20, 0, fields.length, ...fields.flat()]);
  const rows = records.map((r) => {
    const b = Buffer.alloc(1 + 4 * 4 + 1 + 2 * 2);
    const deg = (v) => (v == null ? 0x7fffffff : Math.round((v * 2 ** 31) / 180));
    b.writeUInt32LE(1000000000 + r.t, 1);
    b.writeInt32LE(deg(r.lat), 5);
    b.writeInt32LE(deg(r.lon), 9);
    b.writeUInt32LE(Math.round(r.d * 100), 13);
    b.writeUInt8(r.hr, 17);
    b.writeUInt16LE(Math.round(r.spd * 1000), 18);
    b.writeUInt16LE(Math.round((r.alt + 500) * 5), 20);
    return b;
  });
  const body = Buffer.concat([definition, ...rows]);
  const header = Buffer.alloc(14);
  header.writeUInt8(14, 0);
  header.writeUInt32LE(body.length, 4);
  header.write(".FIT", 8, "ascii");
  return Buffer.concat([header, body]);
}

// 2.5 km due north at 4 m/s with a one minute stop, climbing 1 m every 100 m
function run() {
  const records = [];
  for (let i = 0; i <= 625; i++) {
    const d = i * 4;
    records.push({ t: i + (i > 300 ? 60 : 0), d, lat: 49 + d / 110540, lon: -122.6, hr: 140, spd: 4, alt: 20 + d / 100 });
  }
  return records;
}

test("distance splits are exact kilometres and leave out the stop", () => {
  const parsed = parseFitBuffer(buildFit(run()));
  assert.strictEqual(parsed.version, SPLITS_VERSION);
  assert.deepStrictEqual(parsed.splits.map((s) => s.distanceM), [1000, 1000, 500]);
  assert.deepStrictEqual(parsed.splits.map((s) => s.durationSec), [250, 250, 125]);
  assert.strictEqual(parsed.splits[0].avgHrBpm, 140);
  assert.strictEqual(parsed.splits[0].elevChangeM, 10);
});

test("the route is a shape, with no coordinates in the result", () => {
  const parsed = parseFitBuffer(buildFit(run()));
  assert.deepStrictEqual(parsed.route, { width: 0, height: 1000 });
  const first = parsed.series[0];
  const last = parsed.series[parsed.series.length - 1];
  assert.deepStrictEqual([first.y, last.y], [1000, 0]); // north is up
  assert.strictEqual(last.d, 2500);
  assert.ok(parsed.series.length <= 401);
  assert.doesNotMatch(JSON.stringify(parsed), /"lat"|"lon"|-122/);
});

test("an indoor activity has splits and no map", () => {
  const parsed = parseFitBuffer(buildFit(run().map((r) => ({ ...r, lat: null, lon: null }))));
  assert.strictEqual(parsed.route, null);
  assert.strictEqual(parsed.splits.length, 3);
  assert.ok(parsed.series.every((p) => p.x === null));
});

test("a ride reports best power over each duration it is long enough for", () => {
  const { rideStats } = require("../lib/fitParser");
  // Ten minutes at 200 W with one 60 s surge at 300 W
  const points = Array.from({ length: 600 }, (_, t) => ({ t, pwr: t >= 100 && t < 160 ? 300 : 200, spd: 8, cad: 90 }));
  const ride = rideStats(points);
  assert.deepStrictEqual(ride.efforts.map((e) => e.sec), [5, 15, 30, 60, 300, 600]);
  assert.strictEqual(ride.efforts.find((e) => e.sec === 60).watts, 300);
  assert.strictEqual(ride.efforts.find((e) => e.sec === 600).watts, 210);
  assert.strictEqual(ride.avgW, 210);
  assert.strictEqual(ride.workKj, 126);
  assert.ok(ride.normalisedW > 210 && ride.normalisedW < 300);
  assert.strictEqual(ride.cadence, 90);
  assert.strictEqual(ride.coastingPct, 0);
});

test("a ride without a power meter reports best speed", () => {
  const { rideStats } = require("../lib/fitParser");
  const ride = rideStats(Array.from({ length: 400 }, (_, t) => ({ t, pwr: null, spd: 7, cad: 85 })));
  assert.strictEqual(ride.cadence, 85);
  assert.deepStrictEqual(ride.efforts, [{ sec: 60, speedMps: 7 }, { sec: 300, speedMps: 7 }]);
});

test("running cadence is counted in steps, both feet", () => {
  const fields = [[253, 4, 0x86], [4, 1, 0x02], [3, 1, 0x02]];
  const session = [0x41, 0, 0, 18, 0, 1, 5, 1, 0x00, 0x01, 1]; // sport 1 = running
  const definition = [0x40, 0, 0, 20, 0, fields.length, ...fields.flat()];
  const rows = Array.from({ length: 5 }, (_, i) => {
    const b = Buffer.alloc(7);
    b.writeUInt32LE(1000000000 + i, 1);
    b.writeUInt8(84, 5);
    b.writeUInt8(140, 6);
    return b;
  });
  const body = Buffer.concat([Buffer.from([...session, ...definition]), ...rows]);
  const header = Buffer.alloc(14);
  header.writeUInt8(14, 0);
  header.writeUInt32LE(body.length, 4);
  header.write(".FIT", 8, "ascii");
  const parsed = parseFitBuffer(Buffer.concat([header, body]));
  assert.strictEqual(parsed.sport, "running");
  assert.deepStrictEqual(parsed.series.map((p) => p.cad), [168, 168, 168, 168, 168]);
});
