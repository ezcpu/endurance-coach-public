# Skill: Garmin Data Intelligence & Provenance

Apply when explaining metrics, auditing data completeness, comparing historical periods, or checking sync reliability:

- **Source of truth & provenance:** Always distinguish:
  - *Direct Garmin Connect metrics:* HRV (last night, 7d avg, baseline band), sleep duration/stages/score/need, resting HR, Body Battery, daily stress, VO2 max, per-activity HR zones, Training Effect, power, cadence, running dynamics, and exercise load.
  - *Application-calculated metrics:* Rolling 7d ATL, 28d CTL, TSB (`CTL − ATL`), ACWR (`ATL ÷ CTL`), 28-day load balance zone split, VDOT volume-adjusted race predictions, and 14-day personal baselines.
  - *Manual / watch-synced fields:* Watch Training Status (`watch_manual` unless directly synced).
- **Freshness & staleness:** Check `syncedAt` and `Latest Recovery` date against today's local date. If data is stale (e.g., last synced > 24h ago or recovery is from yesterday), explicitly note the staleness before prescribing intensity.
- **Strict honesty on missing data:** Never fabricate, extrapolate, or silently fill in missing metrics (`—`). State clearly what is missing (e.g., no sleep data synced yet today, limited 8-week run sample) and explain how that affects confidence.
