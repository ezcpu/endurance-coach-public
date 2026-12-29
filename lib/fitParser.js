// Pure-Node zero-dependency ZIP + Garmin FIT binary parser for activity laps & HR/pace series.
// Parses FIT Message 19 (lap) and Message 20 (record) from /download-service/files/activity/:id ZIPs.

const zlib = require("zlib");


const BASE_TYPE_SIZES = {
  0x00: 1, // enum
  0x01: 1, // sint8
  0x02: 1, // uint8
  0x83: 2, // sint16
  0x84: 2, // uint16
  0x85: 4, // sint32
  0x86: 4, // uint32
  0x07: 1, // string
  0x88: 4, // float32
  0x89: 8, // float64
  0x0a: 1, // uint8z
  0x8b: 2, // uint16z
  0x8c: 4, // uint32z
  0x0d: 1, // byte
  0x8e: 8, // sint64
  0x8f: 8, // uint64
  0x90: 8, // uint64z
};

const INTENSITY_MAP = {
  0: "active",
  1: "rest",
  2: "warmup",
  3: "cooldown",
  4: "recovery",
  5: "interval",
  6: "other",
};

function extractFitFromZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 30) {
    throw new Error("Invalid archive buffer");
  }
  // If already a raw .fit file (".FIT" at offset 8)
  if (buf.length >= 14 && buf.toString("ascii", 8, 12) === ".FIT") {
    return buf;
  }
  // Find End of Central Directory (EOCD) signature 0x06054b50 from end
  let eocdOffset = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("ZIP end-of-central-directory not found");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  let pos = cdOffset;
  for (let idx = 0; idx < totalEntries && pos + 46 <= buf.length; idx++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const fileName = buf.toString("utf8", pos + 46, pos + 46 + nameLen);

    pos += 46 + nameLen + extraLen + commentLen;

    if (!fileName.toLowerCase().endsWith(".fit")) continue;
    if (localHeaderOffset + 30 > buf.length) continue;
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) continue;

    const slice = buf.subarray(dataStart, dataEnd);
    if (method === 0) return Buffer.from(slice);
    if (method === 8) return zlib.inflateRawSync(slice);
    throw new Error(`Unsupported ZIP compression method: ${method}`);
  }
  throw new Error("No .fit file found in Garmin ZIP archive");
}

function readFitValue(buf, offset, size, baseType, isBigEndian) {
  const typeNum = baseType & 0x1f;
  const elemSize = BASE_TYPE_SIZES[baseType] || 1;
  if (size !== elemSize && typeNum !== 7) {
    return null; // Skip arrays/multi-byte fields we don't need
  }
  if (offset + size > buf.length) return null;

  switch (baseType) {
    case 0x00: {
      const v = buf.readUInt8(offset);
      return v === 0xff ? null : v;
    }
    case 0x01: {
      const v = buf.readInt8(offset);
      return v === 0x7f ? null : v;
    }
    case 0x02: {
      const v = buf.readUInt8(offset);
      return v === 0xff ? null : v;
    }
    case 0x0a: {
      const v = buf.readUInt8(offset);
      return v === 0x00 ? null : v;
    }
    case 0x83: {
      const v = isBigEndian ? buf.readInt16BE(offset) : buf.readInt16LE(offset);
      return v === 0x7fff ? null : v;
    }
    case 0x84: {
      const v = isBigEndian ? buf.readUInt16BE(offset) : buf.readUInt16LE(offset);
      return v === 0xffff ? null : v;
    }
    case 0x8b: {
      const v = isBigEndian ? buf.readUInt16BE(offset) : buf.readUInt16LE(offset);
      return v === 0x0000 ? null : v;
    }
    case 0x85: {
      const v = isBigEndian ? buf.readInt32BE(offset) : buf.readInt32LE(offset);
      return v === 0x7fffffff ? null : v;
    }
    case 0x86: {
      const v = isBigEndian ? buf.readUInt32BE(offset) : buf.readUInt32LE(offset);
      return v === 0xffffffff ? null : v;
    }
    case 0x8c: {
      const v = isBigEndian ? buf.readUInt32BE(offset) : buf.readUInt32LE(offset);
      return v === 0x00000000 ? null : v;
    }
    case 0x88: {
      const v = isBigEndian ? buf.readFloatBE(offset) : buf.readFloatLE(offset);
      return Number.isFinite(v) ? v : null;
    }
    default:
      return null;
  }
}

function formatPacePerKm(speedMps) {
  if (!speedMps || speedMps <= 0.25) return null;
  const secPerKm = Math.round(1000 / speedMps);
  if (!Number.isFinite(secPerKm) || secPerKm <= 0 || secPerKm > 3600) return null;
  const mins = Math.floor(secPerKm / 60);
  const secs = secPerKm % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

// Raise when the parsed shape changes, so older cached files are fetched again
const SPLITS_VERSION = 5;
const MAX_POINTS = 400;
const SEMICIRCLE = 180 / 2 ** 31;

// Record (Message 20) rows in readable units
function readPoints(rawRecords, startTs) {
  return rawRecords.map((r, i) => {
    const speed = r[73] != null ? r[73] / 1000 : r[6] != null ? r[6] / 1000 : null;
    const alt = r[78] != null ? r[78] : r[2] != null ? r[2] : null;
    return {
      t: r[253] != null && startTs > 0 ? Math.max(0, r[253] - startTs) : i,
      d: r[5] != null ? r[5] / 100 : null,
      hr: r[3] != null ? r[3] : null,
      spd: speed,
      pwr: r[7] != null ? r[7] : null,
      cad: r[4] != null ? r[4] : null,
      alt: alt != null ? alt / 5 - 500 : null,
      lat: r[0] != null ? r[0] * SEMICIRCLE : null,
      lon: r[1] != null ? r[1] * SEMICIRCLE : null,
    };
  });
}

// Splits by distance, whatever the watch's lap setting. Time stopped on auto pause is left out.
function distanceSplits(points, unitM) {
  const rows = points.filter((p) => p.d != null);
  const splits = [];
  if (rows.length < 2) return splits;
  let acc;
  const reset = () => (acc = { m: 0, sec: 0, hr: 0, hrSec: 0, from: null, to: null });
  const push = () => {
    if (acc.sec <= 0) return;
    splits.push({
      index: splits.length + 1,
      distanceM: Math.round(acc.m),
      durationSec: Math.round(acc.sec),
      speedMps: Number((acc.m / acc.sec).toFixed(3)),
      avgHrBpm: acc.hrSec ? Math.round(acc.hr / acc.hrSec) : null,
      elevChangeM: acc.from != null ? Math.round(acc.to - acc.from) : null,
    });
  };
  reset();
  let prev = { t: rows[0].t, d: 0 };
  for (const p of rows) {
    let metres = p.d - prev.d;
    let seconds = p.t - prev.t;
    prev = p;
    if (metres < 0 || seconds < 0) continue;
    // After a stop, the metres still count; only the standing time is dropped
    if (seconds > 10 && metres / seconds < 0.5) seconds = p.spd > 0.5 ? metres / p.spd : 0;
    if (p.alt != null) {
      if (acc.from == null) acc.from = p.alt;
      acc.to = p.alt;
    }
    // One record can cross a boundary, so its time is shared out by distance
    while (acc.m + metres >= unitM) {
      const share = metres > 0 ? (unitM - acc.m) / metres : 0;
      const sec = seconds * share;
      if (p.hr != null) {
        acc.hr += p.hr * sec;
        acc.hrSec += sec;
      }
      acc.sec += sec;
      metres -= unitM - acc.m;
      seconds -= sec;
      acc.m = unitM;
      push();
      reset();
      if (p.alt != null) acc.from = acc.to = p.alt;
    }
    acc.m += metres;
    acc.sec += seconds;
    if (p.hr != null) {
      acc.hr += p.hr * seconds;
      acc.hrSec += seconds;
    }
  }
  if (acc.m >= 100) push();
  return splits;
}

// The route as a shape on a flat grid (longest side 1000). Coordinates are not passed on.
function routeShape(points) {
  const fixes = points.filter((p) => p.lat != null && p.lon != null);
  if (fixes.length < 2) return null;
  const lat0 = fixes[0].lat;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const xs = fixes.map((p) => (p.lon - fixes[0].lon) * kx);
  const ys = fixes.map((p) => (lat0 - p.lat) * 110540);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(...xs) - minX;
  const height = Math.max(...ys) - minY;
  const size = Math.max(width, height);
  if (size < 50) return null;
  const at = new Map(
    fixes.map((p, i) => [p, [Math.round(((xs[i] - minX) / size) * 1000), Math.round(((ys[i] - minY) / size) * 1000)]])
  );
  return { width: Math.round((width / size) * 1000), height: Math.round((height / size) * 1000), at };
}

const EFFORT_SECONDS = [5, 15, 30, 60, 300, 600, 1200, 3600];

// Highest average over any stretch of each length
function bestAverages(values, lengths) {
  const sums = [0];
  for (const v of values) sums.push(sums[sums.length - 1] + v);
  return lengths
    .filter((sec) => sec <= values.length)
    .map((sec) => {
      let best = 0;
      for (let i = sec; i < sums.length; i++) best = Math.max(best, sums[i] - sums[i - sec]);
      return { sec, value: best / sec };
    });
}

// The numbers riders compare, from one value per second
function rideStats(points) {
  const pedalled = points.map((p) => p.cad).filter((c) => c > 0);
  const cadence = pedalled.length ? Math.round(pedalled.reduce((a, b) => a + b, 0) / pedalled.length) : null;
  const elapsed = []; // stops count as zero, so a best effort cannot bridge one
  const moving = [];
  points.forEach((p, i) => {
    const gap = i + 1 < points.length ? points[i + 1].t - p.t : 1;
    // Smart recording leaves short gaps that hold the last value; longer ones are stops
    const held = gap > 10 ? 1 : Math.max(0, gap);
    for (let k = 0; k < held; k++) {
      elapsed.push(p);
      moving.push(p);
    }
    for (let k = held; k < Math.min(gap, 7200); k++) elapsed.push(null);
  });

  if (!points.some((p) => p.pwr > 0)) {
    if (!points.some((p) => p.spd > 0)) return null;
    const speeds = bestAverages(elapsed.map((p) => p?.spd || 0), [60, 300, 1200, 3600]);
    return { efforts: speeds.map((e) => ({ sec: e.sec, speedMps: Number(e.value.toFixed(2)) })), cadence };
  }

  const watts = moving.map((p) => p.pwr || 0);
  const work = watts.reduce((a, b) => a + b, 0);
  const avg = work / watts.length;
  // Normalised power: the fourth-power mean of 30 second averages
  let normalised = null;
  if (watts.length >= 30) {
    let sum = 0;
    let fourth = 0;
    watts.forEach((w, i) => {
      sum += w - (i >= 30 ? watts[i - 30] : 0);
      if (i >= 29) fourth += (sum / 30) ** 4;
    });
    normalised = (fourth / (watts.length - 29)) ** 0.25;
  }
  const rolling = moving.filter((p) => p.spd == null || p.spd > 1);
  return {
    efforts: bestAverages(elapsed.map((p) => p?.pwr || 0), EFFORT_SECONDS).map((e) => ({
      sec: e.sec,
      watts: Math.round(e.value),
    })),
    maxW: watts.reduce((a, b) => Math.max(a, b), 0),
    avgW: Math.round(avg),
    normalisedW: normalised != null ? Math.round(normalised) : null,
    variability: normalised != null && avg > 0 ? Number((normalised / avg).toFixed(2)) : null,
    workKj: Math.round(work / 1000),
    cadence,
    coastingPct: rolling.length ? Math.round((rolling.filter((p) => !p.pwr).length / rolling.length) * 100) : null,
  };
}

function parseFitBuffer(fitBuf) {
  if (!Buffer.isBuffer(fitBuf) || fitBuf.length < 14) {
    throw new Error("FIT buffer too small");
  }
  const headerSize = fitBuf.readUInt8(0);
  const dataSize = fitBuf.readUInt32LE(4);
  const sig = fitBuf.toString("ascii", 8, 12);
  if (sig !== ".FIT") {
    throw new Error("Invalid FIT signature");
  }

  let offset = headerSize;
  const endOffset = Math.min(fitBuf.length, headerSize + dataSize);
  const defs = new Map();
  let lastTimestamp = 0;

  const rawLaps = [];
  const rawRecords = [];
  let sportCode = null;

  while (offset < endOffset) {
    const header = fitBuf.readUInt8(offset++);

    // Compressed timestamp data message (bit 7 = 1)
    if ((header & 0x80) !== 0) {
      const localNum = (header >> 5) & 0x03;
      const timeOffset = header & 0x1f;
      const def = defs.get(localNum);
      if (!def) break;

      const prevLow = lastTimestamp & 0x1f;
      if (timeOffset >= prevLow) {
        lastTimestamp = (lastTimestamp & ~0x1f) | timeOffset;
      } else {
        lastTimestamp = ((lastTimestamp & ~0x1f) + 0x20) | timeOffset;
      }

      const row = { 253: lastTimestamp };
      for (const f of def.fields) {
        if (def.globalNum === 19 || def.globalNum === 20 || def.globalNum === 18) {
          const val = readFitValue(fitBuf, offset, f.size, f.baseType, def.isBigEndian);
          if (val !== null) row[f.num] = val;
        }
        offset += f.size;
      }
      offset += def.devSize;

      if (def.globalNum === 19) rawLaps.push(row);
      else if (def.globalNum === 20) rawRecords.push(row);
      else if (def.globalNum === 18 && row[5] != null) sportCode = row[5];
      continue;
    }

    const isDefinition = (header & 0x40) !== 0;
    const hasDevData = (header & 0x20) !== 0;
    const localNum = header & 0x0f;

    if (isDefinition) {
      if (offset + 5 > endOffset) break;
      offset += 1; // reserved
      const arch = fitBuf.readUInt8(offset++);
      const isBigEndian = arch === 1;
      const globalNum = isBigEndian ? fitBuf.readUInt16BE(offset) : fitBuf.readUInt16LE(offset);
      offset += 2;
      const numFields = fitBuf.readUInt8(offset++);

      const fields = [];
      for (let i = 0; i < numFields && offset + 3 <= endOffset; i++) {
        const num = fitBuf.readUInt8(offset++);
        const size = fitBuf.readUInt8(offset++);
        const baseType = fitBuf.readUInt8(offset++);
        fields.push({ num, size, baseType });
      }

      let devSize = 0;
      if (hasDevData && offset < endOffset) {
        const numDevFields = fitBuf.readUInt8(offset++);
        for (let i = 0; i < numDevFields && offset + 3 <= endOffset; i++) {
          offset += 1; // field_num
          const size = fitBuf.readUInt8(offset++);
          offset += 1; // dev_data_index
          devSize += size;
        }
      }

      defs.set(localNum, { globalNum, isBigEndian, fields, devSize });
    } else {
      const def = defs.get(localNum);
      if (!def) break;

      const want = def.globalNum === 19 || def.globalNum === 20 || def.globalNum === 18;
      const row = want ? {} : null;

      for (const f of def.fields) {
        if (want) {
          const val = readFitValue(fitBuf, offset, f.size, f.baseType, def.isBigEndian);
          if (val !== null) row[f.num] = val;
        } else if (f.num === 253 && f.size === 4) {
          const ts = readFitValue(fitBuf, offset, f.size, f.baseType, def.isBigEndian);
          if (ts !== null) lastTimestamp = ts;
        }
        offset += f.size;
      }
      offset += def.devSize;

      if (want) {
        if (row[253] != null) lastTimestamp = row[253];
        if (def.globalNum === 19) rawLaps.push(row);
        else if (def.globalNum === 20) rawRecords.push(row);
        else if (def.globalNum === 18 && row[5] != null) sportCode = row[5];
      }
    }
  }

  const isRunning = sportCode === 1 || rawLaps.some((l) => l[57] != null || l[104] != null);

  const firstStart = rawLaps[0]?.[2] || rawRecords[0]?.[253] || 0;
  let runningElapsed = 0;

  const laps = rawLaps
    .map((l, idx) => {
      const timerSec = l[8] != null ? l[8] / 1000 : l[7] != null ? l[7] / 1000 : 0;
      const distM = l[9] != null ? l[9] / 100 : 0;
      const enhancedSpeed = l[110] != null ? l[110] / 1000 : null;
      const stdSpeed = l[13] != null ? l[13] / 1000 : null;
      const avgSpeedMps =
        enhancedSpeed || stdSpeed || (timerSec > 0 && distM > 0 ? distM / timerSec : null);

      const rawCadence = l[17] != null ? l[17] : null;
      // FIT stores running cadence per foot (half steps/min); double for running spm
      const avgCadence =
        rawCadence != null ? (isRunning && rawCadence < 120 ? rawCadence * 2 : rawCadence) : null;

      const startSec =
        l[2] != null && firstStart > 0 ? Math.max(0, l[2] - firstStart) : Math.round(runningElapsed);
      runningElapsed += timerSec;

      const gctMs = l[79] != null ? Number((l[79] / 10).toFixed(1)) : null;

      return {
        index: idx + 1,
        intensity: INTENSITY_MAP[l[23]] || "active",
        startSec: Math.round(startSec),
        durationSec: Math.round(timerSec),
        distanceM: Math.round(distM),
        distanceKm: Number((distM / 1000).toFixed(2)),
        avgSpeedMps: avgSpeedMps ? Number(avgSpeedMps.toFixed(3)) : null,
        avgPacePerKm: isRunning ? formatPacePerKm(avgSpeedMps) : null,
        avgPaceSec: isRunning && avgSpeedMps > 0.25 ? Math.round(1000 / avgSpeedMps) : null,
        avgHrBpm: l[15] != null ? l[15] : null,
        maxHrBpm: l[16] != null ? l[16] : null,
        avgCadence,
        avgPowerW: l[19] != null ? l[19] : null,
        elevationGainM: l[21] != null ? l[21] : null,
        groundContactTimeMs: gctMs,
      };
    })
    .filter((l) => l.durationSec >= 3 || l.distanceM >= 20);

  // Splits use every record; the charts and map get an evenly thinned copy
  const points = readPoints(rawRecords, rawRecords[0]?.[253] || firstStart);
  const route = routeShape(points);
  const step = Math.max(1, Math.ceil(points.length / MAX_POINTS));
  const round = (v, places) => (v != null ? Number(v.toFixed(places)) : null);
  const series = points
    .filter((p, i) => i % step === 0 || i === points.length - 1)
    .filter((p) => p.hr != null || p.spd != null || p.pwr != null || route?.at.has(p))
    .map((p) => {
      const xy = route?.at.get(p);
      return {
        t: p.t,
        d: round(p.d, 0),
        hr: p.hr,
        spd: round(p.spd, 2),
        pwr: p.pwr,
        // Running cadence is stored per foot, as in the laps
        cad: p.cad != null && isRunning && p.cad < 120 ? p.cad * 2 : p.cad,
        alt: round(p.alt, 1),
        x: xy ? xy[0] : null,
        y: xy ? xy[1] : null,
      };
    });

  const sport = isRunning ? "running" : sportCode === 2 ? "cycling" : "other";
  // Rides are long, so they are split every 5 km
  const splitUnitM = sport === "cycling" ? 5000 : 1000;

  return {
    version: SPLITS_VERSION,
    sport,
    lapCount: laps.length,
    recordCount: rawRecords.length,
    laps,
    splitUnitM,
    splits: distanceSplits(points, splitUnitM),
    ride: sport === "cycling" ? rideStats(points) : null,
    route: route ? { width: route.width, height: route.height } : null,
    series,
  };
}

function parseGarminActivityZip(zipBuffer) {
  const fitBuf = extractFitFromZip(zipBuffer);
  return parseFitBuffer(fitBuf);
}

module.exports = {
  parseFitBuffer,
  parseGarminActivityZip,
  SPLITS_VERSION,
  rideStats,
};
