# Training methodology

How Endurance Coach calculates training load and turns it into advice. The calculations are the app's own. Garmin supplies the raw data (exercise load, heart rate zone time, sleep, HRV and daily wellness); Garmin's Training Status and Load Ratio are not used.

Code: `lib/loadProvider.js` (load), `server.js` `computeLiveLoadBalance` (intensity mix), `lib/coach/rules.js` (thresholds and judgement), `lib/workoutPlanner.js` (plan).

## 1. Load figures

"Load" is Garmin's exercise load for each activity, summed by calendar day. All sports count equally.

| Figure | Formula | Meaning |
| --- | --- | --- |
| Fatigue (ATL) | sum of load, last 7 days including today | this week's load |
| Fitness (CTL) | sum of load, last 28 days, ÷ 4 | a usual week |
| Balance (TSB) | CTL − ATL | positive: lighter than usual |
| Load ratio (ACWR) | ATL ÷ CTL | this week against a usual week |

ATL and CTL are rounded to whole numbers before TSB and the ratio are worked out. The ratio is shown to two decimals and only when there are 28 days of history and CTL is above zero.

### Assumptions and their mathematical consequences

- **Every day in a window counts the same.** A session counts in full for 7 days, then drops out of ATL at once. A rest day can move the figures by a large step, depending on which old day leaves the window.
- **The windows overlap.** The last 7 days are part of the 28. This pulls the ratio toward 1 and caps it at 4 (all 28 days of load in the last week). A non-overlapping version (7 days against the 21 before them) gives larger numbers for the same training: for ATL 420 and CTL 278 it is about 1.82 instead of 1.51.
- **CTL is not a long-term fitness model.** It is a 4-week average. It is not comparable to TrainingPeaks CTL/TSB (42- and 7-day exponential averages), so published TSB bands do not apply.
- **An activity with no load value adds nothing** and is counted as missing, so totals that include it read low.
- **Short history reads low.** Days before 28 days of data exist are marked partial.
- **The ratio describes how fast load changed.** It does not measure fitness or predict injury.

Garmin weights recent days more heavily, so its figures differ. On 2026-12-28 the app had ATL 420, CTL 278, ratio 1.51; Garmin had 374, 272 and 1.3.

**Before changing any formula:** exponential weighting or non-overlapping windows would rewrite every historical value and chart, and the 0.8 and 1.3 thresholds would need to be set again. Write down the effect on stored history first.

## 2. Intensity mix (28 days)

Each activity's load is split into three parts.

1. Anaerobic share = anaerobic TE ÷ (aerobic TE + anaerobic TE + 0.8), at most 0.45, and at least 0.35 if Garmin labels the session anaerobic or sprint.
2. The rest is split by time in heart rate zones: Z1–Z2 is easy aerobic, Z3–Z5 is harder aerobic.
3. Without zone data an assumed split is used: 80/20, or 35/65 for tempo, threshold or VO2 sessions.

A raw label is then set, checked in this order: under 50% of load with zone data → insufficient data; anaerobic under 8% → anaerobic shortage; easy under 45% → low aerobic shortage; harder under 22% → high aerobic shortage; otherwise balanced.

The raw label ignores training phase, so it is never shown as advice on its own. See section 4.

## 3. Training phase

The target race is the next priority race, or the next race if none is marked.

| Time to race | Phase |
| --- | --- |
| more than 12 weeks, or no race | Base |
| 4.5 to 12 weeks | Build |
| 2 to 4.5 weeks | Peak |
| 2 weeks or less | Taper |

## 4. Intensity read against intent

| Raw label | Base | Build | Peak | Taper |
| --- | --- | --- | --- | --- |
| Low aerobic shortage | raise | raise | raise | nothing |
| High aerobic shortage | expected | raise if hard sessions are planned | raise if planned | nothing |
| Anaerobic shortage | expected | expected | raise if planned | nothing |

So a Zone 2-heavy block is the goal in Base, and elsewhere is raised only when it differs from what the plan intends. "Hard sessions planned" is judged from upcoming workout titles (threshold, tempo, interval, VO2 or race, not marked easy).

## 5. Readiness

Signals, using a personal baseline where at least 3 readings exist:

| Signal | Counts when | On its own |
| --- | --- | --- |
| Sleep | under 6 h, or 1 h under average | replaces today's session |
| HRV trend | low status, 3 low nights, 7-day average under Garmin's range or 88% of average | replaces today's session |
| One low HRV night | under the range | keeps it easy |
| Resting heart rate | 4 bpm or more over average | replaces today's session |
| Body Battery on waking | under 45 | replaces today's session |
| Average stress | 45 or more | replaces today's session |
| No data for today | no sleep and no HRV | keeps it easy |
| Training days in a row | 3 keeps it easy, 4 replaces the session | |
| Load ratio | over 1.30 | keeps days easy (no hard session) |

**The load ratio never calls a rest day by itself.** It replaces a session only when a recovery signal, 3 or more training days in a row, or a demanding session yesterday (load 110+, aerobic TE 3.5+ or effort 7+) agrees. Today's message names what agrees, or says that nothing does.

A ratio over 1.30 does still remove hard sessions by itself. That is a deliberate caution (decided 2026-12-29): muscle and tendon strain, especially from running, can build before HRV or sleep show anything. It is a guardrail, not an injury prediction.

**Revisit when the app tracks planned multi-week progression.** Then, in intentional build weeks, either soften it to a caution or raise the point where a session is downgraded to about 1.40–1.50.

Limit of the guardrail: the ratio adds all sports together, so a sharp rise in running can be hidden by less riding.

Changes applied without the athlete's review are stricter: above 1.20 no back-to-back run days.

A plan the athlete has accepted from Coach is kept at sync; these rules shape the automatic plan, today's message and what Coach is told.

## 6. Productivity

The app does not classify training as productive or unproductive. Garmin's Training Status can be entered in Settings for reference; no rule reads it, and Coach is told it is for reference only. A load ratio under 0.80 is read as a lighter week, which in Taper is intended.

## Goals and modes

The athlete picks what they train for in Settings (`lib/coach/profile.js`).

| Mode | When | Behaviour |
| --- | --- | --- |
| Just tracking | Chosen, or nothing chosen and no upcoming race | Data and recovery only. No plan, phase or missed sessions |
| General fitness | Chosen, or "A race" with no upcoming race | A steady, mostly easy week in the chosen sports; every fourth calendar week a little easier |
| Race | Chosen, or nothing chosen with an upcoming race | Phases from the race date, as described above |

## Sport-by-sport jumps

The load ratio adds every sport together, so a second check looks at each sport on its own:
the last 7 days against the weekly average of the 21 days before them.

| Sport | Measured in | Acts when | Effect |
| --- | --- | --- | --- |
| Running | km | more than 1.3x usual, at least 5 km more, at least 15 km | Runs stay easy |
| Cycling | hours | more than 2x usual, at least 2 h more, at least 5 h | Mentioned only |

Amounts are 40% smaller for someone new to training. Nothing is said without 28 days of
history. These thresholds are judgement calls, not injury predictions, and need tuning from use.
The check does not change any load calculation.

## Planning a week across sports

- Each race has a sport (running or cycling). The target race's sport gets the long and quality sessions; other sports the athlete does fill support days.
- A race week holds at most two demanding sessions, never on consecutive days, whatever the sport. The long one prefers the weekend.
- Sessions the athlete adds are never changed. They count towards the days per week. A demanding one replaces the quality session, two replace the long one too, and suggested hard sessions beside them become easy (and return if the added one is removed).
- A session is demanding if it is long (90 min or more, 14 km run, 50 km ride), in zone 4 or above, or described as tempo, threshold, intervals, race, hills or hard.
- Race time estimates cover running only; cycling goals show the target speed.
