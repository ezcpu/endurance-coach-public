// Synthetic, non-personal fixtures shared by the tests.
const TODAY = "2026-06-30";

function dayIso(offset, base = TODAY) {
  const [y, m, d] = base.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
}

function activity(offset, trainingLoad, extra = {}) {
  const date = dayIso(offset);
  return {
    id: `act-${date}-${extra.sport || "running"}-${extra.n || 1}`,
    date,
    sport: "running",
    title: "Session",
    distanceKm: 8,
    durationSeconds: 2880,
    duration: "48:00",
    trainingLoad,
    ...extra,
  };
}

// 200 days with rest days, a two-a-day, a swim and one session without load.
function steadyArchive() {
  const acts = [];
  for (let i = 0; i < 200; i++) {
    if (i % 7 === 2 || i % 7 === 5) continue;
    acts.push(activity(-i, 40 + ((i * 13) % 60), { sport: i % 2 ? "running" : "cycling" }));
  }
  acts.push(activity(-10, 55, { sport: "cycling", n: 2 }));
  acts.push(activity(-12, 70, { sport: "lap_swimming" }));
  acts.push(activity(-20, null, { sport: "cycling", n: 3 }));
  return acts;
}

function baseSnapshot(overrides = {}) {
  return {
    asOfDate: dayIso(-1),
    syncedAt: `${dayIso(-1)}T08:00:00.000Z`,
    athlete: {
      goals: [
        { id: "race-a", type: "a-race", name: "City Half", distance: "Half Marathon", distanceKm: 21.0975, date: dayIso(150), targetTime: "Sub-1:50:00", targetPacePerKm: "5:13/km" },
      ],
    },
    trainingStatus: { status: "MAINTAINING", atl: 300, ctl: 300, acwr: 1, acwrStatus: "OPTIMAL", sources: { status: "watch_manual" } },
    loadBalance: { focus: "BALANCED" },
    fitness: { runningVo2Max: 48, cyclingVo2Max: 46, racePredictions: {} },
    recovery: {
      date: dayIso(-1),
      hrvMs: 41,
      hrvWeeklyAvgMs: 60,
      hrvBaselineLow: 55,
      hrvBaselineHigh: 75,
      hrvStatus: "BALANCED",
      sleepHours: 4.9,
      sleepScore: 40,
      sleepStages: { deepMin: 40, remMin: 30, lightMin: 200, awakeMin: 10, awakeCount: 1 },
      restingHrBpm: 58,
      bodyBattery: { current: 20, wake: 40, high: 50, low: 10 },
      stress: { avg: 50 },
      daily: { steps: 1000 },
    },
    baselines: {},
    activities: [],
    workouts: [],
    ...overrides,
  };
}

function garminPayload(overrides = {}) {
  return {
    maxMet: [{ generic: { vo2MaxPreciseValue: 48.2 }, cycling: { vo2MaxPreciseValue: 46.1 } }],
    hrv: { hrvSummary: { calendarDate: TODAY, lastNightAvg: 66, weeklyAvg: 64, status: "BALANCED", baseline: { balancedLow: 55, balancedUpper: 75 } } },
    sleep: { dailySleepDTO: { calendarDate: TODAY, sleepTimeSeconds: 27000, deepSleepSeconds: 5400, remSleepSeconds: 6000, lightSleepSeconds: 15600, awakeSleepSeconds: 600, sleepScores: { overall: { value: 82, qualifierKey: "GOOD" } } } },
    dailySummary: { calendarDate: TODAY, restingHeartRate: 48, bodyBatteryMostRecentValue: 60, bodyBatteryHighestValue: 95, bodyBatteryAtWakeTime: 88, averageStressLevel: 25, totalSteps: 5000, moderateIntensityMinutes: 12 },
    activities: [
      { activityId: 1, activityName: "Morning Run", activityType: { typeKey: "running" }, startTimeLocal: `${TODAY} 07:00:00`, distance: 8000, duration: 2880, activityTrainingLoad: 90 },
    ],
    ...overrides,
  };
}

module.exports = { TODAY, dayIso, activity, steadyArchive, baseSnapshot, garminPayload };
