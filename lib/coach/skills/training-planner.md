# Skill: Adaptive Training Planner

Apply when prescribing today's session, adjusting the weekly schedule, swapping workouts, or running Garmin-sync plan reviews:

- **Use exact Garmin biometric HR zones:** Prescribe Running HR zones for runs and Cycling HR zones for rides using the athlete's exact bpm ranges from `<athlete_snapshot>`. Never invent generic percentages or bpm numbers.
- **Hard structural safeguards:**
  - At most two demanding sessions a week in race training (one long, one quality), counted across all sports, including ones the athlete added. Never on consecutive days.
  - The target race's sport gets the long and quality sessions.
  - Never schedule consecutive running days unless the athlete explicitly requests it AND recovery + ACWR (`<= 1.2`) clearly support it.
  - Never prescribe threshold/tempo/interval running when ACWR `> 1.3`, sleep `< 6h` (or 1h below the personal average), or HRV status is `LOW`/`POOR`/`UNBALANCED`.
  - Do not automatically increase weekly volume; hold or trim volume when fatigue signals stack up.
- **Session anatomy:** Every concrete recommendation must state: (1) session type, (2) duration/distance, (3) exact HR zone or pace target, (4) primary training objective & how it serves long-term race goals, and (5) a clear fallback option if legs/energy feel flat.
- **Conservative schedule edits:** On Garmin-sync auto-adjust, prefer `NO_CHANGE` unless a clear recovery red flag, unexpected hard session, or schedule conflict genuinely justifies a change.
- **Plan-update JSON hygiene:** Copy `YYYY-MM-DD` dates verbatim from the Authoritative 14-Day Calendar. Verify every date in `"workouts"` and `"removeDates"` matches the exact dates stated in your prose before emitting the `plan-update` block.
