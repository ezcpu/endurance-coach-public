/* ==========================================================================
   CARBON × VOLT STRIDE UI LAYER
   Renders Today (recommendation, fitness and fatigue, recovery, week,
   latest activity) and the Garmin .fit splits and HR curve inspector.
   ========================================================================== */

(() => {
  "use strict";

  const ui = {
    variant: "planned",     // "planned" | "short" | "heavy" | "rest"
    blockIdx: 1,
    selectedSplitIdx: 0,
    stroke: null, // selected stroke in the four-week chart
    day: null, // day picked in the phone week strip
    open: new Set(), // expanded explanations stay open when Today is redrawn
    scrub: {}, // chart point picked by touch or arrow keys
    showHistory: false, // the four-week chart is folded away until asked for
    splitsCache: new Map(), // client-side cache for /api/activities/:id/splits
  };

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Today is the server's date, not the date of the last sync.
  function getTodayIso(snap) {
    if (snap?.verdict?.todayIso) return snap.verdict.todayIso;
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function addDays(iso, delta) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    if (!y || !m || !d) return iso;
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  }

  function shortDayName(iso) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    if (!y) return "";
    return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  }

  function formatFriendlyDate(iso) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    if (!y) return "";
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString("en-US", {
      weekday: "short",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    });
  }

  function formatHours(h) {
    if (h == null || !Number.isFinite(Number(h))) return "—";
    const mins = Math.round(Number(h) * 60);
    return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, "0")}`;
  }

  function formatClockSec(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, "0")}`;
  }

  // Stage profiles are drawn only for sessions built here. Planned workouts carry no stage data.
  function easyBlocks(minutes, zoneLabel) {
    const warm = Math.round(minutes * 0.2);
    const cool = Math.round(minutes * 0.15);
    return [
      { label: `${warm} min`, cue: "Start very gently.", flex: 22, h: 40, target: "Zone 1" },
      { label: `${minutes - warm - cool} min easy`, cue: "Steady, conversational effort throughout.", flex: 64, h: 78, target: zoneLabel },
      { label: `${cool} min`, cue: "Ease off and let heart rate come down.", flex: 14, h: 32, target: "Zone 1" },
    ];
  }

  function buildTodaySessionModel(snap, todayIso) {
    const workouts = Array.isArray(snap?.workouts) ? snap.workouts : [];
    const todaysWorkouts = workouts.filter((w) => w.date === todayIso);
    const todayWk = todaysWorkouts.find((w) => !w.completed) || todaysWorkouts[0] || null;
    const verdict = snap?.verdict || {};
    const suggestion = verdict.suggestion || { sport: "cycling", title: "Easy spin, 30 min", target: "Keep it conversational.", zone: "Zone 1" };

    // A saved copy of the suggestion (from "Mark as done") is still a suggestion.
    const fromPlan = Boolean(todayWk) && todayWk.title !== suggestion.title;
    const planned = fromPlan
      ? { title: todayWk.title, sub: todayWk.target || "", sport: todayWk.sport, blocks: null }
      : {
          title: suggestion.title,
          sub: suggestion.target,
          sport: suggestion.sport,
          blocks: suggestion.sport === "recovery" ? null : easyBlocks(35, suggestion.zone),
        };

    const variants = { planned };
    const restDay = planned.sport === "recovery" || planned.sport === "rest";
    const easySport = planned.sport === "cycling" || verdict.ranYesterday ? "cycling" : "running";
    const zone1 = verdict.zone1?.cycling || "Zone 1";
    if (!restDay) {
      variants.short = {
        title: easySport === "cycling" ? "Easy spin, 20 min" : "Easy run, 20 min",
        sub: "Short and easy, so you keep the habit without adding fatigue.",
        sport: easySport,
        blocks: easyBlocks(20, "Zone 1"),
      };
      variants.heavy = {
        title: "Recovery spin, 20 min",
        sub: `${zone1}. Low impact, light gear.`,
        sport: "cycling",
        blocks: easyBlocks(20, "Zone 1"),
      };
      variants.rest = { title: "Rest today", sub: "No session. Look after sleep tonight.", sport: "recovery", blocks: null };
    }

    const id = variants[ui.variant] ? ui.variant : "planned";
    return {
      todayWk,
      done: Boolean(todayWk?.completed),
      suggested: !fromPlan && !todayWk?.custom,
      why: fromPlan ? todayWk.why || "" : planned.sport === "recovery" ? suggestion.why || "" : "",
      active: variants[id],
      activeId: id,
      variants,
    };
  }

  function clockToSec(text) {
    const m = String(text || "").match(/(\d+):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    return m[3] != null ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
  }

  function mmss(sec) {
    const s = Math.round(sec);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  function formatCompactMin(totalMin) {
    const mins = Math.max(0, Math.round(Number(totalMin) || 0));
    if (mins === 0) return "0m";
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m}m`;
    return `${h}h${String(m).padStart(2, "0")}`;
  }

  function estimatePlannedMinutes(wk) {
    if (Number(wk?.durationSeconds) > 0) return Number(wk.durationSeconds) / 60;
    if (Number(wk?.durationMin) > 0) return Number(wk.durationMin);
    const text = `${wk?.title || ""} ${wk?.target || ""}`;
    const hrMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)(?:\s*(\d+)\s*m)?/i);
    if (hrMatch) return Number(hrMatch[1]) * 60 + (hrMatch[2] ? Number(hrMatch[2]) : 0);
    const rangeMin = text.match(/(\d+)\s*[–-]\s*(\d+)\s*(?:m|min|mins|minutes)\b/i);
    if (rangeMin) return (Number(rangeMin[1]) + Number(rangeMin[2])) / 2;
    const singleMin = text.match(/(\d+)\s*(?:m|min|mins|minutes)\b/i);
    if (singleMin) return Number(singleMin[1]);
    // Rough minutes per kilometre, for workouts given only as a distance
    const pacePerKm = { running: 6.2, swimming: 22, walking: 12 }[wk?.sport] || 2.5;
    const rangeKm = text.match(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*km\b/i);
    if (rangeKm) return ((Number(rangeKm[1]) + Number(rangeKm[2])) / 2) * pacePerKm;
    const singleKm = text.match(/(\d+(?:\.\d+)?)\s*km\b/i);
    if (singleKm) return Number(singleKm[1]) * pacePerKm;
    return wk?.sport === "running" ? 40 : 45;
  }

  // Goal pace against the app's estimated pace for each race still ahead.
  function renderRaces(snap, todayIso) {
    const estimates = snap?.fitness?.goalPredictions || {};
    return (snap?.athlete?.goals || [])
      .filter((g) => g.date >= todayIso && Number(g.distanceKm))
      .sort((a, b) => (b.type === "a-race") - (a.type === "a-race") || a.date.localeCompare(b.date))
      .map((g) => {
        const km = Number(g.distanceKm);
        const goal = clockToSec(g.targetTime);
        const predTime = estimates[g.id]?.time || null;
        const pred = clockToSec(predTime);
        const time = String(g.targetTime || "").match(/\d+(:\d{2}){1,2}/)?.[0] || "";
        const figure = (value, label, late) =>
          `<span class="sv-figure"><span class="sv-num${late ? " is-behind" : ""}">${value}</span><span>${esc(label)}</span></span>`;
        if (g.sport === "cycling") {
          return `
          <button type="button" class="sv-race" data-race-id="${esc(g.id)}">
            <span class="sv-block-title"><strong>${esc(g.name)}</strong>, ${esc(formatFriendlyDate(g.date))}. Speed in km/h</span>
            <span class="sv-figures">
              ${goal != null ? figure(((km / goal) * 3600).toFixed(1), `Goal (${time})`, false) : `<span class="sv-figure"><span>${esc(g.distance)}</span></span>`}
            </span>
          </button>
        `;
        }
        return `
          <button type="button" class="sv-race" data-race-id="${esc(g.id)}">
            <span class="sv-block-title"><strong>${esc(g.name)}</strong>, ${esc(formatFriendlyDate(g.date))}. Pace per km</span>
            <span class="sv-figures">
              ${goal != null ? figure(mmss(goal / km), `Goal (${time})`, false) : ""}
              ${pred != null ? figure(mmss(pred / km), `Estimated (${predTime})`, goal != null && pred > goal) : `<span class="sv-figure"><span>No estimate yet.</span></span>`}
              ${pred != null && goal != null ? figure(mmss(Math.abs(pred - goal) / km), `${pred > goal ? "To find" : "Ahead"} (${mmss(Math.abs(pred - goal))})`, pred > goal) : ""}
            </span>
          </button>
        `;
      })
      .join("");
  }

  function monthDay(iso) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    if (!y) return "";
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  }

  // Garmin has several names per sport, such as lap_swimming. Each kind has one colour and name.
  function sportKind(sport) {
    const s = String(sport || "");
    if (s === "running") return { kind: "run", name: "Run" };
    if (/cycl|bik/.test(s)) return { kind: "ride", name: "Ride" };
    if (/swim/.test(s)) return { kind: "swim", name: "Swim" };
    if (/strength/.test(s)) return { kind: "other", name: "Strength" };
    if (/walk|hik/.test(s)) return { kind: "other", name: "Walk" };
    return { kind: "other", name: "Session" };
  }

  // Short enough to fit a phone day tile.
  function shortType(sport) {
    if (sport === "recovery" || sport === "rest") return { kind: "rest", name: "Rest" };
    const { kind } = sportKind(sport);
    const name = kind === "other" ? (/strength/.test(sport) ? "Gym" : /walk|hik/.test(sport) ? "Walk" : "Other") : { run: "Run", ride: "Ride", swim: "Swim" }[kind];
    return { kind, name };
  }

  const KIND_COLORS = { run: "var(--stack-run)", ride: "var(--stack-ride)", swim: "var(--series-swim)", other: "var(--series-other)" };

  // Week Stack: 4 Mon-Sun rows of leaning session segments, one colour per sport, planned outlined.
  function collectWeeks(snap, todayIso) {
    const [ty, tm, td] = String(todayIso || "").split("-").map(Number);
    const dow = ty ? (new Date(Date.UTC(ty, tm - 1, td)).getUTCDay() + 6) % 7 : 0;
    const monday = addDays(todayIso, -dow);
    const isSport = (s) => s.sport !== "recovery" && s.sport !== "rest";

    return [0, 1, 2, 3].map((back) => {
      const start = addDays(monday, -7 * back);
      const end = addDays(start, 6);
      const inWeek = (s) => isSport(s) && s.date >= start && s.date <= end;

      const done = (snap?.activities || []).filter(inWeek).map((a) => {
        const parts = [`${sportKind(a.sport).name}, ${formatFriendlyDate(a.date)}`, a.duration || "no duration"];
        if (Number(a.distanceKm)) parts.push(`${Number(a.distanceKm).toFixed(1)} km`);
        if (a.avgHrBpm) parts.push(`${a.avgHrBpm} bpm`);
        return {
          key: `a${a.id}`,
          date: a.date,
          sport: a.sport,
          min: Math.max(5, (Number(a.durationSeconds) || 0) / 60),
          planned: false,
          text: parts.join(" · "),
          act: a.id,
        };
      });

      const planned = (snap?.workouts || [])
        .filter((w) => inWeek(w) && !w.completed && w.date >= todayIso)
        .map((w) => ({
          key: `w${w.date}-${w.id || w.sport}`,
          date: w.date,
          sport: w.sport,
          min: estimatePlannedMinutes(w),
          planned: true,
          text: `Planned, ${formatFriendlyDate(w.date)} · ${w.title}`,
          act: null,
        }));

      const items = [...done, ...planned].sort((a, b) => a.date.localeCompare(b.date));
      return {
        start,
        items,
        totalMin: items.reduce((sum, s) => sum + s.min, 0),
        doneMin: done.reduce((sum, s) => sum + s.min, 0),
        hasPlanned: planned.length > 0,
      };
    });
  }

  function weekSummary(weeks) {
    const current = weeks[0];
    const total = `${formatCompactMin(current.totalMin)} ${current.hasPlanned ? "done + planned" : "logged"}.`;
    const prior = weeks.slice(1).filter((w) => w.totalMin > 0);
    const priorAvg = prior.length ? prior.reduce((s, w) => s + w.totalMin, 0) / prior.length : 0;
    if (!priorAvg || (!current.hasPlanned && current.totalMin < priorAvg * 0.9)) return total;
    const ratio = current.totalMin / priorAvg;
    const trend = ratio >= 1.1 ? "Building" : ratio <= 0.9 ? "Lighter week" : "Steady";
    return `${total} ${trend} vs your 3-week average.`;
  }

  // Segment widths follow duration, but none is narrower than a finger target where there is room.
  function segmentWidths(items, maxMin, avail) {
    const floor = Math.min(24, avail / Math.max(1, items.length));
    const widths = items.map((s) => Math.max(floor, (s.min / maxMin) * avail));
    const over = widths.reduce((sum, w) => sum + w, 0) - avail;
    if (over <= 0) return widths;
    const spare = widths.reduce((sum, w) => sum + (w - floor), 0);
    return widths.map((w) => w - (spare > 0 ? (over * (w - floor)) / spare : 0));
  }

  function drawStack(weeks, W) {
    const X = 56;
    const RIGHT_PAD = 50;
    const LEAN = 4;
    const GAP = 3;
    const ROW_H = 44;
    const SEG_H = 16;
    const BAR = W - X - RIGHT_PAD - LEAN;
    const maxMin = Math.max(60, ...weeks.map((w) => w.totalMin));
    const selected = weeks.flatMap((w) => w.items).find((s) => s.key === ui.stroke) || null;

    const rows = weeks
      .map((wk, r) => {
        const y = r * ROW_H + 14;
        const widths = segmentWidths(wk.items, maxMin, BAR - Math.max(0, wk.items.length - 1) * GAP);
        let x = X;
        const segs = wk.items
          .map((s, i) => {
            const w = widths[i];
            const color = KIND_COLORS[sportKind(s.sport).kind];
            const on = selected && selected.key === s.key;
            const pts = `${(x + LEAN).toFixed(1)},${y} ${(x + LEAN + w).toFixed(1)},${y} ${(x + w).toFixed(1)},${y + SEG_H} ${x.toFixed(1)},${y + SEG_H}`;
            const hit = `<rect x="${x.toFixed(1)}" y="${r * ROW_H + 6}" width="${(w + LEAN).toFixed(1)}" height="32" fill="transparent"></rect>`;
            x += w + GAP;
            const fill = s.planned ? (on ? color : "none") : color;
            const stroke = on ? "var(--stack-sel-ring)" : s.planned ? color : "none";
            return `<g class="sv-stroke" data-stride-stroke="${esc(s.key)}" data-week-row="${r}" tabindex="0" role="button" aria-label="${esc(s.text)}">${hit}<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${on ? 2 : 1.6}" opacity="${selected && !on ? 0.42 : 1}"></polygon></g>`;
          })
          .join("");
        const emptyTrack = wk.items.length
          ? ""
          : `<line x1="${X}" y1="${y + SEG_H / 2}" x2="${X + 36}" y2="${y + SEG_H / 2}" stroke="var(--border-strong)" stroke-width="1.5" stroke-dasharray="3 3"></line>`;
        return `
          <g class="sv-stack-row" data-week-row="${r}">
            <text x="0" y="${y + 12}" font-size="12" font-weight="${r === 0 ? 700 : 600}" fill="${r === 0 ? "var(--text-primary)" : "var(--text-secondary)"}">${r === 0 ? "NOW" : esc(monthDay(wk.start))}</text>
            ${emptyTrack}${segs}
            <text x="${W}" y="${y + 12}" font-size="12.5" font-weight="700" font-style="italic" text-anchor="end" fill="${wk.totalMin > 0 ? "var(--text-primary)" : "var(--text-muted)"}">${esc(formatCompactMin(wk.totalMin))}</text>
          </g>`;
      })
      .join("");

    return `<svg class="sv-lanes-svg" viewBox="0 0 ${W} ${ROW_H * 4}" width="${W}" height="${ROW_H * 4}" role="group" aria-label="Training time by session over the last four weeks" style="display:block;touch-action:pan-y;">${rows}</svg>`;
  }

  const STATUS = { done: ["✓", "done"], planned: ["○", "planned"], missed: ["✕", "missed"], rest: ["–", ""], race: ["★", "race day"] };

  // What one day holds, for the week strip here and the Plan strip and calendar.
  function dayInfo(snap, iso, todayIso) {
    const isPast = iso < todayIso;
    const acts = (snap?.activities || []).filter((a) => a.date === iso);
    const wk = (snap?.workouts || []).find((w) => w.date === iso);
    const race = (snap?.athlete?.goals || []).find((g) => g.date === iso);
    const tracking = snap?.verdict?.profile?.mode === "track";
    let text = isPast ? "No session" : iso === todayIso ? "Not yet trained" : "Open";
    let tag = null; // { kind, name, status }
    if (acts.length) {
      text = acts
        .map((a) => `${sportKind(a.sport).name}${a.durationSeconds ? ` ${Math.round(a.durationSeconds / 60)} min` : ""}`)
        .join(", ");
      tag = { ...shortType(acts[0].sport), status: "done", more: acts.length > 1 ? "+" : "" };
    } else if (wk) {
      const restDay = wk.sport === "recovery" || wk.sport === "rest";
      let status = wk.completed ? "done" : isPast ? (restDay ? "rest" : "missed") : "planned";
      // Tracking only never counts a session as missed
      if (status === "missed" && tracking) status = "planned";
      tag = { ...shortType(wk.sport), status };
      text = status === "missed" ? `Missed: ${wk.title}` : status === "done" ? `Done: ${wk.title}` : wk.title;
    }
    if (race) {
      text = acts.length ? `${race.name}: ${text}` : race.name;
      tag = { kind: "race", name: "Race", status: acts.length ? "done" : "race" };
    }
    const [symbol, word] = tag ? STATUS[tag.status] : ["", ""];
    return { text, tag, symbol, word, race: Boolean(race) };
  }

  function tagHtml(info) {
    const { tag, symbol } = info;
    return `<span class="sv-day-tag ${tag ? `${tag.kind} is-${tag.status}` : ""}" aria-hidden="true">${tag ? `<em>${tag.name}${tag.more || ""}</em><i>${symbol}</i>` : ""}</span>`;
  }

  // Calendar week: Monday to Sunday. The Plan tab's strip has no readout under it.
  function renderDays(snap, todayIso, { plan = false } = {}) {
    const [ty, tm, td] = String(todayIso || "").split("-").map(Number);
    const dow = ty ? (new Date(Date.UTC(ty, tm - 1, td)).getUTCDay() + 6) % 7 : 0;
    const monday = addDays(todayIso, -dow);
    const cells = [];
    const picked = !plan && ui.day && ui.day >= monday && ui.day <= addDays(monday, 6) ? ui.day : todayIso;
    let pickedText = "";
    for (let offset = 0; offset < 7; offset++) {
      const iso = addDays(monday, offset);
      const info = dayInfo(snap, iso, todayIso);
      const { text, word } = info;
      const name = `${shortDayName(iso)} ${Number(iso.slice(8))}`;
      if (iso === picked) pickedText = `${name}: ${text}`;
      cells.push(`
        <button type="button" class="sv-day${iso === todayIso ? " is-today" : ""}${info.race ? " is-race" : ""}" ${plan ? `data-plan-day="${iso}"` : `data-stride-day="${iso}" id="sv-day-${iso}"`} aria-label="${esc(`${name}: ${text}${word && !/^(Done|Missed)/.test(text) ? `, ${word}` : ""}`)}"${iso === picked ? ' data-picked="true"' : ""}>
          <strong>${esc(shortDayName(iso))} <b>${Number(iso.slice(8))}</b></strong>
          <span class="sv-day-text">${info.tag?.status === "done" && !text.startsWith("Done") ? "✓ " : ""}${esc(text)}</span>
          ${tagHtml(info)}
        </button>`);
    }
    const strip = `<div class="sv-days">${cells.join("")}</div>`;
    return plan
      ? strip
      : `${strip}
      <p class="sv-day-readout" aria-live="polite"><span>${esc(pickedText)}</span> <button type="button" class="sv-inline-link" data-nav="training">Open plan</button></p>`;
  }

  window.strideWeek = {
    strip: (snap, todayIso) => renderDays(snap, todayIso, { plan: true }),
    tag: (snap, iso, todayIso) => tagHtml(dayInfo(snap, iso, todayIso)),
  };

  // The full (not partial) days of the load series, oldest first.
  function loadRows(loadSeries) {
    return (Array.isArray(loadSeries) ? loadSeries : []).filter((r) => !r.partial);
  }

  // Fitness, fatigue and balance, each against 28 days earlier. Null until there is enough history.
  function loadTrio(snap, loadSeries) {
    const ts = snap?.trainingStatus || {};
    const rows = loadRows(loadSeries);
    if (ts.ctl == null || ts.atl == null || rows.length <= 28) return null;
    const then = rows[rows.length - 29];
    const ctl = Math.round(ts.ctl);
    const atl = Math.round(ts.atl);
    return [
      { label: "Fitness (CTL)", note: "28-day weekly average", series: "ctl", value: ctl, delta: ctl - then.ctl },
      { label: "Fatigue (ATL)", note: "7-day total", series: "atl", value: atl, delta: atl - then.atl },
      { label: "Balance (TSB)", note: "Fitness minus fatigue", series: null, value: ctl - atl, delta: ctl - atl - then.tsb, signed: true },
    ];
  }

  function renderTrio(snap, loadSeries) {
    const trio = loadTrio(snap, loadSeries);
    if (!trio) return `<p class="sv-sub">Fitness and fatigue appear after 28 days of synced activity.</p>`;
    const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
    return `<dl class="sv-trio">${trio
      .map((m) => {
        const d = Math.round(m.delta);
        const change = d === 0 ? "No change" : `${d > 0 ? "▲ Up" : "▼ Down"} ${Math.abs(d)}`;
        return `
        <div>
          <dt>${m.series ? `<i class="sv-key ${m.series}" aria-hidden="true"></i>` : ""}${m.label}</dt>
          <dd><span class="sv-num">${m.signed ? signed(m.value) : m.value}</span><span>${change}<span class="sr-only"> against 28 days ago</span></span></dd>
        </div>`;
      })
      .join("")}</dl><p class="sv-trio-caption">Change against 28 days ago</p>`;
  }

  function drawLoadChart(loadSeries, W) {
    const raw = loadRows(loadSeries).slice(-28);
    if (raw.length < 3) return "";
    const H = 164;
    const pL = 4;
    const pR = 76;
    const pT = 16;
    const pB = 24;
    const vals = raw.flatMap((p) => [p.ctl, p.atl]);
    const minV = Math.max(0, Math.floor(Math.min(...vals) * 0.85));
    const maxV = Math.max(minV + 20, Math.ceil(Math.max(...vals) * 1.06));
    const x = (i) => pL + (i / Math.max(1, raw.length - 1)) * (W - pL - pR);
    const y = (v) => pT + (H - pT - pB) * (1 - (v - minV) / (maxV - minV));
    const path = (key) => raw.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(" ");
    const last = raw[raw.length - 1];
    const lx = x(raw.length - 1);
    // Keep the two end labels from sitting on top of each other
    let fatigueY = y(last.atl);
    let fitnessY = y(last.ctl);
    if (Math.abs(fatigueY - fitnessY) < 32) {
      const mid = (fatigueY + fitnessY) / 2;
      const up = fatigueY <= fitnessY ? -16 : 16;
      fatigueY = mid + up;
      fitnessY = mid - up;
    }
    const label = (ly, name, value) =>
      `<text x="${lx + 10}" y="${(ly - 2).toFixed(1)}" font-size="12" fill="var(--text-secondary)">${name}</text>` +
      `<text x="${lx + 10}" y="${(ly + 13).toFixed(1)}" font-size="14" font-weight="700" font-style="italic" fill="var(--text-primary)">${Math.round(value)}</text>`;
    return `
      <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="display:block;" role="img" aria-label="Fitness and fatigue over the last ${raw.length} days. Fitness ${Math.round(raw[0].ctl)} to ${Math.round(last.ctl)}, fatigue ${Math.round(raw[0].atl)} to ${Math.round(last.atl)}.">
        <path d="${path("atl")}" fill="none" stroke="var(--series-atl)" stroke-width="2" stroke-linejoin="round"></path>
        <path d="${path("ctl")}" fill="none" stroke="var(--series-ctl)" stroke-width="2.5" stroke-dasharray="6 4" stroke-linejoin="round"></path>
        <circle cx="${lx}" cy="${y(last.atl).toFixed(1)}" r="4" fill="var(--series-atl)" stroke="var(--surface)" stroke-width="2"></circle>
        <circle cx="${lx}" cy="${y(last.ctl).toFixed(1)}" r="4" fill="var(--series-ctl)" stroke="var(--surface)" stroke-width="2"></circle>
        ${label(fatigueY, "Fatigue", last.atl)}${label(fitnessY, "Fitness", last.ctl)}
        <text x="${pL}" y="${H - 6}" font-size="12" fill="var(--text-muted)">${esc(monthDay(raw[0].date))}</text>
        <text x="${lx}" y="${H - 6}" text-anchor="end" font-size="12" fill="var(--text-muted)">${esc(monthDay(last.date))}</text>
      </svg>`;
  }

  function hrvPoints(historyDays) {
    return (Array.isArray(historyDays) ? historyDays : []).filter((d) => d && d.hrvMs != null).slice(-18);
  }

  function drawHrvChart(historyDays, snap, W) {
    const rec = snap?.recovery || {};
    // Garmin's own range. Nothing is drawn when Garmin has not sent one.
    const low = Number(rec.hrvBaselineLow) || null;
    const high = Number(rec.hrvBaselineHigh) || null;
    const hasBand = low != null && high != null;
    const pts = hrvPoints(historyDays);
    if (!pts.length) return "";
    const vals = pts.map((p) => Number(p.hrvMs));
    const minV = Math.min(...(hasBand ? [low - 8] : []), ...vals) - 4;
    const maxV = Math.max(...(hasBand ? [high + 4] : []), ...vals) + 4;
    const H = 100;
    const step = W / pts.length;
    const yAt = (v) => 76 - ((v - minV) / Math.max(1, maxV - minV)) * 64;
    const band = hasBand
      ? `<rect x="0" y="${yAt(high).toFixed(1)}" width="${W}" height="${Math.max(8, yAt(low) - yAt(high)).toFixed(1)}" fill="var(--moss-tint)"></rect>`
      : "";
    const bars = pts
      .map((p, i) => {
        const v = Number(p.hrvMs);
        const x = i * step + 5;
        const y = yAt(v);
        // A night under the range is hollow as well as orange
        const fill = hasBand && v < low ? `fill="none" stroke="var(--flare)" stroke-width="2"` : `fill="var(--moss)"`;
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.min(10, Math.max(5, step - 6)).toFixed(1)}" height="${Math.max(6, 78 - y).toFixed(1)}" ${fill} transform="skewX(-12)" transform-origin="${x.toFixed(1)} 78"></rect>`;
      })
      .join("");
    const latest = vals[vals.length - 1];
    const latestDate = pts[pts.length - 1].date;
    const latestLabel = latestDate === getTodayIso(snap) ? "Last night" : monthDay(latestDate);
    return `
      <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="display:block;" role="img" aria-label="Overnight HRV for the last ${pts.length} synced nights. ${esc(latestLabel)}: ${latest} milliseconds${hasBand ? `, normal range ${low} to ${high}` : ""}.">
        ${band}${bars}
        <text x="0" y="96" font-size="12" fill="var(--text-muted)">${hasBand ? `Range ${low} to ${high} ms` : "Overnight HRV"}</text>
        <text x="${W}" y="96" text-anchor="end" font-size="12" font-weight="700" fill="var(--text-primary)">${esc(latestLabel)} ${latest} ms</text>
      </svg>`;
  }

  // The numbers behind the headline, each with the day it comes from.
  function renderDrivers(snap, verdict, todayIso) {
    const rec = snap.recovery || {};
    const drivers = (verdict.drivers || []).filter(
      (d) => (["load", "hrv", "sleep"].includes(d.key) || d.state === "limits") && !(verdict.staleSync && d.value == null)
    );
    if (!drivers.length) return "";
    const show = {
      load: (v) => `${v.toFixed(2)}×`,
      hrv: (v) => `${v} ms`,
      sleep: (v) => formatHours(v),
      restingHr: (v) => `${v} bpm`,
      streak: (v) => `${v} days`,
    };
    const when = (key) => {
      if (key === "load") return snap.asOfDate === todayIso ? "Through today" : `Through ${monthDay(snap.asOfDate)}`;
      if (key === "streak") return "";
      const date = (key === "hrv" ? rec.hrvDate : key === "sleep" ? rec.sleepDate : rec.summaryDate) || verdict.recoveryDataDate;
      if (date !== todayIso) return monthDay(date);
      return key === "hrv" || key === "sleep" ? "Last night" : "Today";
    };
    const lastSeen = (key) => {
      const source = key === "hrv" || key === "sleep" ? rec.lastKnown?.[key] : null;
      const value = key === "hrv" ? source?.hrvMs : source?.sleepHours;
      return value == null ? "Not synced" : `Last: ${show[key](value)}, ${monthDay(source.date)}`;
    };
    return `<dl class="sv-drivers" aria-label="What today’s call is based on">${drivers
      .map((d) => {
        const missing = d.value == null;
        const label = d.label.replace(" last night", "").replace(" today", "");
        const value = missing ? "—" : (show[d.key] || String)(d.value);
        const note = missing
          ? d.key === "load"
            ? "Needs 28 days"
            : lastSeen(d.key)
          : when(d.key);
        return `<div class="${d.state === "limits" ? "is-limit" : ""}"><dt>${esc(label)}${d.state === "limits" ? '<span class="sr-only">, holding you back</span>' : ""}</dt><dd><span class="sv-num">${esc(value)}</span><span>${esc(note)}</span></dd></div>`;
      })
      .join("")}</dl>${drivers.some((d) => d.state === "limits") ? '<p class="sv-driver-key"><i aria-hidden="true"></i>Orange is holding you back</p>' : ""}`;
  }

  function renderWorkout(snap, session, verdict) {
    const blocks = session.active.blocks || [];
    const current = Math.min(ui.blockIdx, blocks.length - 1);
    const blk = blocks[current];
    const planned = session.activeId === "planned";
    const why = planned && (verdict.trainedToday || session.why);
    const options = [
      { id: "planned", label: session.suggested ? "Suggested" : "Planned" },
      { id: "short", label: "Only 20 min" },
      { id: "heavy", label: "Heavy legs" },
      { id: "rest", label: "Rest today" },
    ].filter((opt) => session.variants[opt.id]);

    return `
      <h2 class="sv-h2">${esc(session.active.title)}</h2>
      <p class="sv-sub">${esc(session.active.sub)}</p>
      ${!session.done && planned && verdict.caution ? `<p class="sv-caution">${esc(verdict.caution)}</p>` : ""}
      ${why ? more("why", "Why this session", `<p class="sv-sub sv-why">${esc(verdict.trainedToday ? "Already trained today." : session.why)}</p>`) : ""}
      ${
        blocks.length
          ? `<div class="sv-profile-bars" role="group" aria-label="Workout stages">
              ${blocks
                .map((b, i) => {
                  const border = session.done
                    ? "1.6px solid var(--volt-accent)"
                    : i === current
                      ? "1.8px solid var(--volt-accent)"
                      : "1.4px solid var(--moss-line)";
                  return `<button type="button" class="sv-profile-seg" data-stride-blk="${i}" aria-pressed="${i === current}" style="flex:${b.flex};height:${b.h}%;background:${session.done ? "var(--moss)" : "var(--moss-tint)"};border:${border};" aria-label="${esc(b.label)}"></button>`;
                })
                .join("")}
            </div>
            <div class="sv-profile-labels" aria-hidden="true">
              ${blocks.map((b, i) => `<span class="sv-profile-lbl${i === current ? " active" : ""}" style="flex:${b.flex};">${esc(b.label)}</span>`).join("")}
            </div>
            <div class="sv-stage-strip">
              <div class="sv-stage-head">
                <strong style="color:var(--volt-accent);">${esc(blk.label)}</strong>
                <span class="sv-num">${esc(blk.target)}</span>
              </div>
              <p class="sv-sub">${esc(blk.cue)}</p>
            </div>`
          : ""
      }
      ${
        session.done
          ? `<div class="sv-adapt-row sv-done-row"><span class="sv-done-note">✓ Completed</span></div>`
          : options.length < 2
            ? ""
            : `<div class="sv-adapt-row" role="group" aria-label="Adapt today’s workout">
              ${options
                .map((opt) =>
                  session.activeId === opt.id
                    ? `<button type="button" class="sv-slant sv-adapt-on" data-stride-var="${opt.id}" aria-pressed="true"><span class="sv-unslant">${opt.label}</span></button>`
                    : `<button type="button" class="sv-under-btn" data-stride-var="${opt.id}" aria-pressed="false">${opt.label}</button>`
                )
                .join("")}
            </div>`
      }
      <div class="sv-cta-row">
        ${
          session.done
            ? `<button type="button" class="sv-action-under" data-stride-done="0">Undo</button>`
            : `${
                 // A suggested rest day has nothing to mark as done
                 !session.todayWk && session.active.sport === "recovery"
                   ? ""
                   : `<button type="button" class="sv-slant sv-primary-btn" data-stride-done="1"><span class="sv-unslant">Mark as done</span></button>`
               }
               ${
                 !session.todayWk && session.active.sport !== "recovery"
                   ? `<button type="button" class="sv-action-under" data-stride-add>Add to calendar</button>`
                   : session.todayWk?.custom
                     ? `<span class="sv-done-note" role="status">✓ On your calendar</span>`
                     : ""
               }
               <button type="button" class="sv-action-under" data-stride-ask="Why was today’s workout selected based on my latest Garmin load and recovery?">Ask Coach why</button>`
        }
      </div>`;
  }

  // One sentence per line, so a paragraph can be scanned.
  function lines(text) {
    return String(text || "")
      .split(/(?<=[.!?])\s+/)
      .filter(Boolean)
      .map((sentence) => `<span class="sv-line">${esc(sentence)}</span>`)
      .join(" ");
  }

  function more(id, summary, body) {
    return `<details class="sv-more" data-sv-more="${id}"${ui.open.has(id) ? " open" : ""}><summary id="sv-more-${id}">${summary}</summary>${body}</details>`;
  }

  const JUMPS = [
    ["sv-workout", "Workout"],
    ["sv-fitness", "Load"],
    ["sv-recovery", "Recovery"],
    ["sv-week", "Week"],
  ];

  // Marks the section being read in the bar above Today.
  function markJump() {
    const bar = document.querySelector("#stride-today-root .sv-jumpbar");
    if (!bar || !bar.offsetParent) return;
    const headline = document.querySelector("#stride-today-root .sv-verdict-h1");
    bar.classList.toggle("is-shown", Boolean(headline) && headline.getBoundingClientRect().bottom < bar.getBoundingClientRect().top);
    requestAnimationFrame(() => window.Fluid?.syncSegmentedControl(bar));
    const line = bar.getBoundingClientRect().bottom + 80;
    const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    let current = atEnd ? JUMPS[JUMPS.length - 1][0] : JUMPS[0][0];
    if (!atEnd) {
      JUMPS.forEach(([id]) => {
        const section = document.getElementById(id);
        if (section && section.getBoundingClientRect().top <= line) current = id;
      });
    }
    bar.querySelectorAll("button").forEach((button) => {
      if (button.dataset.strideJump === current) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    });
  }
  window.addEventListener("scroll", () => requestAnimationFrame(markJump), { passive: true });

  function renderRecoverySection(snap, verdict, historyDays, todayIso) {
    const rec = snap.recovery || {};
    const detail = verdict.recoveryDetail || {};
    const cell = (label, value) => `<div><dt>${label}</dt><dd class="sv-num">${value}</dd></div>`;
    const date = rec.date || verdict.recoveryDataDate;
    return `
      <section class="sv-section" id="sv-recovery" tabindex="-1" aria-labelledby="sv-recovery-title">
        <h2 class="sv-h2" id="sv-recovery-title">${esc(detail.heading || "Recovery")}</h2>
        ${detail.cue ? `<p class="sv-cue">${esc(detail.cue)}</p>` : ""}
        ${hrvPoints(historyDays).length ? `<div class="sv-chart is-scrub" data-sv-chart="hrv" tabindex="0" role="group" aria-label="Overnight HRV chart. Arrow keys move between nights."></div><p class="sv-scrub" data-sv-readout="hrv" aria-live="polite">Tap a bar to see that night.</p>` : `<p class="sv-sub">Overnight HRV bars appear after Garmin syncs sleep and HRV.</p>`}
        <dl class="sv-mini">
          ${cell("Resting HR", rec.restingHrBpm != null ? `${rec.restingHrBpm} bpm` : "—")}
          ${cell("Body Battery now", rec.bodyBattery?.current != null ? rec.bodyBattery.current : "—")}
          ${cell("REM", rec.sleepStages?.remMin != null ? `${rec.sleepStages.remMin}m` : "—")}
        </dl>
        ${date === todayIso ? "" : `<p class="sv-stamp">${date ? `Latest recovery data: ${esc(monthDay(date))}.` : "No recovery data yet."}</p>`}
        ${more(
          "recovery",
          "What this means",
          `<p class="sv-sub">${lines(detail.body)}</p>
           <p class="sv-sub"><strong>HRV</strong> (heart rate variability) is measured while you sleep. Compare it with your own range: several nights below it suggest you need more recovery.</p>`
        )}
        <button type="button" class="sv-action-under" data-stride-recovery="hrv" id="sv-recovery-trends">Recovery trends</button>
      </section>`;
  }

  function renderLatest(snap) {
    const a = (snap.activities || [])[0];
    if (!a) return "";
    const stats =
      [Number(a.distanceKm) > 0 ? `${Number(a.distanceKm).toFixed(2)} km` : null, a.duration, a.avgHrBpm ? `${a.avgHrBpm} bpm` : null]
        .filter(Boolean)
        .join(", ") || "No distance or time recorded";
    return `
      <section class="sv-section" aria-labelledby="sv-latest-title">
        <h2 class="sv-h2 sv-h2-small" id="sv-latest-title">Latest activity</h2>
        <p class="sv-noticed-item"><strong>${esc(a.title)}</strong>, ${esc(formatFriendlyDate(a.date))}. ${esc(stats)}.
          <button type="button" class="sv-inline-link" data-stride-act="${esc(a.id)}">Splits</button></p>
      </section>`;
  }

  function renderTodayView() {
    requestAnimationFrame(() => {
      markJump();
      window.__STRIDE_BRIDGE__?.syncTopbar?.();
    });
    const keep = window.__STRIDE_BRIDGE__?.keepFocus;
    if (keep) keep(drawTodayView);
    else drawTodayView();
  }

  // Charts are drawn at the width they get, so their labels keep their size.
  function drawCharts(mount, snap, appState, weeks) {
    mount.querySelectorAll("[data-sv-chart]").forEach((host) => {
      const W = Math.max(260, Math.min(1056, Math.floor(host.clientWidth) || 340));
      const kind = host.dataset.svChart;
      host.innerHTML =
        kind === "stack" ? drawStack(weeks, W) : kind === "load" ? drawLoadChart(appState.loadSeries, W) : drawHrvChart(appState.historyDays, snap, W);
    });
  }

  function drawTodayView() {
    const mount = document.getElementById("stride-today-root");
    const bridge = window.__STRIDE_BRIDGE__;
    if (!mount || !bridge) return;

    const appState = bridge.getState();
    const snap = appState.snapshot;
    if (!snap) return;

    const todayIso = getTodayIso(snap);
    const verdict = snap.verdict || {
      staleSync: false,
      daysToRace: null,
      fitnessPhrase: "not yet rated",
      recoveryPhrase: "have no rating",
      todayPhrase: "easy",
      fitnessDetail: { heading: "Not enough load data yet.", body: "Sync to compare this week with the last four." },
      recoveryDetail: { heading: "Recovery not available", body: "Today’s recovery could not be loaded. Keep it easy or go by how you feel.", cue: "Refresh the app to try again." },
    };

    const session = buildTodaySessionModel(snap, todayIso);
    const weeks = collectWeeks(snap, todayIso);
    const selected = weeks.flatMap((w) => w.items).find((s) => s.key === ui.stroke) || null;
    const empty = !snap.syncedAt && !(snap.activities || []).length;
    const mode = verdict.profile?.mode || "race";
    const tracking = mode === "track";
    const raceMeta =
      verdict.daysToRace != null && verdict.raceName
        ? `${verdict.daysToRace} days to ${verdict.raceName}.`
        : tracking
          ? "Set a goal for coaching"
          : mode === "fitness"
            ? "General fitness"
            : "Add a race goal";
    // Tracking only shows a session when the athlete added or recorded one
    const nothingToShow = tracking && !(snap.workouts || []).some((w) => w.date === todayIso);
    const nearRace = verdict.daysToRace != null && verdict.daysToRace >= 0 && verdict.daysToRace <= 14;
    const phrase = (target, text) =>
      `<span style="white-space:nowrap;"><button type="button" class="sv-phrase" data-stride-jump="${target}" id="sv-jump-${target}"><span>${esc(text)}</span></button>`;
    const confidence = verdict.confidence;
    const fitness = verdict.fitnessDetail || {};

    mount.innerHTML = `
      ${
        empty
          ? ""
          : `<nav class="sv-jumpbar" aria-label="Sections of Today">${JUMPS.map(
              ([id, label]) => `<button type="button" data-stride-jump="${id}">${label}</button>`
            ).join("")}</nav>`
      }
      <div class="sv-coach-plane">
        <div class="sv-plane-inner">
          <div class="sv-meta-line">${esc(formatFriendlyDate(todayIso))}. <button type="button" class="sv-inline-link" style="margin-left:0;" ${tracking || mode === "fitness" ? 'data-stride-settings="1"' : 'data-stride-races="1"'}>${esc(raceMeta)}</button></div>
          ${
            empty
              ? `<h1 class="sv-verdict-h1">No training data yet.</h1>`
              : verdict.staleSync
                ? `<h1 class="sv-verdict-h1">Last night’s data is missing.</h1>`
                : `<h1 class="sv-verdict-h1">
                    You’re ${phrase("sv-fitness", verdict.fitnessPhrase)}.</span>
                    ${
                      tracking
                        ? `You ${phrase("sv-recovery", verdict.recoveryPhrase)}.</span>`
                        : `You ${phrase("sv-recovery", verdict.recoveryPhrase)},</span>
                    ${
                      verdict.todayPhrase === "rest"
                        ? `so ${phrase("sv-workout", "rest")} today.</span>`
                        : `so today stays ${phrase("sv-workout", verdict.todayPhrase)}.</span>`
                    }`
                    }
                  </h1>`
          }
          ${
            empty || verdict.staleSync
              ? `<div class="sv-stale-banner">
                  <p>${
                    empty
                      ? "Sync Garmin to see your load, recovery and a suggestion for today."
                      : verdict.recoveryState === "none"
                        ? "Garmin has no sleep or HRV for last night. Go by how you feel and keep today easy."
                        : "Sleep and HRV haven’t synced yet. Sync before anything hard."
                  }</p>
                  <button type="button" class="sv-slant sv-stale-sync-btn" id="sv-stale-sync"><span class="sv-unslant">Sync now</span></button>
                </div>`
              : ""
          }
          ${empty ? "" : renderDrivers(snap, verdict, todayIso)}
          ${(verdict.sportJumps || [])
            .map(
              (j) =>
                `<p class="sv-confidence">${j.sport === "running" ? "Running" : "Riding"} is well up: ${j.recent} ${j.unit} in 7 days, usually about ${j.usual}.${j.level === "limit" && !tracking ? " Runs stay short and easy." : ""}</p>`
            )
            .join("")}
          ${
            !empty && !verdict.staleSync && confidence && confidence.level !== "high"
              ? `<p class="sv-confidence">Confidence ${esc(confidence.level)}: missing ${esc(confidence.missing.join(" and "))}.</p>`
              : ""
          }
        </div>
      </div>

      <div class="sv-paper-plane">
        <div class="sv-paper-inner">
          <section class="sv-section${nearRace ? " sv-two-col" : ""}" id="sv-workout" tabindex="-1" aria-label="Today’s workout">
            <div>${
              nothingToShow
                ? `<p class="sv-sub">Nothing planned. Set a goal in Settings if you want a plan.</p><button type="button" class="sv-action-under" data-stride-settings="1">Open Settings</button>`
                : renderWorkout(snap, session, verdict)
            }</div>
            ${nearRace ? `<div style="display:flex;flex-direction:column;gap:20px;">${renderRaces(snap, todayIso)}</div>` : ""}
          </section>

          <div class="sv-pair">
            <section class="sv-section" id="sv-fitness" tabindex="-1" aria-labelledby="sv-fitness-title">
              <h2 class="sv-h2" id="sv-fitness-title">${esc(fitness.heading || "Fitness and fatigue")}</h2>
              ${renderTrio(snap, appState.loadSeries)}
              ${loadRows(appState.loadSeries).length >= 3 ? `<div class="sv-chart is-scrub" data-sv-chart="load" tabindex="0" role="group" aria-label="Fitness and fatigue chart. Arrow keys move between days."></div><p class="sv-scrub" data-sv-readout="load" aria-live="polite">Tap the chart to see any day.</p>` : ""}
              ${more(
                "load",
                "What this means",
                `<p class="sv-sub">${lines(fitness.body)}</p>
                 <p class="sv-sub"><strong>Fitness (CTL)</strong> is your weekly load over 28 days. <strong>Fatigue (ATL)</strong> is the last 7 days. <strong>Balance (TSB)</strong> is fitness minus fatigue.</p>
                 <p class="sv-sub"><strong>Load ratio</strong> is fatigue divided by fitness. Garmin counts recent days differently, so your watch can show another number.</p>`
              )}
              <button type="button" class="sv-action-under" data-nav="training" data-open-plan-tab="trends">Open trends</button>
            </section>
            ${renderRecoverySection(snap, verdict, appState.historyDays, todayIso)}
          </div>

          <section class="sv-section sv-lanes sv-week-stack" id="sv-week" tabindex="-1" aria-labelledby="sv-week-title">
            <h2 class="sv-h2" id="sv-week-title">This week</h2>
            <p class="sv-stack-sub">${esc(weekSummary(weeks))}</p>
            ${renderDays(snap, todayIso)}
            <button type="button" class="btn btn-secondary btn-sm sv-history-toggle" id="sv-history-toggle" data-stride-history="1" aria-expanded="${ui.showHistory}">${ui.showHistory ? "Hide history" : "Show history"}</button>
            ${
              ui.showHistory
                ? `<p class="sv-readout" aria-live="polite">${
                    selected
                      ? `${esc(selected.text)}${selected.act ? ` <button type="button" class="sv-inline-link" data-stride-act="${esc(selected.act)}">Splits</button>` : ""}`
                      : "Last 4 weeks. Tap or drag any bar."
                  }</p>
                  <div class="sv-chart" data-sv-chart="stack"></div>
                  <div class="sv-stack-legend">
                    <span><i class="sv-swatch run"></i>Run</span>
                    <span><i class="sv-swatch ride"></i>Ride</span>
                    ${["swim", "other"]
                      .filter((kind) => weeks.some((w) => w.items.some((item) => sportKind(item.sport).kind === kind)))
                      .map((kind) => `<span><i class="sv-swatch ${kind}"></i>${kind === "swim" ? "Swim" : "Other"}</span>`)
                      .join("")}
                    <span><i class="sv-swatch planned"></i>Planned</span>
                  </div>`
                : ""
            }
          </section>

          ${renderLatest(snap)}
        </div>
      </div>
    `;
    drawCharts(mount, snap, appState, weeks);
  }

  /* ========================================================================
     REAL GARMIN .FIT SPLITS & HR CURVE INSPECTOR (Activity Modal Injection)
     ======================================================================== */
  function renderSplitsWidget(container, data, act) {
    const laps = Array.isArray(data?.laps) ? data.laps : [];
    const series = Array.isArray(data?.series) ? data.series : [];
    if (laps.length === 0) {
      container.innerHTML = "";
      return;
    }

    const isRun = data.sport === "running" || act?.sport === "running";
    const selIdx = Math.min(ui.selectedSplitIdx, laps.length - 1);
    const lap = laps[selIdx];

    // Compute relative heights (faster pace for run, higher watts/HR for bike)
    const values = laps.map((l) => {
      if (isRun && l.avgSpeedMps) return l.avgSpeedMps;
      if (l.avgPowerW) return l.avgPowerW;
      return l.avgHrBpm || l.distanceM || 1;
    });
    const minV = Math.min(...values);
    const maxV = Math.max(...values);
    const span = Math.max(0.01, maxV - minV);

    container.innerHTML = `
      <div class="sv-splits-section">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;">
          <strong style="font-size:14px;">Watch laps (${laps.length})</strong>
        </div>

        <div class="sv-splits-band-wrap">
          <div class="sv-splits-bars">
            ${laps
              .map((l, i) => {
                const v = values[i];
                const pct = Math.round(42 + ((v - minV) / span) * 56);
                const sel = i === selIdx;
                return `
                  <button type="button" class="sv-split-bar-btn" data-fit-lap="${i}" aria-label="Lap ${l.index}">
                    <span class="sv-split-bar-shape" style="height:${pct}%;background:${sel ? "var(--brand-volt)" : "var(--moss)"};border:${sel ? "1px solid var(--volt-fill-border)" : "none"};"></span>
                  </button>
                `;
              })
              .join("")}
          </div>
          <div class="sv-splits-axis">
            ${laps
              .map((l, i) => {
                const lbl = isRun ? l.avgPacePerKm || `${l.distanceKm}k` : l.avgPowerW ? `${l.avgPowerW}W` : `L${l.index}`;
                return `<span style="flex:1;color:${i === selIdx ? "var(--volt-accent)" : "var(--text-muted)"};font-weight:${i === selIdx ? "700" : "500"};">${esc(lbl)}</span>`;
              })
              .join("")}
          </div>
        </div>

        <div class="sv-split-detail-grid">
          <div>
            <div style="font-size:11px;color:var(--text-muted);">Lap ${lap.index} (${lap.distanceKm} km)</div>
            <div class="sv-num" style="font-size:16px;color:var(--volt-accent);margin-top:2px;">${esc(isRun ? (lap.avgPacePerKm ? `${lap.avgPacePerKm}/km` : formatClockSec(lap.durationSec)) : formatClockSec(lap.durationSec))}</div>
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);">Avg / Max HR</div>
            <div class="sv-num" style="font-size:16px;margin-top:2px;">${lap.avgHrBpm != null ? `${lap.avgHrBpm}${lap.maxHrBpm ? ` / ${lap.maxHrBpm}` : ""}` : "—"}</div>
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);">Cadence</div>
            <div class="sv-num" style="font-size:16px;margin-top:2px;">${lap.avgCadence != null ? `${lap.avgCadence} ${isRun ? "spm" : "rpm"}` : "—"}</div>
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);">${lap.avgPowerW != null ? "Power" : "Ground Contact"}</div>
            <div class="sv-num" style="font-size:16px;margin-top:2px;">${lap.avgPowerW != null ? `${lap.avgPowerW} W` : lap.groundContactTimeMs != null ? `${lap.groundContactTimeMs} ms` : "—"}</div>
          </div>
        </div>

      </div>
    `;
  }

  function renderActivityFit(slot, data, act) {
    slot.innerHTML = '<div data-fit-viz></div><div data-fit-laps></div>';
    window.ActivityViz?.render(data, act, {
      map: document.getElementById("stride-fit-map"),
      charts: document.getElementById("stride-fit-charts"),
      splits: slot.querySelector("[data-fit-viz]"),
      story: document.getElementById("act-story"),
    });
    renderFitLaps(slot, data, act);
  }

  function renderFitLaps(slot, data, act) {
    const laps = Array.isArray(data?.laps) ? data.laps : [];
    const box = slot.querySelector("[data-fit-laps]");
    const unit = data?.splitUnitM || 1000;
    // Auto laps of the same length repeat the splits above (the last one is the remainder)
    const repeats = (data?.splits || []).length && laps.slice(0, -1).every((l) => Math.abs(l.distanceM - unit) < 30);
    if (box && laps.length > 1 && !repeats) renderSplitsWidget(box, data, act);
  }

  async function mountActivitySplits(act) {
    if (!act || !act.id || !/^\d{4,20}$/.test(String(act.id))) return;
    const host =
      document.getElementById("activity-detail-mount") ||
      document.getElementById("activity-modal-body");
    if (!host) return;

    let slot = host.querySelector("#stride-fit-splits");
    if (!slot) {
      slot = document.createElement("div");
      slot.id = "stride-fit-splits";
      slot.className = "sv-splits-slot";
      const telBar = host.querySelector(".act-telemetry-bar");
      if (telBar && telBar.parentNode) {
        telBar.insertAdjacentElement("afterend", slot);
      } else {
        host.prepend(slot);
      }
    }

    ui.selectedSplitIdx = 0;
    const key = String(act.id);
    slot.dataset.actId = key;

    if (ui.splitsCache.has(key)) {
      renderActivityFit(slot, ui.splitsCache.get(key), act);
      return;
    }

    slot.innerHTML = `<div class="sv-splits-section"><span style="font-size:12.5px;color:var(--text-muted);">Loading splits…</span></div>`;

    try {
      const res = await fetch(`/api/activities/${encodeURIComponent(key)}/splits`, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        if (slot.dataset.actId === key) slot.innerHTML = "";
        return;
      }
      const data = await res.json();
      if (Array.isArray(data?.laps) && (data.laps.length > 0 || (data.series || []).length > 0)) {
        ui.splitsCache.set(key, data);
      }
      // Verify modal is still showing the exact same activity
      const liveSlot = document.getElementById("stride-fit-splits");
      if (liveSlot === slot && liveSlot.dataset.actId === key) {
        renderActivityFit(slot, data, act);
      }
    } catch {
      if (slot.dataset.actId === key) slot.innerHTML = "";
    }
  }

  /* ========================================================================
     INTERACTION DELEGATION
     ======================================================================== */
  // Marking a session done happens about once a day, so the new state eases in.
  function revealDoneState() {
    const row = document.querySelector('#stride-today-root [data-stride-done="0"]')?.parentElement;
    window.Fluid?.reveal(document.querySelector("#stride-today-root .sv-done-note"), { distance: 6, duration: 260 });
    if (!row?.animate) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.animate(
      [{ opacity: 0, translate: calm ? "0 0" : "0 8px" }, { opacity: 1, translate: "0 0" }],
      { duration: 240, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }
    );
  }

  async function addSessionToCalendar(button) {
    const bridge = window.__STRIDE_BRIDGE__;
    if (!bridge) return;
    const snap = bridge.getState().snapshot;
    const todayIso = getTodayIso(snap);
    const { active } = buildTodaySessionModel(snap, todayIso);
    const picked = ui.variant;
    // The saved session is what "Planned" shows once the page redraws
    ui.variant = "planned";
    button.disabled = true;
    try {
      await bridge.saveWorkout({ date: todayIso, sport: active.sport, title: active.title, target: active.sub });
    } catch {
      ui.variant = picked;
      button.disabled = false;
      button.textContent = "Couldn’t save. Try again";
    }
  }

  // Touch or arrow through the Today charts.
  function chartDays(kind) {
    const state = window.__STRIDE_BRIDGE__?.getState?.();
    return kind === "load" ? loadRows(state?.loadSeries).slice(-28) : hrvPoints(state?.historyDays);
  }

  function pickPoint(host, index) {
    const kind = host.dataset.svChart;
    const days = chartDays(kind);
    const svg = host.querySelector("svg");
    const out = document.querySelector(`#stride-today-root [data-sv-readout="${kind}"]`);
    if (!days.length || !svg || !out) return;
    const i = Math.max(0, Math.min(days.length - 1, index));
    ui.scrub[kind] = i;
    const day = days[i];
    const rec = window.__STRIDE_BRIDGE__?.getState?.()?.snapshot?.recovery || {};
    const low = Number(rec.hrvBaselineLow);
    const high = Number(rec.hrvBaselineHigh);
    const balance = Math.round(day.ctl - day.atl);
    const text =
      kind === "load"
        ? `${monthDay(day.date)}: fitness ${Math.round(day.ctl)}, fatigue ${Math.round(day.atl)}, balance ${balance < 0 ? `−${-balance}` : balance}`
        : `${monthDay(day.date)}: HRV ${day.hrvMs} ms${low && high ? (day.hrvMs < low ? ", below your range" : day.hrvMs > high ? ", above your range" : ", in your range") : ""}`;
    out.textContent = text;
    out.classList.add("sr-only"); // the bubble shows it; this copy is for screen readers
    const width = svg.viewBox.baseVal.width;
    const x = kind === "load" ? 4 + (i / Math.max(1, days.length - 1)) * (width - 80) : i * (width / days.length) + 8;
    let cursor = svg.querySelector(".sv-cursor");
    if (!cursor) {
      cursor = document.createElementNS("http://www.w3.org/2000/svg", "line");
      cursor.setAttribute("class", "sv-cursor");
      cursor.setAttribute("y1", "4");
      cursor.setAttribute("y2", kind === "load" ? "140" : "78");
      svg.appendChild(cursor);
    }
    cursor.setAttribute("x1", x);
    cursor.setAttribute("x2", x);
    // The same values as a bubble at the chosen point, kept inside the chart
    let tip = host.querySelector(".sv-tip");
    if (!tip) {
      tip = document.createElement("span");
      tip.className = "sv-tip";
      tip.setAttribute("aria-hidden", "true");
      host.appendChild(tip);
    }
    tip.textContent = text.replace(": ", "\n").replaceAll(", ", "\n");
    const px = (x / width) * svg.getBoundingClientRect().width;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(host.clientWidth - half, px))}px`;
  }

  function scrubAt(e) {
    const host = e.target.closest?.("#stride-today-root .sv-chart.is-scrub");
    const svg = host?.querySelector("svg");
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    const count = chartDays(host.dataset.svChart).length;
    const x = ((e.clientX - box.left) / box.width) * svg.viewBox.baseVal.width;
    const index =
      host.dataset.svChart === "load"
        ? Math.round(((x - 4) / (svg.viewBox.baseVal.width - 80)) * (count - 1))
        : Math.floor(x / (svg.viewBox.baseVal.width / count));
    pickPoint(host, index);
  }
  document.addEventListener("pointerdown", scrubAt);
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" || e.buttons) scrubAt(e);
  });
  document.addEventListener("keydown", (e) => {
    const host = e.target.closest?.("#stride-today-root .sv-chart.is-scrub");
    if (!host || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const kind = host.dataset.svChart;
    const last = chartDays(kind).length - 1;
    const at = ui.scrub[kind] ?? last;
    pickPoint(host, { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[e.key]);
  });
  document.addEventListener(
    "toggle",
    (e) => {
      const id = e.target.dataset?.svMore;
      if (!id) return;
      if (e.target.open) ui.open.add(id);
      else ui.open.delete(id);
    },
    true
  );

  document.addEventListener("click", (e) => {
    const jump = e.target.closest("[data-stride-jump]");
    if (jump) {
      const section = document.getElementById(jump.getAttribute("data-stride-jump"));
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      section?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
      section?.focus({ preventScroll: true });
      return;
    }

    const dayButton = e.target.closest("[data-stride-day]");
    if (dayButton) {
      // Wide screens show each day's text, so a click opens the plan. Phones pick the day first.
      if (window.matchMedia("(max-width: 640px)").matches) {
        ui.day = dayButton.dataset.strideDay;
        renderTodayView();
      } else {
        window.__STRIDE_BRIDGE__?.switchView?.("training");
      }
      return;
    }

    if (e.target.closest("[data-stride-history]")) {
      ui.showHistory = !ui.showHistory;
      if (!ui.showHistory) ui.stroke = null;
      renderTodayView();
      return;
    }

    const recovery = e.target.closest("[data-stride-recovery]");
    if (recovery) {
      window.__STRIDE_BRIDGE__?.openRecoveryDetail?.(recovery.getAttribute("data-stride-recovery"));
      return;
    }

    const varBtn = e.target.closest("[data-stride-var]");
    if (varBtn) {
      ui.variant = varBtn.getAttribute("data-stride-var");
      ui.blockIdx = 0;
      // A choice for today only: the planned workout is left as it was.
      renderTodayView();
      return;
    }

    const blkBtn = e.target.closest("[data-stride-blk]");
    if (blkBtn) {
      ui.blockIdx = Number(blkBtn.getAttribute("data-stride-blk")) || 0;
      renderTodayView();
      return;
    }

    if (e.target.closest("#sv-stale-sync")) {
      document.getElementById("btn-garmin-status")?.click();
      return;
    }

    if (e.target.closest("[data-stride-settings]")) {
      document.getElementById("btn-open-settings")?.click();
      return;
    }
    if (e.target.closest("[data-stride-races]")) {
      window.__STRIDE_BRIDGE__?.switchView?.("races");
      return;
    }

    const addBtn = e.target.closest("[data-stride-add]");
    if (addBtn) {
      addSessionToCalendar(addBtn);
      return;
    }

    const doneBtn = e.target.closest("[data-stride-done]");
    if (doneBtn) {
      const nextDone = doneBtn.getAttribute("data-stride-done") === "1";
      const bridge = window.__STRIDE_BRIDGE__;
      if (bridge) {
        const snap = bridge.getState().snapshot;
        const todayIso = getTodayIso(snap);
        snap.workouts = Array.isArray(snap.workouts) ? snap.workouts : [];
        const model = buildTodaySessionModel(snap, todayIso);
        let todayWk = snap.workouts.find((w) => w.date === todayIso);
        if (!todayWk) {
          todayWk = {
            id: `wk-${todayIso}`,
            date: todayIso,
            day: shortDayName(todayIso),
            sport: model.active.sport,
            title: model.active.title,
            target: model.active.sub,
            completed: nextDone,
          };
          snap.workouts.push(todayWk);
        } else {
          if (nextDone && model.activeId !== "planned") {
            todayWk.sport = model.active.sport;
            todayWk.title = model.active.title;
            todayWk.target = model.active.sub;
          }
          todayWk.completed = nextDone;
        }
        bridge.syncWorkoutsToServer();
        bridge.renderAll();
        if (nextDone) revealDoneState();
      }
      return;
    }

    const stroke = e.target.closest("[data-stride-stroke]");
    if (stroke) {
      pickStroke(stroke.getAttribute("data-stride-stroke"));
      return;
    }

    const actBtn = e.target.closest("[data-stride-act]");
    if (actBtn) {
      const id = actBtn.getAttribute("data-stride-act");
      window.__STRIDE_BRIDGE__?.openActivityModal?.(id);
      return;
    }

    const askBtn = e.target.closest("[data-stride-ask]");
    if (askBtn) {
      const prompt = askBtn.getAttribute("data-stride-ask") || "";
      window.__STRIDE_BRIDGE__?.openCoach?.(prompt);
      return;
    }

    const lapBtn = e.target.closest("[data-fit-lap]");
    if (lapBtn) {
      ui.selectedSplitIdx = Number(lapBtn.getAttribute("data-fit-lap")) || 0;
      const slot = document.getElementById("stride-fit-splits");
      const bridge = window.__STRIDE_BRIDGE__;
      const activeId = slot?.dataset?.actId;
      if (slot && bridge && activeId && ui.splitsCache.has(activeId)) {
        const act = (bridge.getState().snapshot?.activities || []).find((a) => String(a.id) === activeId);
        renderFitLaps(slot, ui.splitsCache.get(activeId), act);
      }
    }
  });

  function pickStroke(key) {
    ui.stroke = key;
    renderTodayView();
    document.querySelector(`[data-stride-stroke="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  document.addEventListener("keydown", (e) => {
    const stroke = e.target.closest?.("[data-stride-stroke]");
    if (stroke && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      pickStroke(stroke.getAttribute("data-stride-stroke"));
    }
  });

  // Horizontal pointer drag-scrubbing across Week Stack rows
  let scrubActive = false;
  let scrubRow = null;
  function scrubAtPointer(clientX, clientY, svg) {
    const strokes = [...svg.querySelectorAll("[data-stride-stroke]")];
    if (!strokes.length) return;
    let best = null;
    let bestScore = Infinity;
    for (const el of strokes) {
      if (scrubRow != null && el.getAttribute("data-week-row") !== scrubRow) continue;
      const r = el.getBoundingClientRect();
      const dx = Math.abs(clientX - (r.left + r.width / 2));
      const dy = Math.abs(clientY - (r.top + r.height / 2));
      if (dy > 30) continue;
      const score = dx + dy * 2;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best && bestScore < 64) {
      const key = best.getAttribute("data-stride-stroke");
      if (key && key !== ui.stroke) {
        ui.stroke = key;
        renderTodayView();
      }
    }
  }

  document.addEventListener("pointerdown", (e) => {
    const svg = e.target.closest?.(".sv-lanes-svg");
    if (!svg) return;
    const rowEl = e.target.closest?.("[data-week-row]");
    scrubRow = rowEl ? rowEl.getAttribute("data-week-row") : null;
    scrubActive = true;
    scrubAtPointer(e.clientX, e.clientY, svg);
  });

  document.addEventListener("pointermove", (e) => {
    if (!scrubActive) return;
    const svg = document.querySelector(".sv-lanes-svg");
    if (svg) scrubAtPointer(e.clientX, e.clientY, svg);
  });

  document.addEventListener("pointerup", () => {
    scrubActive = false;
    scrubRow = null;
  });
  document.addEventListener("pointercancel", () => {
    scrubActive = false;
    scrubRow = null;
  });

  // Redraw when the space for the charts changes, including when Today becomes visible.
  const root = document.getElementById("stride-today-root");
  let drawnWidth = 0;
  if (root && window.ResizeObserver) {
    new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      if (!width || width === drawnWidth) return;
      drawnWidth = width;
      requestAnimationFrame(renderTodayView);
    }).observe(root);
  }

  window.__STRIDE_UI__ = {
    render: () => {
      try {
        renderTodayView();
      } catch (err) {
        console.warn("[stride] Today view failed to render:", err);
        document.getElementById("stride-today-root").innerHTML =
          '<div class="panel empty-state" role="alert"><span>The Today view could not be shown.</span><button class="btn btn-primary btn-sm" type="button" data-retry-boot="true">Retry loading</button></div>';
      }
    },
    mountActivitySplits,
  };
})();
