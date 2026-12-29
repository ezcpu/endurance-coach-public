(() => {
  const STORAGE_KEYS = {
    snapshotOverride: "endurance_coach_snapshot_v3",
    chatHistory: "endurance_coach_chat_v1",
    theme: "endurance_coach_theme_v1",
    autoApply: "endurance_coach_auto_apply_v1",
    accountKey: "endurance_coach_account_key_v1",
  };

  function isAutoApplyEnabled() {
    try {
      return localStorage.getItem(STORAGE_KEYS.autoApply) !== "false";
    } catch {
      return true;
    }
  }

  function setAutoApplyEnabled(val) {
    try {
      localStorage.setItem(STORAGE_KEYS.autoApply, val ? "true" : "false");
    } catch {
      // Ignore storage errors
    }
  }

  const isMobileViewport = () => Boolean(window.matchMedia?.("(max-width: 819px)").matches);
  const prefersReducedMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  function getLocalTodayIsoClient() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function getEffectiveTodayIso(snap = state.snapshot) {
    const local = getLocalTodayIsoClient();
    const asOf = snap?.asOfDate || "";
    return asOf > local ? asOf : local;
  }

  function formatSportLabel(sport) {
    const s = String(sport || "session").replaceAll("_", " ");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // Number() turns null into 0, which would show missing data as a real zero.
  function toNum(value) {
    return value == null || value === "" ? NaN : Number(value);
  }

  function formatKm(km, digits = 2) {
    return toNum(km) > 0 ? `${toNum(km).toFixed(digits)} km` : "\u2014";
  }

  function formatMin(minutes) {
    return Number.isFinite(toNum(minutes)) ? `${toNum(minutes)}m` : "\u2014";
  }

  // "8.20 km · 48:00 · 142 bpm". Parts without data are left out.
  function formatActivityStats(a, digits = 2) {
    const bits = [
      toNum(a?.distanceKm) > 0 ? formatKm(a.distanceKm, digits) : null,
      a?.duration || null,
      a?.avgHrBpm ? `avg HR ${a.avgHrBpm} bpm` : null,
    ].filter(Boolean);
    return bits.join(" \u00b7 ") || "No distance or time recorded";
  }

  // Runs use pace per km, swims pace per 100 m, everything else speed.
  function getActivityPace(a) {
    if (a.sport === "running") return { label: "Avg /km", val: a.avgPacePerKm || "\u2014" };
    if (/swim/.test(a.sport || "")) {
      const sec = toNum(a.durationSeconds) / (toNum(a.distanceKm) * 10);
      return { label: "Avg /100 m", val: Number.isFinite(sec) && sec > 0 ? formatClock(sec) : "\u2014" };
    }
    return { label: "Avg Speed", val: computeAvgSpeedKmh(a.distanceKm, a.durationSeconds) || "\u2014" };
  }

  function updateMetaThemeColor(theme) {
    const metaTheme = document.getElementById("meta-theme-color");
    if (!metaTheme) return;
    const t = theme || document.documentElement.getAttribute("data-theme") || "dark";
    metaTheme.setAttribute("content", t === "light" ? "#f4f5f2" : "#000000");
  }

  function getWorkoutStructure(wk) {
    // Session shapes are only drawn for running and riding
    if (!wk || (wk.sport !== "running" && wk.sport !== "cycling")) return null;
    const text = `${wk.title || ""} ${wk.target || ""}`.toLowerCase();
    const sportZones = wk.sport === "cycling" ? state.snapshot?.hrZones?.cycling : state.snapshot?.hrZones?.running;
    const zRange = (idx, fallback) => {
      const z = sportZones?.zones?.[idx];
      return z && z.min != null && z.max != null ? `${z.min}\u2013${z.max} bpm` : fallback;
    };
    const z1 = zRange(0, "Z1");
    const z2 = zRange(1, "Z2");
    const z3 = zRange(2, "Z3");
    const z4 = zRange(3, "Z4");

    if (/interval|vo2|5k|repeat|track|hill|sprint/.test(text)) {
      return {
        bars: [
          { f: 14, h: 42, z: "z1" },
          { f: 10, h: 96, z: "z5" },
          { f: 6, h: 38, z: "z1" },
          { f: 10, h: 96, z: "z5" },
          { f: 6, h: 38, z: "z1" },
          { f: 10, h: 96, z: "z5" },
          { f: 6, h: 38, z: "z1" },
          { f: 10, h: 96, z: "z5" },
          { f: 12, h: 40, z: "z1" },
        ],
        labels: [
          { text: "10m Z1 Warmup", tone: "muted" },
          { text: `4\u00d7 Hard Intervals (${z4})`, tone: "primary" },
          { text: "10m Easy", tone: "muted" },
        ],
        steps: [
          { n: "Step 1 \u00b7 Warmup", dur: "10 min", detail: `Z1 \u00b7 ${z1}`, tone: "z1" },
          { n: "Step 2 \u00b7 Main set", dur: "4\u20135 repeats", detail: `Hard effort \u00b7 ${z4}`, tone: "z5" },
          { n: "Step 3 \u00b7 Recovery", dur: "2\u20133 min jog", detail: `Drop back to ${z1}`, tone: "z2" },
          { n: "Step 4 \u00b7 Cooldown", dur: "10 min", detail: `Easy spin/jog \u00b7 ${z1}`, tone: "z1" },
        ],
      };
    }
    if (/tempo|threshold|cruise|progression|sweet spot|race/.test(text)) {
      return {
        bars: [
          { f: 14, h: 42, z: "z1" },
          { f: 18, h: 64, z: "z2" },
          { f: 42, h: 86, z: "z4" },
          { f: 14, h: 58, z: "z2" },
          { f: 12, h: 40, z: "z1" },
        ],
        labels: [
          { text: "10m Z1 Warmup", tone: "muted" },
          { text: `Sustained Tempo (${z3})`, tone: "warning" },
          { text: "8m Cooldown", tone: "muted" },
        ],
        steps: [
          { n: "Step 1 \u00b7 Warmup", dur: "10 min", detail: `Build into ${z1}`, tone: "z1" },
          { n: "Step 2 \u00b7 Settle", dur: "8 min", detail: `Aerobic Z2 \u00b7 ${z2}`, tone: "z2" },
          { n: "Step 3 \u00b7 Tempo block", dur: "20\u201325 min", detail: `Controlled threshold \u00b7 ${z4}`, tone: "z4" },
          { n: "Step 4 \u00b7 Cooldown", dur: "8 min", detail: `Easy flush \u00b7 ${z1}`, tone: "z1" },
        ],
      };
    }
    if (/stride/.test(text)) {
      return {
        bars: [
          { f: 12, h: 42, z: "z1" },
          { f: 60, h: 68, z: "z2" },
          { f: 4, h: 96, z: "z5" },
          { f: 3, h: 38, z: "z1" },
          { f: 4, h: 96, z: "z5" },
          { f: 3, h: 38, z: "z1" },
          { f: 4, h: 96, z: "z5" },
          { f: 10, h: 40, z: "z1" },
        ],
        labels: [
          { text: "8m Z1 Warmup", tone: "muted" },
          { text: `Z2 Aerobic (${z2})`, tone: "info" },
          { text: "3\u00d720s Strides", tone: "primary" },
          { text: "5m Easy", tone: "muted" },
        ],
        steps: [
          { n: "Step 1 \u00b7 Warmup", dur: "8 min", detail: `Z1 \u00b7 ${z1}`, tone: "z1" },
          { n: "Step 2 \u00b7 Main set", dur: "Steady Z2", detail: `Conversational \u00b7 ${z2}`, tone: "z2" },
          { n: "Step 3 \u00b7 Strides", dur: "3\u20134 \u00d7 20s", detail: "Fast & relaxed \u00b7 60s walk", tone: "z5" },
          { n: "Step 4 \u00b7 Cooldown", dur: "5 min", detail: `Easy jog/walk \u00b7 ${z1}`, tone: "z1" },
        ],
      };
    }
    if (/long|endurance/.test(text)) {
      return {
        bars: [
          { f: 10, h: 42, z: "z1" },
          { f: 56, h: 66, z: "z2" },
          { f: 24, h: 76, z: "z3" },
          { f: 10, h: 40, z: "z1" },
        ],
        labels: [
          { text: "10m Warmup", tone: "muted" },
          { text: `Endurance Z2 (${z2})`, tone: "info" },
          { text: "Steady finish", tone: "success" },
          { text: "5m Easy", tone: "muted" },
        ],
        steps: [
          { n: "Step 1 \u00b7 Ease in", dur: "10 min", detail: `Z1 \u00b7 ${z1}`, tone: "z1" },
          { n: "Step 2 \u00b7 Endurance base", dur: "Main volume", detail: `Stay relaxed \u00b7 ${z2}`, tone: "z2" },
          { n: "Step 3 \u00b7 Strong finish", dur: "Final 15%", detail: `Hold posture \u00b7 ${z3}`, tone: "z3" },
          { n: "Step 4 \u00b7 Cooldown", dur: "5 min", detail: `Walk/spin down \u00b7 ${z1}`, tone: "z1" },
        ],
      };
    }
    return {
      bars: [
        { f: 14, h: 42, z: "z1" },
        { f: 72, h: 68, z: "z2" },
        { f: 14, h: 40, z: "z1" },
      ],
      labels: [
        { text: "8m Z1 Warmup", tone: "muted" },
        { text: `Steady Z2 (${z2})`, tone: "info" },
        { text: "5m Easy", tone: "muted" },
      ],
      steps: [
        { n: "Step 1 \u00b7 Warmup", dur: "8 min", detail: `Easy start \u00b7 ${z1}`, tone: "z1" },
        { n: "Step 2 \u00b7 Main set", dur: "Steady aerobic", detail: `Cap HR in ${z2}`, tone: "z2" },
        { n: "Step 3 \u00b7 Cooldown", dur: "5 min", detail: `Bring HR back to ${z1}`, tone: "z1" },
      ],
    };
  }

  function buildWorkoutSilhouetteHtml(wk, { compact = false } = {}) {
    const struct = getWorkoutStructure(wk);
    if (!struct) return "";
    const barsHtml = struct.bars
      .map((b) => `<span class="wk-sil-bar ${b.z}" style="flex:${b.f};height:${b.h}%;"></span>`)
      .join("");
    const labelsHtml = !compact && struct.labels?.length
      ? `<div class="wk-sil-labels tabular">${struct.labels
          .map((l) => `<span class="wk-sil-lbl tone-${l.tone}">${escapeHtml(l.text)}</span>`)
          .join("")}</div>`
      : "";
    return `
      <div class="wk-sil-well sport-${escapeHtml(wk.sport || "")}${compact ? " is-compact" : ""}" aria-hidden="true">
        <div class="wk-silhouette${compact ? " is-compact" : ""}">${barsHtml}</div>
        ${labelsHtml}
      </div>
    `;
  }

  function getActivityZoneBadge(act) {
    const zones = Array.isArray(act?.hrZonesSec) ? act.hrZonesSec.map((v) => Number(v) || 0) : [];
    const tot = zones.reduce((s, v) => s + v, 0);
    if (tot <= 0) return "";
    const pcts = zones.map((s) => Math.round((s / tot) * 100));
    if (pcts[4] >= 12) return { label: "VO2 / Max", tone: "primary" };
    if (pcts[3] >= 15) return { label: "Threshold", tone: "warning" };
    if (pcts[2] >= 35) return { label: "Tempo", tone: "success" };
    if (pcts[0] + pcts[1] >= 80) return { label: pcts[0] >= 35 ? "Z1/Z2" : "Z2 Easy", tone: "info" };
    return { label: "Aerobic", tone: "info" };
  }

  function buildActivitySilhouetteHtml(act, { compact = true } = {}) {
    const zones = Array.isArray(act?.hrZonesSec) ? act.hrZonesSec.map((v) => Number(v) || 0) : [];
    const tot = zones.reduce((s, v) => s + v, 0);
    let bars;
    if (tot > 0) {
      const heights = [40, 60, 76, 88, 100];
      const classes = ["z1", "z2", "z3", "z4", "z5"];
      bars = zones
        .map((sec, idx) => ({ f: Math.round((sec / tot) * 100), h: heights[idx], z: classes[idx] }))
        .filter((b) => b.f >= 2);
    } else {
      // Without zone data, one leaning stroke: length is duration.
      if (!(Number(act?.durationSeconds) > 0)) return "";
      const w = Math.max(3, Math.min(100, Math.round(((Number(act?.durationSeconds) || 0) / 9000) * 100)));
      return `<div class="act-length" aria-hidden="true"><span class="${act?.sport === "running" ? "run" : "bike"}" style="width:${w}%;"></span></div>`;
    }
    if (!bars.length) return "";
    return `
      <div class="wk-sil-well${compact ? " is-compact" : ""}" aria-hidden="true">
        <div class="wk-silhouette${compact ? " is-compact" : ""}">
          ${bars.map((b) => `<span class="wk-sil-bar ${b.z}" style="flex:${b.f};height:${b.h}%;"></span>`).join("")}
        </div>
      </div>
    `;
  }

  function buildWorkoutStepsHtml(wk) {
    const struct = getWorkoutStructure(wk);
    if (!struct || !struct.steps?.length) return "";
    return `
      <div class="wk-steps-grid">
        ${struct.steps
          .map(
            (s) => `
          <div class="wk-step-card ${s.tone}">
            <div class="wk-step-name">${escapeHtml(s.n)}</div>
            <div class="wk-step-dur tabular">${escapeHtml(s.dur)}</div>
            <div class="wk-step-detail tabular">${escapeHtml(s.detail)}</div>
          </div>`
          )
          .join("")}
      </div>
    `;
  }

  let themeTransitionTimer = null;

  function applyTheme(theme, { animate = false } = {}) {
    const t = theme === "light" ? "light" : "dark";
    if (animate && !prefersReducedMotion()) {
      document.documentElement.classList.add("theme-transitioning");
      if (themeTransitionTimer) clearTimeout(themeTransitionTimer);
      themeTransitionTimer = setTimeout(() => {
        themeTransitionTimer = null;
        document.documentElement.classList.remove("theme-transitioning");
      }, 240);
    }
    document.documentElement.setAttribute("data-theme", t);
    try {
      localStorage.setItem(STORAGE_KEYS.theme, t);
    } catch {
      // Ignore storage errors
    }
    const sun = document.getElementById("theme-icon-sun");
    const moon = document.getElementById("theme-icon-moon");
    if (sun && moon) {
      sun.classList.toggle("hidden", t === "dark");
      moon.classList.toggle("hidden", t === "light");
    }
    document.querySelectorAll("[data-set-theme]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setTheme === t);
    });
    updateMetaThemeColor(t);
  }

  // Inline two-tap confirmation
  const inlineConfirmTimers = new WeakMap();

  function resetInlineConfirm(btn) {
    if (!btn) return;
    const t = inlineConfirmTimers.get(btn);
    if (t) {
      clearTimeout(t);
      inlineConfirmTimers.delete(btn);
    }
    if (btn.dataset.confirmArmed === "true") {
      if (btn.dataset.confirmOrigText != null) btn.textContent = btn.dataset.confirmOrigText;
      if (btn.dataset.confirmOrigLabel) btn.setAttribute("aria-label", btn.dataset.confirmOrigLabel);
      btn.classList.remove("is-confirming");
      delete btn.dataset.confirmArmed;
      delete btn.dataset.confirmOrigText;
      delete btn.dataset.confirmOrigLabel;
    }
  }

  function armInlineConfirm(btn, { label = "Confirm?", timeoutMs = 3800 } = {}) {
    if (!btn) return true;
    if (btn.dataset.confirmArmed === "true") {
      resetInlineConfirm(btn);
      return true;
    }
    btn.dataset.confirmOrigText = btn.textContent;
    btn.dataset.confirmOrigLabel = btn.getAttribute("aria-label") || "";
    btn.dataset.confirmArmed = "true";
    btn.classList.add("is-confirming");
    btn.textContent = label;
    btn.setAttribute("aria-label", label);
    haptic(10);
    const timer = setTimeout(() => {
      inlineConfirmTimers.delete(btn);
      resetInlineConfirm(btn);
    }, timeoutMs);
    inlineConfirmTimers.set(btn, timer);
    return false;
  }

  function haptic(ms = 10) {
    try {
      if (navigator.vibrate) navigator.vibrate(ms);
    } catch {
      // Ignore unsupported devices
    }
  }

  function isStandalonePwa() {
    return (
      window.navigator.standalone === true ||
      Boolean(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)
    );
  }

  function isIosDevice() {
    const ua = navigator.userAgent || "";
    return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  function urlBase64ToUint8Array(base64String) {
    const pad = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + pad).replace(/-/g, "+").replace(/_/g, "/");
    const raw = window.atob(base64);
    const arr = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_KEYS.theme);
    } catch {
      // Ignore
    }
    if (saved === "light" || saved === "dark") {
      applyTheme(saved);
    } else {
      applyTheme("dark");
    }
  }

  const state = {
    activeView: "overview",
    planTab: "schedule",
    hrZoneSport: "running",
    snapshot: null,
    historyDays: [],
    loadSeries: [],
    loadMeta: null,
    loadLoaded: false,
    loadRange: 30,
    loadView: "fitness",
    charts: {},
    activeRaceId: null,
    health: {
      geminiConfigured: false,
      garminConfigured: false,
      chatModel: "gemini-3.5-flash",
    },
    sportFilter: "all",
    activityLimit: 10,
    historyRange: "30d",
    threads: [],
    activeThreadId: null,
    historyOpen: false,
    chatMessages: [],
    streamingText: "",
    isSendingChat: false,
    chatAbortController: null,
    lastFailedPrompt: "",
    chatError: "",
    appliedProposals: {},
    proposalUndos: {},
    activityInsights: {},
    pendingInsights: {},
    isSyncing: false,
    drawerOpen: false,
    calYear: 2026,
    calMonth: 11, // 0-indexed (11 = December)
    selectedCalDate: null,
  };

  let bannerHideTimer = null;
  let bannerTimerPaused = false;
  let bannerActiveDuration = 0;
  let swRegistration = null;
  let lastRefreshAt = Date.now();
  let ptrResetFn = null;

  function buildDynamicQuickPrompts() {
    const snap = state.snapshot || {};
    const ts = snap.trainingStatus || {};
    const lb = snap.loadBalance || {};
    const rec = snap.recovery || {};
    const acts = Array.isArray(snap.activities) ? snap.activities : [];
    const workouts = Array.isArray(snap.workouts) ? snap.workouts : [];
    const goals = Array.isArray(snap.athlete?.goals) ? snap.athlete.goals : [];

    const hrvPrimary = rec.hrvMs;

    // Earlier days that were never ticked off are not "today's workout"
    const todayIso = getEffectiveTodayIso(snap);
    const nextWorkout = workouts.filter((w) => !w.completed && w.date >= todayIso).sort((a, b) => a.date.localeCompare(b.date))[0];
    const latestAct = acts[0];
    // Race prompts belong to race training only
    const racing = (state.snapshot?.verdict?.profile?.mode || "race") === "race";
    const aRace = racing ? goals.find((g) => g.type === "a-race") || goals[0] : null;
    const tuneUp = goals.find((g) => g.type !== "a-race");
    const bbCur = rec.bodyBattery?.current;
    const bbWake = rec.bodyBattery?.wake;
    const stressAvg = rec.stress?.avg;
    const prompts = [
      {
        label: "Adjust my plan",
        sub: "Checks recovery and load, then updates your week",
        prompt: `Review my full Garmin data today (HRV ${hrvPrimary ?? "—"} ms, Body Battery ${bbCur ?? "—"} / wake ${bbWake ?? "—"}, stress ${stressAvg ?? "—"}, sleep ${rec.sleepHours ?? "—"}h, ACWR ${ts.acwr ?? "—"}, and my Garmin HR zones) and adjust my upcoming workouts if needed.`,
      },
    ];

    if (nextWorkout) {
      const when = nextWorkout.date || nextWorkout.day;
      prompts.push({
        label: nextWorkout.date === todayIso ? "Tune today's workout" : "Review next session",
        sub: `${nextWorkout.day || "Next"}: ${nextWorkout.title}`,
        prompt: `Should I keep "${nextWorkout.title}" (${nextWorkout.target || nextWorkout.sport}) on ${when} or adjust its duration/intensity/day based on my latest Body Battery, sleep stages, HRV, and HR zones?`,
      });
    } else {
      prompts.push({
        label: "Plan my week",
        sub: "Fits your sports around recovery",
        prompt: "Build me a balanced 7-day run + bike plan using my Garmin HR zones that respects my recovery and builds running durability safely.",
      });
    }

    if (latestAct) {
      const kind = latestAct.sport === "running" ? "run" : latestAct.sport === "cycling" ? "ride" : "session";
      const details = [
        toNum(latestAct.distanceKm) > 0 ? formatKm(latestAct.distanceKm) : null,
        latestAct.duration,
        latestAct.avgHrBpm ? `avg HR ${latestAct.avgHrBpm} bpm` : null,
        latestAct.avgPacePerKm ? `pace ${latestAct.avgPacePerKm}` : null,
      ]
        .filter(Boolean)
        .join(", ");
      prompts.push({
        label: `Debrief last ${kind}`,
        sub: `${formatShortDate(latestAct.date)} · ${latestAct.title}${toNum(latestAct.distanceKm) > 0 ? ` (${formatKm(latestAct.distanceKm, 1)})` : ""}`,
        prompt: `Analyze my ${latestAct.date} ${latestAct.title} (${details}) and tell me what it signals for my build.`,
      });
    } else {
      const phase = snap.verdict?.phase || "current";
      prompts.push({
        label: "Check my training mix",
        sub: snap.verdict?.intensity?.concern ? "It differs from your plan" : `Against your ${phase.toLowerCase()} phase`,
        prompt: `Is my easy and hard training mix right for my ${phase.toLowerCase()} phase and my plan? Only suggest changes if it differs from what the plan intends.`,
      });
    }

    if (aRace) {
      const rm = getRaceMetrics(aRace);
      const predPart = rm.predictedStr ? `Est. ${rm.predictedStr} vs ${aRace.targetTime}` : `Target ${aRace.targetTime}`;
      const tuneUpNote = tuneUp ? ` with ${tuneUp.name} on ${tuneUp.date}` : "";
      prompts.push({
        label: `${aRace.name} roadmap`,
        sub: `${rm.days}d out · ${predPart}`,
        prompt: `I'm ${rm.days} days out from ${aRace.name} (target ${aRace.targetTime}, current estimate ${rm.predictedStr || "pending"})${tuneUpNote}. What should my weekly run/bike volume and key workout priorities look like over the next 4 weeks?`,
      });
    } else {
      prompts.push({
        label: "Plan my week",
        sub: "Fits your sports around recovery",
        prompt: "Build me a balanced 7-day run + bike plan that respects my recovery and builds aerobic fitness safely.",
      });
    }

    // Tracking only: nothing that asks for a plan
    const tracking = state.snapshot?.verdict?.profile?.mode === "track";
    return prompts.filter((p) => !tracking || !/plan|workout|roadmap/i.test(p.label));
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function extractPlanProposal(rawText) {
    const text = String(rawText || "");
    const fenceRe = /```plan-update\s*([\s\S]*?)```/i;
    const match = text.match(fenceRe);
    if (match) {
      const cleanProse = text.replace(fenceRe, "").trim();
      try {
        const parsed = JSON.parse(match[1].trim());
        if (parsed && Array.isArray(parsed.workouts) && parsed.workouts.length > 0) {
          return { prose: cleanProse, proposal: parsed };
        }
      } catch {
        // Ignore malformed JSON blocks
      }
      return { prose: cleanProse, proposal: null };
    }
    // While streaming, hide any in-progress ```plan-update fence
    const partialIdx = text.search(/```plan-update/i);
    if (partialIdx !== -1) {
      return { prose: text.slice(0, partialIdx).trim(), proposal: null };
    }
    return { prose: text, proposal: null };
  }

  function buildPlanProposalCardHtml(proposal, proposalKey) {
    if (!proposal || !Array.isArray(proposal.workouts) || proposal.workouts.length === 0) return "";
    const status = state.appliedProposals[proposalKey];
    const isApplied = status === true || status === "auto";
    const canUndo = isApplied && Boolean(state.proposalUndos[proposalKey]);
    const removedHtml = (Array.isArray(proposal.removeDates) ? proposal.removeDates : [])
      .filter(Boolean)
      .map(
        (d) => `
          <div class="plan-proposal-row plan-proposal-remove">
            <span class="plan-proposal-date tabular">${escapeHtml(d)}</span>
            <span class="tag">removed</span>
            <span>Cleared / rescheduled</span>
          </div>
        `
      )
      .join("");
    const rowsHtml = proposal.workouts
      .map((w) => {
        const tone =
          w.sport === "running" ? "tag-success" : w.sport === "cycling" ? "tag-info" : "tag-primary";
        return `
          <div class="plan-proposal-row">
            <span class="plan-proposal-date tabular">${escapeHtml(w.date || "")}</span>
            <span class="tag ${tone}">${escapeHtml(w.sport || "run")}</span>
            <strong>${escapeHtml(w.title || "")}</strong>
            ${w.target ? `<span class="plan-proposal-target">· ${escapeHtml(w.target)}</span>` : ""}
          </div>
        `;
      })
      .join("");

    const actionsHtml = isApplied
      ? `<div class="plan-proposal-actions">
          <span class="tag tag-success">${status === "auto" ? "Applied automatically ✓" : "Applied ✓"}</span>
          ${
            canUndo
              ? `<button class="btn btn-ghost btn-sm" type="button" data-undo-proposal="${escapeHtml(proposalKey)}">Undo</button>`
              : ""
          }
        </div>`
      : `<button class="btn btn-primary btn-sm" type="button" data-apply-proposal="${escapeHtml(proposalKey)}">Apply to Plan</button>`;

    return `
      <div class="plan-proposal-card">
        <div class="plan-proposal-head">
          <span class="plan-proposal-title">${isApplied ? "Plan Updated" : "Suggested Plan Update"} (${proposal.workouts.length} session${
            proposal.workouts.length === 1 ? "" : "s"
          })</span>
          ${actionsHtml}
        </div>
        <div class="plan-proposal-list">${removedHtml}${rowsHtml}</div>
      </div>
    `;
  }

  function formatInlineMarkdown(escapedStr) {
    const codeSpans = [];
    let str = String(escapedStr || "").replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeSpans.length;
      codeSpans.push(`<code>${code}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });
    str = str
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[\s([{\u2014\u2013-])\*(?!\s)([^*]+?)(?<!\s)\*(?=$|[\s.,;:!?)\]}&\u2014\u2013-])/g, "$1<em>$2</em>");
    return str.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSpans[Number(i)] || "");
  }

  function parseTableCells(line) {
    return line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
  }

  function isTableSeparator(line) {
    if (!line.includes("|")) return false;
    const cells = parseTableCells(line);
    return cells.length >= 2 && cells.every((c) => /^:?-{3,}:?$/.test(c));
  }

  function formatCoachMarkdown(text) {
    const lines = escapeHtml(String(text || "").trim()).split(/\r?\n/);
    const out = [];
    let listTag = null;

    const closeList = () => {
      if (listTag) {
        out.push(`</${listTag}>`);
        listTag = null;
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      if (!line) {
        closeList();
        continue;
      }

      // Markdown table: header row + separator row + body rows
      if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1].trim())) {
        closeList();
        const headers = parseTableCells(line);
        i += 1;
        const bodyRows = [];
        while (i + 1 < lines.length) {
          const next = lines[i + 1].trim();
          if (!next || !next.includes("|")) break;
          bodyRows.push(parseTableCells(next));
          i += 1;
        }
        const ths = headers.map((h) => `<th>${formatInlineMarkdown(h)}</th>`).join("");
        const trs = bodyRows
          .map(
            (row) =>
              `<tr>${headers
                .map((_, colIdx) => `<td>${formatInlineMarkdown(row[colIdx] || "")}</td>`)
                .join("")}</tr>`
          )
          .join("");
        out.push(
          `<div class="chat-table-wrap"><table class="chat-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`
        );
        continue;
      }

      const ulMatch = line.match(/^[-*•]\s+(.*)$/);
      if (ulMatch) {
        if (listTag !== "ul") {
          closeList();
          out.push("<ul>");
          listTag = "ul";
        }
        out.push(`<li>${formatInlineMarkdown(ulMatch[1])}</li>`);
        continue;
      }

      const olMatch = line.match(/^\d+\.\s+(.*)$/);
      if (olMatch) {
        if (listTag !== "ol") {
          closeList();
          out.push("<ol>");
          listTag = "ol";
        }
        out.push(`<li>${formatInlineMarkdown(olMatch[1])}</li>`);
        continue;
      }

      closeList();

      if (/^---+$/.test(line)) {
        out.push(`<hr class="chat-hr" />`);
        continue;
      }

      const headingMatch = line.match(/^#{1,4}\s+(.*)$/);
      if (headingMatch) {
        out.push(`<h4 class="chat-heading">${formatInlineMarkdown(headingMatch[1])}</h4>`);
      } else {
        out.push(`<p>${formatInlineMarkdown(line)}</p>`);
      }
    }

    closeList();
    return out.join("");
  }

  function parseIsoDateUtc(dateStr) {
    const [y, m, d] = String(dateStr || "").split("-").map(Number);
    if (!y || !m || !d) return null;
    return Date.UTC(y, m - 1, d);
  }

  function daysBetween(fromIso, toIso) {
    const a = parseIsoDateUtc(fromIso);
    const b = parseIsoDateUtc(toIso);
    if (a == null || b == null) return 0;
    return Math.ceil((b - a) / 86400000);
  }

  function daysUntil(dateStr) {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate()
    ).padStart(2, "0")}`;
    return daysBetween(todayIso, dateStr);
  }

  function formatFriendlyDate(dateStr) {
    const ms = parseIsoDateUtc(dateStr);
    if (ms == null) return String(dateStr || "—");
    return new Date(ms).toLocaleDateString("en-US", {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }

  function formatDurationCompact(totalSeconds) {
    const mins = Math.round((Number(totalSeconds) || 0) / 60);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
  }

  function computeAvgSpeedKmh(distanceKm, durationSeconds) {
    if (!distanceKm || !durationSeconds || durationSeconds <= 0) return null;
    return `${(distanceKm / (durationSeconds / 3600)).toFixed(1)} km/h`;
  }

  function humanizeGarminStatus(status) {
    const raw = String(status || "Unknown");
    if (raw === "INSUFFICIENT_DATA") return "Not enough data";
    if (raw === "OPTIMAL") return "In range";
    const clean = raw.replace(/_\d+$/, "").replaceAll("_", " ").toLowerCase();
    return clean.replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function getTrainingPhase(daysRemaining) {
    const weeks = daysRemaining / 7;
    if (weeks > 12) return { name: "Base Building", progressPct: 22 };
    if (weeks > 4.5) return { name: "Aerobic & Threshold Build", progressPct: 50 };
    if (weeks > 2) return { name: "Race-Specific Peak", progressPct: 78 };
    if (weeks >= 0) return { name: "Race Taper", progressPct: 94 };
    return { name: "Completed", progressPct: 100 };
  }

  function buildBlockPhases(raceDate, todayIso) {
    if (!raceDate) return [];
    const back = (days) => addDaysIsoClient(raceDate, -days);
    const earliest = back(168);
    const blocks = [
      { name: "Base Building", start: todayIso < earliest ? todayIso : earliest, end: back(85) },
      { name: "Aerobic & Threshold Build", start: back(84), end: back(32) },
      { name: "Race-Specific Peak", start: back(31), end: back(15) },
      { name: "Race Taper", start: back(14), end: raceDate },
    ];
    return blocks.map((p, i) => {
      // The base block is shown from now, not from a date long past
      const from = i === 0 && todayIso > p.start && todayIso <= p.end ? todayIso : p.start;
      return {
        ...p,
        range: i === 0 ? `Until ${formatShortDate(p.end)}` : `${formatShortDate(p.start)} – ${formatShortDate(p.end)}`,
        jumpYear: Number(from.slice(0, 4)),
        jumpMonth: Number(from.slice(5, 7)) - 1,
      };
    });
  }

  // The race the plan is built towards: the next A race, otherwise the next race
  function getTargetRace(todayIso) {
    const upcoming = (state.snapshot?.athlete?.goals || [])
      .filter((g) => g?.date && g.date >= todayIso)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return upcoming.find((g) => g.type === "a-race") || upcoming[0] || null;
  }

  function getSportIconSvg(sport, size = 18) {
    if (sport === "running") {
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="15" cy="4" r="2"></circle><path d="M10 17l-2 4"></path><path d="M14 14l2 7"></path><path d="M9 11l3-3 4 2 2-3"></path><path d="M12 8l-2 6 4 2"></path></svg>`;
    }
    if (sport === "cycling") {
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17.5" r="3.5"></circle><circle cx="18.5" cy="17.5" r="3.5"></circle><path d="M15 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2z"></path><path d="M12 17.5V14l-3-3 4-3 2 3h3"></path></svg>`;
    }
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>`;
  }

  function parseClockToSeconds(clockStr) {
    const match = String(clockStr || "").match(/(\d+):(\d{2})(?::(\d{2}))?/);
    if (!match) return null;
    if (match[3] != null) {
      return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    }
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function formatSecToPace(secPerKm) {
    const s = Math.max(0, Math.round(secPerKm));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}/km`;
  }

  function formatSecDiff(diffSec) {
    const abs = Math.abs(Math.round(diffSec));
    const m = Math.floor(abs / 60);
    const s = abs % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function getSleepVerdict(sleepHours, sleepQuality) {
    if (sleepHours == null || sleepHours === "") {
      return {
        label: sleepQuality ? humanizeGarminStatus(sleepQuality) : "No data",
        tone: "info",
        phrase: "sleep data pending",
      };
    }
    const h = Number(sleepHours);
    if (!Number.isFinite(h) || h <= 0) {
      return {
        label: sleepQuality ? humanizeGarminStatus(sleepQuality) : "No data",
        tone: "info",
        phrase: "sleep data pending",
      };
    }
    if (h >= 7.5) {
      return { label: "Good", tone: "success", phrase: `sleep was solid at ${h} hrs` };
    }
    if (h >= 6.5) {
      return { label: "Fair", tone: "info", phrase: `sleep was adequate at ${h} hrs` };
    }
    return { label: "Light", tone: "warning", phrase: `sleep was light at ${h} hrs` };
  }

  function seriesTrend(days, key, maxPoints = 30) {
    const pts = (days || [])
      .filter((d) => d[key] != null && Number.isFinite(Number(d[key])))
      .slice(-maxPoints)
      .map((d) => ({ date: d.date, value: Number(d[key]) }));
    if (pts.length === 0) return { pts, values: [], delta: null, since: null };
    const first = pts[0];
    const last = pts[pts.length - 1];
    return {
      pts,
      values: pts.map((p) => p.value),
      delta: pts.length >= 2 ? Number((last.value - first.value).toFixed(2)) : null,
      since: first.date,
    };
  }

  function formatShortDate(dateStr) {
    const ms = parseIsoDateUtc(dateStr);
    if (ms == null) return String(dateStr || "");
    return new Date(ms).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
  }

  function formatClock(totalSec) {
    const s = Math.max(0, Math.round(Number(totalSec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0
      ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
      : `${m}:${String(sec).padStart(2, "0")}`;
  }

  function formatSigned(value, digits = 0) {
    if (value == null || !Number.isFinite(Number(value))) return "\u2014";
    const n = Number(value);
    if (n === 0) return "0";
    return `${n > 0 ? "+" : "\u2212"}${Math.abs(n).toFixed(digits)}`;
  }

  function mondayOf(dateStr) {
    const ms = parseIsoDateUtc(dateStr);
    if (ms == null) return null;
    const dow = new Date(ms).getUTCDay();
    return ms - ((dow + 6) % 7) * 86400000;
  }

  function isoFromMs(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function buildSparklineSvg(values, color = "var(--volt-accent)", minPoints = 3) {
    const nums = (values || []).filter((v) => v != null && Number.isFinite(Number(v))).map(Number);
    if (nums.length < minPoints) return "";
    const W = 96;
    const H = 28;
    const pad = 3;
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const span = max - min;
    const pts = nums.map((v, i) => ({
      x: pad + (i / (nums.length - 1)) * (W - 2 * pad),
      y: span === 0 ? H / 2 : H - pad - ((v - min) / span) * (H - 2 * pad),
    }));
    const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const last = pts[pts.length - 1];
    return `<svg class="sparkline-svg" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${poly}"></polyline><circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="2.8" fill="${color}"></circle></svg>`;
  }

  function computeWindowSummary(activities, asOfDate, days, offsetDays = 0) {
    const refMs = (parseIsoDateUtc(asOfDate) ?? Date.now()) - offsetDays * 86400000;
    const cutoff = refMs - (days - 1) * 86400000;
    const matched = (activities || []).filter((a) => {
      const ms = parseIsoDateUtc(a.date);
      return ms != null && ms >= cutoff && ms <= refMs;
    });
    const runs = matched.filter((a) => a.sport === "running");
    const rides = matched.filter((a) => a.sport === "cycling");
    const sumKm = (list) => list.reduce((s, a) => s + Number(a.distanceKm || 0), 0);
    const sec = matched.reduce((sum, a) => sum + Number(a.durationSeconds || 0), 0);
    const load = matched.reduce((sum, a) => sum + Number(a.trainingLoad || 0), 0);
    return {
      count: matched.length,
      km: sumKm(matched),
      runKm: sumKm(runs),
      bikeKm: sumKm(rides),
      runCount: runs.length,
      bikeCount: rides.length,
      sec,
      load,
    };
  }

  // Server totals cover every synced activity. The snapshot itself only holds the latest 30.
  function getWindowSummary(days) {
    const t = state.snapshot.activityTotals?.[`days${days}`];
    if (!t) return computeWindowSummary(state.snapshot.activities, state.snapshot.asOfDate, days);
    return { ...t, sec: t.totalSec, load: t.totalLoad };
  }

  function saveSnapshotToLocal() {
    try {
      localStorage.setItem(STORAGE_KEYS.snapshotOverride, JSON.stringify(state.snapshot));
    } catch {
      // Ignore quota errors
    }
  }

  function saveChatToLocal() {
    try {
      localStorage.setItem(STORAGE_KEYS.chatHistory, JSON.stringify(state.chatMessages));
    } catch {
      // Ignore quota errors
    }
  }

  async function loadServerChats() {
    try {
      const res = await fetch("/api/chats");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.threads)) {
        state.threads = data.threads;
        if (state.activeThreadId) {
          const found = state.threads.find((t) => t.id === state.activeThreadId);
          state.chatMessages = found ? [...(found.messages || [])] : [];
        } else {
          state.chatMessages = [];
        }
        return;
      }
    } catch {
      // Fallback to local cache if server is offline
    }
    loadSavedChat();
  }

  function loadSavedChat() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.chatHistory);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const hasUserMsg = parsed.some((m) => m && m.role === "user");
          state.chatMessages = hasUserMsg ? parsed : [];
          return;
        }
      }
    } catch {
      // Ignore parse errors
    }
    state.chatMessages = [];
  }

  async function clearAccountCaches() {
    try {
      localStorage.removeItem(STORAGE_KEYS.snapshotOverride);
      localStorage.removeItem(STORAGE_KEYS.chatHistory);
    } catch {
      // Ignore storage errors
    }
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.includes("-api-")).map((k) => caches.delete(k)));
      }
    } catch {
      // Ignore cache API errors
    }
  }

  function snapshotVersion(snap) {
    return Math.max(Date.parse(snap?.updatedAt) || 0, Date.parse(snap?.syncedAt) || 0);
  }

  async function loadInitialSnapshot(forceServer = false) {
    const res = await fetch("/api/snapshot");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const serverAccountKey = (res.headers.get("X-Account-Key") || "").trim();
    let accountChanged = false;
    if (serverAccountKey) {
      try {
        const prevKey = localStorage.getItem(STORAGE_KEYS.accountKey);
        if (prevKey && prevKey !== serverAccountKey) {
          accountChanged = true;
          await clearAccountCaches();
        }
        localStorage.setItem(STORAGE_KEYS.accountKey, serverAccountKey);
      } catch {
        // Ignore storage errors
      }
    }
    const serverSnapshot = await res.json();

    if (!forceServer && !accountChanged) {
      try {
        const saved = localStorage.getItem(STORAGE_KEYS.snapshotOverride);
        if (saved) {
          const localSnapshot = JSON.parse(saved);
          // Prefer the server whenever a sync or an edit from another device is newer
          if (localSnapshot?.trainingStatus && snapshotVersion(localSnapshot) >= snapshotVersion(serverSnapshot)) {
            // Today's message and totals change with the date, so always take the server's
            const { verdict, activityTotals } = serverSnapshot;
            state.snapshot = { ...localSnapshot, verdict, activityTotals };
            return;
          }
        }
      } catch {
        // Fall back to fresh server snapshot
      }
    }

    state.snapshot = serverSnapshot;
    saveSnapshotToLocal();
  }

  async function loadHistory() {
    try {
      const res = await fetch("/api/history");
      const data = await res.json();
      if (data.ok && Array.isArray(data.days)) {
        state.historyDays = data.days;
      }
    } catch {
      // Optional history
    }
  }

  async function loadHealth() {
    try {
      const res = await fetch("/api/health");
      const data = await res.json();
      state.health = {
        geminiConfigured: Boolean(data.geminiConfigured),
        garminConfigured: Boolean(data.garminConfigured),
        chatModel: data.chatModel || "gemini-3.8-flash",
        routineModel: data.routineModel || "",
        insightModel: data.insightModel || "",
        usage: data.usage || null,
      };
    } catch {
      state.health = {
        geminiConfigured: false,
        garminConfigured: false,
        chatModel: "offline",
        routineModel: "",
        insightModel: "",
        usage: null,
      };
    }
    renderHealthIndicators();
  }

  // Status toast & connection indicators
  function clearBannerTimer() {
    if (bannerHideTimer) {
      clearTimeout(bannerHideTimer);
      bannerHideTimer = null;
    }
  }

  function scheduleBannerAutoHide(ms) {
    clearBannerTimer();
    if (!ms || ms <= 0) return;
    bannerActiveDuration = ms;
    bannerHideTimer = setTimeout(() => {
      bannerHideTimer = null;
      if (!bannerTimerPaused) hideBanner();
    }, ms);
  }

  function showBanner(text, tone = "info", { persist = false, durationMs } = {}) {
    const banner = document.getElementById("status-banner");
    const label = document.getElementById("status-banner-text");
    if (!banner || !label) return;
    clearBannerTimer();
    label.textContent = text;
    banner.className = `status-banner ${tone} is-open`;
    banner.setAttribute("aria-hidden", "false");
    if (!persist) {
      const ms = durationMs ?? (tone === "error" || tone === "warn" ? 6000 : 3800);
      scheduleBannerAutoHide(ms);
    } else {
      bannerActiveDuration = 0;
    }
  }

  function hideBanner() {
    clearBannerTimer();
    bannerActiveDuration = 0;
    const banner = document.getElementById("status-banner");
    if (banner) {
      banner.classList.remove("is-open");
      banner.setAttribute("aria-hidden", "true");
    }
  }

  // What the header says about the data: when it arrived, or what is missing.
  function syncStatusText() {
    const snap = state.snapshot;
    const synced = new Date(snap?.syncedAt || "");
    if (Number.isNaN(synced.getTime())) return { text: "Not synced", ok: false };
    const verdict = snap.verdict || {};
    const todayIso = verdict.todayIso;
    const local = `${synced.getFullYear()}-${String(synced.getMonth() + 1).padStart(2, "0")}-${String(synced.getDate()).padStart(2, "0")}`;
    if (todayIso && local !== todayIso) return { text: `Synced ${formatShortDate(local)}`, ok: false };
    if (snap.dataStatus?.activities?.status === "failed") return { text: "Activities not synced", ok: false };
    const rec = snap.recovery || {};
    if (rec.sleepHours == null && verdict.recoveryState !== "complete") return { text: "Sleep missing", ok: false };
    if (rec.hrvMs == null && verdict.recoveryState !== "complete") return { text: "HRV missing", ok: false };
    return { text: `Synced ${synced.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`, ok: true };
  }

  let syncPulse = [];

  function pulseSyncBadge(button, dot, syncing) {
    if (syncing === syncPulse.length > 0) return;
    syncPulse.forEach((a) => a.cancel());
    syncPulse = [];
    if (!button.animate || prefersReducedMotion()) return;
    if (!syncing) {
      dot.animate([{ scale: 1.8 }, { scale: 1 }], { duration: 260, easing: EASE_OUT });
      return;
    }
    syncPulse = [
      button.animate([{ opacity: 1 }, { opacity: 0.6 }, { opacity: 1 }], { duration: 1100, iterations: Infinity, easing: "ease-in-out" }),
      dot.animate([{ rotate: "0deg" }, { rotate: "360deg" }], { duration: 800, iterations: Infinity }),
    ];
  }

  function renderHealthIndicators() {
    const dot = document.getElementById("garmin-dot");
    const label = document.getElementById("garmin-label");
    const garminSub = document.getElementById("settings-garmin-sub");
    const geminiSub = document.getElementById("settings-gemini-sub");

    const status = syncStatusText();
    if (!navigator.onLine) {
      dot.className = "status-dot";
      label.textContent = "Offline";
    } else if (state.isSyncing) {
      dot.className = "status-dot syncing";
      label.textContent = "Syncing…";
    } else {
      dot.className = `status-dot ${status.ok ? "connected" : "stale"}`;
      label.textContent = status.text;
    }
    const button = document.getElementById("btn-garmin-status");
    button.setAttribute("aria-label", `${label.textContent}. Sync Garmin now`);
    pulseSyncBadge(button, dot, state.isSyncing && navigator.onLine);

    garminSub.textContent = state.health.garminConfigured
      ? "Connected to Garmin"
      : "Garmin sync not configured on server";

    const usageBlock = document.getElementById("settings-usage-block");
    if (!state.health.geminiConfigured) {
      geminiSub.textContent = "Coach not configured on server";
      geminiSub.classList.remove("hidden");
      if (usageBlock) usageBlock.classList.add("hidden");
      return;
    }

    geminiSub.textContent = "";
    geminiSub.classList.add("hidden");
    const u = state.health.usage;
    if (!usageBlock || !u) {
      if (usageBlock) usageBlock.classList.add("hidden");
      return;
    }

    usageBlock.classList.remove("hidden");
    const metaEl = document.getElementById("settings-usage-meta");
    const amtEl = document.getElementById("settings-usage-amount");
    const trackEl = document.getElementById("settings-usage-track");
    const fillEl = document.getElementById("settings-usage-fill");
    const noteEl = document.getElementById("settings-usage-note");

    const calls = Number(u.calls || 0);
    const totalUsd = Number(u.totalUsd || 0);
    const totalCad = Number(u.totalCad || 0);
    const budgetUsd = Number(u.budgetUsd || 0);
    const pct = budgetUsd > 0 ? Math.min(100, Math.max(0, Math.round((totalUsd / budgetUsd) * 100))) : 0;

    if (metaEl) metaEl.textContent = `${u.month} · ${calls} call${calls === 1 ? "" : "s"}`;
    if (amtEl) {
      amtEl.textContent =
        budgetUsd > 0
          ? `$${totalUsd.toFixed(2)} / $${budgetUsd.toFixed(2)} USD ($${totalCad.toFixed(2)} CAD)`
          : `$${totalUsd.toFixed(2)} USD ($${totalCad.toFixed(2)} CAD)`;
    }
    if (trackEl && fillEl) {
      trackEl.classList.toggle("hidden", budgetUsd <= 0);
      trackEl.setAttribute("aria-valuenow", String(pct));
      fillEl.style.width = `${totalUsd > 0 ? Math.max(2, pct) : 0}%`;
      fillEl.classList.remove("warn", "cap");
      if (u.budgetMode === "budget_cap") fillEl.classList.add("cap");
      else if (u.budgetMode === "budget_fallback") fillEl.classList.add("warn");
    }
    if (noteEl) {
      const budgetNote =
        u.budgetMode === "budget_cap"
          ? "Monthly cap reached: sync auto-adjust paused, chat on Flash-Lite."
          : u.budgetMode === "budget_fallback"
            ? "Approaching budget: routing chat and sync to Flash-Lite."
            : "";
      noteEl.textContent = budgetNote;
      noteEl.classList.toggle("hidden", !budgetNote);
    }
  }

  function buildMetricCell({ label, value, unit = "", valueClass = "", chip = "", chipTone = "", spark = "", meta = "", barPct = null, barColor = "" }) {
    const pct = barPct != null && Number.isFinite(Number(barPct)) ? Math.max(4, Math.min(100, Math.round(Number(barPct)))) : null;
    return `
      <div class="metric-cell">
        <div class="metric-header-row">
          <span class="metric-label">${escapeHtml(label)}</span>
          ${chip ? `<span class="metric-delta tabular ${chipTone}">${escapeHtml(chip)}</span>` : ""}
        </div>
        <div class="metric-value-row">
          <span class="metric-value tabular ${valueClass}">${value}${unit ? `<span class="metric-unit">${escapeHtml(unit)}</span>` : ""}</span>
          ${spark}
        </div>
        <span class="metric-meta tabular">${meta}</span>
        ${pct != null ? `<div class="metric-micro-bar" aria-hidden="true"><span style="width:${pct}%;background:${barColor || "var(--volt-accent)"};"></span></div>` : ""}
      </div>
    `;
  }

  // Races
  // Riders are told a speed where runners are told a pace
  function formatGoalRate(secPerKm, sport) {
    if (sport !== "cycling") return formatSecToPace(secPerKm);
    return secPerKm > 0 ? `${(3600 / secPerKm).toFixed(1)} km/h` : "";
  }

  function getRacePredictionKey(g) {
    if (g.sport === "cycling") return null;
    const km = Number(g.distanceKm) || 0;
    return Object.keys(STANDARD_KM).find((k) => Math.abs(STANDARD_KM[k] - km) / STANDARD_KM[k] <= 0.005) || null;
  }

  // Only estimates made with the same method can be compared. Older rows do not say which they used.
  function getPredictionHistory(predKey) {
    const rows = (state.historyDays || []).filter((d) => d.racePredictionsMethod && d.racePredictions?.[predKey]);
    const method = rows.length ? rows[rows.length - 1].racePredictionsMethod : null;
    return rows
      .filter((d) => d.racePredictionsMethod === method)
      .map((d) => ({
        date: d.date,
        str: d.racePredictions[predKey],
        sec: parseClockToSeconds(d.racePredictions[predKey]),
      }))
      .filter((p) => p.sec != null);
  }

  const STANDARD_KM = { "5k": 5, "10k": 10, halfMarathon: 21.0975, marathon: 42.195 };

  function getRaceMetrics(g) {
    const preds = state.snapshot.fitness?.racePredictions || {};
    const predKey = getRacePredictionKey(g);
    const estimate = state.snapshot.fitness?.goalPredictions?.[g.id] || null;
    const ride = g.sport === "cycling";
    const predictedStr = ride ? null : estimate ? estimate.time : preds[predKey] || null;
    const predSec = parseClockToSeconds(predictedStr);
    const targetSec = parseClockToSeconds(g.targetTime);
    const distKm = Number(g.distanceKm) || 0;
    const days = daysUntil(g.date);
    const m = {
      sport: g.sport || "running",
      predKey,
      estimate,
      predictedStr,
      predSec,
      targetSec,
      distKm,
      days,
      weeks: (days / 7).toFixed(1),
      phase: getTrainingPhase(days),
      isPriority: g.type === "a-race",
    };
    if (ride && targetSec != null && distKm > 0) m.targetPace = targetSec / distKm;
    if (predSec != null && targetSec != null && distKm > 0) {
      m.diffSec = predSec - targetSec;
      m.predPace = predSec / distKm;
      m.targetPace = targetSec / distKm;
      m.paceDiff = Math.round(m.predPace - m.targetPace);
    }
    return m;
  }

  function buildGoalGapHtml(m) {
    if (m.diffSec == null) return "";
    const behind = m.diffSec > 0;
    const pace = (sec) => formatSecToPace(sec).replace("/km", "");
    return `
      <div class="gap-viz">
        <div class="gap-head tabular"><strong>${escapeHtml(formatSecDiff(m.diffSec))} ${behind ? "to find" : "ahead of target"}</strong><span>Pace per km</span></div>
        <div class="sv-figures">
          <span class="sv-figure"><span class="sv-num">${escapeHtml(pace(m.targetPace))}</span><span>Goal (${escapeHtml(formatClock(m.targetSec))})</span></span>
          <span class="sv-figure"><span class="sv-num${behind ? " is-behind" : ""}">${escapeHtml(pace(m.predPace))}</span><span>Estimated (${escapeHtml(formatClock(m.predSec))})</span></span>
        </div>
      </div>
    `;
  }

  // Says what the estimate is based on, and how much low running volume slows it.
  function describeEstimate(m) {
    const e = m.estimate;
    if (!e) return "";
    if (e.sufficiency === "no_vo2max") return "No estimate yet. Garmin has not sent a running VO2 max.";
    if (e.sufficiency === "distance_out_of_range") return "Estimates cover races from 3 to 43 km.";
    const base = `Estimated by this app from VO2 max ${e.inputs.vo2Max} and ${e.inputs.weeklyRunKm} km of running a week.`;
    return e.volumeAdjustmentPct > 0
      ? `${base} It includes ${Math.round(e.volumeAdjustmentPct)}% extra time because weekly distance is low for this race.`
      : base;
  }

  function buildPredictionTrendHtml(m) {
    if (m.sport === "cycling") return `<p class="pred-trend muted">Estimates are for running races only.</p>`;
    if (!m.predKey) return `<p class="pred-trend muted">Trends are kept for 5K, 10K, half marathon and marathon.</p>`;
    const pts = getPredictionHistory(m.predKey);
    if (pts.length < 2) {
      return `<p class="pred-trend muted">Trend appears after 2 days of synced history.</p>`;
    }
    const last = pts[pts.length - 1];
    let prev = null;
    for (let i = pts.length - 2; i >= 0; i--) {
      if (pts[i].sec !== last.sec) {
        prev = pts[i];
        break;
      }
    }
    const spark = buildSparklineSvg(pts.map((p) => p.sec), "var(--volt-accent)");
    if (!prev) {
      return `<div class="pred-trend"><span>Unchanged since ${escapeHtml(formatShortDate(pts[0].date))} (${escapeHtml(last.str)})</span>${spark}</div>`;
    }
    const delta = last.sec - prev.sec;
    return `<div class="pred-trend"><span>Previous ${escapeHtml(prev.str)} (${escapeHtml(formatShortDate(prev.date))}) \u2192 now ${escapeHtml(last.str)} <strong class="${delta < 0 ? "tone-success" : "tone-warning"}">${delta < 0 ? "\u25bc" : "\u25b2"} ${escapeHtml(formatSecDiff(delta))}</strong></span>${spark}</div>`;
  }

  // Target, estimate and difference, each as a finish time and a pace.
  function buildGoalCompareHtml(m) {
    const pace = (sec) => (sec != null && m.distKm > 0 ? formatGoalRate(sec / m.distKm, m.sport) : "");
    const cell = (label, time, sub, tone = "") =>
      `<div><dt>${label}</dt><dd><span class="sv-num${tone}">${escapeHtml(time)}</span><span>${escapeHtml(sub)}</span></dd></div>`;
    const behind = m.diffSec > 0;
    const paceGap = m.paceDiff != null ? `${formatSecDiff(m.paceDiff)}/km` : "";
    return `<dl class="race-compare tabular">
      ${cell("Target", m.targetSec != null ? formatClock(m.targetSec) : "—", pace(m.targetSec))}
      ${cell("Estimate", m.predSec != null ? formatClock(m.predSec) : "—", pace(m.predSec))}
      ${
        m.diffSec == null
          ? cell("Difference", "—", "Needs a target and an estimate")
          : cell("Difference", formatSecDiff(m.diffSec), `${paceGap} ${behind ? "to find" : "ahead"}`, behind ? " is-behind" : "")
      }
    </dl>`;
  }

  // What holds the estimate back, in one line.
  function describeLimit(m) {
    const e = m.estimate;
    if (!e || e.sufficiency === "no_vo2max" || e.sufficiency === "distance_out_of_range") return describeEstimate(m);
    const km = e.inputs.weeklyRunKm;
    return e.volumeAdjustmentPct > 0
      ? `Estimate only. Running ${km} km a week adds ${Math.round(e.volumeAdjustmentPct)}% to the time.`
      : `Estimate only, from VO2 max ${e.inputs.vo2Max} and ${km} km of running a week.`;
  }

  function buildRaceCardsHtml() {
    const goals = [...(state.snapshot.athlete?.goals || [])].sort(
      (a, b) => (b.type === "a-race") - (a.type === "a-race") || String(a.date).localeCompare(String(b.date))
    );
    const upcoming = goals.filter((g) => daysUntil(g.date) >= 0);
    const past = goals.filter((g) => daysUntil(g.date) < 0).sort((a, b) => String(b.date).localeCompare(String(a.date)));

    const cards = upcoming
      .map((g) => {
        const m = getRaceMetrics(g);
        return `
          <article class="panel race-panel interactive ${m.isPriority ? "priority" : ""}" data-race-id="${escapeHtml(g.id)}">
            <div class="race-top">
              <div>
                <div class="race-tags">
                  <span class="tag ${m.isPriority ? "tag-primary" : ""}">${m.isPriority ? "Priority race" : "Tune-up race"}</span>
                  <span class="section-sub" style="margin:0;">${escapeHtml(g.distance)}</span>
                </div>
                <h2 class="race-name">${escapeHtml(g.name)}</h2>
                <p class="race-date">${escapeHtml(g.dayOfWeek)}, ${escapeHtml(formatFriendlyDate(g.date))}</p>
              </div>
              <div class="race-countdown-num tabular">
                <div class="big">${m.days === 0 ? "Today" : `${m.days}d`}</div>
                <div class="small">${m.days === 0 ? "Race day" : `${m.weeks} weeks`}</div>
              </div>
            </div>

            ${buildGoalCompareHtml(m)}
            <p class="race-limit">${escapeHtml(describeLimit(m) || (m.sport === "cycling" ? "No finish estimate for rides yet." : ""))}</p>

            <div class="race-card-foot">
              <button class="btn btn-ghost btn-sm" type="button" data-open-race-form="${escapeHtml(g.id)}">Edit</button>
              <button class="btn btn-ghost btn-sm" type="button" data-race-id="${escapeHtml(g.id)}">Open race plan</button>
            </div>
          </article>
        `;
      })
      .join("");

    const pastHtml = past.length
      ? `<section class="past-races" aria-labelledby="past-races-title">
          <h2 class="section-title" id="past-races-title">Past races</h2>
          <ul>${past
            .map(
              (g) => `<li>
                <div><strong>${escapeHtml(g.name)}</strong><span>${escapeHtml(formatFriendlyDate(g.date))} · ${escapeHtml(g.distance)}${g.targetTime ? ` · target ${escapeHtml(g.targetTime)}` : ""}</span></div>
                <button class="btn btn-ghost btn-sm" type="button" data-open-race-form="${escapeHtml(g.id)}">Edit</button>
              </li>`
            )
            .join("")}</ul>
        </section>`
      : "";

    const none = upcoming.length ? "" : `<div class="panel empty-state"><span>No upcoming races.</span><button class="btn btn-primary btn-sm" type="button" data-open-race-form="new">+ Add a race goal</button></div>`;
    return `${cards}${none}${pastHtml}`;
  }

  async function saveGoalsToServer(nextGoals) {
    const res = await fetch("/api/goals", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goals: nextGoals }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || "Could not save race goals.");
    }
    state.snapshot = data.snapshot;
    saveSnapshotToLocal();
    renderAll();
  }

  function addDaysIsoClient(iso, deltaDays) {
    const ms = parseIsoDateUtc(iso);
    if (ms == null) return iso;
    return isoFromMs(ms + deltaDays * 86400000);
  }

  function openRaceGoalSheet(raceId) {
    const goals = state.snapshot?.athlete?.goals || [];
    const existing = raceId && raceId !== "new" ? goals.find((g) => g.id === raceId) : null;
    const titleEl = document.getElementById("activity-modal-title");
    const bodyEl = document.getElementById("activity-modal-body");
    if (!titleEl || !bodyEl) return;

    const presets = [
      { label: "5K", km: 5 },
      { label: "10K", km: 10 },
      { label: "Half", km: 21.1 },
      { label: "Marathon", km: 42.2 },
    ];
    const defaultDate = existing?.date || addDaysIsoClient(state.snapshot?.asOfDate || new Date().toISOString().slice(0, 10), 90);
    const defaultKm = existing?.distanceKm ?? 10;

    titleEl.textContent = existing ? "Edit Race Goal" : "Add Race Goal";
    bodyEl.innerHTML = `
      <form id="race-goal-form" class="race-goal-form" data-editing-race-id="${escapeHtml(existing?.id || "")}">
        <div class="form-field-group">
          <label class="form-field-label" for="rg-name">Race name</label>
          <input id="rg-name" class="field" type="text" maxlength="80" required placeholder="e.g., City 10K" value="${escapeHtml(existing?.name || "")}" />
        </div>
        <div class="race-form-row">
          <div class="form-field-group">
            <label class="form-field-label" for="rg-date">Race date</label>
            <input id="rg-date" class="field" type="date" required value="${escapeHtml(defaultDate)}" />
          </div>
          <div class="form-field-group">
            <label class="form-field-label" for="rg-type">Priority</label>
            <select id="rg-type" class="field">
              <option value="a-race"${!existing || existing.type === "a-race" ? " selected" : ""}>Priority A-Race</option>
              <option value="tune-up"${existing?.type === "tune-up" ? " selected" : ""}>Tune-up race</option>
            </select>
          </div>
        </div>
        <div class="form-field-group">
          <label class="form-field-label" for="rg-sport">Sport</label>
          <select id="rg-sport" class="field">
            <option value="running"${existing?.sport !== "cycling" ? " selected" : ""}>Running</option>
            <option value="cycling"${existing?.sport === "cycling" ? " selected" : ""}>Cycling</option>
          </select>
        </div>
        <div class="form-field-group">
          <label class="form-field-label" for="rg-km">Distance (km)</label>
          <div class="race-preset-row" data-presets="running">
            ${presets
              .map(
                (p) =>
                  `<button class="btn btn-ghost btn-sm race-preset-btn" type="button" data-race-preset-km="${p.km}">${p.label}</button>`
              )
              .join("")}
          </div>
          <div class="race-preset-row" data-presets="cycling">
            ${[40, 100, 160]
              .map((km) => `<button class="btn btn-ghost btn-sm race-preset-btn" type="button" data-race-preset-km="${km}">${km} km</button>`)
              .join("")}
          </div>
          <input id="rg-km" class="field tabular" type="number" min="0.5" max="500" step="0.1" required value="${escapeHtml(defaultKm)}" />
        </div>
        <div class="form-field-group">
          <label class="form-field-label" for="rg-target">Target time (optional, e.g. 49:00 or 1:59:00)</label>
          <input id="rg-target" class="field tabular" type="text" maxlength="20" placeholder="Leave blank for finish-strong goal" value="${escapeHtml(existing?.targetTime || "")}" />
          <span id="rg-pace-preview" class="section-sub tabular" style="margin-top:2px;"></span>
        </div>
        <div class="race-form-actions">
          <button class="btn btn-primary" type="submit" style="min-height:44px;flex:1;">${existing ? "Save changes" : "Add race"}</button>
          ${existing ? `<button class="btn btn-secondary" type="button" style="min-height:44px;color:var(--danger);" data-delete-race-goal="${escapeHtml(existing.id)}">Remove</button>` : ""}
        </div>
      </form>
    `;

    const updatePacePreview = () => {
      const kmVal = Number(document.getElementById("rg-km")?.value);
      const tVal = document.getElementById("rg-target")?.value || "";
      const sec = parseClockToSeconds(tVal);
      const previewEl = document.getElementById("rg-pace-preview");
      if (!previewEl) return;
      const sport = document.getElementById("rg-sport")?.value;
      previewEl.textContent = sec && kmVal > 0 ? `Target ${sport === "cycling" ? "speed" : "pace"}: ${formatGoalRate(sec / kmVal, sport)}` : "";
    };
    const showPresets = () => {
      const sport = document.getElementById("rg-sport")?.value;
      bodyEl.querySelectorAll("[data-presets]").forEach((row) => row.classList.toggle("hidden", row.dataset.presets !== sport));
      updatePacePreview();
    };
    bodyEl.querySelector("#rg-sport")?.addEventListener("change", showPresets);
    showPresets();
    bodyEl.querySelector("#rg-km")?.addEventListener("input", updatePacePreview);
    bodyEl.querySelector("#rg-target")?.addEventListener("input", updatePacePreview);
    updatePacePreview();

    openModal("activity-modal");
  }

  function renderRaces() {
    const goals = state.snapshot.athlete?.goals || [];
    const hasGoals = goals.length > 0;
    const html = hasGoals
      ? buildRaceCardsHtml()
      : `<div class="panel empty-state">
          <span><strong>General Health Mode</strong>: no target race set. Training focuses on sustainable aerobic fitness, recovery, and consistency.</span>
          <button class="btn btn-primary btn-sm" type="button" data-open-race-form="new">+ Add a race goal</button>
        </div>`;
    renderList(document.getElementById("races-full-grid"), html, (el) => (el.matches(".race-panel") ? el.dataset.raceId : null));

    const racesHeroTitle = document.getElementById("races-hero-title");
    const racesHeroSub = document.getElementById("races-hero-sub");
    const racesStack = document.getElementById("races-view-stack");
    const racesCoachBtn = document.getElementById("btn-races-coach");
    if (racesHeroTitle) racesHeroTitle.textContent = hasGoals ? "Races & Predictions" : "Fitness & Goals";
    if (racesHeroSub) {
      racesHeroSub.textContent = hasGoals ? "" : "General health & aerobic fitness. Add a race anytime.";
      racesHeroSub.classList.toggle("hidden", hasGoals);
    }
    if (racesStack) racesStack.classList.toggle("is-general-health", !hasGoals);
    if (racesCoachBtn) racesCoachBtn.textContent = hasGoals ? "Ask Coach about pacing" : "Ask Coach";

    const fit = state.snapshot.fitness || {};
    const rp = fit.racePredictions || {};
    const cell = (label, key, extra = "") => {
      const pts = getPredictionHistory(key);
      const spark = buildSparklineSvg(pts.map((p) => p.sec), "var(--volt-accent)");
      return buildMetricCell({
        label,
        value: escapeHtml(rp[key] || "\u2014"),
        spark,
        meta: escapeHtml(pts.length >= 2 ? `Tracked since ${formatShortDate(pts[0].date)}` : extra),
      });
    };
    document.getElementById("races-predictions-panel").innerHTML = `
      <div class="section-head" style="margin-bottom:16px;">
        <div>
          <h2 class="section-title">Estimated race times</h2>
          <p class="section-sub tabular">${escapeHtml(fit.runningVo2Max != null ? `Estimated by this app from your running VO2 max of ${fit.runningVo2Max}${fit.racePredictionsMeta?.weeklyRunKm != null ? ` and ${fit.racePredictionsMeta.weeklyRunKm} km of running a week` : " and your running volume"}` : "Estimated from running VO2 max and weekly volume")}. These are estimates, not Garmin’s predictions.${["5k", "10k", "halfMarathon", "marathon"].every((k) => getPredictionHistory(k).length < 2) ? " Trends appear after 2 days of synced history." : ""}</p>
        </div>
      </div>
      <div class="metrics-strip" style="border-radius:var(--radius);">
        ${cell("5K", "5k")}
        ${cell("10K", "10k")}
        ${cell("Half marathon", "halfMarathon")}
        ${cell("Marathon", "marathon")}
      </div>
    `;
  }

  function buildPaceSplitsHtml(m) {
    if (m.targetPace == null || !m.distKm) {
      return `<div class="empty-state">Enter a target time like 1:59:00 to see pace splits.</div>`;
    }
    const marks = [];
    for (let km = 5; km < m.distKm - 0.4; km += 5) marks.push(km);
    marks.push(m.distKm);
    const rows = marks
      .map((km) => {
        const label = Number.isInteger(km) ? `${km} km` : `${km.toFixed(1)} km`;
        const goal = formatClock(m.targetPace * km);
        const pred = m.predPace != null ? formatClock(m.predPace * km) : "\u2014";
        return `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(goal)}</td>${m.sport === "cycling" ? "" : `<td>${escapeHtml(pred)}</td>`}</tr>`;
      })
      .join("");
    return `
      <table class="split-table tabular">
        <thead><tr><th>Distance</th><th>At goal ${m.sport === "cycling" ? "speed" : "pace"} (${escapeHtml(formatGoalRate(m.targetPace, m.sport))})</th>${
          m.sport === "cycling" ? "" : `<th>At estimate${m.predPace != null ? ` (${escapeHtml(formatSecToPace(m.predPace))})` : ""}</th>`
        }</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  function buildRaceDetailHtml(g) {
    const snap = state.snapshot;
    const m = getRaceMetrics(g);
    const today = snap.asOfDate;

    const phases = buildBlockPhases(g.date, today)
      .map((p) => {
        const status = today > p.end ? "Done" : today >= p.start ? "Current" : "Upcoming";
        return `<li class="phase-row ${status.toLowerCase()}"><span class="phase-dot"></span><div><strong>${escapeHtml(p.name)}</strong><div class="section-sub">${escapeHtml(p.range)}</div></div><span class="tag ${status === "Current" ? "tag-primary" : ""}">${status}</span></li>`;
      })
      .join("");

    const upcoming = (snap.workouts || [])
      .filter((w) => w.date && w.date >= today && w.date <= g.date && !w.completed)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .slice(0, 6);
    const upcomingHtml = upcoming.length
      ? `<ul class="plain-list">${upcoming
          .map(
            (w) =>
              `<li><span class="tabular muted">${escapeHtml(formatShortDate(w.date))}</span><strong>${escapeHtml(w.title)}</strong><span class="tag">${escapeHtml(w.sport)}</span></li>`
          )
          .join("")}</ul>`
      : `<p class="section-sub">No sessions are planned before this race yet. Ask Coach to build the next block.</p>`;

    const win = getWindowSummary(28);
    const ts = snap.trainingStatus || {};
    const targetPace = m.targetPace != null ? formatGoalRate(m.targetPace, m.sport) : g.targetPacePerKm;

    return `
      <div class="race-detail-head">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;">
          <button class="btn btn-ghost btn-sm" type="button" data-nav="races" data-back>\u2190 All races</button>
          <button class="btn btn-secondary btn-sm" type="button" data-open-race-form="${escapeHtml(g.id)}">Edit race</button>
        </div>
        <div class="race-detail-title">
          <div class="race-tags">
            <span class="tag ${m.isPriority ? "tag-primary" : ""}">${m.isPriority ? "Priority race" : "Tune-up race"}</span>
            <span class="section-sub" style="margin:0;">${escapeHtml(g.distance)}</span>
          </div>
          <h1 class="hero-title">${escapeHtml(g.name)}</h1>
          <p class="section-sub tabular">${escapeHtml(g.dayOfWeek || "")}${g.dayOfWeek ? ", " : ""}${escapeHtml(formatFriendlyDate(g.date))} \u00b7 ${m.days < 0 ? "Completed" : m.days === 0 ? "Race day" : `${m.days} days (${m.weeks} weeks) to go`}</p>
        </div>
      </div>

      <div class="metrics-strip">
        ${buildMetricCell({ label: "Target time", value: escapeHtml(m.targetSec != null ? formatClock(m.targetSec) : g.targetTime || "\u2014"), meta: escapeHtml(targetPace || "") })}
        ${m.sport === "cycling" ? "" : `${buildMetricCell({ label: "Estimated time", value: escapeHtml(m.predictedStr || "\u2014"), meta: m.predictedStr ? "Estimated by this app" : "Not available" })}
        ${buildMetricCell({
          label: "Gap to target",
          value: escapeHtml(m.diffSec != null ? formatSecDiff(m.diffSec) : "\u2014"),
          meta: escapeHtml(m.diffSec == null ? "" : m.diffSec > 0 ? "Still to find" : "Ahead of target"),
        })}
        ${buildMetricCell({ label: "Estimated pace", value: escapeHtml(m.predPace != null ? formatSecToPace(m.predPace).replace("/km", "") : "\u2014"), unit: m.predPace != null ? "/km" : "", meta: m.paceDiff != null ? escapeHtml(`${formatSecDiff(m.paceDiff)}/km ${m.paceDiff > 0 ? "to find" : "ahead"}`) : "" })}`}
      </div>

      <div class="grid-2">
        ${m.sport === "cycling" ? "" : `<div class="panel">
          <h3 class="section-title">Goal gap</h3>
          <p class="section-sub" style="margin-bottom:14px;">Where the estimate sits against your target.</p>
          ${buildGoalGapHtml(m) || `<p class="section-sub">No estimate or target time.</p>`}
          <p class="section-sub" style="margin-top:10px;">${escapeHtml(describeEstimate(m))}</p>
          <h4 class="block-title" style="margin-top:18px;">Estimate history</h4>
          ${buildPredictionTrendHtml(m)}
        </div>`}
        <div class="panel">
          <h3 class="section-title">Where you are now</h3>
          <ul class="plain-list tabular">
            <li><span class="muted">Phase</span><strong>${escapeHtml(m.phase.name)}</strong></li>
            <li><span class="muted">Last 28 days</span><strong>${escapeHtml(formatDurationCompact(win.sec))} \u00b7 ${win.runCount} run${win.runCount === 1 ? "" : "s"} / ${win.bikeCount} ride${win.bikeCount === 1 ? "" : "s"}</strong></li>
            <li><span class="muted">Run distance (28d)</span><strong>${win.runKm.toFixed(1)} km</strong></li>
            <li><span class="muted">Load ratio (calculated)</span><strong>${escapeHtml(ts.acwr ?? "\u2014")}</strong></li>
            <li><span class="muted">VO2 max (run)</span><strong>${escapeHtml(snap.fitness?.runningVo2Max ?? "\u2014")}</strong></li>
          </ul>
        </div>
      </div>

      <div class="panel">
        <h3 class="section-title">${m.sport === "cycling" ? "Time plan" : "Pace plan"}</h3>
        <p class="section-sub" style="margin-bottom:12px;">${m.sport === "cycling" ? "Elapsed times at an even speed for your target." : "Even-pace elapsed times at your target and at the estimate."}</p>
        ${buildPaceSplitsHtml(m)}
      </div>

      <div class="grid-2">
        <div class="panel">
          <h3 class="section-title">Training block</h3>
          <ul class="phase-list">${phases}</ul>
        </div>
        <div class="panel">
          <div class="section-head" style="margin-bottom:10px;">
            <h3 class="section-title">Planned before race day</h3>
            <button class="btn btn-ghost btn-sm" type="button" data-nav="training">Open calendar \u2192</button>
          </div>
          ${upcomingHtml}
        </div>
      </div>
    `;
  }

  function renderRaceDetail() {
    const mount = document.getElementById("race-detail-mount");
    if (!mount) return;
    const goals = state.snapshot.athlete?.goals || [];
    const g = goals.find((x) => x.id === state.activeRaceId);
    mount.innerHTML = g
      ? buildRaceDetailHtml(g)
      : `<div class="empty-state">Pick a race from the Races page to see its plan.</div>`;
  }

  function openRaceDetail(id) {
    state.activeRaceId = id;
    renderRaceDetail();
    switchView("race");
  }

  // Training load history (ATL / CTL / TSB) and sport split
  const LOAD_RANGES = [30, 60, 90, 180];

  async function loadLoadHistory() {
    try {
      const res = await fetch("/api/load-history");
      const data = await res.json();
      if (data.ok) {
        state.loadSeries = Array.isArray(data.series) ? data.series : [];
        state.loadMeta = data.coverage || null;
      }
    } catch {
      // Chart falls back to an empty state
    } finally {
      state.loadLoaded = true;
    }
  }

  // The selected range. Days with less than 28 days of history stay in and are marked.
  function getLoadRows() {
    return (state.loadSeries || []).slice(-state.loadRange);
  }

  const rowLoad = (r) => (r.runLoad || 0) + (r.bikeLoad || 0) + (r.otherLoad || 0);

  function buildLoadKpisHtml(ts) {
    const atl = toNum(ts.atl);
    const ctl = toNum(ts.ctl);
    const tsb = Number.isFinite(atl) && Number.isFinite(ctl) ? ctl - atl : null;
    const all = state.loadSeries || [];
    const then = all[all.length - 1 - state.loadRange];
    const change = (now, before) => {
      if (!Number.isFinite(now) || before == null || then.partial) return "";
      const d = Math.round(now - before);
      const text = d === 0 ? "No change" : `${d > 0 ? "▲ Up" : "▼ Down"} ${Math.abs(d)}`;
      return `<div class="load-kpi-sub">${text}<span class="sr-only"> against ${state.loadRange} days ago</span></div>`;
    };
    const kpi = (label, key, value, delta) => `
      <div class="load-kpi">
        <div class="load-kpi-label">${key ? `<i class="sv-key ${key}" aria-hidden="true"></i>` : ""}${label}</div>
        <div class="load-kpi-val">${escapeHtml(value)}</div>
        ${delta}
      </div>`;
    return `
      <div class="load-kpis tabular">
        ${kpi("Fitness (CTL)", "ctl", ts.ctl ?? "—", then ? change(ctl, then.ctl) : "")}
        ${kpi("Fatigue (ATL)", "atl", ts.atl ?? "—", then ? change(atl, then.atl) : "")}
        ${kpi("Balance (TSB)", "", formatSigned(tsb), then ? change(tsb ?? NaN, then.tsb) : "")}
      </div>
      <p class="load-kpi-caption">Change against ${state.loadRange} days ago</p>
    `;
  }

  function buildLoadExplainHtml() {
    return disclosure(
      "load-explain",
      "What do these mean?",
      `<p class="chart-note"><strong>Fitness (CTL)</strong> is your average weekly load over 28 days: the training your body is used to.</p>
       <p class="chart-note"><strong>Fatigue (ATL)</strong> is your load over the last 7 days.</p>
       <p class="chart-note"><strong>Balance (TSB)</strong> is fitness minus fatigue. Below zero means this week is above what you are used to. Above zero means it is lighter.</p>`
    );
  }

  // Total load in the selected range against the same number of days before it.
  function describePeriodChange(rows) {
    const all = state.loadSeries || [];
    const n = rows.length;
    const total = (list) => Math.round(list.reduce((sum, r) => sum + rowLoad(r), 0));
    const now = total(rows);
    const lead = `Load in these ${n} days: ${now.toLocaleString("en-US")}.`;
    const before = all.slice(-2 * n, -n);
    if (before.length < n) return `${lead} There is no earlier period of the same length to compare.`;
    const then = total(before);
    if (!then) return `${lead} The ${n} days before had no recorded load.`;
    const pct = Math.round(((now - then) / then) * 100);
    const word = pct === 0 ? "The same as" : `${pct > 0 ? "Up" : "Down"} ${Math.abs(pct)}% on`;
    return `${lead} ${word} the ${n} days before (${then.toLocaleString("en-US")}).`;
  }

  function pickAxisLabelIndices(count, maxLabels = 6) {
    const set = new Set();
    if (count <= 0) return set;
    if (count <= maxLabels) {
      for (let i = 0; i < count; i++) set.add(i);
      return set;
    }
    const step = (count - 1) / (maxLabels - 1);
    for (let k = 0; k < maxLabels; k++) set.add(Math.round(k * step));
    return set;
  }

  function buildChartCursorSvg(dotCount, yTop, yBot) {
    const dots = Array.from({ length: dotCount }, (_, i) =>
      `<circle class="chart-active-halo" data-cursor-halo="${i}" cx="0" cy="0" r="10" fill="var(--volt-accent)" opacity="0.22"></circle>` +
      `<circle class="chart-active-dot" data-cursor-dot="${i}" cx="0" cy="0" r="5.5" fill="var(--volt-accent)" stroke="var(--surface)" stroke-width="2.5"></circle>`
    ).join("");
    return `
      <g class="chart-cursor" style="display:none;pointer-events:none;" aria-hidden="true">
        <rect class="chart-active-band" x="0" y="${yTop}" width="0" height="${(yBot - yTop).toFixed(1)}" rx="3" fill="var(--volt-accent)" fill-opacity="0.11"></rect>
        <line class="chart-crosshair" x1="0" y1="${yTop}" x2="0" y2="${yBot}" stroke="var(--text-secondary)" stroke-width="1.4" stroke-dasharray="3 3"></line>
        ${dots}
      </g>
    `;
  }

  // The readout changes at once; the hairline springs there. Nothing drifts after release.
  const chartGlides = new WeakMap();

  function glideCursor(svg, cursor, x) {
    if (!window.Fluid) return;
    const prev = chartGlides.get(svg);
    const from = prev ? prev.x + (prev.spring?.current() ?? 0) : null;
    const velocity = prev?.spring?.currentVelocity() ?? 0;
    prev?.spring?.stop();
    const next = { x, spring: null };
    chartGlides.set(svg, next);
    if (from == null || prefersReducedMotion()) {
      cursor.style.transform = "";
      return;
    }
    // Hold it where it was until the first spring frame, so it never flashes at the new day
    cursor.style.transform = `translateX(${(from - x).toFixed(2)}px)`;
    next.spring = window.Fluid.animateSpring({
      from: from - x,
      to: 0,
      velocity,
      damping: 1,
      response: 0.16,
      onUpdate: (offset) => (cursor.style.transform = offset ? `translateX(${offset.toFixed(2)}px)` : ""),
    });
  }

  function inspectChartIndex(svg, idx, { vibrate = false } = {}) {
    const key = svg.dataset.chartKey;
    const chart = state.charts[key];
    if (!chart || !chart.points.length) return;
    const bestIdx = Math.max(0, Math.min(chart.points.length - 1, idx));
    if (svg.dataset.activeIdx === String(bestIdx)) return;
    svg.dataset.activeIdx = String(bestIdx);
    if (vibrate) haptic(4);

    const pt = chart.points[bestIdx];
    const cursor = svg.querySelector(".chart-cursor");
    if (cursor) {
      cursor.style.display = "";
      const line = cursor.querySelector(".chart-crosshair");
      if (line) {
        line.setAttribute("x1", pt.x.toFixed(1));
        line.setAttribute("x2", pt.x.toFixed(1));
      }
      const band = cursor.querySelector(".chart-active-band");
      if (band) {
        if (pt.bandW > 0) {
          band.setAttribute("x", pt.bandX.toFixed(1));
          band.setAttribute("width", pt.bandW.toFixed(1));
          band.style.display = "";
        } else {
          band.style.display = "none";
        }
      }
      glideCursor(svg, cursor, pt.x);
      pt.dots.forEach((d, i) => {
        const halo = cursor.querySelector(`[data-cursor-halo="${i}"]`);
        const dot = cursor.querySelector(`[data-cursor-dot="${i}"]`);
        if (halo) {
          halo.setAttribute("cx", pt.x.toFixed(1));
          halo.setAttribute("cy", d.y.toFixed(1));
          halo.setAttribute("fill", d.color);
        }
        if (dot) {
          dot.setAttribute("cx", pt.x.toFixed(1));
          dot.setAttribute("cy", d.y.toFixed(1));
          dot.setAttribute("fill", d.color);
        }
      });
    }

    const panel = svg.closest(".panel, .modal-card");
    const readout = panel?.querySelector("[data-chart-readout]");
    if (readout) {
      readout.innerHTML = pt.readoutHtml;
      readout.classList.add("active");
    }
  }

  function inspectChartAt(svg, clientX, { vibrate = false } = {}) {
    const key = svg.dataset.chartKey;
    const chart = state.charts[key];
    if (!chart || !chart.points.length) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;

    const vbX = ((clientX - rect.left) / rect.width) * chart.w;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < chart.points.length; i++) {
      const d = Math.abs(chart.points[i].x - vbX);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    inspectChartIndex(svg, bestIdx, { vibrate });
  }

  function clearChartInspection(svg) {
    if (!svg) return;
    const key = svg.dataset.chartKey;
    const chart = state.charts[key];
    delete svg.dataset.activeIdx;
    delete svg.dataset.pinned;
    const cursor = svg.querySelector(".chart-cursor");
    if (cursor) cursor.style.display = "none";
    const panel = svg.closest(".panel, .modal-card");
    const readout = panel?.querySelector("[data-chart-readout]");
    if (readout && chart) {
      readout.innerHTML = `<span class="chart-readout-hint">${escapeHtml(chart.hint)}</span>`;
      readout.classList.remove("active");
    }
  }

  // Round axis values: 0, 200, 400 rather than 0, 279, 558.
  function niceStep(max, ticks = 3) {
    const raw = Math.max(1, max) / ticks;
    const mag = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((step) => step >= raw);
  }

  function axisLine(y, x1, x2, label, strong = false) {
    return `<line x1="${x1}" y1="${y.toFixed(1)}" x2="${x2}" y2="${y.toFixed(1)}" stroke="${strong ? "var(--text-secondary)" : "var(--chart-grid)"}" stroke-width="${strong ? 1.5 : 1}"></line><text x="${x1 - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-secondary)" font-size="12">${label}</text>`;
  }

  function dateAxis(rows, xAt, W, H, padL, padR) {
    const picked = pickAxisLabelIndices(rows.length, W < 520 ? 3 : 6);
    return rows
      .map((r, i) =>
        picked.has(i)
          ? `<text x="${Math.min(W - padR, Math.max(padL, xAt(i))).toFixed(1)}" y="${H - 5}" text-anchor="${i === 0 ? "start" : i === rows.length - 1 ? "end" : "middle"}" fill="var(--text-secondary)" font-size="12">${escapeHtml(formatShortDate(r.date))}</text>`
          : ""
      )
      .join("");
  }

  function describeDayLoad(r) {
    const parts = [];
    if (r.runLoad > 0) parts.push(`Run ${r.runLoad}`);
    if (r.bikeLoad > 0) parts.push(`Ride ${r.bikeLoad}`);
    if (r.otherLoad > 0) parts.push(`Other ${r.otherLoad}`);
    if (r.missingLoad > 0) parts.push(`${r.missingLoad} session${r.missingLoad === 1 ? "" : "s"} without load data`);
    return parts.length ? parts.join(", ") : "Rest";
  }

  function loadReadout(r) {
    return (
      `<strong class="chart-readout-date">${escapeHtml(formatShortDate(r.date))}</strong>` +
      `<span class="chart-readout-metric"><i class="chart-readout-dot" style="background:var(--series-ctl)"></i>Fitness <strong>${escapeHtml(r.ctl)}</strong></span>` +
      `<span class="chart-readout-metric"><i class="chart-readout-dot" style="background:var(--series-atl)"></i>Fatigue <strong>${escapeHtml(r.atl)}</strong></span>` +
      `<span class="chart-readout-metric">Balance <strong>${escapeHtml(formatSigned(r.tsb))}</strong></span>` +
      `<span class="chart-readout-extra">${escapeHtml(describeDayLoad(r))}${r.partial ? ". Under 28 days of history, so fitness reads low" : ""}</span>`
    );
  }

  const LOAD_HINT = "Tap or drag a chart to inspect any day";

  function loadGeometry(rows, W) {
    const padL = 46;
    const padR = 68;
    const n = rows.length;
    const step = n > 1 ? (W - padL - padR) / (n - 1) : 0;
    return { padL, padR, step, xAt: (i) => (n > 1 ? padL + i * step : padL + (W - padL - padR) / 2) };
  }

  // Fitness and fatigue share one scale.
  function buildFitnessChartSvg(rows, W) {
    const H = 236;
    const padT = 12;
    const padB = 24;
    const { padL, padR, step, xAt } = loadGeometry(rows, W);
    const n = rows.length;
    const tick = niceStep(Math.max(10, ...rows.map((r) => Math.max(r.atl, r.ctl))));
    const max = Math.ceil(Math.max(10, ...rows.map((r) => Math.max(r.atl, r.ctl))) / tick) * tick;
    const base = H - padB;
    const y = (v) => base - (v / max) * (base - padT);
    const path = (key) => rows.map((r, i) => `${i ? "L" : "M"}${xAt(i).toFixed(1)},${y(r[key]).toFixed(1)}`).join(" ");
    const grid = [];
    for (let v = 0; v <= max; v += tick) grid.push(axisLine(y(v), padL, W - padR, v));

    const partial = rows.filter((r) => r.partial).length;
    const shade = partial
      ? `<rect x="${padL}" y="${padT}" width="${Math.max(2, xAt(partial - 1) - padL).toFixed(1)}" height="${base - padT}" fill="var(--surface-hover)"></rect><text x="${padL + 6}" y="${padT + 14}" font-size="12" fill="var(--text-secondary)">Building history</text>`
      : "";
    const missing = rows
      .map((r, i) => (r.missingLoad > 0 ? `<circle cx="${xAt(i).toFixed(1)}" cy="${base}" r="4" fill="var(--surface)" stroke="var(--warning)" stroke-width="1.8"></circle>` : ""))
      .join("");

    const last = rows[n - 1];
    let atlY = y(last.atl);
    let ctlY = y(last.ctl);
    if (Math.abs(atlY - ctlY) < 32) {
      const mid = Math.min(base - 32, Math.max(padT + 32, (atlY + ctlY) / 2));
      const up = atlY <= ctlY ? -16 : 16;
      atlY = mid + up;
      ctlY = mid - up;
    }
    const endLabel = (ly, name, value) =>
      `<text x="${W - padR + 10}" y="${(ly - 2).toFixed(1)}" font-size="12" fill="var(--text-secondary)">${name}</text><text x="${W - padR + 10}" y="${(ly + 13).toFixed(1)}" font-size="13" font-weight="700" fill="var(--text-primary)">${escapeHtml(value)}</text>`;

    state.charts["load-fitness"] = {
      w: W,
      hint: LOAD_HINT,
      points: rows.map((r, i) => ({
        x: xAt(i),
        bandX: xAt(i) - Math.max(6, step) / 2,
        bandW: Math.max(6, step),
        dots: [
          { y: y(r.ctl), color: "var(--series-ctl)" },
          { y: y(r.atl), color: "var(--series-atl)" },
        ],
        readoutHtml: loadReadout(r),
      })),
    };

    return `
      <svg class="chart-svg" data-chart-key="load-fitness" tabindex="0" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Fitness and fatigue over the last ${n} days. Fitness is now ${last.ctl} and fatigue ${last.atl}. Use Left and Right arrow keys to inspect daily values.">
        <rect x="0" y="0" width="${W}" height="${H}" fill="transparent"></rect>
        ${shade}${grid.join("")}
        <path d="${path("atl")}" fill="none" stroke="var(--series-atl)" stroke-width="2" stroke-linejoin="round"></path>
        <path d="${path("ctl")}" fill="none" stroke="var(--series-ctl)" stroke-width="2.5" stroke-dasharray="6 4" stroke-linejoin="round"></path>
        <circle cx="${xAt(n - 1).toFixed(1)}" cy="${y(last.atl).toFixed(1)}" r="4" fill="var(--series-atl)" stroke="var(--chart-ring)" stroke-width="2"></circle>
        <circle cx="${xAt(n - 1).toFixed(1)}" cy="${y(last.ctl).toFixed(1)}" r="4" fill="var(--series-ctl)" stroke="var(--chart-ring)" stroke-width="2"></circle>
        ${endLabel(atlY, "Fatigue", last.atl)}${endLabel(ctlY, "Fitness", last.ctl)}
        ${missing}
        ${dateAxis(rows, xAt, W, H, padL, padR)}
        ${buildChartCursorSvg(2, padT, base)}
      </svg>
    `;
  }

  // Balance has its own signed scale. Below zero is hatched as well as a different colour.
  function buildTsbChartSvg(rows, W) {
    const H = 188;
    const padT = 24;
    const padB = 40;
    const { padL, padR, step, xAt } = loadGeometry(rows, W);
    const n = rows.length;
    const peak = Math.max(10, ...rows.map((r) => Math.abs(r.tsb)));
    const tick = niceStep(peak, 2);
    const max = Math.ceil(peak / tick) * tick;
    const half = (H - padT - padB) / 2;
    const zero = padT + half;
    const y = (v) => zero - (v / max) * half;
    const barW = Math.max(1, Math.min(10, (n > 1 ? step : 20) * 0.7));
    const bars = rows
      .map((r, i) => {
        const h = (Math.abs(r.tsb) / max) * half;
        const above = r.tsb >= 0;
        return `<rect x="${(xAt(i) - barW / 2).toFixed(1)}" y="${(above ? zero - h : zero).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="${above ? "var(--series-ctl)" : "url(#tsb-hatch)"}"${above ? "" : ` stroke="var(--series-atl)" stroke-width="${barW > 3 ? 1 : 0.5}"`}></rect>`;
      })
      .join("");
    const last = rows[n - 1];

    state.charts["load-tsb"] = {
      w: W,
      hint: LOAD_HINT,
      points: rows.map((r, i) => ({
        x: xAt(i),
        bandX: xAt(i) - Math.max(6, step) / 2,
        bandW: Math.max(6, step),
        dots: [{ y: y(r.tsb), color: r.tsb >= 0 ? "var(--series-ctl)" : "var(--series-atl)" }],
        readoutHtml: loadReadout(r),
      })),
    };

    return `
      <svg class="chart-svg" data-chart-key="load-tsb" tabindex="0" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Balance, fitness minus fatigue, over the last ${n} days. It is now ${formatSigned(last.tsb)}. Use Left and Right arrow keys to inspect daily values.">
        <defs>
          <pattern id="tsb-hatch" patternUnits="userSpaceOnUse" width="5" height="5" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="5" stroke="var(--series-atl)" stroke-width="5"></line>
          </pattern>
        </defs>
        <rect x="0" y="0" width="${W}" height="${H}" fill="transparent"></rect>
        ${axisLine(y(max), padL, W - padR, `+${max}`)}${axisLine(y(-max), padL, W - padR, `−${max}`)}
        ${bars}
        ${axisLine(zero, padL, W - padR, "0", true)}
        <text x="${padL}" y="13" font-size="12" fill="var(--text-secondary)">Above zero: week below your base</text>
        <text x="${padL}" y="${H - padB + 16}" font-size="12" fill="var(--text-secondary)">Below zero: week above your base</text>
        <text x="${W - padR + 10}" y="${(y(last.tsb) + 4).toFixed(1)}" font-size="13" font-weight="700" fill="var(--text-primary)">${escapeHtml(formatSigned(last.tsb))}</text>
        ${dateAxis(rows, xAt, W, H, padL, padR)}
        ${buildChartCursorSvg(1, padT, H - padB)}
      </svg>
    `;
  }

  function weeklyLoads(rows) {
    const weeks = new Map();
    for (const r of rows) {
      const wk = isoFromMs(mondayOf(r.date));
      const entry = weeks.get(wk) || { week: wk, run: 0, bike: 0, other: 0, days: 0, missing: 0 };
      entry.run += r.runLoad;
      entry.bike += r.bikeLoad;
      entry.other += r.otherLoad || 0;
      entry.missing += r.missingLoad || 0;
      entry.days += 1;
      weeks.set(wk, entry);
    }
    return Array.from(weeks.values());
  }

  function buildSportChartSvg(rows, W) {
    const list = weeklyLoads(rows);
    const H = 240;
    const padL = 46;
    const padR = 12;
    const padT = 12;
    const base = H - 24;
    const peak = Math.max(10, ...list.map((w) => w.run + w.bike + w.other));
    const tick = niceStep(peak);
    const max = Math.ceil(peak / tick) * tick;
    const slot = (W - padL - padR) / list.length;
    const barW = Math.max(2, Math.min(46, slot * 0.64));
    const y = (v) => base - (v / max) * (base - padT);
    const grid = [];
    for (let v = 0; v <= max; v += tick) grid.push(axisLine(y(v), padL, W - padR, v));
    const picked = pickAxisLabelIndices(list.length, W < 520 ? 3 : 6);
    const bars = list
      .map((w, i) => {
        const x = padL + slot * i + (slot - barW) / 2;
        let top = base;
        const stack = [["bike", "ride"], ["run", "run"], ["other", "other"]]
          .map(([key, series]) => {
            if (!w[key]) return "";
            const h = (w[key] / max) * (base - padT);
            top -= h;
            // A thin gap separates the stacked sports
            return `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0.5, h - 2).toFixed(1)}" fill="var(--series-${series})"></rect>`;
          })
          .join("");
        const label = picked.has(i)
          ? `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 5}" text-anchor="${i === 0 ? "start" : i === list.length - 1 ? "end" : "middle"}" fill="var(--text-secondary)" font-size="12">${escapeHtml(formatShortDate(w.week))}</text>`
          : "";
        return stack + label;
      })
      .join("");

    state.charts["load-sport"] = {
      w: W,
      hint: "Tap, drag, or hover a week to inspect load",
      points: list.map((w, i) => {
        const cx = padL + slot * i + slot / 2;
        return {
          x: cx,
          bandX: cx - slot / 2,
          bandW: slot,
          dots: [],
          readoutHtml:
            `<strong class="chart-readout-date">Week of ${escapeHtml(formatShortDate(w.week))}${w.days < 7 ? " (part week)" : ""}</strong>` +
            `<span class="chart-readout-metric"><i class="chart-readout-dot" style="background:var(--series-run)"></i>Run <strong>${escapeHtml(w.run)}</strong></span>` +
            `<span class="chart-readout-metric"><i class="chart-readout-dot" style="background:var(--series-ride)"></i>Ride <strong>${escapeHtml(w.bike)}</strong></span>` +
            `<span class="chart-readout-metric"><i class="chart-readout-dot" style="background:var(--series-other)"></i>Other <strong>${escapeHtml(w.other)}</strong></span>` +
            `<span class="chart-readout-extra">Total ${escapeHtml(w.run + w.bike + w.other)}${w.missing ? `, ${w.missing} without load data` : ""}</span>`,
        };
      }),
    };

    return `
      <svg class="chart-svg" data-chart-key="load-sport" tabindex="0" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Weekly training load by sport. Use Left and Right arrow keys to inspect weeks.">
        <rect x="0" y="0" width="${W}" height="${H}" fill="transparent"></rect>
        ${grid.join("")}${bars}
        ${buildChartCursorSvg(0, padT, base)}
      </svg>
    `;
  }

  // Sections the user opened stay open when the panel is redrawn.
  const openSections = new Set();
  function disclosure(id, summary, body) {
    return `<details class="chart-details" data-keep-open="${id}"${openSections.has(id) ? " open" : ""}><summary id="summary-${id}">${summary}</summary>${body}</details>`;
  }

  function dataTable(caption, head, rows) {
    return `<div class="chart-table-wrap" tabindex="0" role="region" aria-label="${escapeHtml(caption)}"><table class="chart-table tabular"><caption class="sr-only">${escapeHtml(caption)}</caption><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows
      .map((cells) => `<tr><th scope="row">${escapeHtml(cells[0])}</th>${cells.slice(1).map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`)
      .join("")}</tbody></table></div>`;
  }

  function buildLoadDetailsHtml(ts) {
    const ratio = toNum(ts.acwr);
    return disclosure(
      "load-details",
      "Load details",
      `<p class="chart-note"><strong>Load ratio (ACWR): ${Number.isFinite(ratio) ? `${ratio.toFixed(2)} · ${escapeHtml(humanizeGarminStatus(ts.acwrStatus))}` : "not enough data"}.</strong>
        It is your 7-day load divided by your 28-day weekly average. This app keeps days easy above 1.30 and reads below 0.80 as a lighter week.
        It needs 28 days of history. It shows how fast load has changed and does not predict injury.
        Garmin counts recent days differently, so the figures on your watch can differ from these.</p>`
    );
  }

  function buildLoadHistoryHtml() {
    const controls = `
      <div class="load-controls">
        <div class="range-chips" role="group" aria-label="Date range">
          ${LOAD_RANGES.map(
            (d) =>
              `<button class="range-chip ${state.loadRange === d ? "active" : ""}" aria-pressed="${state.loadRange === d}" type="button" data-load-range="${d}">${d} days</button>`
          ).join("")}
        </div>
        <div class="seg" role="group" aria-label="Chart view">
          <button class="seg-btn ${state.loadView === "fitness" ? "active" : ""}" aria-pressed="${state.loadView === "fitness"}" type="button" data-load-view="fitness">Fitness &amp; fatigue</button>
          <button class="seg-btn ${state.loadView === "sport" ? "active" : ""}" aria-pressed="${state.loadView === "sport"}" type="button" data-load-view="sport">Run vs. ride</button>
        </div>
      </div>
    `;

    if (!state.loadLoaded) {
      return `${controls}<div class="skeleton" style="height:320px;"></div>`;
    }

    const rows = getLoadRows();
    if (rows.length < 2) {
      return `${controls}<div class="empty-state"><span>Not enough synced activity history yet. Sync Garmin to build your load curve.</span><button class="btn btn-secondary btn-sm" type="button" data-mobile-sync="true">Sync Garmin</button></div>`;
    }

    const isSport = state.loadView === "sport";
    const swatch = (series, label) => `<span class="legend-item"><span class="legend-swatch" style="background:var(--series-${series})"></span>${label}</span>`;
    const meta = state.loadMeta || {};
    const coverageNote =
      rows.length < state.loadRange
        ? `Showing ${rows.length} days. Your synced Garmin history starts ${formatShortDate(meta.firstActivityDate)}. `
        : "";
    const missingNote = meta.missingLoadCount
      ? `${meta.missingLoadCount} activit${meta.missingLoadCount === 1 ? "y has" : "ies have"} no Garmin load value, so the totals leave ${meta.missingLoadCount === 1 ? "it" : "them"} out. ${rows.some((r) => r.missingLoad > 0) && !isSport ? "Days with such a session are circled. " : ""}`
      : "";
    const unusual = meta.unusualLoads || [];
    const unusualNote = unusual.length
      ? `Much higher load than your usual session: ${unusual.map((u) => `${formatShortDate(u.date)} (${u.trainingLoad})`).join(", ")}. Check ${unusual.length === 1 ? "it" : "them"} in Garmin if that looks wrong.`
      : "";

    const table = isSport
      ? dataTable(
          "Weekly load by sport",
          ["Week of", "Run", "Ride", "Other", "Total"],
          weeklyLoads(rows)
            .reverse()
            .map((w) => [formatShortDate(w.week), w.run, w.bike, w.other, w.run + w.bike + w.other])
        )
      : dataTable(
          "Daily fitness, fatigue and balance",
          ["Date", "Fitness", "Fatigue", "Balance", "That day"],
          [...rows].reverse().map((r) => [formatShortDate(r.date), r.ctl, r.atl, formatSigned(r.tsb), describeDayLoad(r)])
        );

    return `
      ${controls}
      ${buildLoadKpisHtml(state.snapshot.trainingStatus || {})}
      <div class="chart-readout tabular" data-chart-readout="true" aria-live="polite"><span class="chart-readout-hint">${isSport ? "Tap, drag, or hover a week to inspect load" : LOAD_HINT}</span></div>
      ${
        isSport
          ? `<h4 class="chart-title">Weekly load by sport</h4>
             <div class="chart-wrap" data-trend="sport"></div>
             <div class="legend-row">${swatch("run", "Run")}${swatch("ride", "Ride")}${swatch("other", "Other")}</div>`
          : `<h4 class="chart-title">Fitness and fatigue</h4>
             <div class="chart-wrap" data-trend="fitness"></div>
             <div class="legend-row">
               <span class="legend-item"><i class="sv-key ctl" aria-hidden="true"></i>Fitness (CTL), dashed</span>
               <span class="legend-item"><i class="sv-key atl" aria-hidden="true"></i>Fatigue (ATL), solid</span>
             </div>
             <h4 class="chart-title">Balance (fitness minus fatigue)</h4>
             <div class="chart-wrap" data-trend="tsb"></div>`
      }
      <p class="period-change">${escapeHtml(describePeriodChange(rows))}</p>
      ${isSport ? "" : buildLoadExplainHtml()}
      ${disclosure("load-table", "View as table", table)}
      ${buildLoadDetailsHtml(state.snapshot.trainingStatus || {})}
      <p class="chart-note">
        Calculated by this app from your Garmin exercise load, not taken from Garmin's own figures.
        ${escapeHtml(coverageNote + missingNote + unusualNote)}
      </p>
    `;
  }

  function buildBalanceAndSportSplitHtml() {
    const lb = state.snapshot.loadBalance || {};
    const types = [
      { key: "aerobicLow", label: "Easy aerobic", color: "var(--series-atl)", about: "Steady work in heart-rate zones 1–2. Builds your endurance base." },
      { key: "aerobicHigh", label: "Harder aerobic", color: "var(--series-ctl)", about: "Tempo and threshold work in zones 3–5." },
      { key: "anaerobic", label: "Anaerobic", color: "var(--series-other)", about: "Short, very hard efforts, estimated from Garmin’s anaerobic training effect." },
    ];
    const total = types.reduce((sum, t) => sum + (Number(lb[t.key]) || 0), 0);
    const comment = state.snapshot.verdict?.intensity?.note || "";
    const focusHtml = total
      ? `
        <div class="dist-bar" aria-hidden="true">
          ${types.map((t) => `<div class="dist-seg" style="width:${((Number(lb[t.key]) || 0) / total) * 100}%;background:${t.color};"></div>`).join("")}
        </div>
        <dl class="focus-list">
          ${types
            .map(
              (t) => `<div><dt><span class="legend-swatch" style="background:${t.color}" aria-hidden="true"></span>${t.label}<span class="tabular">${Math.round(Number(lb[t.key]) || 0)} load · ${Math.round(((Number(lb[t.key]) || 0) / total) * 100)}%</span></dt><dd>${t.about}</dd></div>`
            )
            .join("")}
        </dl>
        ${lb.zoneCoverage != null ? `<p class="chart-note">Heart-rate zones cover ${Math.round(lb.zoneCoverage * 100)}% of the load counted here.</p>` : ""}
        ${comment ? `<p class="focus-comment">${escapeHtml(comment)}</p>` : ""}
      `
      : `<p class="section-sub">No load data in the last 28 days.</p>`;

    const from = addDaysIsoClient(state.snapshot.verdict?.todayIso || state.snapshot.asOfDate, -27);
    const acts = (state.snapshot.activities || []).filter((a) => a.date >= from);
    const seconds = (sport) => acts.filter((a) => a.sport === sport).reduce((s, a) => s + (Number(a.durationSeconds) || 0), 0);
    const runSec = seconds("running");
    const bikeSec = seconds("cycling");
    const both = runSec + bikeSec;
    const sportHtml = both
      ? `
        <div class="dist-bar" aria-hidden="true">
          <div class="dist-seg" style="width:${(runSec / both) * 100}%;background:var(--series-run);"></div>
          <div class="dist-seg" style="width:${(bikeSec / both) * 100}%;background:var(--series-ride);"></div>
        </div>
        <div class="legend-row tabular">
          <span class="legend-item"><span class="legend-swatch" style="background:var(--series-run)"></span>Run ${formatDurationCompact(runSec)} (${Math.round((runSec / both) * 100)}%)</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--series-ride)"></span>Ride ${formatDurationCompact(bikeSec)} (${Math.round((bikeSec / both) * 100)}%)</span>
        </div>`
      : `<p class="section-sub">No runs or rides in the last 28 days.</p>`;

    return `
      <div class="section-head" style="margin-bottom:14px;">
        <div>
          <h3 class="section-title">Load focus</h3>
          <p class="section-sub">Last 28 days, estimated from heart-rate zones and training effect</p>
        </div>
      </div>
      ${focusHtml}
      <h4 class="chart-title">Running and cycling time, last 28 days</h4>
      ${sportHtml}
    `;
  }

  // Sessions placed by date, so gaps in training show as gaps.
  function buildHistoryChartSvg(acts, W) {
    const H = 212;
    const padL = 46;
    const padR = 12;
    const padT = 14;
    const base = H - 24;
    const mins = acts.map((a) => Math.round(a.durationSeconds / 60));
    const tick = niceStep(Math.max(30, ...mins));
    const max = Math.ceil(Math.max(30, ...mins) / tick) * tick;
    const times = acts.map((a) => parseIsoDateUtc(a.date));
    const first = times[0];
    const span = times[times.length - 1] - first;
    const x = (ms) => (span ? padL + 6 + ((ms - first) / span) * (W - padL - padR - 12) : padL + (W - padL - padR) / 2);
    const y = (v) => base - (v / max) * (base - padT);
    const colorOf = (sport) => `var(--series-${sport === "running" ? "run" : sport === "cycling" ? "ride" : /swim/.test(sport || "") ? "swim" : "other"})`;
    const grid = [];
    for (let v = 0; v <= max; v += tick) grid.push(axisLine(y(v), padL, W - padR, `${v}m`));
    const axisDates = span ? (W < 520 ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map((t) => first + span * t) : [first];
    const labels = axisDates
      .map(
        (ms, i) =>
          `<text x="${x(ms).toFixed(1)}" y="${H - 5}" text-anchor="${!span ? "middle" : i === 0 ? "start" : i === axisDates.length - 1 ? "end" : "middle"}" fill="var(--text-secondary)" font-size="12">${escapeHtml(formatShortDate(isoFromMs(ms)))}</text>`
      )
      .join("");
    const marks = acts
      .map((a, i) => {
        const cx = x(times[i]).toFixed(1);
        const color = colorOf(a.sport);
        return `<line x1="${cx}" y1="${base}" x2="${cx}" y2="${y(mins[i]).toFixed(1)}" stroke="${color}" stroke-width="2"></line><circle cx="${cx}" cy="${y(mins[i]).toFixed(1)}" r="4" fill="${color}" stroke="var(--chart-ring)" stroke-width="2"></circle>`;
      })
      .join("");

    state.charts["race-progression"] = {
      w: W,
      hint: "Tap, drag, or hover a session to inspect",
      points: acts.map((a, i) => ({
        x: x(times[i]),
        bandX: 0,
        bandW: 0,
        dots: [{ y: y(mins[i]), color: colorOf(a.sport) }],
        readoutHtml:
          `<strong class="chart-readout-date">${escapeHtml(formatShortDate(a.date))}</strong>` +
          `<span class="chart-readout-metric"><i class="chart-readout-dot" style="background:${colorOf(a.sport)}"></i><strong>${mins[i]} min</strong></span>` +
          `<span class="chart-readout-extra">${escapeHtml(a.title)} · ${escapeHtml(formatKm(a.distanceKm))}${a.avgHrBpm ? ` · ${escapeHtml(a.avgHrBpm)} bpm` : ""}</span>`,
      })),
    };

    return `
      <svg class="chart-svg" data-chart-key="race-progression" tabindex="0" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Length of ${acts.length} sessions by date. Use Left and Right arrow keys to inspect sessions.">
        <rect x="0" y="0" width="${W}" height="${H}" fill="transparent"></rect>
        ${grid.join("")}${marks}${labels}
        ${buildChartCursorSvg(1, padT, base)}
      </svg>
    `;
  }

  function getHistorySessions() {
    const all = (state.snapshot.activities || [])
      .filter((a) => a.date && a.durationSeconds)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (state.historyRange !== "30d") return all;
    const ref = parseIsoDateUtc(state.snapshot.asOfDate) ?? Date.now();
    return all.filter((a) => {
      const ms = parseIsoDateUtc(a.date);
      return ms != null && ms >= ref - 29 * 86400000 && ms <= ref;
    });
  }

  function buildLoggedProgressionChartHtml() {
    const acts = getHistorySessions();
    const range = `
      <div class="range-chips" role="group" aria-label="Session history range">
        <button class="range-chip ${state.historyRange === "30d" ? "active" : ""}" aria-pressed="${state.historyRange === "30d"}" type="button" data-history-range="30d">30 days</button>
        <button class="range-chip ${state.historyRange === "all" ? "active" : ""}" aria-pressed="${state.historyRange === "all"}" type="button" data-history-range="all">All</button>
      </div>`;
    const head = `
      <div class="section-head" style="margin-bottom:10px;">
        <div>
          <h3 class="section-title">Session history</h3>
          <p class="section-sub tabular">Minutes per session · ${acts.length} session${acts.length === 1 ? "" : "s"}</p>
        </div>
        ${range}
      </div>`;
    if (!acts.length) {
      return `${head}<div class="empty-state"><span>${state.historyRange === "30d" ? "No sessions in the last 30 days." : "No activities yet. Sync Garmin to fill your timeline."}</span></div>`;
    }
    return `
      ${head}
      <div class="chart-readout tabular" data-chart-readout="true" aria-live="polite"><span class="chart-readout-hint">Tap, drag, or hover a session to inspect</span></div>
      <div class="chart-wrap" data-trend="history"></div>
      ${disclosure(
        "history-table",
        "View as table",
        dataTable(
          "Sessions",
          ["Date", "Session", "Minutes", "Distance"],
          [...acts].reverse().map((a) => [formatShortDate(a.date), a.title, Math.round(a.durationSeconds / 60), formatKm(a.distanceKm)])
        )
      )}
    `;
  }

  const HR_ZONE_COLORS = ["#64748b", "#38bdf8", "#34d399", "#fbbf24", "#f87171"];

  function buildHrZonesPanelHtml() {
    const hz = state.snapshot.hrZones;
    const lb = state.snapshot.loadBalance || {};
    if (!hz && !lb.hrZonePct) {
      return `
        <div class="section-head" style="margin-bottom:8px;">
          <div>
            <h3 class="section-title">Garmin HR Zones</h3>
            <p class="section-sub">Sync Garmin to load your lactate threshold and Z1–Z5 zones</p>
          </div>
        </div>
      `;
    }

    const hasRun = Boolean(hz?.running && Array.isArray(hz.running.zones));
    const hasBike = Boolean(hz?.cycling && Array.isArray(hz.cycling.zones));
    const activeSport =
      state.hrZoneSport === "cycling" && hasBike
        ? "cycling"
        : hasRun
          ? "running"
          : hasBike
            ? "cycling"
            : "running";
    const activeObj = activeSport === "cycling" ? hz?.cycling : hz?.running;
    const activeMeta = activeObj
      ? [
          activeObj.lthr ? `LTHR ${activeObj.lthr} bpm` : null,
          activeObj.maxHr ? `Max ${activeObj.maxHr} bpm` : null,
          activeObj.restingHr ? `RHR ${activeObj.restingHr} bpm` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
    const activeRowsHtml = activeObj?.zones
      ? activeObj.zones
          .map(
            (z, idx) => `
            <div class="hr-zone-row tabular">
              <span class="zone-swatch" style="background:${HR_ZONE_COLORS[idx] || "var(--volt-accent)"}"></span>
              <span class="hr-zone-num">Z${escapeHtml(z.z)}</span>
              <span class="hr-zone-label">${escapeHtml(z.label)}</span>
              <strong class="hr-zone-bpm">${escapeHtml(z.min)}${z.max ? `–${escapeHtml(z.max)}` : "+"} bpm</strong>
            </div>
          `
          )
          .join("")
      : "";
    const sportToggleHtml =
      hasRun && hasBike
        ? `
        <div class="seg hr-zone-toggle" role="group" aria-label="HR zones sport">
          <button class="seg-btn ${activeSport === "running" ? "active" : ""}" aria-pressed="${activeSport === "running"}" type="button" data-hr-zone-sport="running">Run</button>
          <button class="seg-btn ${activeSport === "cycling" ? "active" : ""}" aria-pressed="${activeSport === "cycling"}" type="button" data-hr-zone-sport="cycling">Bike</button>
        </div>
      `
        : "";

    const distHtml =
      Array.isArray(lb.hrZonePct) && lb.hrZonePct.length === 5
        ? `
        <div class="hr-zone-dist-wrap">
          <div style="font-size:0.82rem;color:var(--text-secondary);margin-bottom:8px;">28-Day Time in HR Zones</div>
          <div class="dist-bar">
            ${lb.hrZonePct
              .map(
                (pct, idx) => {
                  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
                  const safeMin = lb.hrZoneMinutes ? Number(lb.hrZoneMinutes[idx]) || 0 : null;
                  return safePct > 0
                    ? `<div class="dist-seg" style="width:${safePct}%;background:${HR_ZONE_COLORS[idx]};" data-tooltip="Zone ${idx + 1}: ${safePct}%${
                        safeMin != null ? ` (${safeMin} min)` : ""
                      }"></div>`
                    : "";
                }
              )
              .join("")}
          </div>
          <div class="legend-row tabular">
            ${lb.hrZonePct
              .map(
                (pct, idx) =>
                  `<span class="legend-item"><span class="legend-swatch" style="background:${HR_ZONE_COLORS[idx]}"></span>Z${idx + 1} ${Math.max(0, Math.min(100, Number(pct) || 0))}%</span>`
              )
              .join("")}
          </div>
        </div>
      `
        : "";

    return `
      <div class="section-head" style="margin-bottom:10px;">
        <div>
          <h3 class="section-title">HR Zones</h3>
          <p class="section-sub tabular">${escapeHtml(activeMeta || "Synced from Garmin")}</p>
        </div>
        ${sportToggleHtml}
      </div>
      ${activeRowsHtml ? `<div class="hr-zone-flat-list">${activeRowsHtml}</div>` : ""}
      ${distHtml}
    `;
  }

  const FOCUS_ATTRS = ["data-load-range", "data-load-view", "data-history-range", "data-hr-zone-sport", "data-stride-var", "data-stride-blk", "data-stride-stroke", "data-cal-day"];

  function keepFocus(render) {
    const el = document.activeElement;
    let selector = null;
    if (el && el !== document.body) {
      const attr = FOCUS_ATTRS.find((name) => el.hasAttribute(name));
      if (attr) selector = `[${attr}="${CSS.escape(el.getAttribute(attr))}"]`;
      else if (el.id) selector = `#${CSS.escape(el.id)}`;
      const host = selector && el.closest("[id]:not(button)");
      if (host && host !== el) selector = `#${CSS.escape(host.id)} ${selector}`;
    }
    render();
    if (selector && !el.isConnected) document.querySelector(selector)?.focus({ preventScroll: true });
  }

  // Charts are drawn at the width they get, so their labels keep their size.
  function drawTrendCharts() {
    document.querySelectorAll("#plan-tab-trends [data-trend]").forEach((host) => {
      const W = Math.max(260, Math.min(1056, Math.floor(host.clientWidth) || 720));
      const kind = host.dataset.trend;
      host.innerHTML =
        kind === "history"
          ? buildHistoryChartSvg(getHistorySessions(), W)
          : kind === "sport"
            ? buildSportChartSvg(getLoadRows(), W)
            : kind === "tsb"
              ? buildTsbChartSvg(getLoadRows(), W)
              : buildFitnessChartSvg(getLoadRows(), W);
    });
  }

  function renderTrainingLoad({ animateSegs = false } = {}) {
    const detailEl = document.getElementById("training-load-detail");
    const progEl = document.getElementById("training-progression-chart");
    detailEl.innerHTML = `
      <div class="section-head" style="margin-bottom:14px;">
        <div>
          <h3 class="section-title">Training load history</h3>
          <p class="section-sub">Calculated from your Garmin exercise load</p>
        </div>
      </div>
      ${buildLoadHistoryHtml()}
    `;
    document.getElementById("training-balance-detail").innerHTML = buildBalanceAndSportSplitHtml();
    const zonesPanel = document.getElementById("training-zones-panel");
    if (zonesPanel) zonesPanel.innerHTML = buildHrZonesPanelHtml();
    progEl.innerHTML = buildLoggedProgressionChartHtml();
    drawTrendCharts();
    if (window.Fluid) {
      [detailEl, zonesPanel, progEl].forEach((host) => {
        if (!host) return;
        host.querySelectorAll(window.Fluid.BARS).forEach((seg) => {
          if (seg.offsetParent !== null) {
            window.Fluid.syncSegmentedControl(seg, { animate: animateSegs });
          }
        });
      });
    }
  }

  const RECOVERY_METRICS = {
    hrv: { key: "hrvMs", label: "HRV", unit: "ms", color: "var(--success)", baselineKey: "avgHrvMs", digits: 0 },
    bodyBattery: { key: "bodyBatteryWake", label: "Body Battery", unit: "", color: "var(--brand-emerald)", baselineKey: "avgBodyBatteryWake", digits: 0 },
    stress: { key: "stressAvg", label: "Stress", unit: "", color: "var(--warning)", baselineKey: "avgStress", digits: 0 },
    rhr: { key: "restingHrBpm", label: "Resting HR", unit: "bpm", color: "var(--info)", baselineKey: "avgRestingHrBpm", digits: 0 },
    sleep: { key: "sleepHours", label: "Sleep", unit: "h", color: "var(--volt-accent)", baselineKey: "avgSleepHours", digits: 1 },
  };

  function getRecoveryStats(id) {
    const cfg = RECOVERY_METRICS[id];
    const rec = state.snapshot.recovery || {};
    const base = state.snapshot.baselines || {};
    const series = seriesTrend(state.historyDays, cfg.key, 30);
    const last7 = series.pts.slice(-7);
    const computedAvg7 = last7.length >= 2 ? last7.reduce((s, p) => s + p.value, 0) / last7.length : null;
    const avg7 = id === "hrv" && rec.hrvWeeklyAvgMs != null ? Number(rec.hrvWeeklyAvgMs) : computedAvg7;
    const baseline = Number(base.daysRecorded || 0) >= 3 ? base[cfg.baselineKey] ?? null : null;
    const garminBand =
      id === "hrv" && rec.hrvBaselineLow != null && rec.hrvBaselineHigh != null
        ? { low: Number(rec.hrvBaselineLow), high: Number(rec.hrvBaselineHigh) }
        : null;
    let current = rec[cfg.key];
    if (id === "bodyBattery") current = rec.bodyBattery?.current ?? rec.bodyBattery?.wake ?? null;
    if (id === "stress") current = rec.stress?.avg ?? null;
    return { cfg, current, series, last7, avg7, baseline, garminBand };
  }

  function buildLineChartSvg(points, { color, baseline, unit, digits, label = "Metric" }) {
    const W = 520;
    const H = 196;
    const padL = 46;
    const padR = 14;
    const padT = 16;
    const padB = 30;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;
    const values = points.map((p) => p.value);
    const all = baseline != null ? [...values, Number(baseline)] : values;
    let lo = Math.min(...all);
    let hi = Math.max(...all);
    if (hi === lo) {
      hi += 1;
      lo -= 1;
    }
    const pad = (hi - lo) * 0.15;
    lo -= pad;
    hi += pad;
    const t0 = parseIsoDateUtc(points[0].date);
    const t1 = parseIsoDateUtc(points[points.length - 1].date);
    const spanMs = Math.max(1, t1 - t0);
    const xAt = (p) => padL + ((parseIsoDateUtc(p.date) - t0) / spanMs) * chartW;
    const yAt = (v) => padT + chartH - ((v - lo) / (hi - lo)) * chartH;
    const path = points.map((p, i) => `${i ? "L" : "M"} ${xAt(p).toFixed(1)} ${yAt(p.value).toFixed(1)}`).join(" ");
    const labelIdx = pickAxisLabelIndices(points.length, 5);

    const grid = [0, 0.5, 1]
      .map((t) => {
        const v = lo + (hi - lo) * t;
        const y = yAt(v);
        return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-dasharray="3 3"></line><text x="${padL - 8}" y="${(y + 5).toFixed(1)}" text-anchor="end" fill="var(--text-secondary)" font-size="14">${v.toFixed(digits)}</text>`;
      })
      .join("");

    const baseLine =
      baseline != null
        ? `<line x1="${padL}" y1="${yAt(Number(baseline)).toFixed(1)}" x2="${W - padR}" y2="${yAt(Number(baseline)).toFixed(1)}" stroke="var(--text-secondary)" stroke-dasharray="5 4"></line><text x="${W - padR}" y="${(yAt(Number(baseline)) - 6).toFixed(1)}" text-anchor="end" fill="var(--text-secondary)" font-size="13">Baseline ${Number(baseline).toFixed(digits)}</text>`
        : "";

    const dots = points
      .map((p, i) => {
        return `<circle cx="${xAt(p).toFixed(1)}" cy="${yAt(p.value).toFixed(1)}" r="4" fill="${color}" stroke="var(--chart-ring)" stroke-width="2"></circle>${
          labelIdx.has(i)
            ? `<text x="${xAt(p).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="var(--text-secondary)" font-size="14">${escapeHtml(formatShortDate(p.date))}</text>`
            : ""
        }`;
      })
      .join("");

    state.charts["recovery-trend"] = {
      w: W,
      hint: "Tap or drag the chart to inspect any day",
      points: points.map((p) => ({
        x: xAt(p),
        bandX: 0,
        bandW: 0,
        dots: [{ y: yAt(p.value), color }],
        readoutHtml:
          `<strong class="chart-readout-date">${escapeHtml(formatShortDate(p.date))}</strong>` +
          `<span class="chart-readout-metric"><i class="chart-readout-dot" style="background:${color}"></i><strong>${escapeHtml(p.value.toFixed(digits))}${unit ? ` ${escapeHtml(unit)}` : ""}</strong></span>`,
      })),
    };

    return `<svg class="chart-svg" data-chart-key="recovery-trend" tabindex="0" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(label)} trend over ${points.length} synced days. Use Left and Right arrow keys to inspect values."><rect x="0" y="0" width="${W}" height="${H}" fill="transparent"></rect>${grid}${baseLine}<path d="${path}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"></path>${dots}${buildChartCursorSvg(1, padT, padT + chartH)}</svg>`;
  }

  const modalTimers = new Map();
  const modalSheets = new Map();
  let lastModalOpener = null;
  let lastDrawerOpener = null;
  let prefillFocusTimer = null;

  function getSheetState(modalId) {
    let st = modalSheets.get(modalId);
    if (!st) {
      st = { spring: null, y: 0, closing: false };
      modalSheets.set(modalId, st);
    }
    return st;
  }

  function clearModalTimer(modalId) {
    const t = modalTimers.get(modalId);
    if (t) {
      clearTimeout(t);
      modalTimers.delete(modalId);
    }
    const st = modalSheets.get(modalId);
    if (st?.spring) {
      st.spring.stop();
      st.spring = null;
    }
  }

  function isModalOpen(modalId) {
    const modal = document.getElementById(modalId);
    const st = modalSheets.get(modalId);
    return Boolean(modal?.classList.contains("is-open") && !st?.closing);
  }

  function syncOverlayBodyLock() {
    const settingsOpen = Boolean(document.getElementById("settings-modal")?.classList.contains("is-open"));
    const activityOpen = Boolean(document.getElementById("activity-modal")?.classList.contains("is-open"));
    const drawerOpen = Boolean(state.drawerOpen || document.getElementById("coach-drawer")?.classList.contains("open"));
    document.body.classList.toggle("overlay-open", settingsOpen || activityOpen || drawerOpen);
  }

  function setSheetDepthProgress(progress) {
    const appMain = document.getElementById("main-content");
    if (!appMain) return;
    if (!isMobileViewport() || prefersReducedMotion()) {
      appMain.classList.remove("sheet-behind");
      appMain.style.transform = "";
      appMain.style.borderRadius = "";
      return;
    }
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    if (p <= 0.002) {
      appMain.classList.remove("sheet-behind");
      appMain.style.transform = "";
      appMain.style.borderRadius = "";
      return;
    }
    const scale = 1 - p * 0.032;
    const ty = p * 8;
    const radius = p * 14;
    appMain.classList.add("sheet-behind");
    appMain.style.transform = `translate3d(0, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
    appMain.style.borderRadius = `${radius.toFixed(1)}px`;
  }

  function applySheetPosition(modal, card, y, sheetH) {
    const h = Math.max(260, Number(sheetH) || card?.offsetHeight || 420);
    if (card) {
      card.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`;
    }
    const progress = y <= 0 ? 1 : Math.max(0, 1 - y / h);
    if (modal) {
      modal.style.background = `rgba(6, 9, 14, ${(0.72 * progress).toFixed(3)})`;
    }
    setSheetDepthProgress(progress);
  }

  function resetModalSheet(modal) {
    const card = modal.querySelector(".modal-card");
    if (card) {
      card.style.transform = "";
      card.style.transition = "";
      card.classList.remove("is-dragging", "is-spring-driven");
    }
    modal.style.background = "";
    const st = modalSheets.get(modal.id);
    if (st) {
      if (st.spring) {
        st.spring.stop();
        st.spring = null;
      }
      st.y = 0;
      st.closing = false;
    }
    const anyOtherOpen = Boolean(document.querySelector(".modal-backdrop.is-open"));
    if (!anyOtherOpen) {
      setSheetDepthProgress(0);
    }
  }

  function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    const st = getSheetState(modalId);
    const card = modal.querySelector(".modal-card");
    const wasAlreadyOpen = modal.classList.contains("is-open");

    let startY = null;
    let startVel = 0;
    if (st.spring) {
      startY = st.spring.current();
      startVel = st.spring.currentVelocity();
      st.spring.stop();
      st.spring = null;
    } else if (wasAlreadyOpen && isMobileViewport() && card) {
      startY = window.Fluid ? window.Fluid.getCurrentTranslate(card).y : st.y;
    }

    clearModalTimer(modalId);
    st.closing = false;

    if (!wasAlreadyOpen && document.activeElement instanceof HTMLElement) {
      lastModalOpener = document.activeElement;
    }

    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
    syncOverlayBodyLock();

    if (isMobileViewport() && card && window.Fluid && !prefersReducedMotion()) {
      const sheetH = Math.max(card.offsetHeight || Math.round(window.innerHeight * 0.72), 300);
      const fromY = startY != null ? startY : sheetH;
      card.classList.add("is-spring-driven");
      card.style.transition = "";
      st.y = fromY;
      applySheetPosition(modal, card, fromY, sheetH);
      st.spring = window.Fluid.animateSpring({
        from: fromY,
        to: 0,
        velocity: startVel,
        damping: 0.96,
        response: 0.34,
        onUpdate: (y) => {
          st.y = y;
          applySheetPosition(modal, card, y, sheetH);
        },
        onComplete: () => {
          st.spring = null;
          st.y = 0;
          applySheetPosition(modal, card, 0, sheetH);
        },
      });
    } else {
      resetModalSheet(modal);
      if (!wasAlreadyOpen && card?.animate) window.Fluid?.reveal(card, { distance: 16, duration: 260 });
    }
    st.exit?.cancel();
    st.exit = null;

    if (window.Fluid) {
      modal.querySelectorAll(".seg, .filter-tabs").forEach((seg) => {
        window.Fluid.syncSegmentedControl(seg, { animate: false });
      });
    }

    const closeBtn = modal.querySelector(".modal-head button");
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function finishModalClose(modal, modalId, { restoreFocus = true } = {}) {
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
    modal.querySelectorAll(".is-confirming").forEach((el) => resetInlineConfirm(el));
    resetModalSheet(modal);
    syncOverlayBodyLock();
    if (restoreFocus && lastModalOpener) {
      // A saved or deleted row is redrawn, so fall back to the page content
      const gone = !lastModalOpener.isConnected || lastModalOpener.closest("[inert]");
      const target = gone ? document.getElementById("main-content") : lastModalOpener;
      target?.focus({ preventScroll: true });
      lastModalOpener = null;
    }
  }

  function closeModal(modalId, { restoreFocus = true, velocity = 0 } = {}) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    const wasOpen = modal.classList.contains("is-open");
    if (!wasOpen) {
      resetModalSheet(modal);
      return;
    }
    const st = getSheetState(modalId);
    const card = modal.querySelector(".modal-card");

    let fromY = st.y;
    let fromVel = Number(velocity) || 0;
    if (st.spring) {
      fromY = st.spring.current();
      if (!fromVel) fromVel = st.spring.currentVelocity();
      st.spring.stop();
      st.spring = null;
    } else if (card && window.Fluid) {
      fromY = window.Fluid.getCurrentTranslate(card).y;
    }
    clearModalTimer(modalId);

    if (isMobileViewport() && card && window.Fluid && !prefersReducedMotion()) {
      const sheetH = Math.max(card.offsetHeight || 420, 300) + 28;
      st.closing = true;
      modal.setAttribute("aria-hidden", "true");
      card.classList.add("is-spring-driven");
      card.classList.remove("is-dragging");
      card.style.transition = "";
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        st.spring = null;
        st.closing = false;
        finishModalClose(modal, modalId, { restoreFocus });
      };
      st.spring = window.Fluid.animateSpring({
        from: fromY,
        to: sheetH,
        velocity: Math.max(0, fromVel),
        damping: 1.0,
        response: 0.28,
        onUpdate: (y) => {
          if (!st.closing) return;
          st.y = y;
          applySheetPosition(modal, card, y, sheetH);
          if (y >= sheetH - 4) {
            if (st.spring) st.spring.stop();
            done();
          }
        },
        onComplete: done,
      });
      return;
    }

    if (card?.animate && !prefersReducedMotion()) {
      st.closing = true;
      modal.setAttribute("aria-hidden", "true");
      const exit = card.animate([{ opacity: 1, translate: "0 0" }, { opacity: 0, translate: "0 12px" }], {
        duration: 160,
        easing: "ease-in",
        fill: "forwards",
      });
      st.exit = exit;
      setTimeout(() => {
        // Reopened while closing
        if (st.exit !== exit) return;
        st.exit = null;
        st.closing = false;
        finishModalClose(modal, modalId, { restoreFocus });
        exit.cancel();
      }, 160);
      return;
    }

    finishModalClose(modal, modalId, { restoreFocus });
  }

  function openDetailModal(title, bodyHtml) {
    document.getElementById("activity-modal-title").textContent = title;
    document.getElementById("activity-modal-body").innerHTML = bodyHtml;
    openModal("activity-modal");
  }

  function openRecoveryDetail(id) {
    const stats = getRecoveryStats(id);
    const { cfg } = stats;
    const rec = state.snapshot.recovery || {};
    const pts = stats.series.pts;
    const values = pts.map((p) => p.value);

    const statBox = (label, value) =>
      `<div class="load-kpi"><div class="load-kpi-label">${escapeHtml(label)}</div><div class="load-kpi-val" style="font-size:1.15rem;">${escapeHtml(value)}</div></div>`;
    const fmt = (v) =>
      v == null || !Number.isFinite(Number(v))
        ? "\u2014"
        : `${Number(v).toFixed(cfg.digits)}${cfg.unit ? ` ${cfg.unit}` : ""}`;

    const chart =
      pts.length >= 2
        ? `<div class="chart-readout tabular" data-chart-readout="true" aria-live="polite"><span class="chart-readout-hint">Tap or drag the chart to inspect any day</span></div><div class="chart-wrap">${buildLineChartSvg(pts, { color: cfg.color, baseline: stats.baseline, unit: cfg.unit, digits: cfg.digits, label: cfg.label })}</div>`
        : `<div class="empty-state">Only ${pts.length} synced day${pts.length === 1 ? "" : "s"} recorded so far. The trend appears after a couple more days of syncing.</div>`;

    const recent = [...pts]
      .slice(-7)
      .reverse()
      .map(
        (p) =>
          `<li><span class="muted tabular">${escapeHtml(formatShortDate(p.date))}</span><strong class="tabular">${escapeHtml(p.value.toFixed(cfg.digits))}${cfg.unit ? ` ${escapeHtml(cfg.unit)}` : ""}</strong></li>`
      )
      .join("");

    const baselineDisplay = stats.garminBand
      ? `${stats.garminBand.low}\u2013${stats.garminBand.high} ${cfg.unit}`
      : fmt(stats.baseline);

    let extraHtml = "";
    if (id === "sleep" && rec.sleepStages) {
      const s = rec.sleepStages;
      const deep = Number(s.deepMin) || 0;
      const rem = Number(s.remMin) || 0;
      const light = Number(s.lightMin) || 0;
      const awake = Number(s.awakeMin) || 0;
      const tot = deep + rem + light + awake || 1;
      const pct = (v) => ((v / tot) * 100).toFixed(1);
      extraHtml = `
        <div class="sheet-section" style="margin-top:14px;">
          <p class="sheet-eyebrow">Sleep stages${rec.nextSleepNeedHours != null ? ` \u00b7 Tonight's need: ${escapeHtml(rec.nextSleepNeedHours)}h` : ""}</p>
          <div class="dist-bar">
            <div class="dist-seg" style="width:${pct(deep)}%;background:#6366f1;" data-tooltip="Deep: ${deep} min"></div>
            <div class="dist-seg" style="width:${pct(rem)}%;background:var(--volt-accent);" data-tooltip="REM: ${rem} min"></div>
            <div class="dist-seg" style="width:${pct(light)}%;background:var(--info);" data-tooltip="Light: ${light} min"></div>
            <div class="dist-seg" style="width:${pct(awake)}%;background:var(--warning);" data-tooltip="Awake: ${awake} min"></div>
          </div>
          <div class="legend-row tabular" style="margin-top:8px;">
            <span class="legend-item"><span class="legend-swatch" style="background:#6366f1"></span>Deep ${formatMin(s.deepMin)}</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--volt-accent)"></span>REM ${formatMin(s.remMin)}</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--info)"></span>Light ${formatMin(s.lightMin)}</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--warning)"></span>Awake ${formatMin(s.awakeMin)}</span>
          </div>
        </div>
      `;
    } else if (id === "bodyBattery" && rec.bodyBattery) {
      const bb = rec.bodyBattery;
      extraHtml = `
        <div class="sheet-section" style="margin-top:14px;">
          <p class="sheet-eyebrow">Today's energy balance</p>
          <p class="tabular" style="margin:0;font-size:0.84rem;color:var(--text-secondary);">
            Current ${escapeHtml(bb.current ?? "\u2014")} \u00b7 Wake ${escapeHtml(bb.wake ?? "\u2014")} \u00b7 Charged +${escapeHtml(bb.charged ?? "\u2014")} \u00b7 Drained -${escapeHtml(bb.drained ?? "\u2014")}${bb.sleepGain != null ? ` \u00b7 Sleep +${escapeHtml(bb.sleepGain)}` : ""}
          </p>
        </div>
      `;
    } else if (id === "stress" && rec.stress) {
      const st = rec.stress;
      extraHtml = `
        <div class="sheet-section" style="margin-top:14px;">
          <p class="sheet-eyebrow">Stress breakdown</p>
          <p class="tabular" style="margin:0;font-size:0.84rem;color:var(--text-secondary);">
            Rest ${escapeHtml(st.restPct ?? "\u2014")}% \u00b7 Low ${escapeHtml(st.lowPct ?? "\u2014")}% \u00b7 Medium ${escapeHtml(st.mediumPct ?? "\u2014")}% \u00b7 High ${escapeHtml(st.highPct ?? "\u2014")}% (Peak ${escapeHtml(st.max ?? "\u2014")})
          </p>
        </div>
      `;
    }

    openDetailModal(
      `${cfg.label} trend`,
      `
      <div class="detail-grid tabular">
        ${statBox(id === "hrv" ? "7-day average" : id === "bodyBattery" ? "Current" : "Latest", fmt(id === "hrv" ? stats.avg7 ?? stats.current : stats.current))}
        ${statBox(id === "hrv" ? "Last night" : id === "bodyBattery" ? "Wake peak" : "7-day average", fmt(id === "hrv" ? stats.current : id === "bodyBattery" ? rec.bodyBattery?.wake : stats.avg7))}
        ${statBox(stats.garminBand ? "Garmin baseline" : "Personal baseline", baselineDisplay)}
        ${statBox("Range", values.length ? `${Math.min(...values).toFixed(cfg.digits)}\u2013${Math.max(...values).toFixed(cfg.digits)}${cfg.unit ? ` ${cfg.unit}` : ""}` : "\u2014")}
      </div>
      ${extraHtml}
      <div style="margin-top:14px;">${chart}</div>
      ${recent ? `<h4 class="block-title" style="margin-top:14px;">Recent days</h4><ul class="plain-list">${recent}</ul>` : ""}
      <p class="chart-note">Baseline is the average of your recent synced days. One reading is never a verdict, so look at the direction over several days.</p>
    `
    );
  }

  function buildActivityRowHtml(a, compact = false) {
    const pace = getActivityPace(a);

    const zoneBadge = getActivityZoneBadge(a);
    const subBits = [];
    if (!compact) {
      if (a.trainingLoad) subBits.push(`Load ${a.trainingLoad}`);
      if (a.feel) subBits.push(a.feel);
    }

    const cachedInsight = state.activityInsights?.[a.id];
    const insightTeaserHtml =
      !compact && cachedInsight?.headline
        ? `<div class="activity-insight-teaser"><span class="activity-insight-badge" aria-hidden="true">✦</span><span>${escapeHtml(cachedInsight.headline)}</span></div>`
        : "";

    const silHtml = buildActivitySilhouetteHtml(a, { compact: true });

    return `
      <button class="activity-row activity-card-v2" type="button" data-activity-id="${escapeHtml(a.id)}">
        <div class="act-card-head">
          <div class="act-card-id">
            <span class="act-sport-badge ${a.sport === "running" ? "run" : "bike"}" aria-label="${escapeHtml(formatSportLabel(a.sport))}">${getSportIconSvg(a.sport)}</span>
            <div style="min-width:0;">
              <div class="activity-name">${escapeHtml(a.title || "Untitled activity")}</div>
              <div class="activity-date">${escapeHtml(formatFriendlyDate(a.date))}${subBits.length ? ` · ${escapeHtml(subBits.join(" · "))}` : ""}</div>
            </div>
          </div>
          ${zoneBadge ? `<span class="act-zone-pill tone-${zoneBadge.tone}">${escapeHtml(zoneBadge.label)}</span>` : ""}
        </div>
        <div class="act-card-metrics tabular">
          <div>
            <div class="act-metric-val">${formatKm(a.distanceKm)}</div>
            <div class="act-metric-label">Distance</div>
          </div>
          <div>
            <div class="act-metric-val">${escapeHtml(a.duration || "—")}</div>
            <div class="act-metric-label">Time</div>
          </div>
          <div>
            <div class="act-metric-val">${escapeHtml(pace.val)}</div>
            <div class="act-metric-label">${pace.label}</div>
          </div>
          <div>
            <div class="act-metric-val">${a.avgHrBpm != null ? `${escapeHtml(a.avgHrBpm)} bpm` : "—"}</div>
            <div class="act-metric-label">Avg HR</div>
          </div>
        </div>
        ${silHtml}
        ${insightTeaserHtml}
      </button>
    `;
  }

  const SPORT_FILTERS = [
    { key: "running", label: "Running" },
    { key: "cycling", label: "Cycling" },
    { key: "swimming", label: "Swimming" },
    { key: "other", label: "Other" },
  ];
  const ACTIVITY_PAGE = 10;

  function sportGroup(a) {
    if (a.sport === "running" || a.sport === "cycling") return a.sport;
    return /swim/.test(a.sport || "") ? "swimming" : "other";
  }

  function renderActivities() {
    const all = Array.isArray(state.snapshot.activities) ? state.snapshot.activities : [];

    // Weekly and monthly summaries by sport
    const week = getWindowSummary(7);
    const month = getWindowSummary(30);

    document.getElementById("activities-summaries").innerHTML = `
      <div class="summary-box">
        <div>
          <div class="metric-label">7 Days</div>
          <div style="font-size:1.25rem;font-weight:700;margin-top:2px;" class="tabular">${escapeHtml(formatDurationCompact(week.sec))}</div>
          <div class="section-sub tabular"><span style="white-space:nowrap;">Run ${week.runKm.toFixed(1)} km</span> · <span style="white-space:nowrap;">Bike ${week.bikeKm.toFixed(1)} km</span></div>
        </div>
        <div style="text-align:right;" class="tabular">
          <div style="font-weight:600;">${week.count} ${week.count === 1 ? "activity" : "activities"}</div>
          ${week.load > 0 ? `<div class="section-sub">Load ${week.load}</div>` : ""}
        </div>
      </div>
      <div class="summary-box">
        <div>
          <div class="metric-label">30 Days</div>
          <div style="font-size:1.25rem;font-weight:700;margin-top:2px;" class="tabular">${escapeHtml(formatDurationCompact(month.sec))}</div>
          <div class="section-sub tabular"><span style="white-space:nowrap;">Run ${month.runKm.toFixed(1)} km</span> · <span style="white-space:nowrap;">Bike ${month.bikeKm.toFixed(1)} km</span></div>
        </div>
        <div style="text-align:right;" class="tabular">
          <div style="font-weight:600;">${month.count} ${month.count === 1 ? "activity" : "activities"}</div>
          ${month.load > 0 ? `<div class="section-sub">Load ${month.load}</div>` : ""}
        </div>
      </div>
    `;

    // Only the sports that are in the list get a filter
    const present = SPORT_FILTERS.filter((f) => all.some((a) => sportGroup(a) === f.key));
    if (!present.some((f) => f.key === state.sportFilter)) state.sportFilter = "all";
    const filterBar = document.getElementById("activity-sport-filter");
    filterBar.innerHTML = [{ key: "all", label: "All" }, ...present]
      .map(
        (f) =>
          `<button class="filter-tab ${state.sportFilter === f.key ? "active" : ""}" aria-pressed="${state.sportFilter === f.key}" data-sport="${f.key}" type="button">${f.label}</button>`
      )
      .join("");
    if (window.Fluid && filterBar.offsetParent !== null) window.Fluid.syncSegmentedControl(filterBar);

    const filtered = state.sportFilter === "all" ? all : all.filter((a) => sportGroup(a) === state.sportFilter);
    const left = filtered.length - state.activityLimit;

    document.getElementById("activities-full-feed").innerHTML = filtered.length
      ? filtered.slice(0, state.activityLimit).map((a) => buildActivityRowHtml(a, false)).join("") +
        (left > 0 ? `<button class="btn btn-secondary show-more" type="button" id="btn-more-activities">Show more (${left} left)</button>` : "")
      : `<div class="panel empty-state"><span>No activities synced yet.</span><button class="btn btn-secondary btn-sm" type="button" data-mobile-sync="true">Sync Garmin</button></div>`;
  }

  // Rows that appear, disappear or move are animated instead of the list being redrawn in place
  function renderList(list, html, keyOf) {
    const rows = () =>
      [...list.children].filter((el) => !el.dataset.ghost && keyOf(el)).map((el) => [keyOf(el), el]);
    const box = (el) => ({ el, top: el.offsetTop, left: el.offsetLeft, width: el.offsetWidth });
    const visible = list.offsetParent !== null && !prefersReducedMotion() && Boolean(list.animate);
    list.style.position = "relative";
    const before = new Map(visible ? rows().map(([key, el]) => [key, box(el)]) : []);
    list.innerHTML = html;
    if (!before.size) return;

    const after = new Map(rows());
    const added = [...after.keys()].filter((key) => !before.has(key));
    const removed = [...before.keys()].filter((key) => !after.has(key));
    // A sync that replaces many rows at once is not worth animating
    if (added.length + removed.length > 2) return;

    const timing = {
      duration: 300,
      // Wait for a closing sheet so the change can be seen
      delay: document.body.classList.contains("overlay-open") ? 260 : 0,
      easing: "cubic-bezier(0.32, 0.72, 0, 1)",
      fill: "backwards",
    };
    after.forEach((el, key) => {
      const old = before.get(key);
      if (!old) {
        el.animate([{ opacity: 0, transform: "translateX(28px)" }, { opacity: 1, transform: "none" }], timing);
      } else if (old.top !== el.offsetTop) {
        el.animate([{ transform: `translateY(${old.top - el.offsetTop}px)` }, { transform: "none" }], timing);
      }
    });
    removed.forEach((key) => {
      const { el, top, left, width } = before.get(key);
      el.dataset.ghost = "true";
      el.setAttribute("aria-hidden", "true");
      el.inert = true;
      Object.assign(el.style, { position: "absolute", top: `${top}px`, left: `${left}px`, width: `${width}px`, margin: "0" });
      list.appendChild(el);
      const exit = el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-40px)" }], {
        ...timing,
        duration: 200,
        fill: "both",
      });
      exit.onfinish = () => el.remove();
    });
  }

  // Weekly workout plan
  async function saveProfile(profile) {
    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "Update failed");
      state.snapshot = data.snapshot;
      saveSnapshotToLocal();
      renderAll();
      showBanner("Saved. Your plan and coaching are updated.", "success");
      return true;
    } catch (err) {
      showBanner(`Could not save that: ${err.message}`, "error");
      return false;
    }
  }

  // Goal setup on Today: asked until a goal is chosen or put off
  const SETUP_LATER_KEY = "setup-later";
  const SETUP_GOALS = [
    ["track", "Just tracking", "Show my data and recovery. No plan."],
    ["fitness", "General fitness", "A steady week to stay in shape."],
    ["race", "A race", "Build up to a date on the calendar."],
  ];
  const SETUP_SPORTS = [["running", "Run"], ["cycling", "Ride"], ["swimming", "Swim"], ["strength", "Strength"], ["walking", "Walk or hike"]];
  const SETUP_EXPERIENCE = [["new", "New to it"], ["some", "Some time"], ["years", "Years"]];
  const setup = { open: false, step: "goal", mode: null, sports: [], days: null, experience: null };
  const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

  function setupLater() {
    try {
      return localStorage.getItem(SETUP_LATER_KEY) === "1";
    } catch {
      return false;
    }
  }

  function setupChips(group, options, selected) {
    return `<div class="setup-chips">${options
      .map(([value, label]) => `<button type="button" class="setup-chip" data-setup-${group}="${value}" aria-pressed="${selected.includes(value)}">${label}</button>`)
      .join("")}</div>`;
  }

  function setupHtml() {
    if (setup.step === "goal") {
      return `
        <h2 id="setup-title" class="setup-title" tabindex="-1">What are you training for?</h2>
        <p class="setup-sub">This decides how much the app coaches you. You can change it in Settings.</p>
        <div class="setup-options">${SETUP_GOALS.map(
          ([value, label, text]) => `<button type="button" class="setup-option" data-setup-goal="${value}"><strong>${label}</strong><span>${text}</span></button>`
        ).join("")}</div>
        <button type="button" class="setup-link" data-setup-later="1">Not now</button>`;
    }
    if (setup.step === "race") {
      return `
        <h2 id="setup-title" class="setup-title" tabindex="-1">When is your race?</h2>
        <p class="setup-sub">Add it and your plan builds toward the date.</p>
        <div class="setup-actions">
          <button type="button" class="btn btn-primary" data-open-race-form="new" data-setup-close="1">Add my race</button>
          <button type="button" class="setup-link" data-setup-close="1">Later</button>
        </div>`;
    }
    return `
      <h2 id="setup-title" class="setup-title" tabindex="-1">What do you do?</h2>
      <p class="setup-sub">Plans only use the sports you pick.</p>
      ${setupChips("sport", SETUP_SPORTS, setup.sports)}
      <p class="setup-label">Training days a week</p>
      ${setupChips("days", [1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), String(n)]), setup.days ? [setup.days] : [])}
      <p class="setup-label">How long have you trained?</p>
      ${setupChips("experience", SETUP_EXPERIENCE, setup.experience ? [setup.experience] : [])}
      <div class="setup-actions">
        <button type="button" class="btn btn-primary" data-setup-save="1">Save</button>
        <button type="button" class="setup-link" data-setup-back="1">Back</button>
      </div>`;
  }

  // Swaps the card's step, easing its height and sliding the new content in.
  function showSetupStep(step, direction = 1) {
    const card = document.getElementById("setup-card");
    const from = card.offsetHeight;
    setup.step = step;
    card.innerHTML = setupHtml();
    card.querySelector("#setup-title").focus({ preventScroll: true });
    const still = prefersReducedMotion();
    if (!still) {
      card.animate([{ height: `${from}px` }, { height: `${card.offsetHeight}px` }], { duration: 280, easing: EASE_OUT });
    }
    [...card.children].forEach((child, i) =>
      child.animate(
        [{ opacity: 0, transform: still ? "none" : `translateX(${direction * 16}px)` }, { opacity: 1, transform: "none" }],
        { duration: 260, delay: still ? 0 : i * 30, easing: EASE_OUT, fill: "backwards" }
      )
    );
  }

  function closeSetup() {
    const card = document.getElementById("setup-card");
    setup.open = false;
    const still = prefersReducedMotion();
    const anim = card.animate(
      still
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [{ height: `${card.offsetHeight}px`, opacity: 1 }, { height: "0px", opacity: 0, paddingTop: 0, paddingBottom: 0, marginBottom: 0 }],
      { duration: 240, easing: EASE_OUT }
    );
    const done = () => {
      if (setup.open) return;
      card.hidden = true;
      card.innerHTML = "";
      anim.cancel();
    };
    anim.onfinish = done;
    // A backgrounded page pauses animations, so never rely on them to close the card
    setTimeout(done, 400);
  }

  function renderSetupCard() {
    const card = document.getElementById("setup-card");
    const snap = state.snapshot;
    if (!card || !snap?.syncedAt) return;
    const chosen = Boolean(snap.athlete?.profile?.mode);
    if (setup.open) {
      // Chosen in Settings while the card was still asking
      if (chosen && setup.step === "goal") closeSetup();
      return;
    }
    if (chosen || setupLater() || !card.hidden) return;
    setup.open = true;
    setup.step = "goal";
    // Start from the sports already recorded
    const done = new Set((snap.activities || []).map((a) => a.sport));
    setup.sports = SETUP_SPORTS.map(([value]) => value).filter((value) => done.has(value));
    card.innerHTML = setupHtml();
    card.hidden = false;
    card.animate(
      prefersReducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }],
      { duration: 360, easing: EASE_OUT }
    );
  }

  async function handleSetupClick(event) {
    const button = event.target.closest("button");
    if (!button) return;
    const d = button.dataset;
    if (d.setupLater) {
      try {
        localStorage.setItem(SETUP_LATER_KEY, "1");
      } catch {
        // private browsing: the card returns next time
      }
      closeSetup();
    } else if (d.setupGoal) {
      setup.mode = d.setupGoal;
      if (setup.mode !== "track") return showSetupStep("sports");
      setup.open = false;
      if (await saveProfile({ mode: "track" })) closeSetup();
      else setup.open = true;
    } else if (d.setupSport) {
      setup.sports = setup.sports.includes(d.setupSport) ? setup.sports.filter((s) => s !== d.setupSport) : [...setup.sports, d.setupSport];
      button.setAttribute("aria-pressed", setup.sports.includes(d.setupSport));
    } else if (d.setupDays || d.setupExperience) {
      const key = d.setupDays ? "days" : "experience";
      const value = d.setupDays || d.setupExperience;
      setup[key] = setup[key] === value ? null : value;
      button.parentElement.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b === button && setup[key] === value));
    } else if (d.setupBack) {
      showSetupStep("goal", -1);
    } else if (d.setupSave) {
      button.disabled = true;
      const saved = await saveProfile({ mode: setup.mode, sports: setup.sports, days: setup.days, experience: setup.experience });
      if (!saved) {
        button.disabled = false;
        return;
      }
      const hasRace = (state.snapshot.athlete?.goals || []).some((g) => g.date && daysUntil(g.date) >= 0);
      if (setup.mode === "race" && !hasRace) showSetupStep("race");
      else closeSetup();
    } else if (d.setupClose) {
      closeSetup();
    }
  }

  function renderWorkouts() {
    const allWorkouts = Array.isArray(state.snapshot.workouts) ? state.snapshot.workouts : [];
    const todayIso = getEffectiveTodayIso(state.snapshot);
    const startMs = mondayOf(todayIso);
    const monIso = startMs != null ? isoFromMs(startMs) : "";
    const sunIso = startMs != null ? isoFromMs(startMs + 6 * 86400000) : "";

    const weekWorkouts =
      monIso && sunIso
        ? allWorkouts
            .filter((w) => !w.date || (w.date >= monIso && w.date <= sunIso))
            .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
        : allWorkouts;

    const done = weekWorkouts.filter((w) => w.completed).length;

    // Tracking only has no plan to be behind on
    const tracking = state.snapshot.verdict?.profile?.mode === "track";
    const progressTag = document.getElementById("workout-progress-tag");
    progressTag.hidden = tracking;
    const count = `${done} / ${weekWorkouts.length} completed`;
    const changed = progressTag.textContent !== count;
    progressTag.textContent = count;
    if (changed && progressTag.getClientRects().length) window.Fluid?.reveal(progressTag, { distance: 6, duration: 220 });
    const strip = document.getElementById("plan-week-strip");
    if (strip && window.strideWeek) strip.innerHTML = window.strideWeek.strip(state.snapshot, todayIso);
    const raceDates = new Set((state.snapshot.athlete?.goals || []).map((g) => g.date));

    const listHtml = weekWorkouts.length
      ? weekWorkouts
          .map((w) => {
            const tagTone = w.sport === "running" ? "tag-success" : w.sport === "cycling" ? "tag-info" : "tag-primary";
            const dayText = w.date ? `${w.date === todayIso ? "Today" : w.day || ""} \u00b7 ${formatShortDate(w.date)}` : w.day || "";
            return `
              <li class="workout-row ${w.completed ? "completed" : ""}${w.date === todayIso ? " is-today" : ""}${raceDates.has(w.date) ? " is-race" : ""}" data-row-date="${escapeHtml(w.date || "")}">
                <input
                  class="workout-check"
                  type="checkbox"
                  data-workout-id="${escapeHtml(w.id)}"
                  ${w.completed ? "checked" : ""}
                  aria-label="Mark ${escapeHtml(w.title)} complete"
                />
                <div class="wk-body wk-body-clickable" role="button" tabindex="0" data-open-workout-sheet="${escapeHtml(w.id)}">
                  <div class="wk-top">
                    <span class="wk-day tabular">${escapeHtml(dayText)}</span>
                    <span class="tag ${tagTone}">${escapeHtml(formatSportLabel(w.sport))}</span>
                    <span class="wk-title">${escapeHtml(w.title)}</span>
                  </div>
                  ${w.target ? `<div class="wk-target">${escapeHtml(w.target)}</div>` : ""}
                  ${buildWorkoutSilhouetteHtml(w, { compact: true })}
                  ${w.why && w.date === todayIso ? `<div class="wk-why">Why: ${escapeHtml(w.why)}</div>` : ""}
                </div>
              </li>
            `;
          })
          .join("")
      : tracking
        ? `<li class="empty-state"><span>Tracking only. Add your own workouts, or set a goal in Settings for a plan.</span></li>`
        : `<li class="empty-state"><span>No workouts scheduled for this week yet.</span><button class="btn btn-secondary btn-sm" type="button" data-open-coach="true">Ask Coach to build this week</button></li>`;
    renderList(document.getElementById("workout-list"), listHtml, (row) => row.querySelector("[data-open-workout-sheet]")?.dataset.openWorkoutSheet);
  }

  function factList(facts) {
    return facts.length ? `<dl>${facts.map((f) => `<div><dt>${f.label}</dt><dd>${escapeHtml(f.text)}</dd></div>`).join("")}</dl>` : "";
  }

  function buildChatHtml({ isDrawer }) {
    const sub = state.health.geminiConfigured
      ? "Coach ready"
      : "Coach not configured on server";

    const activeThread = state.threads.find((t) => t.id === state.activeThreadId);
    const headerTitle = activeThread ? activeThread.title : "New chat";

    const snap = state.snapshot || {};
    const ts = snap.trainingStatus || {};
    const racing = (snap.verdict?.profile?.mode || "race") === "race";
    const aRace = racing ? (snap.athlete?.goals || []).find((g) => g.type === "a-race" && daysUntil(g.date) >= 0) : null;
    const briefing = window.CoachBriefing.buildBriefing(snap, getEffectiveTodayIso(snap));
    const synced = snap.syncedAt
      ? new Date(snap.syncedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
      : "";

    // Once a conversation starts, the briefing shrinks to one line above it.
    const contextStripHtml = state.chatMessages.length
      ? `<div class="coach-context-strip"><span>Today: <strong>${escapeHtml(briefing.session)}</strong></span></div>`
      : "";

    const historyPanelHtml =
      state.historyOpen
        ? `
      <div class="thread-history-panel">
        ${
          state.threads.length === 0
            ? `<div class="section-sub" style="padding:8px 10px;">No saved chats yet. Your conversations sync automatically across devices.</div>`
            : state.threads
                .map((t) => {
                  const isActive = t.id === state.activeThreadId;
                  const count = (t.messages || []).length;
                  const dateLabel = t.updatedAt ? formatFriendlyDate(t.updatedAt.slice(0, 10)) : "";
                  return `
                    <div class="thread-item ${isActive ? "active" : ""}">
                      <button class="thread-select-btn" type="button" data-select-thread="${escapeHtml(t.id)}">
                        <div class="thread-title">${escapeHtml(t.title)}</div>
                        <div class="thread-meta">${escapeHtml(dateLabel)} · ${count} msg${count === 1 ? "" : "s"}</div>
                      </button>
                      <button class="thread-delete-btn" type="button" data-delete-thread="${escapeHtml(t.id)}" aria-label="Delete thread" title="Delete thread">✕</button>
                    </div>
                  `;
                })
                .join("")
        }
      </div>
    `
        : "";

    const brandMarkSvg = `<svg width="15" height="15" viewBox="0 0 100 100" fill="none"><path d="M27 23H77L72 37H22L27 23Z" fill="currentColor"></path><path d="M21 43H64L59 57H16L21 43Z" fill="var(--brand-volt)"></path><path d="M15 63H73L68 77H10L15 63Z" fill="currentColor"></path></svg>`;

    let streamInnerHtml = "";
    if (state.chatMessages.length === 0 && !state.isSendingChat) {
      const ask = [
        { label: "Why this call today?", sub: "The numbers behind it, in plain words", prompt: "Why was today's workout chosen, based on my latest Garmin load and recovery? Explain it simply." },
        ...buildDynamicQuickPrompts(),
      ];
      const cardsHtml = ask
        .map(
          (p) =>
            `<button class="starter-card" type="button" data-quick-prompt="${escapeHtml(p.prompt)}"><span class="starter-card-title">${escapeHtml(
              p.label
            )}</span><span class="starter-card-sub">${escapeHtml(p.sub)}</span></button>`
        )
        .join("");

      streamInnerHtml = `
        <div class="coach-welcome">
          <section class="coach-brief" aria-label="Today’s briefing">
            <p class="coach-brief-date">${briefing.date ? escapeHtml(formatFriendlyDate(briefing.date)) : "Today"}</p>
            <h2>${escapeHtml(briefing.title)}</h2>
            <p class="coach-brief-session">${briefing.session === briefing.title ? "" : `<strong>${escapeHtml(briefing.session)}</strong>`}${briefing.detail ? `<span>${escapeHtml(briefing.detail)}</span>` : ""}</p>
            ${briefing.reasons.length ? `<ul>${briefing.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>` : ""}
            ${
              briefing.facts.length
                ? `<details class="coach-more"><summary>Race, recovery and plan</summary>
                    ${factList(briefing.facts)}
                    ${synced ? `<p class="coach-brief-date">From Garmin data synced ${escapeHtml(synced)}</p>` : ""}
                  </details>`
                : ""
            }
          </section>
          <h3 class="coach-ask-title">Ask Coach</h3>
          <div class="starter-grid">${cardsHtml}</div>
        </div>
      `;
    } else {
      const messagesHtml = state.chatMessages
        .map((m, idx) => {
          const isUser = m.role === "user";
          if (isUser) {
            return `<div class="chat-row user"><div class="chat-bubble user"><div class="chat-text">${escapeHtml(
              m.content.trim()
            )}</div></div></div>`;
          }
          const { prose, proposal } = extractPlanProposal(m.content);
          const proposalKey = `${state.activeThreadId || "local"}-${idx}`;
          const proposalHtml = proposal ? buildPlanProposalCardHtml(proposal, proposalKey) : "";
          return `<div class="chat-row assistant"><span class="coach-avatar" aria-hidden="true">${brandMarkSvg}</span><div class="chat-bubble assistant"><div class="chat-meta-row"><span class="chat-sender"><span class="chat-sender-mark" aria-hidden="true">${brandMarkSvg}</span>Coach</span><button class="chat-copy-btn" type="button" data-copy-msg="${idx}">Copy</button></div><div class="chat-text">${formatCoachMarkdown(
            prose
          )}</div>${proposalHtml}</div></div>`;
        })
        .join("");

      const streamingInner = state.streamingText
        ? `<div class="chat-text" data-streaming-body="true">${formatCoachMarkdown(
            extractPlanProposal(state.streamingText).prose
          )}</div>`
        : `<div class="chat-text" data-streaming-body="true"><div class="typing-dots" aria-label="Coach is thinking"><span></span><span></span><span></span></div></div>`;

      const loadingHtml = state.isSendingChat
        ? `<div class="chat-row assistant"><span class="coach-avatar" aria-hidden="true">${brandMarkSvg}</span><div class="chat-bubble assistant"><div class="chat-meta-row"><span class="chat-sender"><span class="chat-sender-mark" aria-hidden="true">${brandMarkSvg}</span>Coach</span></div>${streamingInner}</div></div>`
        : "";

      const lastMsg = state.chatMessages[state.chatMessages.length - 1];
      let followUpsHtml = "";
      if (!state.isSendingChat && lastMsg && lastMsg.role !== "user") {
        const acwrVal = toNum(ts.acwr);
        const trackingOnly = snap.verdict?.profile?.mode === "track";
        const chips = [
          !trackingOnly && {
            label: "Adjust tomorrow's workout",
            prompt: "Based on this, should we adjust tomorrow's planned session? If yes, update my plan.",
          },
          acwrVal > 1.3
            ? {
                label: "How to bring load down safely?",
                prompt: "My load ratio is elevated. What should the next 3 days look like to absorb this training without losing momentum?",
              }
            : {
                label: aRace ? `Am I on track for ${getShortRaceLabel(aRace)}?` : "How is my fitness trending?",
                prompt: aRace
                  ? `How does my current training line up with ${aRace.name} (${aRace.distance}, target ${aRace.targetTime || "none set"}, ${daysUntil(aRace.date)} days away)?`
                  : "How has my fitness changed over the last four weeks, and what should I work on next?",
              },
          {
            label: "Recovery checklist",
            prompt: "Give me a concise recovery and fueling checklist for the next 24 hours based on today's Garmin metrics.",
          },
        ].filter(Boolean);
        followUpsHtml = `<div class="chat-followups" aria-label="Suggested follow-ups">${chips
          .map(
            (c) =>
              `<button class="chat-followup-chip" type="button" data-quick-prompt="${escapeHtml(c.prompt)}">${escapeHtml(c.label)}</button>`
          )
          .join("")}</div>`;
      }

      streamInnerHtml = messagesHtml + loadingHtml + followUpsHtml;
    }

    const errorHtml = state.chatError
      ? `<div class="chat-error" role="alert">
          <span class="chat-error-text">${escapeHtml(state.chatError)}</span>
          ${
            state.lastFailedPrompt
              ? `<button class="btn btn-secondary btn-sm chat-retry-btn" type="button" data-retry-chat="true">Resend message</button>`
              : ""
          }
        </div>`
      : "";

    const composerBtnHtml = state.isSendingChat
      ? `<button class="chat-send-btn is-stop" type="button" data-stop-chat="true" aria-label="Stop generating" title="Stop generating">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5"></rect></svg>
        </button>`
      : `<button class="chat-send-btn" type="submit" aria-label="Send message">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>
        </button>`;

    return `
      <div class="coach-head">
        <div style="min-width:0;">
          <h3 style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(headerTitle)}</h3>
          <p class="coach-head-sub">${escapeHtml(sub)}</p>
        </div>
        <div class="coach-head-actions">
          <button class="btn btn-ghost btn-sm coach-action-btn" type="button" data-toggle-history="true" aria-label="Chat history">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><polyline points="12 7 12 12 15.5 14"></polyline></svg>
            <span>History${state.threads.length > 0 ? ` (${state.threads.length})` : ""}</span>
          </button>
          ${
            state.chatMessages.length > 0
              ? `<button class="icon-btn coach-new-btn" type="button" data-new-chat="true" aria-label="New chat" title="New chat"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg></button>`
              : ""
          }
          ${isDrawer ? `<button class="icon-btn" type="button" data-close-drawer="true" aria-label="Close coach drawer"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>` : ""}
        </div>
      </div>
      ${historyPanelHtml}
      ${contextStripHtml}
      <div class="chat-stream-wrap">
        <div class="chat-stream" data-chat-stream="true">${streamInnerHtml}</div>
        <button class="chat-scroll-bottom-btn" type="button" data-scroll-chat-bottom="true" aria-label="Jump to latest message" title="Jump to latest">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline></svg>
          <span>Latest</span>
        </button>
      </div>
      ${errorHtml}
      <div class="chat-composer-wrap">
        <form class="chat-composer" data-chat-form="true">
          <textarea rows="1" maxlength="4000" enterkeyhint="send" aria-label="Message Coach" placeholder="Message Coach…" data-chat-input="true"></textarea>
          ${composerBtnHtml}
        </form>
      </div>
    `;
  }

  function isChatNearBottom(el, threshold = 96) {
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
  }

  function updateChatScrollButton(streamEl) {
    const wrap = streamEl?.closest(".chat-stream-wrap");
    const btn = wrap?.querySelector("[data-scroll-chat-bottom]");
    if (!btn || !streamEl) return;
    const canScroll = streamEl.scrollHeight - streamEl.clientHeight > 120;
    const awayFromBottom = !isChatNearBottom(streamEl, 110);
    btn.classList.toggle("is-visible", canScroll && awayFromBottom);
  }

  function scrollChatToBottom(target = null, { smooth = false } = {}) {
    const streams = target
      ? target.matches?.("[data-chat-stream]")
        ? [target]
        : [...target.querySelectorAll("[data-chat-stream]")]
      : [...document.querySelectorAll("[data-chat-stream]")];

    const run = () => {
      streams.forEach((el) => {
        if (!el || el.clientHeight === 0) return;
        delete el.dataset.userScrolledUp;
        // The briefing is read from the top; only a conversation follows the latest line.
        if (el.querySelector(".coach-welcome")) {
          el.scrollTop = 0;
          return;
        }
        if (smooth && !prefersReducedMotion()) {
          el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
        } else {
          el.scrollTop = el.scrollHeight;
        }
        updateChatScrollButton(el);
      });
    };
    run();
    requestAnimationFrame(() => {
      run();
      requestAnimationFrame(run);
    });
  }

  function updateStreamingNodes(text) {
    const { prose } = extractPlanProposal(text);
    const html = formatCoachMarkdown(prose);
    document.querySelectorAll("[data-streaming-body]").forEach((el) => {
      el.innerHTML = html;
    });
    document.querySelectorAll("[data-chat-stream]").forEach((el) => {
      if (el.dataset.userScrolledUp !== "true") {
        el.scrollTop = el.scrollHeight;
      }
      updateChatScrollButton(el);
    });
  }

  function renderChatMounts() {
    const drawerMount = document.getElementById("coach-drawer-mount");
    const embeddedMount = document.getElementById("coaching-embedded-mount");
    const activeEl = document.activeElement;
    if (activeEl && (drawerMount?.contains(activeEl) || embeddedMount?.contains(activeEl))) {
      activeEl.blur?.();
    }
    drawerMount.innerHTML = buildChatHtml({ isDrawer: true });
    embeddedMount.innerHTML = buildChatHtml({ isDrawer: false });
    document.getElementById("topbar-new-chat").hidden = !state.chatMessages.length;
    scrollChatToBottom();
  }

  function stopChatStream() {
    if (state.chatAbortController) {
      state.chatAbortController.abort();
    }
  }

  let chipOrigin = null;

  // The message starts where the tapped prompt was and settles into the thread.
  function flyPromptIntoThread() {
    const origin = chipOrigin;
    chipOrigin = null;
    if (!origin || Date.now() - origin.at > 1000 || prefersReducedMotion()) return;
    requestAnimationFrame(() => {
      const root = origin.host || document.getElementById("coaching-embedded-mount");
      const bubble = [...(root?.querySelectorAll(".chat-row.user .chat-bubble") || [])].pop();
      if (!bubble?.animate) return;
      const to = bubble.getBoundingClientRect();
      bubble.animate(
        [
          { transform: `translate(${origin.box.left - to.left}px, ${origin.box.top - to.top}px)`, opacity: 0.35 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 320, easing: EASE_OUT }
      );
    });
  }

  async function sendChatMessage(text, { isRetry = false } = {}) {
    const trimmed = String(text || "").trim();
    if (!trimmed || state.isSendingChat) return;
    // Set before the pause below, so a second send cannot slip in during it.
    state.isSendingChat = true;

    // On iOS WebKit, blurring the focused textarea and yielding a tick before
    // innerHTML replaces it prevents the native ^ v ✓ accessory bar from
    // being orphaned and elevating the fixed bottom nav bar.
    const activeEl = document.activeElement;
    if (activeEl && activeEl.matches?.("textarea, input")) {
      activeEl.blur?.();
      await new Promise((r) => setTimeout(r, 60));
    }

    state.chatError = "";
    state.historyOpen = false;
    if (isRetry) {
      const last = state.chatMessages[state.chatMessages.length - 1];
      if (last && last.stopped) {
        state.chatMessages.pop();
      }
      const prev = state.chatMessages[state.chatMessages.length - 1];
      if (!prev || prev.role !== "user" || String(prev.content || "").trim() !== trimmed) {
        state.chatMessages.push({ role: "user", content: trimmed });
      }
    } else {
      state.chatMessages.push({ role: "user", content: trimmed });
    }
    state.lastFailedPrompt = trimmed;
    state.streamingText = "";
    state.chatAbortController = new AbortController();
    saveChatToLocal();
    renderChatMounts();
    flyPromptIntoThread();

    try {
      const res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: state.chatAbortController.signal,
        body: JSON.stringify({
          threadId: state.activeThreadId,
          message: trimmed,
          retry: isRetry,
          autoApply: isAutoApplyEnabled(),
        }),
      });

      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Chat request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let currentEvent = "message";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) {
            currentEvent = "message";
            continue;
          }
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
            continue;
          }
          if (!line.startsWith("data:")) continue;
          let payload;
          try {
            payload = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }

          if (currentEvent === "meta" && payload.threadId) {
            state.activeThreadId = payload.threadId;
          } else if (currentEvent === "delta" && payload.text) {
            state.streamingText += payload.text;
            updateStreamingNodes(state.streamingText);
          } else if (currentEvent === "done" && payload.thread) {
            state.activeThreadId = payload.thread.id;
            state.chatMessages = [...(payload.thread.messages || [])];
            state.lastFailedPrompt = "";
            const idx = state.threads.findIndex((t) => t.id === payload.thread.id);
            if (idx >= 0) {
              state.threads.splice(idx, 1);
            }
            state.threads.unshift(payload.thread);
            saveChatToLocal();
            if (payload.appliedSnapshot) {
              const lastIdx = state.chatMessages.length - 1;
              const proposalKey = `${state.activeThreadId || "local"}-${lastIdx}`;
              state.appliedProposals[proposalKey] = "auto";
              if (payload.undoState) state.proposalUndos[proposalKey] = payload.undoState;
              state.snapshot = payload.appliedSnapshot;
              saveSnapshotToLocal();
              haptic(12);
              renderAll();
              showBanner("Coach updated your plan automatically.", "success");
            } else if (payload.truncated) {
              showBanner(
                "Coach reply hit the output limit and was cut off. Ask Coach to finish or apply the schedule change.",
                "warn"
              );
            } else if (payload.planSkippedReason) {
              showBanner(payload.planSkippedReason, "warn");
            }
          } else if (currentEvent === "error") {
            throw new Error(payload.error || "Streaming error");
          }
        }
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        const partial = extractPlanProposal(state.streamingText).prose.trim();
        if (partial) {
          state.chatMessages.push({
            role: "assistant",
            content: `${partial}\n\n*(Response stopped)*`,
            stopped: true,
          });
          saveChatToLocal();
        }
        state.chatError = "";
      } else {
        state.chatError = "Coach didn't respond. Check your connection and resend.";
      }
    } finally {
      state.chatAbortController = null;
      state.streamingText = "";
      state.isSendingChat = false;
      renderChatMounts();
    }
  }

  function parseRouteHash() {
    const raw = String(window.location.hash || "").replace(/^#/, "").trim();
    if (!raw) return { view: "overview", raceId: null };
    if (raw.startsWith("race/")) {
      const id = decodeURIComponent(raw.slice(5));
      if (id) return { view: "race", raceId: id };
      return { view: "races", raceId: null };
    }
    const valid = ["overview", "training", "activities", "races", "coaching"];
    if (valid.includes(raw)) return { view: raw, raceId: null };
    return { view: "overview", raceId: null };
  }

  function applyRouteFromHash({ replaceHash = false } = {}) {
    const { view, raceId } = parseRouteHash();
    if (!replaceHash && view === state.activeView && (view !== "race" || raceId === state.activeRaceId)) {
      return;
    }
    if (view === "race" && raceId) {
      const goals = state.snapshot?.athlete?.goals || [];
      if (goals.some((g) => g.id === raceId)) {
        state.activeRaceId = raceId;
        renderRaceDetail();
        switchView("race", { updateHash: replaceHash, replaceHash, scrollTop: true });
        return;
      }
      switchView("races", { updateHash: true, replaceHash: true, scrollTop: true });
      return;
    }
    switchView(view, { updateHash: replaceHash, replaceHash, scrollTop: true });
  }

  function syncTopnavScroll() {
    const topnav = document.querySelector(".topnav");
    if (!topnav) return;
    topnav.classList.toggle("is-scrolled", window.scrollY > 4 || state.activeView === "coaching");
    const view = document.getElementById(`view-${state.activeView}`);
    // On phones a detail screen's back button lives in the bar
    const source = view?.querySelector("[data-back]");
    const back = document.getElementById("topbar-back");
    back.hidden = !source;
    if (source) {
      back.textContent = source.textContent.trim();
      back.dataset.nav = source.dataset.nav;
    }
    topnav.classList.toggle("has-back", Boolean(source));
    topnav.classList.toggle("on-coach", state.activeView === "coaching");
  }

  function switchView(viewName, { updateHash = true, replaceHash = false, scrollTop = true, animate = true } = {}) {
    const valid = ["overview", "training", "activities", "activity", "races", "race", "coaching"];
    if (!valid.includes(viewName)) return;
    cancelSwipe();
    const prevView = state.activeView;
    if (prevView === "activities" && viewName === "activity") {
      state.activitiesScrollY = window.scrollY || 0;
    }
    state.activeView = viewName;

    const titles = {
      overview: "Today",
      training: "Plan",
      activities: "Activities",
      activity: "Activity",
      races: "Races",
      race: "Race Plan",
      coaching: "Coach",
    };
    const pageLabel = document.getElementById("topbar-page-label");
    const pageTitle = titles[viewName] || "Today";
    if (pageLabel) pageLabel.textContent = pageTitle;
    document.title = `${pageTitle} · Endurance Coach`;

    valid.forEach((v) => {
      const section = document.getElementById(`view-${v}`);
      if (!section) return;
      section.classList.remove("view-enter-push", "view-enter-pop", "view-enter-tab-left", "view-enter-tab-right");
      section.classList.toggle("hidden", v !== viewName);
    });

    document.querySelectorAll(".stride-nav-link").forEach((btn) => {
      const target = btn.getAttribute("data-nav");
      const active =
        target === viewName ||
        (viewName === "race" && target === "races") ||
        (viewName === "activity" && target === "activities");
      btn.classList.toggle("active", active);
    });

    // Fluid directional slide/fade for tab & detail navigation
    if (animate && !prefersReducedMotion() && prevView !== viewName) {
      const targetSection = document.getElementById(`view-${viewName}`);
      const tabOrder = ["overview", "training", "activities", "races", "coaching"];
      let animClass = "";
      if (viewName === "race" || viewName === "activity") {
        animClass = "view-enter-push";
      } else if ((prevView === "race" && viewName === "races") || (prevView === "activity" && viewName === "activities")) {
        animClass = "view-enter-pop";
      } else {
        const fromIdx = tabOrder.indexOf(prevView === "race" ? "races" : prevView === "activity" ? "activities" : prevView);
        const toIdx = tabOrder.indexOf(viewName);
        if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
          animClass = toIdx > fromIdx ? "view-enter-tab-right" : "view-enter-tab-left";
        }
      }
      if (targetSection && animClass) {
        targetSection.classList.add(animClass);
        const cleanup = () =>
          targetSection.classList.remove("view-enter-push", "view-enter-pop", "view-enter-tab-left", "view-enter-tab-right");
        targetSection.addEventListener("animationend", cleanup, { once: true });
        setTimeout(cleanup, 320);
      }
    }

    if (animate && prevView !== viewName) queueMicrotask(() => staggerView(viewName));

    document.querySelectorAll("[data-nav]").forEach((el) => {
      if (
        el.classList.contains("nav-link") ||
        el.classList.contains("side-nav-btn") ||
        el.classList.contains("mobile-nav-btn")
      ) {
        let activeKey = viewName;
        if (viewName === "activity") activeKey = "activities";
        else if (viewName === "race") activeKey = "races";
        const isCurrent = el.dataset.nav === activeKey;
        el.classList.toggle("active", isCurrent);
        if (isCurrent) el.setAttribute("aria-current", "page");
        else el.removeAttribute("aria-current");
      }
    });

    if (updateHash) {
      const nextHash =
        viewName === "race" && state.activeRaceId
          ? `#race/${encodeURIComponent(state.activeRaceId)}`
          : `#${viewName}`;
      if (window.location.hash !== nextHash) {
        try {
          if (replaceHash) history.replaceState(null, "", nextHash);
          else history.pushState(null, "", nextHash);
        } catch {
          window.location.hash = nextHash;
        }
      }
    }

    if (prevView === "activity" && viewName === "activities" && state.activitiesScrollY != null) {
      window.scrollTo({ top: state.activitiesScrollY, behavior: "auto" });
    } else if (scrollTop) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    syncTopnavScroll();
    if (viewName === "coaching") {
      scrollChatToBottom(document.getElementById("coaching-embedded-mount"));
    }
    if (window.Fluid) {
      const mobileNav = document.querySelector(".mobile-nav");
      if (mobileNav && mobileNav.getClientRects().length) {
        window.Fluid.syncSegmentedControl(mobileNav, { animate: prevView !== viewName });
      }
      requestAnimationFrame(() => {
        document.querySelectorAll(".seg, .filter-tabs").forEach((el) => {
          if (el.offsetParent !== null) window.Fluid.syncSegmentedControl(el, { animate: false });
        });
      });
    }
  }

  function prefillChatInput(container, text) {
    const input = container?.querySelector("[data-chat-input]");
    if (!input) return;
    if (text) {
      input.value = text;
      input.style.height = "auto";
      input.style.height = `${Math.min(132, input.scrollHeight)}px`;
    }
    if (prefillFocusTimer) clearTimeout(prefillFocusTimer);
    prefillFocusTimer = setTimeout(() => {
      prefillFocusTimer = null;
      if (input.isConnected && (!container.classList.contains("coach-drawer") || state.drawerOpen)) {
        input.focus();
      }
    }, 120);
  }

  function openCoach(prefillText = "") {
    closeModal("activity-modal", { restoreFocus: false });
    closeModal("settings-modal", { restoreFocus: false });
    if (isMobileViewport()) {
      closeCoachDrawer({ restoreFocus: false });
      switchView("coaching");
      prefillChatInput(document.getElementById("coaching-embedded-mount"), prefillText);
    } else {
      openCoachDrawer(prefillText);
    }
  }

  const drawerAnim = { spring: null, x: 0, closing: false };

  function applyDrawerPosition(drawer, backdrop, x, width) {
    const w = Math.max(240, Number(width) || drawer?.offsetWidth || 460);
    if (drawer) {
      drawer.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`;
    }
    if (backdrop) {
      const progress = Math.max(0, Math.min(1, 1 - x / w));
      backdrop.style.opacity = progress.toFixed(3);
    }
  }

  function resetDrawerSpring(drawer, backdrop) {
    if (drawerAnim.spring) {
      drawerAnim.spring.stop();
      drawerAnim.spring = null;
    }
    drawerAnim.x = 0;
    drawerAnim.closing = false;
    if (drawer) {
      drawer.classList.remove("is-spring-driven", "is-dragging");
      drawer.style.transform = "";
    }
    if (backdrop) {
      backdrop.classList.remove("is-spring-driven");
      backdrop.style.opacity = "";
    }
  }

  function openCoachDrawer(prefillText = "") {
    const drawer = document.getElementById("coach-drawer");
    const backdrop = document.getElementById("drawer-backdrop");
    if (!drawer || !backdrop) return;

    const wasOpen = state.drawerOpen || drawer.classList.contains("open");
    if (!wasOpen && document.activeElement instanceof HTMLElement) {
      lastDrawerOpener = document.activeElement;
    }

    const width = drawer.offsetWidth || Math.min(460, window.innerWidth);
    let fromX = wasOpen ? 0 : width;
    let fromVel = 0;
    if (drawerAnim.spring) {
      fromX = drawerAnim.spring.current();
      fromVel = drawerAnim.spring.currentVelocity();
      drawerAnim.spring.stop();
      drawerAnim.spring = null;
    } else if (wasOpen && window.Fluid) {
      fromX = window.Fluid.getCurrentTranslate(drawer).x;
    }

    state.drawerOpen = true;
    drawerAnim.closing = false;
    backdrop.classList.add("open");
    drawer.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    drawer.inert = false;
    syncOverlayBodyLock();

    if (window.Fluid && !prefersReducedMotion()) {
      drawer.classList.add("is-spring-driven");
      backdrop.classList.add("is-spring-driven");
      drawerAnim.x = fromX;
      applyDrawerPosition(drawer, backdrop, fromX, width);
      drawerAnim.spring = window.Fluid.animateSpring({
        from: fromX,
        to: 0,
        velocity: fromVel,
        damping: 1.0,
        response: 0.32,
        onUpdate: (x) => {
          drawerAnim.x = x;
          applyDrawerPosition(drawer, backdrop, x, width);
        },
        onComplete: () => {
          drawerAnim.spring = null;
          drawerAnim.x = 0;
          applyDrawerPosition(drawer, backdrop, 0, width);
        },
      });
    } else {
      resetDrawerSpring(drawer, backdrop);
    }

    scrollChatToBottom(drawer);
    prefillChatInput(drawer, prefillText);
  }

  function finishDrawerClose(drawer, backdrop, { restoreFocus = true } = {}) {
    backdrop.classList.remove("open");
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    drawer.inert = true;
    resetDrawerSpring(drawer, backdrop);
    syncOverlayBodyLock();
    if (restoreFocus && lastDrawerOpener && lastDrawerOpener.isConnected) {
      lastDrawerOpener.focus({ preventScroll: true });
      lastDrawerOpener = null;
    }
  }

  function closeCoachDrawer({ restoreFocus = true, velocity = 0 } = {}) {
    if (prefillFocusTimer) {
      clearTimeout(prefillFocusTimer);
      prefillFocusTimer = null;
    }
    const drawer = document.getElementById("coach-drawer");
    const backdrop = document.getElementById("drawer-backdrop");
    if (!drawer || !backdrop) return;
    const wasOpen = state.drawerOpen || drawer.classList.contains("open");
    state.drawerOpen = false;
    if (!wasOpen) {
      resetDrawerSpring(drawer, backdrop);
      return;
    }

    const width = (drawer.offsetWidth || Math.min(460, window.innerWidth)) + 16;
    let fromX = drawerAnim.x;
    let fromVel = Number(velocity) || 0;
    if (drawerAnim.spring) {
      fromX = drawerAnim.spring.current();
      if (!fromVel) fromVel = drawerAnim.spring.currentVelocity();
      drawerAnim.spring.stop();
      drawerAnim.spring = null;
    } else if (window.Fluid) {
      fromX = window.Fluid.getCurrentTranslate(drawer).x;
    }

    if (window.Fluid && !prefersReducedMotion()) {
      drawerAnim.closing = true;
      drawer.setAttribute("aria-hidden", "true");
    drawer.inert = true;
      drawer.classList.add("is-spring-driven");
      drawer.classList.remove("is-dragging");
      backdrop.classList.add("is-spring-driven");
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        drawerAnim.spring = null;
        drawerAnim.closing = false;
        finishDrawerClose(drawer, backdrop, { restoreFocus });
      };
      drawerAnim.spring = window.Fluid.animateSpring({
        from: fromX,
        to: width,
        velocity: Math.max(0, fromVel),
        damping: 1.0,
        response: 0.28,
        onUpdate: (x) => {
          if (!drawerAnim.closing) return;
          drawerAnim.x = x;
          applyDrawerPosition(drawer, backdrop, x, width);
          if (x >= width - 4) {
            if (drawerAnim.spring) drawerAnim.spring.stop();
            done();
          }
        },
        onComplete: done,
      });
      return;
    }

    finishDrawerClose(drawer, backdrop, { restoreFocus });
  }

  async function loadActivityInsights() {
    try {
      const res = await fetch("/api/activities/insights");
      const data = await res.json();
      if (data.ok && data.insights && typeof data.insights === "object") {
        state.activityInsights = data.insights;
      }
    } catch {
      // Optional cache
    }
  }

  function buildActivityInsightCardHtml(actId, { loading = false, error = "" } = {}) {
    const brandMarkMini = `<svg width="13" height="13" viewBox="0 0 100 100" fill="none" aria-hidden="true"><path d="M27 23H77L72 37H22L27 23Z" fill="currentColor"></path><path d="M21 43H64L59 57H16L21 43Z" fill="var(--brand-volt)"></path><path d="M15 63H73L68 77H10L15 63Z" fill="currentColor"></path></svg>`;
    const insight = state.activityInsights?.[actId];
    if (loading || state.pendingInsights?.[actId]) {
      return `
        <div class="activity-insight-card" data-insight-mount="${escapeHtml(actId)}">
          <div class="activity-insight-head">
            <span class="activity-insight-title"><span class="activity-insight-mark">${brandMarkMini}</span>Coach Insight</span>
            <span class="section-sub" style="margin:0;">Analyzing…</span>
          </div>
          <div class="skeleton" style="height:18px;width:68%;margin-bottom:8px;"></div>
          <div class="skeleton" style="height:42px;width:100%;"></div>
        </div>
      `;
    }
    if (error) {
      return `
        <div class="activity-insight-card" data-insight-mount="${escapeHtml(actId)}">
          <div class="activity-insight-head">
            <span class="activity-insight-title"><span class="activity-insight-mark">${brandMarkMini}</span>Coach Insight</span>
            <button class="btn btn-ghost btn-sm" type="button" data-refresh-insight="${escapeHtml(actId)}">Retry</button>
          </div>
          <p class="section-sub" style="margin:0;">${escapeHtml(error)}</p>
        </div>
      `;
    }
    if (!insight) {
      return `
        <div class="activity-insight-card" data-insight-mount="${escapeHtml(actId)}">
          <div class="activity-insight-head">
            <span class="activity-insight-title"><span class="activity-insight-mark">${brandMarkMini}</span>Coach Insight</span>
            <button class="btn btn-secondary btn-sm" type="button" data-refresh-insight="${escapeHtml(actId)}">Analyze session</button>
          </div>
          <p class="section-sub" style="margin:0;">Get a quick coaching takeaway for this session.</p>
        </div>
      `;
    }
    const toneClass = insight.tone === "success" ? "tone-success" : insight.tone === "warning" ? "tone-warning" : "tone-info";
    const bulletsHtml =
      Array.isArray(insight.highlights) && insight.highlights.length > 0
        ? `<ul class="activity-insight-list">${insight.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>`
        : "";
    return `
      <div class="activity-insight-card ${toneClass}" data-insight-mount="${escapeHtml(actId)}">
        <div class="activity-insight-head">
          <span class="activity-insight-title"><span class="activity-insight-mark">${brandMarkMini}</span>Coach Insight</span>
          <button class="btn btn-ghost btn-sm activity-insight-refresh" type="button" data-refresh-insight="${escapeHtml(actId)}" data-force="true" title="Regenerate insight" aria-label="Regenerate insight">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>
          </button>
        </div>
        <div class="activity-insight-headline">${escapeHtml(insight.headline)}</div>
        <details class="activity-insight-more">
          <summary>Read the takeaway</summary>
          ${insight.summary ? `<p class="activity-insight-summary">${escapeHtml(insight.summary)}</p>` : ""}
          ${bulletsHtml}
          ${insight.nextStep ? `<div class="activity-insight-next"><strong>Next:</strong> ${escapeHtml(insight.nextStep)}</div>` : ""}
        </details>
      </div>
    `;
  }

  async function requestActivityInsight(actId, { force = false } = {}) {
    const id = String(actId);
    if (state.pendingInsights[id]) return;
    if (!force && state.activityInsights[id]) return;

    state.pendingInsights[id] = true;
    const updateMount = (html) => {
      const mount = document.querySelector(`[data-insight-mount="${CSS.escape(id)}"]`);
      if (mount) mount.outerHTML = html;
    };
    updateMount(buildActivityInsightCardHtml(id, { loading: true }));

    try {
      const res = await fetch(`/api/activities/${encodeURIComponent(id)}/insight`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.insight) {
        throw new Error(data.error || "Could not analyze this session.");
      }
      state.activityInsights[id] = data.insight;
      delete state.pendingInsights[id];
      updateMount(buildActivityInsightCardHtml(id));
      renderActivities();
    } catch (err) {
      delete state.pendingInsights[id];
      updateMount(buildActivityInsightCardHtml(id, { error: err.message || "Could not generate insight." }));
    }
  }

  function openActivityModal(activityId) {
    const act = (state.snapshot.activities || []).find((a) => String(a.id) === String(activityId));
    if (!act) return;

    const pace = getActivityPace(act);

    const coreTelemetry = [
      { label: "Distance", val: formatKm(act.distanceKm) },
      { label: "Duration", val: act.duration || "—" },
      { label: pace.label, val: pace.val },
      { label: "Avg HR", val: act.avgHrBpm != null ? `${act.avgHrBpm}` : "—", unit: act.avgHrBpm != null ? "bpm" : "" },
    ];

    const detailCards = [
      act.maxHrBpm != null ? { label: "Max HR", val: `${act.maxHrBpm} bpm` } : null,
      act.avgPowerW != null && act.sport !== "cycling"
        ? { label: "Power", val: `${act.avgPowerW} W${act.normPowerW ? ` (NP ${act.normPowerW} W)` : ""}` }
        : null,
      act.cadence != null && act.sport !== "cycling"
        ? { label: "Cadence", val: `${act.cadence} ${act.sport === "running" ? "spm" : "rpm"}` }
        : null,
      act.trainingLoad != null ? { label: "Exercise Load", val: `${act.trainingLoad}` } : null,
      act.aerobicTe != null
        ? { label: "Training Effect", val: `Aero ${act.aerobicTe} / Anaero ${act.anaerobicTe ?? "\u2014"}` }
        : null,
      act.groundContactTimeMs != null ? { label: "Ground Contact", val: `${act.groundContactTimeMs} ms` } : null,
      act.strideLengthCm != null ? { label: "Stride Length", val: `${act.strideLengthCm} cm` } : null,
      act.verticalOscillationCm != null
        ? {
            label: "Vert Osc / Ratio",
            val: `${act.verticalOscillationCm} cm${act.verticalRatioPct != null ? ` (${act.verticalRatioPct}%)` : ""}`,
          }
        : null,
      act.waterEstimatedMl != null ? { label: "Est. Sweat Loss", val: `${act.waterEstimatedMl} ml` } : null,
      act.elevationGainM != null ? { label: "Elevation Gain", val: `${act.elevationGainM} m` } : null,
      act.calories != null ? { label: "Calories", val: `${act.calories} kcal` } : null,
    ].filter(Boolean);

    let hrZoneHtml = "";
    if (Array.isArray(act.hrZonesSec) && act.hrZonesSec.some((s) => s > 0)) {
      const tot = act.hrZonesSec.reduce((a, b) => a + b, 0) || 1;
      hrZoneHtml = `
        <div class="activity-zones-block">
          <p class="sheet-eyebrow" style="margin-bottom:8px;">HR Zone Distribution${
            act.trainingEffectLabel ? ` \u00b7 ${escapeHtml(humanizeGarminStatus(act.trainingEffectLabel))}` : ""
          }</p>
          <div class="dist-bar">
            ${act.hrZonesSec
              .map((sec, idx) => {
                const pct = ((sec / tot) * 100).toFixed(1);
                return sec > 0
                  ? `<div class="dist-seg" style="width:${pct}%;background:${HR_ZONE_COLORS[idx]};" data-tooltip="Zone ${idx + 1}: ${Math.round(sec / 60)} min (${Math.round(Number(pct))}%)"></div>`
                  : "";
              })
              .join("")}
          </div>
          <div class="legend-row tabular" style="margin-top:8px;">
            ${act.hrZonesSec
              .map((sec, idx) =>
                sec > 0
                  ? `<span class="legend-item"><span class="legend-swatch" style="background:${HR_ZONE_COLORS[idx]}"></span>Z${idx + 1} ${Math.round(sec / 60)}m (${Math.round((sec / tot) * 100)}%)</span>`
                  : ""
              )
              .join("")}
          </div>
        </div>
      `;
    }

    const returnView = state.activeView === "overview" ? "overview" : "activities";
    const returnLabel = returnView === "overview" ? "← Today" : "← Activities";
    const hasCachedInsight = Boolean(state.activityInsights?.[act.id]);
    const daysOld = act.date ? daysBetween(act.date, state.snapshot?.asOfDate) : null;
    const isRecentActivity = daysOld != null && daysOld <= 2;
    const shouldAutoFetchInsight =
      !hasCachedInsight && isRecentActivity && state.health.geminiConfigured && navigator.onLine;
    const detailMount = document.getElementById("activity-detail-mount");
    const targetContainer = detailMount || document.getElementById("activity-modal-body");
    if (!detailMount) {
      document.getElementById("activity-modal-title").textContent = act.title;
    }
    // Rides swap distance splits for best efforts
    const firstTab = act.sport !== "cycling" ? "Splits" : act.avgPowerW != null ? "Power" : "Efforts";
    const badge = act.trainingEffectLabel ? humanizeGarminStatus(act.trainingEffectLabel) : "";
    const distance = formatKm(act.distanceKm).replace(/\s*km$/, "");
    const detailsHtml = `
      ${hrZoneHtml}
      ${
        detailCards.length > 0
          ? `<div class="detail-grid tabular" style="margin-top:12px;">
              ${detailCards
                .map(
                  (c) => `
                <div class="load-kpi">
                  <div class="load-kpi-label">${escapeHtml(c.label)}</div>
                  <div class="load-kpi-val" style="font-size:1.05rem;">${escapeHtml(c.val)}</div>
                </div>`
                )
                .join("")}
            </div>`
          : ""
      }
      ${
        act.feel || act.rpe != null
          ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
              ${act.feel ? `<span class="tag tag-primary">Garmin Feel: ${escapeHtml(act.feel)}</span>` : ""}
              ${act.rpe != null ? `<span class="tag">Perceived Effort: ${escapeHtml(act.rpe)} / 10</span>` : ""}
            </div>`
          : ""
      }
      ${act.notes ? `<p class="rec-why" style="margin-top:14px;">${escapeHtml(act.notes)}</p>` : ""}`;
    targetContainer.innerHTML = `
      ${
        detailMount
          ? `<div class="act-top">
              <button class="btn btn-ghost btn-sm" type="button" data-nav="${returnView}" data-back>${returnLabel}</button>
            </div>`
          : ""
      }
      <header class="act-hero ${escapeHtml(act.sport || "session")}">
        <div class="act-hero-art" id="stride-fit-map"></div>
        <p class="act-hero-eyebrow">${escapeHtml(formatSportLabel(act.sport))} · ${escapeHtml(formatFriendlyDate(act.date))}</p>
        ${detailMount ? `<h1 class="act-hero-title">${escapeHtml(act.title)}</h1>` : ""}
        ${badge ? `<span class="act-hero-badge">${escapeHtml(badge)}</span>` : ""}
        <div class="act-hero-big tabular">${
          Number(act.distanceKm) > 0
            ? `${escapeHtml(distance)}<small>km</small>`
            : escapeHtml(act.duration || "—")
        }</div>
        <p class="act-hero-story" id="act-story"></p>
        <dl class="act-hero-stats tabular">
          ${coreTelemetry
            .filter((c) => c.label !== "Distance")
            .map(
              (c) =>
                `<div><dt>${escapeHtml(c.label)}</dt><dd>${escapeHtml(c.val)}${c.unit ? `<small>${escapeHtml(c.unit)}</small>` : ""}</dd></div>`
            )
            .join("")}
        </dl>
      </header>
      ${buildActivityInsightCardHtml(act.id, { loading: shouldAutoFetchInsight })}
      <div class="seg act-tabs" role="tablist" aria-label="Activity sections">
        ${[["splits", firstTab], ["charts", "Charts"], ["details", "Details"]]
          .map(
            ([key, label], i) =>
              `<button type="button" role="tab" class="seg-btn${i ? "" : " active"}" aria-selected="${!i}" data-act-tab="${key}">${label}</button>`
          )
          .join("")}
      </div>
      <section class="act-panel" data-act-panel="splits"><div id="stride-fit-splits" class="sv-splits-slot" data-empty="${act.sport === "cycling" ? "No ride file data." : "No split data."} Garmin sent none, or it couldn’t be loaded."></div>${
        detailsHtml.trim() ? `<button type="button" class="sv-inline-link act-empty-link" data-act-goto="details">Open Details</button>` : ""
      }</section>
      <section class="act-panel" data-act-panel="charts" hidden><div id="stride-fit-charts" data-empty="No chart data for this activity."></div></section>
      <section class="act-panel" data-act-panel="details" hidden>${detailsHtml}</section>
      <div class="act-ask">
        <button class="btn btn-primary btn-sm" type="button" data-ask-activity="${escapeHtml(act.id)}">Ask Coach about this session</button>
      </div>
    `;
    if (detailMount) {
      switchView("activity");
    } else {
      openModal("activity-modal");
    }
    requestAnimationFrame(() => window.Fluid?.syncSegmentedControl(targetContainer.querySelector(".act-tabs"), { animate: false }));
    if (window.__STRIDE_UI__ && typeof window.__STRIDE_UI__.mountActivitySplits === "function") {
      window.__STRIDE_UI__.mountActivitySplits(act);
    }
    if (shouldAutoFetchInsight) {
      requestActivityInsight(act.id);
    }
  }

  async function triggerGarminSync() {
    if (state.isSyncing) return;
    if (!navigator.onLine) {
      showBanner("You're offline. Reconnect to sync with Garmin.", "warn");
      if (ptrResetFn) ptrResetFn();
      return;
    }
    state.isSyncing = true;
    renderHealthIndicators();
    showBanner("Syncing with Garmin Connect Personal API…", "info", { persist: true });

    try {
      const res = await fetch("/api/sync", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const detail = data.detail ? ` (${data.detail})` : "";
        showBanner(`${data.message || "Garmin sync failed."}${detail}`, "warn");
        return;
      }
      state.snapshot = data.snapshot;
      lastRefreshAt = Date.now();
      await Promise.all([loadHistory(), loadLoadHistory()]);
      if (state.snapshot.asOfDate) {
        const [y, m] = String(state.snapshot.asOfDate).split("-").map(Number);
        if (y && m) {
          state.calYear = y;
          state.calMonth = m - 1;
        }
      }
      saveSnapshotToLocal();
      renderAll();
      haptic(14);
      showBanner(data.message || "Garmin data synced.", "success");
    } catch (err) {
      const msg = String(err?.message || "");
      const hint = /load failed|failed to fetch|networkerror/i.test(msg)
        ? "Could not reach server (check connection or refresh your login in Safari)."
        : `Garmin sync error: ${msg}`;
      showBanner(hint, "error");
    } finally {
      state.isSyncing = false;
      if (ptrResetFn) ptrResetFn();
      renderHealthIndicators();
    }
  }

  function getShortRaceLabel(g) {
    const km = Number(g?.distanceKm);
    if (km >= 40) return "FM";
    if (km >= 20) return "HM";
    if (km >= 9.5 && km <= 10.5) return "10K";
    if (km >= 4.8 && km <= 5.2) return "5K";
    return g?.distance || "Race";
  }

  function getPhaseForMonth(blocks, year, monthIdx) {
    if (!blocks.length) return "";
    const exactJump = blocks.find((p) => p.jumpYear === year && p.jumpMonth === monthIdx);
    if (exactJump) return exactJump.name;
    const ym = `${year}-${String(monthIdx + 1).padStart(2, "0")}`;
    const monthStart = `${ym}-01`;
    const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const monthEnd = `${ym}-${String(lastDay).padStart(2, "0")}`;
    const overlap = blocks.find((p) => monthStart <= p.end && monthEnd >= p.start);
    if (overlap) return overlap.name;
    return monthEnd < blocks[0].start ? "Pre-Block" : "Post-Race";
  }

  function calSportClass(sport) {
    const name = String(sport || "");
    if (name === "running") return "run";
    if (name === "recovery") return "recovery";
    if (/cycl|bik/.test(name)) return "bike";
    return /swim/.test(name) ? "swim" : "other";
  }

  function renderBlockCalendar() {
    const snap = state.snapshot;
    if (!snap) return;
    const planSource = snap.planMeta?.source;
    const isCoachPlan = planSource === "coach-chat" || planSource === "coach-auto";
    const summaryEl = document.getElementById("plan-adapted-summary");
    if (summaryEl) {
      summaryEl.textContent =
        planSource === "coach-auto"
          ? `AI Coach auto-adjusted: ${snap.planMeta?.summary || "Updated from latest Garmin sync."}`
          : planSource === "coach-chat"
            ? `Coach-adjusted plan: ${snap.planMeta?.summary || "Custom schedule active."}`
            : snap.planMeta?.summary || "Your schedule adapts automatically after each Garmin sync.";
    }
    const prev = snap.previousPlan;
    const hasPrev = Boolean(prev && Array.isArray(prev.workouts) && prev.workouts.length > 0);
    const resetAutoBtn = document.getElementById("btn-reset-auto-plan");
    if (resetAutoBtn) {
      resetAutoBtn.classList.toggle("hidden", !isCoachPlan);
    }
    const revertPlanBtn = document.getElementById("btn-revert-plan");
    if (revertPlanBtn) {
      revertPlanBtn.classList.toggle("hidden", !hasPrev);
      if (hasPrev) {
        const prevSrc = prev.planMeta?.source;
        const prevIsCoach = prevSrc === "coach-chat" || prevSrc === "coach-auto";
        revertPlanBtn.textContent = prevIsCoach ? "Revert to Coach Plan" : "Revert to Previous Plan";
      }
    }
    const overflowWrap = document.getElementById("plan-overflow-wrap");
    if (overflowWrap) {
      overflowWrap.classList.toggle("hidden", !isCoachPlan && !hasPrev);
    }

    const raceJumpsMount = document.getElementById("calendar-race-jumps");
    if (raceJumpsMount) {
      const jumpGoals = [...(snap.athlete?.goals || [])]
        .filter((g) => g?.date && /^\d{4}-\d{2}-\d{2}$/.test(g.date))
        .sort((a, b) => String(a.date).localeCompare(String(b.date)))
        .slice(0, 3);
      raceJumpsMount.innerHTML = jumpGoals
        .map((g) => {
          const ym = g.date.slice(0, 7);
          const ms = parseIsoDateUtc(g.date);
          const monDay =
            ms != null
              ? new Date(ms).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })
              : ym;
          const shortDist = getShortRaceLabel(g);
          const label = shortDist ? `${monDay} (${shortDist})` : monDay;
          return `<button class="btn btn-ghost btn-sm" type="button" data-cal-jump="${escapeHtml(ym)}" data-cal-jump-date="${escapeHtml(g.date)}">${escapeHtml(label)}</button>`;
        })
        .join("");
    }

    const todayIso = getEffectiveTodayIso(snap);
    const blocks = buildBlockPhases(getTargetRace(todayIso)?.date, todayIso);
    const picked = blocks.find(
      (p) => p.name === state.calPhase && p.jumpYear === state.calYear && p.jumpMonth === state.calMonth
    );
    const activePhaseName = picked ? picked.name : getPhaseForMonth(blocks, state.calYear, state.calMonth);
    const phasesStrip = document.getElementById("block-phases-strip");
    phasesStrip.innerHTML = blocks.map(
      (p) => `
        <button class="block-phase-pill ${p.name === activePhaseName ? "active" : ""}" type="button" data-phase-year="${p.jumpYear}" data-phase-month="${p.jumpMonth}" data-phase-name="${escapeHtml(p.name)}">
          <span class="block-phase-name">${escapeHtml(p.name)}</span>
          <span class="block-phase-dates">${escapeHtml(p.range)}</span>
        </button>
      `
    ).join("");
    if (phasesStrip.scrollWidth > phasesStrip.clientWidth + 4) {
      const activePill = phasesStrip.querySelector(".block-phase-pill.active");
      if (activePill) {
        activePill.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          inline: "nearest",
          block: "nearest",
        });
      }
    }

    const monthDate = new Date(Date.UTC(state.calYear, state.calMonth, 1));
    document.getElementById("calendar-month-title").textContent = monthDate.toLocaleDateString("en-US", {
      timeZone: "UTC",
      month: "long",
      year: "numeric",
    });
    document.getElementById("calendar-phase-tag").textContent = activePhaseName;

    const firstWeekday = (monthDate.getUTCDay() + 6) % 7;
    const daysInMonth = new Date(Date.UTC(state.calYear, state.calMonth + 1, 0)).getUTCDate();
    const prevMonthDays = new Date(Date.UTC(state.calYear, state.calMonth, 0)).getUTCDate();

    const activitiesByDate = new Map();
    for (const a of snap.activities || []) {
      if (!a.date) continue;
      if (!activitiesByDate.has(a.date)) activitiesByDate.set(a.date, []);
      activitiesByDate.get(a.date).push(a);
    }

    const workoutsByDate = new Map();
    for (const w of snap.workouts || []) {
      if (!w.date) continue;
      if (!workoutsByDate.has(w.date)) workoutsByDate.set(w.date, []);
      workoutsByDate.get(w.date).push(w);
    }

    const racesByDate = new Map();
    for (const g of snap.athlete?.goals || []) {
      if (g.date) racesByDate.set(g.date, g);
    }

    const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
    const cells = [];

    for (let i = 0; i < totalCells; i++) {
      let y = state.calYear;
      let m = state.calMonth;
      let d;
      let outside = false;

      if (i < firstWeekday) {
        outside = true;
        d = prevMonthDays - firstWeekday + i + 1;
        m -= 1;
        if (m < 0) {
          m = 11;
          y -= 1;
        }
      } else if (i >= firstWeekday + daysInMonth) {
        outside = true;
        d = i - (firstWeekday + daysInMonth) + 1;
        m += 1;
        if (m > 11) {
          m = 0;
          y += 1;
        }
      } else {
        d = i - firstWeekday + 1;
      }

      const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const isToday = iso === todayIso;
      const isSelected = iso === (state.selectedCalDate || todayIso);
      const race = racesByDate.get(iso);
      const dayActs = activitiesByDate.get(iso) || [];
      const loggedActIds = new Set(dayActs.map((a) => a.id));
      const dayWorkouts = (workoutsByDate.get(iso) || []).filter(
        (w) => !w.loggedActivityId || !loggedActIds.has(w.loggedActivityId)
      );

      const eventsHtml = [
        race
          ? `<button class="cal-event race" type="button" data-nav="races" title="${escapeHtml(race.name)} (${escapeHtml(race.targetTime)})"><span class="cal-race-full">★ ${escapeHtml(race.name)}</span><span class="cal-race-short">★ ${escapeHtml(getShortRaceLabel(race))}</span></button>`
          : "",
        ...dayActs.map((a) => {
          const cls = calSportClass(a.sport);
          return `<button class="cal-event ${cls}" type="button" data-activity-id="${escapeHtml(a.id)}" title="Logged: ${escapeHtml(a.title)} (${escapeHtml(formatActivityStats(a))})">✓ ${escapeHtml(a.title)}</button>`;
        }),
        ...dayWorkouts.map((w) => {
          const cls = calSportClass(w.sport);
          return `<button class="cal-event ${cls} planned ${w.completed ? "done" : ""}" type="button" data-toggle-workout="${escapeHtml(w.id)}" title="${escapeHtml(w.title)}${w.target ? `: ${escapeHtml(w.target)}` : ""}">${w.completed ? "✓ " : ""}${escapeHtml(w.title)}</button>`;
        }),
      ]
        .filter(Boolean)
        .join("");

      const itemCount = (race ? 1 : 0) + dayActs.length + dayWorkouts.length;
      cells.push(`
        <div class="cal-cell ${outside ? "outside" : ""} ${isToday ? "today" : ""} ${isSelected ? "selected" : ""} ${race ? "race-day" : ""}" data-cal-date="${iso}">
          <button type="button" class="cal-day-num tabular" data-cal-day="${iso}" aria-pressed="${isSelected}" aria-label="${escapeHtml(formatFriendlyDate(iso))}${isToday ? ", Today" : ""}${itemCount ? `, ${itemCount} item${itemCount === 1 ? "" : "s"}` : ", rest day"}">
            <span>${d}</span>
            ${isToday ? `<span class="cal-today-dot">Today</span>` : ""}
          </button>
          ${window.strideWeek ? window.strideWeek.tag(snap, iso, todayIso) : ""}
          ${eventsHtml}
        </div>
      `);
    }

    document.getElementById("calendar-grid").innerHTML = cells.join("");
    renderSelectedCalendarDay(activitiesByDate, workoutsByDate, racesByDate, todayIso);
  }

  function renderSelectedCalendarDay(activitiesByDate, workoutsByDate, racesByDate, todayIso) {
    const mount = document.getElementById("calendar-selected-day");
    if (!mount) return;
    const iso = state.selectedCalDate || todayIso;
    const race = racesByDate.get(iso);
    const dayActs = activitiesByDate.get(iso) || [];
    const loggedActIds = new Set(dayActs.map((a) => a.id));
    const dayWorkouts = (workoutsByDate.get(iso) || []).filter(
      (w) => !w.loggedActivityId || !loggedActIds.has(w.loggedActivityId)
    );

    const items = [];
    if (race) {
      items.push(`
        <div class="agenda-item">
          <div>
            <div class="agenda-title">★ ${escapeHtml(race.name)}</div>
            <div class="agenda-meta">${escapeHtml(race.distance)} · Target ${escapeHtml(race.targetTime)}</div>
          </div>
          <button class="btn btn-secondary btn-sm" type="button" data-race-id="${escapeHtml(race.id)}">Race plan</button>
        </div>
      `);
    }
    for (const a of dayActs) {
      items.push(`
        <div class="agenda-item">
          <div>
            <div class="agenda-title">${escapeHtml(a.title)}</div>
            <div class="agenda-meta tabular">${escapeHtml(formatActivityStats(a))}</div>
          </div>
          <button class="btn btn-secondary btn-sm" type="button" data-activity-id="${escapeHtml(a.id)}">Details</button>
        </div>
      `);
    }
    for (const w of dayWorkouts) {
      items.push(`
        <div class="agenda-item">
          <div style="flex:1;min-width:0;cursor:pointer;" data-open-workout-sheet="${escapeHtml(w.id)}">
            <div class="agenda-title">${escapeHtml(w.title)}</div>
            <div class="agenda-meta">${escapeHtml(w.target || w.sport)}</div>
            ${buildWorkoutSilhouetteHtml(w, { compact: true })}
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <button class="btn btn-ghost btn-sm" type="button" data-open-workout-sheet="${escapeHtml(w.id)}">View</button>
            <button class="btn btn-secondary btn-sm" type="button" data-toggle-workout="${escapeHtml(w.id)}">
              ${w.completed ? "Done ✓" : "Mark done"}
            </button>
          </div>
        </div>
      `);
    }

    mount.innerHTML = `
      <div class="agenda-head">
        <span class="agenda-date">${escapeHtml(formatFriendlyDate(iso))}${iso === todayIso ? " · Today" : ""}</span>
        <span class="section-sub">${items.length ? `${items.length} item${items.length === 1 ? "" : "s"}` : "Rest / open day"}</span>
      </div>
      ${items.length ? `<div class="agenda-list">${items.join("")}</div>` : `<div class="agenda-empty">No sessions scheduled or logged on this date.</div>`}
    `;
  }

  function syncWorkoutsToServer() {
    if (!state.snapshot?.workouts) return;
    fetch("/api/workouts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "replace",
        summary: state.snapshot.planMeta?.summary || "Updated workout plan.",
        workouts: state.snapshot.workouts,
      }),
    }).catch(() => {});
  }

  // Adding, editing and deleting go through the server, which returns the updated plan
  async function changeWorkout(url, options) {
    const res = await fetch(url, options).catch(() => {
      throw new Error("Could not save. Check your connection.");
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.snapshot) throw new Error(data.error || "Could not save. Check your connection.");
    state.snapshot = data.snapshot;
    saveSnapshotToLocal();
    renderAll();
  }

  function saveWorkout(workout) {
    return changeWorkout("/api/workouts/item", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workout }),
    });
  }

  const WORKOUT_SPORT_CHOICES = [
    ["running", "Run"],
    ["cycling", "Ride"],
    ["swimming", "Swim"],
    ["strength", "Strength"],
    ["walking", "Walk"],
    ["recovery", "Recovery"],
  ];

  // Starting points for the form. Every value can be changed afterwards.
  const WORKOUT_TEMPLATES = [
    { label: "Easy run", sport: "running", title: "Easy Aerobic Run", durationMin: 35, zone: 2 },
    { label: "Long run", sport: "running", title: "Long Run", distanceKm: 10, zone: 2 },
    { label: "Tempo", sport: "running", title: "Tempo Run", durationMin: 40, zone: 3 },
    { label: "Intervals", sport: "running", title: "Interval Session", durationMin: 40, zone: 4, notes: "5 \u00d7 3 min hard, 2 min jog" },
    { label: "Zone 2 ride", sport: "cycling", title: "Zone 2 Ride", durationMin: 60, zone: 2 },
    { label: "Swim", sport: "swimming", title: "Swim", distanceKm: 1.5, durationMin: 40 },
    { label: "Strength", sport: "strength", title: "Strength Session", durationMin: 30 },
    { label: "Mobility", sport: "recovery", title: "Mobility", durationMin: 20 },
  ];

  // One sheet for adding (no id) and editing a workout
  function openWorkoutForm(workoutId = null) {
    const existing = workoutId ? (state.snapshot.workouts || []).find((w) => w.id === workoutId) : null;
    if (workoutId && !existing) return;
    const wk = existing || { date: getEffectiveTodayIso(state.snapshot), sport: "running" };
    const modal = document.getElementById("activity-modal");
    const titleEl = document.getElementById("activity-modal-title");
    const bodyEl = document.getElementById("activity-modal-body");
    if (!modal || !titleEl || !bodyEl) return;

    // Suggested workouts only have a summary line, so it starts in the notes to stay editable
    const hasDetails = wk.distanceKm || wk.durationMin || wk.zone;
    const notes = wk.notes ?? (hasDetails ? "" : wk.target || "");
    const chip = (group, value, label, on) =>
      `<button class="wf-chip" type="button" data-wf-${group}="${value}" aria-pressed="${on}">${label}</button>`;
    const field = (id, label, control) =>
      `<div class="form-field-group"><label class="form-field-label" for="${id}">${label}</label>${control}</div>`;

    titleEl.textContent = existing ? "Edit workout" : "Add workout";
    bodyEl.innerHTML = `
      <form id="edit-workout-form" class="workout-form" data-workout-id="${escapeHtml(existing?.id || "")}">
        ${
          existing
            ? ""
            : `<div class="wf-templates" role="group" aria-label="Start from a template">${WORKOUT_TEMPLATES.map(
                (t, i) => chip("template", i, t.label, false)
              ).join("")}</div>`
        }
        <div class="wf-grid" role="group" aria-label="Sport">
          ${WORKOUT_SPORT_CHOICES.map(([value, label]) => chip("sport", value, label, wk.sport === value)).join("")}
        </div>
        ${field("ew-title", "Name", `<input id="ew-title" class="field" type="text" maxlength="140" enterkeyhint="done" placeholder="e.g., 8 km easy run + strides" value="${escapeHtml(wk.title || "")}" />`)}
        ${field("ew-date", "Date", `<input id="ew-date" class="field" type="date" required value="${escapeHtml(wk.date || "")}" />`)}
        <div class="race-form-row">
          ${field("ew-km", "Distance (km)", `<input id="ew-km" class="field tabular" type="number" inputmode="decimal" min="0" max="500" step="any" value="${escapeHtml(wk.distanceKm ?? "")}" />`)}
          ${field("ew-min", "Duration (min)", `<input id="ew-min" class="field tabular" type="number" inputmode="numeric" min="0" max="1440" step="any" value="${escapeHtml(wk.durationMin ?? "")}" />`)}
        </div>
        <div class="form-field-group">
          <span class="form-field-label">Effort (heart rate zone)</span>
          <div class="wf-zones" role="group" aria-label="Heart rate zone">
            ${[1, 2, 3, 4, 5].map((z) => chip("zone", z, `Z${z}`, Number(wk.zone) === z)).join("")}
          </div>
        </div>
        ${field("ew-notes", "Notes", `<textarea id="ew-notes" class="field" rows="3" maxlength="200" placeholder="Intervals, pace, route">${escapeHtml(notes)}</textarea>`)}
        <div class="wf-footer">
          <button class="btn btn-primary" type="submit">${existing ? "Save changes" : "Add workout"}</button>
        </div>
      </form>
    `;
    if (!existing) openModal("activity-modal");
    // Editing swaps the sheet's content, which removes the button that had focus
    else {
      modal.querySelector(".modal-head button")?.focus({ preventScroll: true });
      window.Fluid?.reveal(bodyEl, { distance: 8, duration: 220 });
    }
  }

  // Chip taps inside the workout form. Returns true when it handled the click.
  function handleWorkoutChip(target) {
    const chip = target.closest(".wf-chip");
    const form = chip?.closest("#edit-workout-form");
    if (!form) return false;
    const press = (attr, value) =>
      form.querySelectorAll(`[${attr}]`).forEach((el) => {
        el.setAttribute("aria-pressed", String(el.getAttribute(attr) === String(value)));
      });
    haptic(6);
    if (chip.dataset.wfSport) press("data-wf-sport", chip.dataset.wfSport);
    else if (chip.dataset.wfZone) {
      const on = chip.getAttribute("aria-pressed") === "true";
      press("data-wf-zone", on ? "" : chip.dataset.wfZone);
    } else {
      const t = WORKOUT_TEMPLATES[Number(chip.dataset.wfTemplate)];
      press("data-wf-template", chip.dataset.wfTemplate);
      press("data-wf-sport", t.sport);
      press("data-wf-zone", t.zone || "");
      form.querySelector("#ew-title").value = t.title;
      form.querySelector("#ew-km").value = t.distanceKm || "";
      form.querySelector("#ew-min").value = t.durationMin || "";
      form.querySelector("#ew-notes").value = t.notes || "";
    }
    return true;
  }

  function showTodayError(message) {
    const root = document.getElementById("stride-today-root");
    if (!root) return;
    root.innerHTML = `<div class="panel empty-state" role="alert"><span>${escapeHtml(message)}</span><button class="btn btn-primary btn-sm" type="button" data-retry-boot="true">Retry loading</button></div>`;
  }

  function renderAll() {
    window.__STRIDE_BRIDGE__ = {
      getState: () => state,
      syncWorkoutsToServer,
      saveWorkout,
      switchView,
      openActivityModal,
      openCoach,
      renderAll,
      keepFocus,
      openRecoveryDetail,
      syncTopbar: syncTopnavScroll,
    };
    renderHealthIndicators();
    renderRaces();
    if (state.activeRaceId) renderRaceDetail();
    renderTrainingLoad();
    renderBlockCalendar();
    renderActivities();
    renderWorkouts();
    renderSetupCard();
    renderChatMounts();
    if (window.__STRIDE_UI__) window.__STRIDE_UI__.render();
    else showTodayError("The Today view did not load.");
    if (window.Fluid) {
      requestAnimationFrame(() => window.Fluid.syncAllSegmentedControls({ animate: false }));
    }
  }

  function openWorkoutDetailSheet(workoutId, { inPlace = false } = {}) {
    const snap = state.snapshot;
    const wk = (snap.workouts || []).find((w) => w.id === workoutId) || (snap.workouts || [])[0];
    if (!wk) return;
    const rec = snap.recovery || {};
    const ts = snap.trainingStatus || {};
    const lb = snap.loadBalance || {};
    const sleepVerdict = getSleepVerdict(rec.sleepHours, rec.sleepQuality);

    const titleEl = document.getElementById("activity-modal-title");
    const bodyEl = document.getElementById("activity-modal-body");
    if (!titleEl || !bodyEl) return;

    titleEl.textContent = wk.title;
    bodyEl.innerHTML = `
      <div class="sheet-section">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
          <span class="sheet-eyebrow" style="margin:0;">${escapeHtml(wk.day || "")}${wk.date ? ` \u00b7 ${escapeHtml(formatShortDate(wk.date))}` : ""}</span>
          <span class="tag tag-primary">${escapeHtml(formatSportLabel(wk.sport))}</span>
        </div>
        ${wk.target ? `<p style="margin:0;font-size:0.95rem;color:var(--text-primary);line-height:1.45;">${escapeHtml(wk.target)}</p>` : ""}
        ${buildWorkoutSilhouetteHtml(wk)}
        ${buildWorkoutStepsHtml(wk)}
      </div>
      ${
        wk.why
          ? `<div class="sheet-section">
              <p class="sheet-eyebrow">Why this session</p>
              <p style="margin:0;font-size:0.88rem;color:var(--text-secondary);line-height:1.5;">${escapeHtml(wk.why)}</p>
            </div>`
          : ""
      }
      <div class="sheet-section">
        <p class="sheet-eyebrow">Metrics behind this</p>
        <p class="tabular" style="margin:0;font-size:0.82rem;color:var(--text-secondary);line-height:1.55;">
          7d load ${escapeHtml(ts.atl ?? "\u2014")} \u00b7 28d base ${escapeHtml(ts.ctl ?? "\u2014")} \u00b7 ratio ${escapeHtml(ts.acwr ?? "\u2014")}<br/>
          HRV ${escapeHtml(rec.hrvMs ?? "\u2014")} ms (${escapeHtml(humanizeGarminStatus(rec.hrvStatus))}) \u00b7 sleep ${escapeHtml(rec.sleepHours ?? "\u2014")} h (${escapeHtml(sleepVerdict.label)}) \u00b7 RHR ${escapeHtml(rec.restingHrBpm ?? "\u2014")} bpm
          ${snap.verdict?.phase ? `<br/>Phase: ${escapeHtml(snap.verdict.phase)}. ${escapeHtml(snap.verdict.intensity?.note || "")}` : ""}
        </p>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:4px;">
        <button class="btn ${wk.completed ? "btn-secondary" : "btn-primary"}" type="button" style="min-height:44px;" data-toggle-workout="${escapeHtml(wk.id)}" aria-pressed="${wk.completed ? "true" : "false"}">
          ${wk.completed ? "Completed \u2713" : "Mark done"}
        </button>
        <button class="btn btn-secondary" type="button" style="min-height:44px;" data-adjust-workout="${escapeHtml(wk.id)}">Adjust w/ Coach</button>
        ${
          wk.loggedActivityId && !wk.custom
            ? ""
            : `<button class="btn btn-ghost" type="button" style="min-height:44px;" data-edit-workout="${escapeHtml(wk.id)}">Edit</button>
        <button class="btn btn-ghost" type="button" style="min-height:44px;color:var(--danger);" data-delete-workout="${escapeHtml(wk.id)}">Delete</button>`
        }
      </div>
    `;
    if (inPlace && isModalOpen("activity-modal")) {
      const toggleBtn = bodyEl.querySelector("[data-toggle-workout]");
      if (toggleBtn) toggleBtn.focus({ preventScroll: true });
      return;
    }
    openModal("activity-modal");
  }

  function staggerView(viewName) {
    const selector = { overview: "#view-overview .sv-drivers > *", activities: "#activities-full-feed > *" }[viewName];
    if (selector) window.Fluid?.stagger(document.querySelectorAll(selector));
  }

  const PLAN_TABS = ["schedule", "calendar", "trends"];

  function setPlanTab(tab, { animate = true } = {}) {
    const next = PLAN_TABS.includes(tab) ? tab : "schedule";
    const changed = state.planTab !== next;
    state.planTab = next;
    try {
      localStorage.setItem("endurance_coach_plan_tab_v1", next);
    } catch {}
    PLAN_TABS.forEach((name) => {
      const panel = document.getElementById(`plan-tab-${name}`);
      panel?.classList.remove("plan-tab-enter");
      panel?.classList.toggle("hidden", name !== next);
    });
    // Drawn again once visible, so the current phase can be scrolled into view
    if (next === "calendar" && state.snapshot) renderBlockCalendar();
    const bar = document.getElementById("plan-subtabs");
    if (bar) {
      bar.querySelectorAll("[data-plan-tab]").forEach((btn) => {
        const active = btn.dataset.planTab === next;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
        btn.tabIndex = active ? 0 : -1;
      });
      if (window.Fluid) {
        window.Fluid.syncSegmentedControl(bar, { animate });
      }
    }
    const activePanel = document.getElementById(`plan-tab-${next}`);
    if (animate && changed && activePanel && !prefersReducedMotion()) {
      activePanel.classList.add("plan-tab-enter");
      const cleanup = () => activePanel.classList.remove("plan-tab-enter");
      activePanel.addEventListener("animationend", cleanup, { once: true });
      setTimeout(cleanup, 260);
    }
    if (next === "trends" && window.Fluid) {
      requestAnimationFrame(() => window.Fluid.syncAllSegmentedControls({ animate: false }));
    }
  }

  function bindEvents() {
    // Navigation
    document.addEventListener("click", (e) => {
      const navEl = e.target.closest("[data-nav]");
      if (navEl) {
        e.preventDefault();
        if (navEl.hasAttribute("data-close-activity-sheet")) {
          closeModal("activity-modal");
        }
        const targetView = navEl.dataset.nav;
        if (navEl.classList.contains("mobile-nav-btn")) {
          haptic(8);
          if (targetView === state.activeView) {
            window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
            return;
          }
        }
        if (navEl.dataset.openPlanTab) {
          setPlanTab(navEl.dataset.openPlanTab, { animate: false });
        }
        switchView(targetView);
        return;
      }

      const actGoto = e.target.closest("[data-act-goto]");
      if (actGoto) {
        actGoto.closest(".act-panel").parentElement.querySelector(`[data-act-tab="${actGoto.dataset.actGoto}"]`).click();
        return;
      }

      const actTab = e.target.closest("[data-act-tab]");
      if (actTab) {
        haptic(6);
        const bar = actTab.parentElement;
        bar.querySelectorAll("[data-act-tab]").forEach((btn) => {
          btn.classList.toggle("active", btn === actTab);
          btn.setAttribute("aria-selected", String(btn === actTab));
        });
        window.Fluid?.syncSegmentedControl(bar, { animate: true });
        bar.parentElement.querySelectorAll("[data-act-panel]").forEach((panel) => {
          const open = panel.dataset.actPanel === actTab.dataset.actTab;
          if (open && panel.hidden) window.Fluid?.reveal(panel, { distance: 8, duration: 220 });
          panel.hidden = !open;
        });
        return;
      }

      const planTabBtn = e.target.closest("[data-plan-tab]");
      if (planTabBtn) {
        haptic(6);
        setPlanTab(planTabBtn.dataset.planTab, { animate: true });
        return;
      }

      if (e.target.closest("[data-retry-boot]")) {
        bootstrapApp();
        return;
      }

      if (e.target.closest("[data-open-coach]")) {
        openCoach();
        return;
      }

      if (e.target.closest("[data-close-drawer]")) {
        closeCoachDrawer();
        return;
      }

      const toggleWk = e.target.closest("[data-toggle-workout]");
      if (toggleWk) {
        const id = toggleWk.dataset.toggleWorkout;
        const wk = (state.snapshot.workouts || []).find((w) => w.id === id);
        if (wk) {
          wk.completed = !wk.completed;
          haptic(wk.completed ? 16 : 8);
          saveSnapshotToLocal();
          syncWorkoutsToServer();
          renderAll();
          if (isModalOpen("activity-modal")) {
            openWorkoutDetailSheet(wk.id, { inPlace: true });
          }
        }
        return;
      }

      const wkSheetBtn = e.target.closest("[data-open-workout-sheet]");
      if (wkSheetBtn) {
        openWorkoutDetailSheet(wkSheetBtn.dataset.openWorkoutSheet);
        return;
      }

      const editWk = e.target.closest("[data-edit-workout]");
      if (editWk) {
        openWorkoutForm(editWk.dataset.editWorkout);
        return;
      }

      if (handleWorkoutChip(e.target)) return;

      if (e.target.closest("[data-add-workout]")) {
        openWorkoutForm();
        return;
      }

      const delWk = e.target.closest("[data-delete-workout]");
      if (delWk) {
        if (!armInlineConfirm(delWk, { label: "Delete?" })) return;
        delWk.disabled = true;
        changeWorkout(`/api/workouts/item?id=${encodeURIComponent(delWk.dataset.deleteWorkout)}`, { method: "DELETE" })
          .then(() => {
            closeModal("activity-modal");
            showBanner("Workout deleted.", "success");
          })
          .catch((err) => {
            delWk.disabled = false;
            showBanner(err.message, "error");
          });
        return;
      }

      if (e.target.closest("[data-close-activity-sheet]")) {
        closeModal("activity-modal");
      }

      if (e.target.closest("[data-mobile-sync]")) {
        triggerGarminSync();
        return;
      }

      const hrZoneBtn = e.target.closest("[data-hr-zone-sport]");
      if (hrZoneBtn) {
        state.hrZoneSport = hrZoneBtn.dataset.hrZoneSport === "cycling" ? "cycling" : "running";
        const zonesPanel = document.getElementById("training-zones-panel");
        if (zonesPanel) {
          keepFocus(() => (zonesPanel.innerHTML = buildHrZonesPanelHtml()));
          if (window.Fluid) {
            const seg = zonesPanel.querySelector(".seg");
            if (seg) window.Fluid.syncSegmentedControl(seg, { animate: true });
          }
        }
        return;
      }

      const overflowBtn = e.target.closest("#btn-plan-overflow");
      if (overflowBtn) {
        const menu = document.getElementById("plan-overflow-menu");
        if (menu) {
          const opening = menu.classList.contains("hidden");
          menu.classList.toggle("hidden", !opening);
          overflowBtn.setAttribute("aria-expanded", opening ? "true" : "false");
        }
        return;
      }

      const openOverflowMenu = document.getElementById("plan-overflow-menu");
      if (openOverflowMenu && !openOverflowMenu.classList.contains("hidden")) {
        if (!e.target.closest("#plan-overflow-wrap") || e.target.closest(".plan-overflow-item")) {
          openOverflowMenu.classList.add("hidden");
          document.getElementById("btn-plan-overflow")?.setAttribute("aria-expanded", "false");
        }
      }

      const loadViewBtn = e.target.closest("[data-load-view]");
      if (loadViewBtn) {
        state.loadView = loadViewBtn.dataset.loadView === "sport" ? "sport" : "fitness";
        keepFocus(() => renderTrainingLoad({ animateSegs: true }));
        return;
      }

      const loadRangeBtn = e.target.closest("[data-load-range]");
      if (loadRangeBtn) {
        const val = Number(loadRangeBtn.dataset.loadRange);
        if (LOAD_RANGES.includes(val)) {
          state.loadRange = val;
          keepFocus(() => renderTrainingLoad({ animateSegs: true }));
        }
        return;
      }

      const openRaceFormBtn = e.target.closest("[data-open-race-form]");
      if (openRaceFormBtn) {
        e.stopPropagation();
        openRaceGoalSheet(openRaceFormBtn.dataset.openRaceForm);
        return;
      }

      const presetKmBtn = e.target.closest("[data-race-preset-km]");
      if (presetKmBtn) {
        const kmInput = document.getElementById("rg-km");
        if (kmInput) {
          kmInput.value = presetKmBtn.dataset.racePresetKm;
          kmInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
        return;
      }

      const delRaceBtn = e.target.closest("[data-delete-race-goal]");
      if (delRaceBtn) {
        const delId = delRaceBtn.dataset.deleteRaceGoal;
        const nextGoals = (state.snapshot?.athlete?.goals || []).filter((g) => g.id !== delId);
        delRaceBtn.disabled = true;
        saveGoalsToServer(nextGoals)
          .then(() => {
            closeModal("activity-modal");
            if (state.activeView === "race" && state.activeRaceId === delId) {
              switchView("races");
            }
            showBanner(nextGoals.length ? "Race removed." : "Race removed. Switched to General Health focus.", "info");
          })
          .catch((err) => {
            delRaceBtn.disabled = false;
            showBanner(err.message || "Could not remove race.", "error");
          });
        return;
      }

      const raceCard = e.target.closest("[data-race-id]");
      if (raceCard) {
        openRaceDetail(raceCard.dataset.raceId);
        return;
      }

      const recBtn = e.target.closest("[data-recovery-metric]");
      if (recBtn) {
        openRecoveryDetail(recBtn.dataset.recoveryMetric);
        return;
      }

      const rangeBtn = e.target.closest("[data-history-range]");
      if (rangeBtn) {
        state.historyRange = rangeBtn.dataset.historyRange === "all" ? "all" : "30d";
        keepFocus(() => renderTrainingLoad({ animateSegs: true }));
        return;
      }

      const phaseBtn = e.target.closest("[data-phase-year]");
      if (phaseBtn) {
        state.calPhase = phaseBtn.dataset.phaseName;
        state.calYear = Number(phaseBtn.dataset.phaseYear);
        state.calMonth = Number(phaseBtn.dataset.phaseMonth);
        renderBlockCalendar();
        return;
      }

      const calCell = e.target.closest("[data-cal-date]");
      if (calCell && !e.target.closest("button")) {
        state.selectedCalDate = calCell.dataset.calDate;
        keepFocus(renderBlockCalendar);
        return;
      }

      const jumpBtn = e.target.closest("[data-cal-jump]");
      if (jumpBtn) {
        if (!state.snapshot) return;
        const target = jumpBtn.dataset.calJump;
        if (target === "today") {
          const iso = getEffectiveTodayIso(state.snapshot) || new Date().toISOString().slice(0, 10);
          const [y, m] = String(iso).split("-").map(Number);
          state.calYear = y;
          state.calMonth = m - 1;
          state.selectedCalDate = iso;
        } else {
          const [y, m] = target.split("-").map(Number);
          state.calYear = y;
          state.calMonth = m - 1;
          if (jumpBtn.dataset.calJumpDate) {
            state.selectedCalDate = jumpBtn.dataset.calJumpDate;
          }
        }
        renderBlockCalendar();
        return;
      }

      const refreshInsightBtn = e.target.closest("[data-refresh-insight]");
      if (refreshInsightBtn) {
        requestActivityInsight(refreshInsightBtn.dataset.refreshInsight, {
          force: refreshInsightBtn.dataset.force === "true",
        });
        return;
      }

      const jumpBottomBtn = e.target.closest("[data-scroll-chat-bottom]");
      if (jumpBottomBtn) {
        const streamEl = jumpBottomBtn.closest(".chat-stream-wrap")?.querySelector("[data-chat-stream]");
        scrollChatToBottom(streamEl, { smooth: true });
        return;
      }

      const actRow = e.target.closest("[data-activity-id]");
      if (actRow) {
        openActivityModal(actRow.dataset.activityId);
        return;
      }

      const adjustWk = e.target.closest("[data-adjust-workout]");
      if (adjustWk) {
        const wk = (state.snapshot.workouts || []).find((w) => w.id === adjustWk.dataset.adjustWorkout);
        if (wk) {
          const prompt = `Review my planned ${wk.date || wk.day} session ("${wk.title}": ${wk.target || wk.sport}) against my latest Garmin Body Battery, stress, sleep stages, HRV, and HR zones. Tell me if I should keep it or propose an updated plan.`;
          openCoach();
          sendChatMessage(prompt);
        }
        return;
      }

      const askAct = e.target.closest("[data-ask-activity]");
      if (askAct) {
        const act = (state.snapshot.activities || []).find((a) => a.id === askAct.dataset.askActivity);
        if (act) {
          const zBit =
            Array.isArray(act.hrZonesSec) && act.hrZonesSec.some((s) => s > 0)
              ? `, HR zones ${act.hrZonesSec.map((s, i) => `Z${i + 1}:${Math.round(s / 60)}m`).join(" ")}`
              : "";
          const teBit = act.trainingEffectLabel ? `, ${humanizeGarminStatus(act.trainingEffectLabel)}` : "";
          openCoach(
            `Analyze my ${act.date} ${act.title} (${formatActivityStats(act).replaceAll(" \u00b7 ", ", ")}${zBit}${teBit}) using my Garmin HR zones and tell me how it fits my race build and if my upcoming sessions should be adjusted.`
          );
        } else {
          closeModal("activity-modal");
        }
        return;
      }

      if (e.target.closest("[data-stop-chat]")) {
        stopChatStream();
        return;
      }

      if (e.target.closest("[data-retry-chat]")) {
        if (state.lastFailedPrompt) {
          sendChatMessage(state.lastFailedPrompt, { isRetry: true });
        }
        return;
      }

      const quickChip = e.target.closest("[data-quick-prompt]");
      if (quickChip) {
        if (!state.isSendingChat) chipOrigin = {
          box: quickChip.getBoundingClientRect(),
          at: Date.now(),
          // The page and the side drawer each hold a copy of the chat
          host: quickChip.closest("#coaching-embedded-mount, #coach-drawer"),
        };
        sendChatMessage(quickChip.dataset.quickPrompt);
        return;
      }

      const applyBtn = e.target.closest("[data-apply-proposal]");
      if (applyBtn) {
        const key = applyBtn.dataset.applyProposal;
        const idx = Number(key.split("-").pop());
        const msg = state.chatMessages[idx];
        const { proposal } = extractPlanProposal(msg?.content || "");
        if (!proposal) return;

        const undoSnapshot = {
          workouts: (state.snapshot?.workouts || []).map((w) => ({ ...w })),
          planMeta: state.snapshot?.planMeta ? { ...state.snapshot.planMeta } : null,
        };
        applyBtn.disabled = true;
        applyBtn.textContent = "Applying…";
        fetch("/api/workouts", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...proposal, source: "coach-chat" }),
        })
          .then((r) => r.json())
          .then((data) => {
            if (!data.ok || !data.snapshot) {
              throw new Error(data.error || "Could not update workouts.");
            }
            state.snapshot = data.snapshot;
            state.appliedProposals[key] = true;
            state.proposalUndos[key] = undoSnapshot;
            saveSnapshotToLocal();
            renderAll();
            showBanner("Applied to plan.", "success");
          })
          .catch((err) => {
            applyBtn.disabled = false;
            applyBtn.textContent = "Apply to Plan";
            showBanner(`Could not apply plan update: ${err.message}`, "error");
          });
        return;
      }

      const undoBtn = e.target.closest("[data-undo-proposal]");
      if (undoBtn) {
        const key = undoBtn.dataset.undoProposal;
        const prev = state.proposalUndos[key];
        if (!prev || !Array.isArray(prev.workouts)) return;
        undoBtn.disabled = true;
        undoBtn.textContent = "Undoing…";
        fetch("/api/workouts", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "replace",
            restoreExact: true,
            workouts: prev.workouts,
            planMeta: prev.planMeta,
            source: prev.planMeta?.source || "garmin-auto",
            summary: prev.planMeta?.summary || "Restored previous plan.",
          }),
        })
          .then((r) => r.json())
          .then((data) => {
            if (!data.ok || !data.snapshot) throw new Error(data.error || "Could not undo.");
            state.snapshot = data.snapshot;
            state.appliedProposals[key] = false;
            delete state.proposalUndos[key];
            saveSnapshotToLocal();
            renderAll();
            showBanner("Restored your previous workout plan.", "info");
          })
          .catch((err) => {
            undoBtn.disabled = false;
            undoBtn.textContent = "Undo";
            showBanner(`Undo failed: ${err.message}`, "error");
          });
        return;
      }

      const copyBtn = e.target.closest("[data-copy-msg]");
      if (copyBtn) {
        const msg = state.chatMessages[Number(copyBtn.dataset.copyMsg)];
        if (msg && navigator.clipboard) {
          const { prose } = extractPlanProposal(msg.content);
          navigator.clipboard.writeText(prose || msg.content).then(() => {
            copyBtn.textContent = "Copied ✓";
            setTimeout(() => {
              copyBtn.textContent = "Copy";
            }, 1600);
          });
        }
        return;
      }

      if (e.target.closest("[data-toggle-history]")) {
        state.historyOpen = !state.historyOpen;
        renderChatMounts();
        return;
      }

      const selThread = e.target.closest("[data-select-thread]");
      if (selThread) {
        const found = state.threads.find((t) => t.id === selThread.dataset.selectThread);
        if (found) {
          state.activeThreadId = found.id;
          state.chatMessages = [...(found.messages || [])];
          state.historyOpen = false;
          state.chatError = "";
          saveChatToLocal();
          renderChatMounts();
        }
        return;
      }

      const delThread = e.target.closest("[data-delete-thread]");
      if (delThread) {
        if (!armInlineConfirm(delThread, { label: "Delete?", timeoutMs: 3600 })) return;
        const id = delThread.dataset.deleteThread;
        fetch(`/api/chats/${encodeURIComponent(id)}`, { method: "DELETE" })
          .then((r) => r.json())
          .then((data) => {
            if (data.ok && Array.isArray(data.threads)) {
              state.threads = data.threads;
              if (state.activeThreadId === id) {
                state.activeThreadId = state.threads[0]?.id || null;
                state.chatMessages = state.threads[0] ? [...(state.threads[0].messages || [])] : [];
                saveChatToLocal();
              }
              renderChatMounts();
            }
          })
          .catch(() => {});
        return;
      }

      if (e.target.closest("[data-new-chat]")) {
        state.chatError = "";
        state.activeThreadId = null;
        state.chatMessages = [];
        state.historyOpen = false;
        saveChatToLocal();
        renderChatMounts();
        return;
      }

      const themeBtn = e.target.closest("[data-set-theme]");
      if (themeBtn) {
        applyTheme(themeBtn.dataset.setTheme, { animate: true });
        if (window.Fluid) {
          window.Fluid.syncSegmentedControl(themeBtn.closest(".filter-tabs"), { animate: true });
        }
      }
    });

    // Track chat scroll position to show/hide "Jump to latest" and respect user scroll during streaming
    document.addEventListener(
      "scroll",
      (e) => {
        const streamEl = e.target;
        if (!(streamEl instanceof HTMLElement) || !streamEl.matches("[data-chat-stream]")) return;
        const near = isChatNearBottom(streamEl, 96);
        streamEl.dataset.userScrolledUp = near ? "false" : "true";
        updateChatScrollButton(streamEl);
      },
      true
    );

    // Chat form submit & Enter key (delegated for both drawer & embedded page)
    document.addEventListener("submit", (e) => {
      const form = e.target.closest("[data-chat-form]");
      if (form) {
        e.preventDefault();
        const input = form.querySelector("[data-chat-input]");
        if (input) {
          const val = input.value;
          input.value = "";
          sendChatMessage(val);
        }
      }
    });

    document.addEventListener("input", (e) => {
      const ta = e.target.closest("[data-chat-input]");
      if (ta) {
        ta.style.height = "auto";
        ta.style.height = `${Math.min(132, ta.scrollHeight)}px`;
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (isModalOpen("activity-modal")) closeModal("activity-modal");
        else if (isModalOpen("settings-modal")) closeModal("settings-modal");
        else if (state.drawerOpen) closeCoachDrawer();
        return;
      }

      // Focus trap inside open dialogs
      if (e.key === "Tab") {
        const openDialog = document.querySelector(".modal-backdrop.is-open .modal-card");
        if (openDialog) {
          const focusables = [...openDialog.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
            .filter((el) => el.offsetParent !== null);
          if (focusables.length > 0) {
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }
          return;
        }
      }

      const planTab = e.target.closest?.("[data-plan-tab][role='tab']");
      if (planTab && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        const last = PLAN_TABS.length - 1;
        const at = PLAN_TABS.indexOf(planTab.dataset.planTab);
        const to = { ArrowLeft: at === 0 ? last : at - 1, ArrowRight: at === last ? 0 : at + 1, Home: 0, End: last };
        const next = PLAN_TABS[to[e.key]];
        setPlanTab(next, { animate: true });
        document.querySelector(`#plan-subtabs [data-plan-tab="${next}"]`)?.focus();
        return;
      }

      // Keyboard scrubbing on focused SVG charts
      const focusedChart = e.target.closest?.("svg[data-chart-key]");
      if (focusedChart) {
        const chart = state.charts[focusedChart.dataset.chartKey];
        if (chart && chart.points.length) {
          const cur = focusedChart.dataset.activeIdx != null ? Number(focusedChart.dataset.activeIdx) : chart.points.length - 1;
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            inspectChartIndex(focusedChart, cur - 1);
            return;
          }
          if (e.key === "ArrowRight") {
            e.preventDefault();
            inspectChartIndex(focusedChart, cur + 1);
            return;
          }
          if (e.key === "Home") {
            e.preventDefault();
            inspectChartIndex(focusedChart, 0);
            return;
          }
          if (e.key === "End") {
            e.preventDefault();
            inspectChartIndex(focusedChart, chart.points.length - 1);
            return;
          }
        }
      }

      const input = e.target.closest("[data-chat-input]");
      if (input && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        const val = input.value;
        input.value = "";
        sendChatMessage(val);
      }
    });

    document.addEventListener(
      "toggle",
      (e) => {
        const id = e.target.dataset?.keepOpen;
        if (!id) return;
        if (e.target.open) openSections.add(id);
        else openSections.delete(id);
      },
      true
    );

    // Redraw the trend charts when their space changes, including when the tab is first shown.
    const trends = document.getElementById("plan-tab-trends");
    if (trends && window.ResizeObserver) {
      let drawnWidth = 0;
      new ResizeObserver(([entry]) => {
        const width = Math.round(entry.contentRect.width);
        if (!width || width === drawnWidth) return;
        drawnWidth = width;
        requestAnimationFrame(drawTrendCharts);
      }).observe(trends);
    }

    // Interactive SVG charts: live crosshair + touch scrubbing + desktop hover/pin
    let hoveredChartSvg = null;
    let pinnedChartSvg = null;
    let activeTouchChartSvg = null;
    let chartTouch = null;

    document.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const svg = e.target.closest("svg[data-chart-key]");
      if (hoveredChartSvg && hoveredChartSvg !== svg) {
        if (hoveredChartSvg.dataset.pinned !== "true") {
          clearChartInspection(hoveredChartSvg);
        }
        hoveredChartSvg = null;
      }
      if (svg) {
        hoveredChartSvg = svg;
        if (svg.dataset.pinned !== "true") {
          inspectChartAt(svg, e.clientX);
        }
      }
    });

    document.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse") return;
      const svg = e.target.closest("svg[data-chart-key]");
      if (svg) {
        if (pinnedChartSvg && pinnedChartSvg !== svg) {
          clearChartInspection(pinnedChartSvg);
        }
        const prevIdx = svg.dataset.activeIdx;
        const wasPinned = svg.dataset.pinned === "true";
        inspectChartAt(svg, e.clientX);
        if (wasPinned && svg.dataset.activeIdx === prevIdx) {
          clearChartInspection(svg);
          pinnedChartSvg = null;
        } else {
          svg.dataset.pinned = "true";
          pinnedChartSvg = svg;
        }
      } else if (pinnedChartSvg) {
        if (pinnedChartSvg.isConnected) clearChartInspection(pinnedChartSvg);
        pinnedChartSvg = null;
      }
    });

    document.addEventListener("mouseleave", () => {
      if (hoveredChartSvg && hoveredChartSvg.dataset.pinned !== "true") {
        clearChartInspection(hoveredChartSvg);
      }
      hoveredChartSvg = null;
    });

    document.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1) return;
        const svg = e.target.closest("svg[data-chart-key]");
        if (!svg) {
          if (activeTouchChartSvg && activeTouchChartSvg.isConnected) {
            clearChartInspection(activeTouchChartSvg);
          }
          activeTouchChartSvg = null;
          return;
        }
        if (activeTouchChartSvg && activeTouchChartSvg !== svg && activeTouchChartSvg.isConnected) {
          clearChartInspection(activeTouchChartSvg);
        }
        activeTouchChartSvg = svg;
        chartTouch = {
          svg,
          startX: e.touches[0].clientX,
          startY: e.touches[0].clientY,
          scrubbing: false,
        };
        inspectChartAt(svg, e.touches[0].clientX, { vibrate: true });
      },
      { passive: true }
    );

    document.addEventListener(
      "touchmove",
      (e) => {
        if (!chartTouch || e.touches.length !== 1) return;
        const t = e.touches[0];
        const dx = Math.abs(t.clientX - chartTouch.startX);
        const dy = Math.abs(t.clientY - chartTouch.startY);
        if (!chartTouch.scrubbing) {
          if (dy > 10 && dy > dx) {
            chartTouch = null;
            return;
          }
          if (dx > 6 && dx >= dy) {
            chartTouch.scrubbing = true;
          }
        }
        if (chartTouch.scrubbing) {
          if (e.cancelable) e.preventDefault();
          inspectChartAt(chartTouch.svg, t.clientX, { vibrate: true });
        }
      },
      { passive: false }
    );

    document.addEventListener("touchend", () => { chartTouch = null; }, { passive: true });
    document.addEventListener("touchcancel", () => { chartTouch = null; }, { passive: true });

    // Hover tooltips for horizontal bar segments (.dist-seg) on pointer devices
    const tooltip = document.getElementById("chart-tooltip");
    const canHover = () => Boolean(window.matchMedia?.("(hover: hover) and (pointer: fine)").matches);
    document.addEventListener("mouseover", (e) => {
      if (!canHover()) return;
      const target = e.target.closest("[data-tooltip]");
      if (target) {
        tooltip.textContent = target.dataset.tooltip;
        tooltip.classList.remove("hidden");
      }
    });
    document.addEventListener("mousemove", (e) => {
      if (!tooltip.classList.contains("hidden")) {
        const tx = Math.min(window.innerWidth - 250, e.clientX + 14);
        const ty = Math.max(10, e.clientY - 38);
        tooltip.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      }
    });
    document.addEventListener("mouseout", (e) => {
      if (e.target.closest("[data-tooltip]")) {
        tooltip.classList.add("hidden");
      }
    });

    // Drawer backdrop & theme toggle
    document.getElementById("drawer-backdrop").addEventListener("click", () => {
      if (!drawerAnim.closing) closeCoachDrawer();
    });
    document.getElementById("btn-theme-toggle").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(current === "dark" ? "light" : "dark", { animate: true });
      if (window.Fluid) {
        window.Fluid.syncAllSegmentedControls({ animate: true });
      }
    });

    // Scroll-aware topnav frost + resize segmented control alignment
    window.addEventListener("scroll", syncTopnavScroll, { passive: true });
    syncTopnavScroll();
    let resizeSegRaf = null;
    window.addEventListener("resize", () => {
      if (resizeSegRaf != null) return;
      resizeSegRaf = requestAnimationFrame(() => {
        resizeSegRaf = null;
        if (window.Fluid) window.Fluid.syncAllSegmentedControls({ animate: false });
      });
    });

    // Status banner dismiss + hover pause
    const statusBannerEl = document.getElementById("status-banner");
    document.getElementById("status-banner-close").addEventListener("click", hideBanner);
    if (statusBannerEl) {
      statusBannerEl.addEventListener("mouseenter", () => {
        bannerTimerPaused = true;
        clearBannerTimer();
      });
      statusBannerEl.addEventListener("mouseleave", () => {
        bannerTimerPaused = false;
        if (bannerActiveDuration > 0 && statusBannerEl.classList.contains("is-open")) {
          scheduleBannerAutoHide(Math.min(2500, bannerActiveDuration));
        }
      });
    }

    // URL hash / browser Back & Forward navigation
    window.addEventListener("hashchange", () => applyRouteFromHash());
    window.addEventListener("popstate", () => applyRouteFromHash());

    // Mobile bottom sheet swipe-to-dismiss
    const bindBottomSheetSwipe = (modalId) => {
      const modal = document.getElementById(modalId);
      const card = modal?.querySelector(".modal-card");
      if (!modal || !card || !window.Fluid) return;

      const tracker = new window.Fluid.VelocityTracker(100);
      let activePointerId = null;
      let startY = 0;
      let startX = 0;
      let dragStartY = 0;
      let baseY = 0;
      let currentY = 0;
      let sheetH = 420;
      let dragging = false;
      let onHandleOrHead = false;
      let caughtMidFlight = false;

      card.addEventListener("pointerdown", (e) => {
        if (!isMobileViewport() || !modal.classList.contains("is-open")) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (activePointerId != null) return;
        if (e.target.closest("svg[data-chart-key]")) return;

        const st = getSheetState(modalId);
        onHandleOrHead = Boolean(e.target.closest(".sheet-handle, .modal-head"));
        const inMotion = Boolean(st.spring || st.closing || st.y > 2);

        if (!inMotion && !onHandleOrHead && (card.scrollTop > 0 || card.querySelector("form"))) return;

        caughtMidFlight = Boolean(st.closing || (st.spring && st.y > 2));
        if (st.spring) {
          baseY = st.spring.current();
          st.spring.stop();
          st.spring = null;
        } else {
          baseY = st.y || window.Fluid.getCurrentTranslate(card).y;
        }
        st.closing = false;
        modal.setAttribute("aria-hidden", "false");

        activePointerId = e.pointerId;
        startY = e.clientY;
        startX = e.clientX;
        dragStartY = e.clientY;
        currentY = baseY;
        sheetH = Math.max(card.offsetHeight || 420, 300);
        dragging = false;
        tracker.reset();
        tracker.add(e.clientY, e.timeStamp || performance.now());

        if (caughtMidFlight) {
          card.classList.add("is-spring-driven");
          applySheetPosition(modal, card, baseY, sheetH);
        }
      });

      card.addEventListener("pointermove", (e) => {
        if (e.pointerId !== activePointerId) return;
        const dy = e.clientY - startY;
        const dx = e.clientX - startX;

        if (!dragging) {
          const threshold = caughtMidFlight ? 3 : 8;
          const canDragDir = caughtMidFlight || (dy > 0 ? card.scrollTop <= 0 : onHandleOrHead);
          if (Math.abs(dy) > threshold && Math.abs(dy) > Math.abs(dx) * 1.1 && canDragDir) {
            dragging = true;
            dragStartY = e.clientY;
            card.classList.add("is-dragging", "is-spring-driven");
            try {
              card.setPointerCapture(e.pointerId);
            } catch {
              // Ignore synthetic pointers
            }
          } else if (!caughtMidFlight && (Math.abs(dx) > 10 || (dy < -8 && !onHandleOrHead))) {
            activePointerId = null;
            return;
          } else {
            return;
          }
        }

        tracker.add(e.clientY, e.timeStamp || performance.now());
        const rawY = baseY + (e.clientY - dragStartY);
        currentY = rawY < 0 ? window.Fluid.rubberband(rawY, 260, 0.42) : rawY;
        const st = getSheetState(modalId);
        st.y = currentY;
        applySheetPosition(modal, card, currentY, sheetH);
      });

      // Prevent iOS Safari native bounce/scroll while actively dragging sheet
      card.addEventListener(
        "touchmove",
        (e) => {
          if (dragging && e.cancelable) e.preventDefault();
        },
        { passive: false }
      );

      const finishSwipe = (e) => {
        if (e.pointerId !== activePointerId) return;
        activePointerId = null;
        try {
          if (card.hasPointerCapture(e.pointerId)) card.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        const wasDragging = dragging;
        const wasCaught = caughtMidFlight;
        dragging = false;
        caughtMidFlight = false;
        card.classList.remove("is-dragging");

        if (!wasDragging) {
          if (wasCaught) {
            // User tapped a closing sheet mid-flight: catch and spring back open
            const st = getSheetState(modalId);
            st.spring = window.Fluid.animateSpring({
              from: st.y,
              to: 0,
              velocity: 0,
              damping: 1.0,
              response: 0.32,
              onUpdate: (y) => {
                st.y = y;
                applySheetPosition(modal, card, y, sheetH);
              },
              onComplete: () => {
                st.spring = null;
                st.y = 0;
                applySheetPosition(modal, card, 0, sheetH);
              },
            });
          }
          return;
        }

        const vy = tracker.velocity(e.timeStamp || performance.now());
        const projectedY = currentY + window.Fluid.project(vy, 0.992);
        const dismissPoint = Math.min(sheetH * 0.38, 175);
        const shouldDismiss = (projectedY > dismissPoint && vy >= -120) || (currentY > sheetH * 0.5 && vy >= -400);

        if (shouldDismiss) {
          haptic(8);
          closeModal(modalId, { velocity: Math.max(0, vy) });
        } else {
          const st = getSheetState(modalId);
          const damping = Math.abs(vy) > 350 ? 0.86 : 1.0;
          st.spring = window.Fluid.animateSpring({
            from: currentY,
            to: 0,
            velocity: vy,
            damping,
            response: 0.32,
            onUpdate: (y) => {
              st.y = y;
              applySheetPosition(modal, card, y, sheetH);
            },
            onComplete: () => {
              st.spring = null;
              st.y = 0;
              applySheetPosition(modal, card, 0, sheetH);
            },
          });
        }
        currentY = 0;
      };

      card.addEventListener("pointerup", finishSwipe);
      card.addEventListener("pointercancel", finishSwipe);
    };

    bindBottomSheetSwipe("activity-modal");
    bindBottomSheetSwipe("settings-modal");

    // Coach drawer swipe-to-dismiss
    const bindCoachDrawerSwipe = () => {
      const drawer = document.getElementById("coach-drawer");
      const backdrop = document.getElementById("drawer-backdrop");
      if (!drawer || !backdrop || !window.Fluid) return;

      const tracker = new window.Fluid.VelocityTracker(100);
      let activePointerId = null;
      let startX = 0;
      let startY = 0;
      let dragStartX = 0;
      let baseX = 0;
      let currentX = 0;
      let drawerW = 460;
      let dragging = false;
      let caughtMidFlight = false;

      drawer.addEventListener("pointerdown", (e) => {
        if (!drawer.classList.contains("open")) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (activePointerId != null) return;
        if (e.target.closest("input, textarea, select, svg[data-chart-key], .chat-table-wrap")) return;

        // Preserve desktop text selection inside messages: for mouse, start swipe from header or left edge
        if (e.pointerType === "mouse") {
          const rect = drawer.getBoundingClientRect();
          const nearLeftEdge = e.clientX - rect.left <= 24;
          const onHeader = Boolean(e.target.closest(".coach-head")) && !e.target.closest("button");
          if (!nearLeftEdge && !onHeader) return;
        }

        caughtMidFlight = Boolean(drawerAnim.closing || (drawerAnim.spring && drawerAnim.x > 2));
        if (drawerAnim.spring) {
          baseX = drawerAnim.spring.current();
          drawerAnim.spring.stop();
          drawerAnim.spring = null;
        } else {
          baseX = drawerAnim.x || window.Fluid.getCurrentTranslate(drawer).x;
        }
        drawerAnim.closing = false;
        state.drawerOpen = true;
        drawer.setAttribute("aria-hidden", "false");
    drawer.inert = false;

        activePointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        dragStartX = e.clientX;
        currentX = baseX;
        drawerW = drawer.offsetWidth || Math.min(460, window.innerWidth);
        dragging = false;
        tracker.reset();
        tracker.add(e.clientX, e.timeStamp || performance.now());
      });

      drawer.addEventListener("pointermove", (e) => {
        if (e.pointerId !== activePointerId) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;

        if (!dragging) {
          const threshold = caughtMidFlight ? 4 : 10;
          if (Math.abs(dx) > threshold && Math.abs(dx) > Math.abs(dy) * 1.25) {
            dragging = true;
            dragStartX = e.clientX;
            drawer.classList.add("is-dragging", "is-spring-driven");
            backdrop.classList.add("is-spring-driven");
            try {
              drawer.setPointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
          } else if (!caughtMidFlight && Math.abs(dy) > 10) {
            activePointerId = null;
            return;
          } else {
            return;
          }
        }

        tracker.add(e.clientX, e.timeStamp || performance.now());
        const rawX = baseX + (e.clientX - dragStartX);
        currentX = rawX < 0 ? window.Fluid.rubberband(rawX, 180, 0.35) : rawX;
        drawerAnim.x = currentX;
        applyDrawerPosition(drawer, backdrop, currentX, drawerW);
      });

      const finishDrawerSwipe = (e) => {
        if (e.pointerId !== activePointerId) return;
        activePointerId = null;
        try {
          if (drawer.hasPointerCapture(e.pointerId)) drawer.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        const wasDragging = dragging;
        const wasCaught = caughtMidFlight;
        dragging = false;
        caughtMidFlight = false;
        drawer.classList.remove("is-dragging");

        if (!wasDragging) {
          if (wasCaught) {
            drawerAnim.spring = window.Fluid.animateSpring({
              from: drawerAnim.x,
              to: 0,
              velocity: 0,
              damping: 1.0,
              response: 0.3,
              onUpdate: (x) => {
                drawerAnim.x = x;
                applyDrawerPosition(drawer, backdrop, x, drawerW);
              },
              onComplete: () => {
                drawerAnim.spring = null;
                drawerAnim.x = 0;
                applyDrawerPosition(drawer, backdrop, 0, drawerW);
              },
            });
          }
          return;
        }

        const vx = tracker.velocity(e.timeStamp || performance.now());
        const projectedX = currentX + window.Fluid.project(vx, 0.992);
        const shouldDismiss = (projectedX > drawerW * 0.36 && vx >= -120) || (currentX > drawerW * 0.5 && vx >= -400);

        if (shouldDismiss) {
          closeCoachDrawer({ velocity: Math.max(0, vx) });
        } else {
          const damping = Math.abs(vx) > 350 ? 0.86 : 1.0;
          drawerAnim.spring = window.Fluid.animateSpring({
            from: currentX,
            to: 0,
            velocity: vx,
            damping,
            response: 0.3,
            onUpdate: (x) => {
              drawerAnim.x = x;
              applyDrawerPosition(drawer, backdrop, x, drawerW);
            },
            onComplete: () => {
              drawerAnim.spring = null;
              drawerAnim.x = 0;
              applyDrawerPosition(drawer, backdrop, 0, drawerW);
            },
          });
        }
        currentX = 0;
      };

      drawer.addEventListener("pointerup", finishDrawerSwipe);
      drawer.addEventListener("pointercancel", finishDrawerSwipe);
    };

    bindCoachDrawerSwipe();

    // Revert to previous saved plan (persistent server-side swap)
    const revertPlanBtn = document.getElementById("btn-revert-plan");
    if (revertPlanBtn) {
      revertPlanBtn.addEventListener("click", async () => {
        const origLabel = revertPlanBtn.textContent;
        revertPlanBtn.disabled = true;
        revertPlanBtn.textContent = "Reverting…";
        try {
          const res = await fetch("/api/plan/revert", { method: "POST" });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok || !data.snapshot) throw new Error(data.error || "Revert failed.");
          state.snapshot = data.snapshot;
          state.appliedProposals = {};
          saveSnapshotToLocal();
          renderAll();
          showBanner("Reverted to your previous workout plan.", "success");
        } catch (err) {
          showBanner(`Could not revert plan: ${err.message}`, "error");
          revertPlanBtn.textContent = origLabel;
        } finally {
          revertPlanBtn.disabled = false;
        }
      });
    }

    // Resume Garmin auto-plan button
    const resetAutoBtn = document.getElementById("btn-reset-auto-plan");
    if (resetAutoBtn) {
      resetAutoBtn.addEventListener("click", async () => {
        resetAutoBtn.disabled = true;
        resetAutoBtn.textContent = "Resetting…";
        try {
          const res = await fetch("/api/plan/reset-auto", { method: "POST" });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok || !data.snapshot) throw new Error(data.error || "Reset failed.");
          state.snapshot = data.snapshot;
          state.appliedProposals = {};
          saveSnapshotToLocal();
          renderAll();
          showBanner("Resumed automatic Garmin-adapted plan. You can revert anytime.", "success");
        } catch (err) {
          showBanner(`Could not reset plan: ${err.message}`, "error");
        } finally {
          resetAutoBtn.disabled = false;
          resetAutoBtn.textContent = "Resume Auto-Plan";
        }
      });
    }

    document.getElementById("btn-garmin-status").addEventListener("click", triggerGarminSync);
    document.getElementById("btn-sync-settings").addEventListener("click", () => {
      closeModal("settings-modal");
      triggerGarminSync();
    });

    // Activity sport filters and paging
    document.getElementById("activity-sport-filter").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-sport]");
      if (!btn) return;
      state.sportFilter = btn.dataset.sport;
      state.activityLimit = ACTIVITY_PAGE;
      renderActivities();
        staggerView("activities");
      document.querySelector(`#activity-sport-filter [data-sport="${state.sportFilter}"]`)?.focus({ preventScroll: true });
    });
    document.getElementById("activities-full-feed").addEventListener("click", (e) => {
      if (!e.target.closest("#btn-more-activities")) return;
      const first = state.activityLimit;
      state.activityLimit += ACTIVITY_PAGE;
      renderActivities();
      // Carry on from the first newly shown session
      document.querySelectorAll("#activities-full-feed .activity-row")[first]?.focus({ preventScroll: true });
    });

    // Calendar prev/next month
    document.getElementById("btn-cal-prev").addEventListener("click", () => {
      state.calMonth -= 1;
      if (state.calMonth < 0) {
        state.calMonth = 11;
        state.calYear -= 1;
      }
      renderBlockCalendar();
    });
    document.getElementById("btn-cal-next").addEventListener("click", () => {
      state.calMonth += 1;
      if (state.calMonth > 11) {
        state.calMonth = 0;
        state.calYear += 1;
      }
      renderBlockCalendar();
    });

    // Workout check-offs
    document.getElementById("workout-list").addEventListener("change", (e) => {
      if (e.target.matches(".workout-check")) {
        const wk = (state.snapshot.workouts || []).find((w) => w.id === e.target.dataset.workoutId);
        if (wk) {
          wk.completed = e.target.checked;
          saveSnapshotToLocal();
          syncWorkoutsToServer();
          renderAll();
          if (!prefersReducedMotion()) {
            // The list was redrawn, so animate the new box and its title
            const box = document.querySelector(`#workout-list .workout-check[data-workout-id="${CSS.escape(wk.id)}"]`);
            box?.animate([{ scale: 0.8 }, { scale: 1.12 }, { scale: 1 }], { duration: 260, easing: EASE_OUT });
            box?.parentElement.querySelector(".wk-title")?.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 260, easing: EASE_OUT });
          }
        }
      }
    });

    // Race goal form submit (delegated inside activity-modal)
    document.addEventListener("submit", (e) => {
      const form = e.target.closest("#race-goal-form");
      if (!form) return;
      e.preventDefault();
      const editingId = form.dataset.editingRaceId || "";
      const name = (document.getElementById("rg-name")?.value || "").trim();
      const date = (document.getElementById("rg-date")?.value || "").trim();
      const type = document.getElementById("rg-type")?.value === "a-race" ? "a-race" : "tune-up";
      const distanceKm = Number(document.getElementById("rg-km")?.value);
      const targetTime = (document.getElementById("rg-target")?.value || "").trim();
      const sport = document.getElementById("rg-sport")?.value === "cycling" ? "cycling" : "running";
      if (!name || !date || !Number.isFinite(distanceKm) || distanceKm < 0.5) return;

      const existingGoals = [...(state.snapshot?.athlete?.goals || [])];
      const payload = {
        id: editingId || `race-${Date.now().toString(36)}`,
        name,
        sport,
        date,
        distanceKm,
        type,
        targetTime,
      };
      const nextGoals = editingId
        ? existingGoals.map((g) => (g.id === editingId ? payload : g))
        : [...existingGoals, payload];

      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      saveGoalsToServer(nextGoals)
        .then(() => {
          closeModal("activity-modal");
          showBanner(editingId ? "Race updated." : `Added ${name}.`, "success");
        })
        .catch((err) => {
          if (submitBtn) submitBtn.disabled = false;
          showBanner(err.message || "Could not save race.", "error");
        });
    });

    // Add and edit workout form (inside the sheet)
    document.addEventListener("submit", (e) => {
      const form = e.target.closest("#edit-workout-form");
      if (!form) return;
      e.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      const id = form.dataset.workoutId;
      const pressed = (name) => form.querySelector(`[data-wf-${name}][aria-pressed="true"]`)?.getAttribute(`data-wf-${name}`);
      const sport = pressed("sport") || "running";
      const value = (field) => document.getElementById(field).value.trim();
      saveWorkout({
        id: id || undefined,
        date: value("ew-date"),
        sport,
        title: value("ew-title") || WORKOUT_SPORT_CHOICES.find(([key]) => key === sport)?.[1] || "Workout",
        distanceKm: value("ew-km"),
        durationMin: value("ew-min"),
        zone: pressed("zone"),
        notes: value("ew-notes"),
      })
        .then(() => {
          closeModal("activity-modal");
          showBanner(id ? "Workout updated." : "Workout added.", "success");
        })
        .catch((err) => {
          button.disabled = false;
          showBanner(err.message, "error");
        });
    });

    const settingsModal = document.getElementById("settings-modal");
    const openSettings = () => {
      openModal("settings-modal");
      const statusSel = document.getElementById("watch-status-select");
      if (statusSel && state.snapshot?.trainingStatus?.status) {
        const clean = String(state.snapshot.trainingStatus.status).replace(/_\d+$/, "").toUpperCase();
        statusSel.value = clean;
      }
      const profile = state.snapshot?.athlete?.profile || {};
      document.getElementById("profile-mode").value = profile.mode || "";
      document.getElementById("profile-days").value = profile.days || "";
      document.getElementById("profile-experience").value = profile.experience || "";
      document.querySelectorAll("[name=profile-sport]").forEach((box) => {
        box.checked = (profile.sports || []).includes(box.value);
      });
      const autoApplyCb = document.getElementById("coach-auto-apply-toggle");
      if (autoApplyCb) autoApplyCb.checked = isAutoApplyEnabled();
      loadHealth();
      refreshPushSettingsUi();
      fetch("/api/ai-adjust/prefs")
        .then((r) => r.json())
        .then((data) => {
          const cb = document.getElementById("ai-sync-adjust-toggle");
          const sub = document.getElementById("ai-sync-adjust-sub");
          if (data.ok && cb) cb.checked = Boolean(data.enabled);
          if (data.ok && sub) {
            const cap = `${data.usedToday || 0}/${data.maxPerDay || 2} used today`;
            sub.textContent = `Adjusts on new activities or morning recovery (${cap})`;
          }
        })
        .catch(() => {});
      fetch("/api/memory")
        .then((r) => r.json())
        .then((data) => {
          const input = document.getElementById("coach-memory-input");
          if (data.ok && input) input.value = data.notes || "";
        })
        .catch(() => {});
    };
    // Goal and sports: saved as soon as anything changes
    const profileEls = [...document.querySelectorAll("#profile-mode, #profile-days, #profile-experience, [name=profile-sport]")];
    profileEls.forEach((el) =>
      el.addEventListener("change", () =>
        saveProfile({
          mode: document.getElementById("profile-mode").value || null,
          days: document.getElementById("profile-days").value || null,
          experience: document.getElementById("profile-experience").value || null,
          sports: [...document.querySelectorAll("[name=profile-sport]:checked")].map((box) => box.value),
        })
      )
    );
    document.getElementById("setup-card")?.addEventListener("click", handleSetupClick);
    document.getElementById("plan-week-strip")?.addEventListener("click", (e) => {
      const day = e.target.closest("[data-plan-day]")?.dataset.planDay;
      const row = day && document.querySelector(`#workout-list [data-row-date="${day}"]`);
      row?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
    });
    const statusSelEl = document.getElementById("watch-status-select");
    if (statusSelEl) {
      statusSelEl.addEventListener("change", async () => {
        try {
          const res = await fetch("/api/watch-status", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: statusSelEl.value }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) throw new Error(data.error || "Update failed");
          state.snapshot = data.snapshot;
          saveSnapshotToLocal();
          renderAll();
          showBanner(`Watch Training Status set to ${humanizeGarminStatus(statusSelEl.value)}.`, "success");
        } catch (err) {
          showBanner(`Could not update watch status: ${err.message}`, "error");
        }
      });
    }
    document.getElementById("btn-open-settings").addEventListener("click", openSettings);
    const aiSyncAdjustEl = document.getElementById("ai-sync-adjust-toggle");
    if (aiSyncAdjustEl) {
      aiSyncAdjustEl.addEventListener("change", async () => {
        const enabled = aiSyncAdjustEl.checked;
        try {
          const res = await fetch("/api/ai-adjust/prefs", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) throw new Error(data.error || "Save failed");
          const sub = document.getElementById("ai-sync-adjust-sub");
          if (sub) {
            sub.textContent = `Adjusts on new activities or morning recovery (${data.usedToday || 0}/${data.maxPerDay || 2} used today)`;
          }
          showBanner(
            enabled
              ? "Coach will auto-adjust your plan on new Garmin activities or morning recovery."
              : "Paused automatic AI adjustments on Garmin sync.",
            "info"
          );
        } catch (err) {
          aiSyncAdjustEl.checked = !enabled;
          showBanner(`Could not save setting: ${err.message}`, "error");
        }
      });
    }
    const autoApplyEl = document.getElementById("coach-auto-apply-toggle");
    if (autoApplyEl) {
      autoApplyEl.addEventListener("change", () => {
        setAutoApplyEnabled(autoApplyEl.checked);
        showBanner(
          autoApplyEl.checked
            ? "Coach will now apply plan updates automatically (with Undo)."
            : "Coach will ask before applying plan updates.",
          "info"
        );
      });
    }
    const saveMemoryBtn = document.getElementById("btn-save-memory");
    if (saveMemoryBtn) {
      saveMemoryBtn.addEventListener("click", async () => {
        const input = document.getElementById("coach-memory-input");
        saveMemoryBtn.disabled = true;
        saveMemoryBtn.textContent = "Saving…";
        try {
          const res = await fetch("/api/memory", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ notes: input ? input.value : "" }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) throw new Error(data.error || "Save failed");
          showBanner("Saved Coach Memory notes.", "success");
        } catch (err) {
          showBanner(`Could not save notes: ${err.message}`, "error");
        } finally {
          saveMemoryBtn.disabled = false;
          saveMemoryBtn.textContent = "Save Notes";
        }
      });
    }
    document.getElementById("btn-close-settings").addEventListener("click", () => {
      closeModal("settings-modal");
    });
    settingsModal.addEventListener("click", (e) => {
      if (e.target === settingsModal && !getSheetState("settings-modal").closing) closeModal("settings-modal");
    });

    // Activity detail modal close
    const actModal = document.getElementById("activity-modal");
    document.getElementById("btn-close-activity").addEventListener("click", () => {
      closeModal("activity-modal");
    });
    actModal.addEventListener("click", (e) => {
      if (e.target === actModal && !getSheetState("activity-modal").closing) closeModal("activity-modal");
    });

    document.getElementById("btn-export").addEventListener("click", () => {
      const payload = { exportedAt: new Date().toISOString(), snapshot: state.snapshot };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `endurance-coach-snapshot-${state.snapshot.asOfDate || "export"}.json`;
      a.click();
      URL.revokeObjectURL(url);
      closeModal("settings-modal");
      showBanner("Exported snapshot and workout progress as JSON.", "success");
    });

    function sanitizeImportedJson(val, depth = 0) {
      if (depth > 16 || val === null || typeof val !== "object") return val;
      if (Array.isArray(val)) return val.slice(0, 1000).map((item) => sanitizeImportedJson(item, depth + 1));
      const out = {};
      for (const key of Object.keys(val)) {
        if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
        out[key] = sanitizeImportedJson(val[key], depth + 1);
      }
      return out;
    }

    document.getElementById("input-import").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        if (file.size > 2 * 1024 * 1024) {
          throw new Error("Backup file exceeds the 2 MB size limit.");
        }
        const parsed = sanitizeImportedJson(JSON.parse(await file.text()));
        const imported =
          parsed && typeof parsed === "object" && parsed.snapshot && typeof parsed.snapshot === "object"
            ? parsed.snapshot
            : parsed;
        const isPlainObj = (v) => Boolean(v && typeof v === "object" && !Array.isArray(v));
        if (!isPlainObj(imported) || !isPlainObj(imported.trainingStatus) || !isPlainObj(imported.recovery) || !isPlainObj(imported.fitness)) {
          throw new Error("Missing required fields (trainingStatus, recovery, fitness).");
        }
        if (imported.activities != null && !Array.isArray(imported.activities)) {
          throw new Error("Invalid activities format.");
        }
        if (imported.workouts != null && !Array.isArray(imported.workouts)) {
          throw new Error("Invalid workouts format.");
        }
        state.snapshot = imported;
        saveSnapshotToLocal();
        renderAll();
        closeModal("settings-modal");
        showBanner(`Imported snapshot from ${file.name}.`, "success");
      } catch (err) {
        showBanner(`Import failed: ${err.message}`, "error");
      } finally {
        e.target.value = "";
      }
    });

    const pushToggleBtn = document.getElementById("btn-push-toggle");
    if (pushToggleBtn) {
      pushToggleBtn.addEventListener("click", handlePushToggle);
    }
    const pushTestBtn = document.getElementById("btn-push-test");
    if (pushTestBtn) {
      pushTestBtn.addEventListener("click", handlePushTest);
    }
    ["push-morning-enabled", "push-morning-time", "push-sync-alerts"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("change", savePushPrefs);
    });

    const resetLocalBtn = document.getElementById("btn-reset-local");
    resetLocalBtn.addEventListener("click", async () => {
      if (!armInlineConfirm(resetLocalBtn, { label: "Confirm reload?", timeoutMs: 4000 })) return;
      localStorage.removeItem(STORAGE_KEYS.snapshotOverride);
      await loadInitialSnapshot(true);
      renderAll();
      closeModal("settings-modal");
      showBanner("Reloaded latest training data from server.", "info");
    });

    // Force clear PWA service worker caches & reload latest build
    const forceUpdateBtn = document.getElementById("btn-force-update-app");
    if (forceUpdateBtn) {
      forceUpdateBtn.addEventListener("click", async () => {
        forceUpdateBtn.disabled = true;
        forceUpdateBtn.textContent = "Refreshing…";
        try {
          if ("serviceWorker" in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.unregister()));
          }
          if ("caches" in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
        } catch {
          // Proceed with reload anyway
        }
        window.location.replace(`${window.location.pathname}?r=${Date.now()}${window.location.hash || ""}`);
      });
    }

    window.addEventListener("online", () => {
      updateOnlineStatus();
      showBanner("Back online. Refreshing data.", "success", { durationMs: 2600 });
      refreshDataInBackground(true);
    });
    window.addEventListener("offline", updateOnlineStatus);
    document.addEventListener("visibilitychange", () => {
      const bannerEl = document.getElementById("status-banner");
      if (document.hidden) {
        clearBannerTimer();
      } else {
        if (bannerActiveDuration > 0 && bannerEl?.classList.contains("is-open") && !bannerTimerPaused) {
          scheduleBannerAutoHide(Math.min(2500, bannerActiveDuration));
        }
        if (swRegistration) swRegistration.update().catch(() => {});
        refreshDataInBackground(false);
      }
    });
    window.matchMedia?.("(max-width: 819px)").addEventListener?.("change", () => updateMetaThemeColor());
  }

  // PWA, offline & push
  async function initServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    try {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let reloadedForUpdate = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (hadController && !reloadedForUpdate) {
          reloadedForUpdate = true;
          window.location.replace(`${window.location.pathname}?r=${Date.now()}${window.location.hash || ""}`);
        }
      });
      swRegistration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      });
      swRegistration.update().catch(() => {});
      navigator.serviceWorker.addEventListener("message", (event) => {
        if (event.data?.type === "navigate" && event.data.url) {
          try {
            const target = new URL(event.data.url, window.location.origin);
            if (target.hash) {
              window.location.hash = target.hash;
              applyRouteFromHash();
            }
          } catch {
            // Ignore malformed URLs
          }
        }
      });
    } catch {
      // Service worker registration is optional (e.g., insecure context)
    }
  }

  function updateOnlineStatus() {
    const offlineEl = document.getElementById("offline-banner");
    if (offlineEl) {
      offlineEl.classList.toggle("hidden", navigator.onLine);
    }
    renderHealthIndicators();
  }

  async function refreshDataInBackground(force = false) {
    if (!navigator.onLine || state.isSyncing) return;
    if (!force && Date.now() - lastRefreshAt < 3 * 60 * 1000) return;
    try {
      const prevVersion = snapshotVersion(state.snapshot);
      const prevVerdictDate = state.snapshot?.verdict?.todayIso;
      const prevThreadCount = state.threads.length;
      await loadInitialSnapshot();
      await Promise.all([loadServerChats(), loadHistory(), loadLoadHistory(), loadHealth()]);
      lastRefreshAt = Date.now();
      if (
        snapshotVersion(state.snapshot) !== prevVersion ||
        state.snapshot?.verdict?.todayIso !== prevVerdictDate ||
        state.threads.length !== prevThreadCount
      ) {
        renderAll();
      }
    } catch {
      // Keep showing cached data silently
    }
  }

  function initVisualViewport() {
    const vv = window.visualViewport;
    let lastVvh = 0;
    let composerFocused = false;
    // Tallest viewport seen at each width, so each orientation keeps its own. The screen height
    // is no use here: in a Safari tab the toolbars alone make up more than the threshold.
    const tallest = new Map();
    const isShrunk = () => {
      if (!vv) return false;
      const width = Math.round(window.innerWidth);
      const base = Math.max(tallest.get(width) || 0, vv.height);
      tallest.set(width, base);
      return window.innerHeight - vv.height > 100 || base - vv.height > 140;
    };

    const isCoachInput = (el) =>
      Boolean(
        el &&
          el.matches?.("textarea, input[type='text'], input:not([type])") &&
          el.closest?.(".coach-shell, .coach-composer, .chat-composer")
      );

    let closeTimer = null;
    const syncViewport = () => {
      const nextH = Math.round(vv ? vv.height : window.innerHeight);
      if (nextH !== lastVvh && nextH > 0) {
        lastVvh = nextH;
        const shell = document.getElementById("coaching-embedded-mount");
        if (shell) shell.style.setProperty("--vvh", `${nextH}px`);
        document.documentElement.style.setProperty("--vvh", `${nextH}px`);
      }
      const shrunk = isShrunk();
      const kbOpen = isMobileViewport() && (composerFocused || shrunk);
      const wasOpen = document.body.classList.contains("keyboard-open");
      if (kbOpen) {
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
        document.body.classList.add("keyboard-open");
        if (state.activeView === "coaching") {
          if (window.scrollY > 0) window.scrollTo(0, 0);
          if (!wasOpen) {
            setTimeout(() => scrollChatToBottom(document.getElementById("coaching-embedded-mount")), 60);
          }
        }
      } else if (wasOpen) {
        if (!closeTimer) {
          closeTimer = setTimeout(() => {
            closeTimer = null;
            if (!composerFocused && !isShrunk()) {
              document.body.classList.remove("keyboard-open");
              if (window.scrollY > 0) window.scrollTo(0, 0);
              // The bottom nav is back only now, and iOS may still have it placed for the keyboard.
              // Line it up now, and again in case the keyboard is still moving.
              if (isIosDevice()) {
                requestAnimationFrame(settleViewport);
                setTimeout(settleViewport, 400);
              }
            }
          }, 280);
        }
      }
    };

    document.addEventListener("focusin", (e) => {
      if (isCoachInput(e.target)) {
        composerFocused = true;
        syncViewport();
      }
    });
    document.addEventListener("focusout", (e) => {
      if (isCoachInput(e.target)) {
        composerFocused = false;
        syncViewport();
      }
    });

    if (vv) {
      vv.addEventListener("resize", syncViewport);
      vv.addEventListener("scroll", syncViewport);
    }
    syncViewport();
  }

  // Ends a half-finished swipe when something else changes the screen
  let cancelSwipe = () => {};

  // Screens follow the finger. The neighbouring screen sits beside the current one while
  // dragging, and letting go either completes the move or springs back.
  function initSwipeNavigation() {
    const main = document.getElementById("main-content");
    if (!main || !window.Fluid) return;
    const tabs = ["overview", "training", "activities", "races", "coaching"];
    const parents = { race: "races", activity: "activities" };
    const EDGE = 24; // Safari uses the screen edges for Back and Forward
    const SLOP = 10;
    const tracker = new window.Fluid.VelocityTracker(100);
    let touch = null; // the finger
    let pane = null; // the screens being moved

    // Anything that needs horizontal drags of its own
    const ownsGesture = (target) => {
      if (target.closest("input, textarea, select, svg, .chat-table-wrap")) return true;
      if (window.Fluid && target.closest(window.Fluid.BARS)) return true;
      for (let el = target; el && el !== main; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
      }
      return false;
    };

    const viewEl = (name) => document.getElementById(`view-${name}`);
    // side 1 is the screen to the right, -1 the screen to the left
    const neighbour = (side) => {
      const parent = parents[state.activeView];
      if (parent) return side < 0 ? parent : null;
      return tabs[tabs.indexOf(state.activeView) + side] || null;
    };

    const hideNeighbour = () => {
      if (!pane?.nextEl) return;
      pane.nextEl.classList.add("hidden");
      pane.nextEl.removeAttribute("style");
      pane.nextEl = null;
    };

    const showNeighbour = (side) => {
      hideNeighbour();
      pane.side = side;
      pane.next = neighbour(side);
      const el = pane.next && viewEl(pane.next);
      if (!el) return;
      // Line it up with where it will be scrolled to once it takes over
      const restored = state.activeView === "activity" && pane.next === "activities" ? state.activitiesScrollY || 0 : 0;
      el.classList.remove("hidden");
      Object.assign(el.style, {
        position: "absolute",
        left: `${pane.cur.offsetLeft}px`,
        top: `${pane.cur.offsetTop + window.scrollY - restored}px`,
        width: `${pane.cur.offsetWidth}px`,
      });
      pane.nextEl = el;
    };

    const draw = (x) => {
      pane.x = x;
      const shown = pane.nextEl ? x : window.Fluid.rubberband(x, pane.width);
      pane.cur.style.transform = `translate3d(${shown}px, 0, 0)`;
      if (pane.nextEl) pane.nextEl.style.transform = `translate3d(${shown + pane.side * pane.width}px, 0, 0)`;
    };

    const follow = (x) => {
      const side = x < 0 ? 1 : -1;
      if (side !== pane.side) showNeighbour(side);
      draw(Math.max(-pane.width, Math.min(pane.width, x)));
    };

    const clear = () => {
      if (!pane) return;
      pane.spring?.stop();
      hideNeighbour();
      pane.cur.style.transform = "";
      main.classList.remove("is-swiping");
      pane = null;
    };
    cancelSwipe = () => {
      touch = null;
      clear();
    };

    const begin = () => {
      const cur = viewEl(state.activeView);
      main.classList.add("is-swiping");
      pane = { cur, width: cur.offsetWidth, x: 0, side: 0, next: null, nextEl: null, spring: null };
      tracker.reset();
    };

    const settle = (velocity) => {
      const projected = pane.x + window.Fluid.project(velocity, 0.99);
      const commit = Boolean(pane.nextEl) && Math.sign(projected) === Math.sign(pane.x) && Math.abs(projected) > pane.width * 0.33;
      if (commit) haptic(8);
      pane.spring = window.Fluid.animateSpring({
        from: pane.x,
        to: commit ? -pane.side * pane.width : 0,
        velocity,
        damping: 1,
        response: 0.3,
        onUpdate: draw,
        onComplete: () => {
          const next = commit ? pane.next : null;
          clear();
          if (next) switchView(next, { animate: false });
        },
      });
    };

    main.addEventListener(
      "touchstart",
      (e) => {
        touch = null;
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        // A screen still settling can be caught and dragged back
        if (pane?.spring) {
          pane.spring.stop();
          pane.spring = null;
          tracker.reset();
          touch = { x: t.clientX, y: t.clientY, base: pane.x, dragging: true };
          return;
        }
        if (document.body.classList.contains("keyboard-open")) return;
        if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE || ownsGesture(e.target)) return;
        touch = { x: t.clientX, y: t.clientY, base: 0, dragging: false };
      },
      { passive: true }
    );

    main.addEventListener(
      "touchmove",
      (e) => {
        if (!touch) return;
        if (e.touches.length !== 1) {
          // A second finger means zooming, not swiping
          touch = null;
          if (pane) settle(0);
          return;
        }
        const t = e.touches[0];
        if (!touch.dragging) {
          const dx = t.clientX - touch.x;
          const dy = t.clientY - touch.y;
          if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
          if (Math.abs(dx) < Math.abs(dy) * 1.5 || String(window.getSelection())) {
            touch = null;
            return;
          }
          touch.dragging = true;
          touch.startX = touch.x;
          touch.x = t.clientX;
          if (!prefersReducedMotion()) begin();
        }
        if (e.cancelable) e.preventDefault();
        if (!pane) return;
        tracker.add(t.clientX, e.timeStamp);
        follow(touch.base + t.clientX - touch.x);
      },
      { passive: false }
    );

    const release = (e) => {
      const from = touch;
      touch = null;
      if (!from?.dragging) return;
      if (pane) {
        settle(e.type === "touchcancel" ? 0 : tracker.velocity(e.timeStamp));
        return;
      }
      // Reduced motion: change screens without moving them
      const dx = e.changedTouches[0].clientX - from.startX;
      const next = Math.abs(dx) > 60 && neighbour(dx < 0 ? 1 : -1);
      if (next && e.type === "touchend") switchView(next);
    };
    main.addEventListener("touchend", release, { passive: true });
    main.addEventListener("touchcancel", release, { passive: true });
  }

  // Installed iOS apps can stay shifted up after the keyboard closes, which leaves the bottom
  // nav floating. Scrolling a pixel and back makes WebKit line the viewport up again, even on
  // screens that are too short to scroll.
  function settleViewport() {
    if (document.activeElement?.matches?.("input, textarea, select")) return;
    const root = document.documentElement;
    const x = window.scrollX;
    const y = window.scrollY;
    root.style.minHeight = "calc(100% + 2px)";
    window.scrollTo(x, y + 1);
    window.scrollTo(x, y);
    root.style.minHeight = "";
    // A screen that fills the height, such as Coach, may not move. Laying the nav out again does.
    const nav = document.querySelector(".mobile-nav");
    if (nav) {
      nav.style.display = "none";
      void nav.offsetHeight;
      nav.style.display = "";
    }
  }

  function initViewportSettling() {
    if (!isIosDevice()) return;
    let timer = null;
    document.addEventListener("focusout", (e) => {
      if (!e.target.matches?.("input, textarea, select")) return;
      clearTimeout(timer);
      // Wait for the keyboard to finish closing
      timer = setTimeout(settleViewport, 350);
    });
  }

  function initPullToRefresh() {
    const indicator = document.getElementById("ptr-indicator");
    const label = document.getElementById("ptr-label");
    const spinner = indicator?.querySelector(".ptr-spinner");
    const appMain = document.getElementById("main-content");
    if (!indicator || !label) return;

    let startY = 0;
    let startX = 0;
    let active = false;
    let pullDist = 0;
    let readyHapticFired = false;
    let ptrSpring = null;
    let canvasSpring = null;

    const applyPullVisuals = (dist, { moveCanvas = true } = {}) => {
      const progress = Math.max(0, Math.min(1, dist / 54));
      const scale = 0.84 + 0.16 * progress;
      indicator.style.transform = `translate3d(-50%, ${dist.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      indicator.style.opacity = Math.min(1, progress * 1.25).toFixed(3);
      if (spinner && !indicator.classList.contains("syncing")) {
        spinner.style.transform = `rotate(${(progress * 180).toFixed(1)}deg)`;
      }
      if (moveCanvas && appMain && !prefersReducedMotion() && !document.querySelector(".modal-backdrop.is-open")) {
        appMain.style.transform = dist > 0.4 ? `translate3d(0, ${(dist * 0.35).toFixed(1)}px, 0)` : "";
      }
    };

    const clearPtrStyles = () => {
      indicator.classList.remove("visible", "ready", "syncing", "is-releasing");
      indicator.style.transform = "";
      indicator.style.opacity = "";
      if (spinner) spinner.style.transform = "";
      if (appMain && !document.querySelector(".modal-backdrop.is-open")) {
        appMain.style.transform = "";
      }
      label.textContent = "Pull to sync";
      pullDist = 0;
      readyHapticFired = false;
    };

    const resetPtr = () => {
      active = false;
      if (ptrSpring) {
        ptrSpring.stop();
        ptrSpring = null;
      }
      if (canvasSpring) {
        canvasSpring.stop();
        canvasSpring = null;
      }
      const fromDist = pullDist;
      indicator.classList.remove("ready", "syncing");
      if (fromDist <= 1 || !window.Fluid || prefersReducedMotion()) {
        clearPtrStyles();
        return;
      }
      ptrSpring = window.Fluid.animateSpring({
        from: fromDist,
        to: 0,
        damping: 1.0,
        response: 0.30,
        onUpdate: (val) => {
          pullDist = Math.max(0, val);
          applyPullVisuals(pullDist, { moveCanvas: true });
        },
        onComplete: () => {
          ptrSpring = null;
          clearPtrStyles();
        },
      });
    };
    ptrResetFn = resetPtr;

    document.addEventListener(
      "touchstart",
      (e) => {
        if (!isMobileViewport()) return;
        if (state.isSyncing || state.activeView === "coaching" || document.body.classList.contains("overlay-open")) return;
        if (window.scrollY > 2 || e.touches.length !== 1) return;
        if (e.target.closest(".ios-race-carousel, .block-phases-strip, .chat-table-wrap, .modal-card, .coach-drawer, svg[data-chart-key]")) return;
        if (ptrSpring) {
          ptrSpring.stop();
          ptrSpring = null;
        }
        if (canvasSpring) {
          canvasSpring.stop();
          canvasSpring = null;
        }
        startY = e.touches[0].clientY;
        startX = e.touches[0].clientX;
        active = true;
        pullDist = 0;
        readyHapticFired = false;
        indicator.classList.remove("is-releasing");
      },
      { passive: true }
    );

    document.addEventListener(
      "touchmove",
      (e) => {
        if (!active || e.touches.length !== 1) return;
        const dy = e.touches[0].clientY - startY;
        const dx = e.touches[0].clientX - startX;
        if (dy < 0 || Math.abs(dx) > dy * 0.9 || window.scrollY > 2) {
          if (pullDist === 0) active = false;
          return;
        }
        if (dy < 14) return;
        const overshoot = dy - 14;
        pullDist = window.Fluid ? window.Fluid.rubberband(overshoot, 155, 0.55) : 88 * (1 - Math.exp(-overshoot / 140));
        indicator.classList.add("visible");
        applyPullVisuals(pullDist, { moveCanvas: true });
        const isReady = pullDist >= 54;
        indicator.classList.toggle("ready", isReady);
        label.textContent = isReady ? "Release to sync" : "Pull to sync";
        if (isReady && !readyHapticFired) {
          readyHapticFired = true;
          haptic(12);
        }
      },
      { passive: true }
    );

    const endPull = () => {
      if (!active) return;
      active = false;
      if (pullDist >= 54) {
        indicator.classList.add("visible", "syncing");
        indicator.classList.remove("ready");
        if (spinner) spinner.style.transform = "";
        label.textContent = "Syncing Garmin…";
        const fromDist = pullDist;
        if (window.Fluid && !prefersReducedMotion()) {
          ptrSpring = window.Fluid.animateSpring({
            from: fromDist,
            to: 54,
            damping: 1.0,
            response: 0.28,
            onUpdate: (val) => {
              pullDist = val;
              indicator.style.transform = `translate3d(-50%, ${val.toFixed(1)}px, 0) scale(1)`;
              indicator.style.opacity = "1";
            },
            onComplete: () => {
              ptrSpring = null;
              pullDist = 54;
            },
          });
          if (appMain) {
            canvasSpring = window.Fluid.animateSpring({
              from: fromDist * 0.35,
              to: 0,
              damping: 1.0,
              response: 0.32,
              onUpdate: (val) => {
                if (!document.querySelector(".modal-backdrop.is-open")) {
                  appMain.style.transform = val > 0.3 ? `translate3d(0, ${val.toFixed(1)}px, 0)` : "";
                }
              },
              onComplete: () => {
                canvasSpring = null;
                if (!document.querySelector(".modal-backdrop.is-open")) appMain.style.transform = "";
              },
            });
          }
        } else {
          pullDist = 54;
          indicator.style.transform = "translate3d(-50%, 54px, 0) scale(1)";
          indicator.style.opacity = "1";
          if (appMain && !document.querySelector(".modal-backdrop.is-open")) appMain.style.transform = "";
        }
        triggerGarminSync();
      } else {
        resetPtr();
      }
    };

    document.addEventListener("touchend", endPull, { passive: true });
    document.addEventListener("touchcancel", endPull, { passive: true });
  }

  async function refreshPushSettingsUi() {
    const installGroup = document.getElementById("settings-install-group");
    if (installGroup) {
      installGroup.classList.toggle("hidden", !(isMobileViewport() && !isStandalonePwa()));
    }

    const subEl = document.getElementById("settings-push-sub");
    const toggleBtn = document.getElementById("btn-push-toggle");
    const testBtn = document.getElementById("btn-push-test");
    const prefsPanel = document.getElementById("push-prefs-panel");
    if (!subEl || !toggleBtn || !testBtn || !prefsPanel) return;

    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    const needsIosInstall = isIosDevice() && !isStandalonePwa();
    if (!supported || needsIosInstall) {
      toggleBtn.disabled = true;
      testBtn.classList.add("hidden");
      prefsPanel.classList.add("hidden");
      subEl.textContent = needsIosInstall
        ? "Add to Home Screen first (Share → Add to Home Screen) to enable iOS notifications."
        : "Not supported in this browser (requires HTTPS or iOS Home Screen app).";
      return;
    }

    toggleBtn.disabled = false;
    try {
      const reg = swRegistration || (await navigator.serviceWorker.ready);
      const sub = await reg.pushManager.getSubscription();
      const cfgRes = await fetch("/api/push/config").then((r) => r.json()).catch(() => ({}));
      const prefs = cfgRes.prefs || { morningEnabled: true, morningHour: 7, morningMinute: 30, syncAlerts: true };

      const morningCb = document.getElementById("push-morning-enabled");
      const timeInput = document.getElementById("push-morning-time");
      const syncCb = document.getElementById("push-sync-alerts");
      if (morningCb) morningCb.checked = Boolean(prefs.morningEnabled);
      if (timeInput) {
        const hh = String(prefs.morningHour ?? 7).padStart(2, "0");
        const mm = String(prefs.morningMinute ?? 30).padStart(2, "0");
        timeInput.value = `${hh}:${mm}`;
      }
      if (syncCb) syncCb.checked = Boolean(prefs.syncAlerts);

      if (sub) {
        subEl.textContent = "Enabled on this device · Morning briefing & sync alerts";
        toggleBtn.textContent = "Disable";
        toggleBtn.className = "btn btn-secondary btn-sm";
        testBtn.classList.remove("hidden");
        prefsPanel.classList.remove("hidden");
      } else {
        subEl.textContent =
          Notification.permission === "denied"
            ? "Blocked in browser/iOS settings. Allow notifications to enable."
            : "Get daily morning briefings and new Garmin activity alerts.";
        toggleBtn.textContent = "Enable";
        toggleBtn.className = "btn btn-secondary btn-sm";
        testBtn.classList.add("hidden");
        prefsPanel.classList.add("hidden");
      }
    } catch {
      subEl.textContent = "Could not check notification status right now.";
    }
  }

  function readPushPrefsFromDom() {
    const morningEnabled = Boolean(document.getElementById("push-morning-enabled")?.checked);
    const syncAlerts = Boolean(document.getElementById("push-sync-alerts")?.checked);
    const timeVal = document.getElementById("push-morning-time")?.value || "07:30";
    const [hh, mm] = timeVal.split(":").map(Number);
    return {
      morningEnabled,
      morningHour: Number.isFinite(hh) ? hh : 7,
      morningMinute: Number.isFinite(mm) ? mm : 30,
      syncAlerts,
    };
  }

  async function savePushPrefs() {
    try {
      const prefs = readPushPrefsFromDom();
      const res = await fetch("/api/push/prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefs),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "Could not save preferences.");
      showBanner("Updated notification preferences.", "success");
    } catch (err) {
      showBanner(`Notification update failed: ${err.message}`, "error");
    }
  }

  async function handlePushToggle() {
    const toggleBtn = document.getElementById("btn-push-toggle");
    if (!toggleBtn) return;
    toggleBtn.disabled = true;
    try {
      const reg = swRegistration || (await navigator.serviceWorker.ready);
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        const endpoint = existing.endpoint;
        await existing.unsubscribe();
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint }),
        });
        showBanner("Notifications disabled on this device.", "info");
      } else {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") {
          showBanner("Notification permission was not granted.", "warn");
          return;
        }
        const cfgRes = await fetch("/api/push/config");
        const cfg = await cfgRes.json();
        if (!cfg.ok || !cfg.publicKey) throw new Error("Server push config unavailable.");
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
        });
        const saveRes = await fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subscription: sub.toJSON(), prefs: readPushPrefsFromDom() }),
        });
        const saveData = await saveRes.json().catch(() => ({}));
        if (!saveRes.ok || !saveData.ok) throw new Error(saveData.error || "Could not save subscription.");
        haptic(14);
        showBanner("Push notifications enabled! Tap Test to verify.", "success");
      }
    } catch (err) {
      showBanner(`Notifications error: ${err.message}`, "error");
    } finally {
      toggleBtn.disabled = false;
      refreshPushSettingsUi();
    }
  }

  async function handlePushTest() {
    const testBtn = document.getElementById("btn-push-test");
    if (!testBtn) return;
    testBtn.disabled = true;
    testBtn.textContent = "Sending…";
    try {
      const reg = swRegistration || (await navigator.serviceWorker.ready);
      const sub = await reg.pushManager.getSubscription();
      const res = await fetch("/api/push/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: sub?.endpoint || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "Test push failed.");
      haptic(12);
      showBanner("Sent test notification to your device.", "success");
    } catch (err) {
      showBanner(`Test notification failed: ${err.message}`, "error");
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = "Test";
    }
  }

  async function bootstrapApp() {
    try {
      await loadInitialSnapshot();
      if (state.snapshot?.asOfDate) {
        const [y, m] = String(state.snapshot.asOfDate).split("-").map(Number);
        if (y && m) {
          state.calYear = y;
          state.calMonth = m - 1;
        }
      }
      await Promise.all([loadServerChats(), loadHistory(), loadLoadHistory(), loadActivityInsights()]);
      lastRefreshAt = Date.now();
      renderAll();
      applyRouteFromHash({ replaceHash: true });
    } catch {
      showBanner("Could not load training data. Check your connection and retry.", "error", { persist: true });
      showTodayError("Could not load your training data right now.");
    }
  }

  async function init() {
    initTheme();
    const splashEl = document.getElementById("launch-splash");
    let splashDone = false;
    const dismissSplash = () => {
      if (splashDone || !splashEl || splashEl.classList.contains("hidden")) return;
      splashDone = true;
      splashEl.classList.add("fade-out");
      setTimeout(() => splashEl.classList.add("hidden"), 240);
    };
    if (splashEl && isStandalonePwa()) {
      splashEl.classList.remove("hidden");
      setTimeout(dismissSplash, 1200);
    }

    initVisualViewport();
    initPullToRefresh();
    initSwipeNavigation();
    initViewportSettling();
    initServiceWorker();
    updateOnlineStatus();
    bindEvents();
    try {
      await bootstrapApp();
    } finally {
      dismissSplash();
    }
    await loadHealth();
    renderChatMounts();
  }

  init();
})();
