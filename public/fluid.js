// Spring physics, momentum projection, rubber-banding, and sliding control thumbs.
(() => {
  const prefersReducedMotion = () =>
    Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // Projected resting offset under exponential deceleration (px/s).
  function project(velocityPxPerSec, decelerationRate = 0.995) {
    return ((velocityPxPerSec / 1000) * decelerationRate) / (1 - decelerationRate);
  }

  // Progressive boundary resistance.
  function rubberband(overshoot, dimension = 320, constant = 0.55) {
    const abs = Math.abs(overshoot);
    if (abs === 0 || dimension <= 0) return 0;
    const resisted = (abs * dimension * constant) / (dimension + constant * abs);
    return overshoot < 0 ? -resisted : resisted;
  }

  // Rolling pointer velocity window (px/s).
  class VelocityTracker {
    constructor(windowMs = 100) {
      this.windowMs = windowMs;
      this.samples = [];
    }

    reset() {
      this.samples.length = 0;
    }

    add(value, timeMs = performance.now()) {
      this.samples.push({ v: value, t: timeMs });
      const cutoff = timeMs - this.windowMs;
      while (this.samples.length > 2 && this.samples[0].t < cutoff) {
        this.samples.shift();
      }
      if (this.samples.length > 8) {
        this.samples.shift();
      }
    }

    velocity(nowMs = performance.now()) {
      if (this.samples.length < 2) return 0;
      const last = this.samples[this.samples.length - 1];
      // If pointer stopped moving for > 80ms before lifting, release velocity is 0
      if (nowMs - last.t > 80) return 0;
      const first = this.samples[0];
      const dtSec = (last.t - first.t) / 1000;
      if (dtSec <= 0.001) return 0;
      const raw = (last.v - first.v) / dtSec;
      return Math.max(-4500, Math.min(4500, raw));
    }
  }

  // Analytical damped harmonic oscillator evaluated at tSec.
  function evaluateSpring(x0, v0, damping, response, tSec) {
    const omega = (2 * Math.PI) / Math.max(0.05, response);
    const zeta = Math.max(0.2, damping);
    const decay = Math.exp(-zeta * omega * tSec);

    if (Math.abs(zeta - 1) < 0.001) {
      // Critically damped
      const c2 = v0 + omega * x0;
      const x = (x0 + c2 * tSec) * decay;
      const v = (v0 - omega * c2 * tSec) * decay;
      return { x, v };
    }

    if (zeta < 1) {
      // Under-damped
      const wd = omega * Math.sqrt(1 - zeta * zeta);
      const a = x0;
      const b = (v0 + zeta * omega * x0) / wd;
      const cos = Math.cos(wd * tSec);
      const sin = Math.sin(wd * tSec);
      const x = decay * (a * cos + b * sin);
      const v = decay * ((-zeta * omega * a + wd * b) * cos + (-zeta * omega * b - wd * a) * sin);
      return { x, v };
    }

    // Over-damped
    const sq = Math.sqrt(zeta * zeta - 1);
    const r1 = -omega * (zeta - sq);
    const r2 = -omega * (zeta + sq);
    const c1 = (v0 - r2 * x0) / (r1 - r2);
    const c2 = x0 - c1;
    const e1 = Math.exp(r1 * tSec);
    const e2 = Math.exp(r2 * tSec);
    return {
      x: c1 * e1 + c2 * e2,
      v: c1 * r1 * e1 + c2 * r2 * e2,
    };
  }

  // Interruptible rAF spring runner returning { stop, current, currentVelocity }.
  function animateSpring({
    from,
    to,
    velocity = 0,
    damping = 1.0,
    response = 0.34,
    precision = 0.35,
    velPrecision = 8,
    onUpdate,
    onComplete,
  }) {
    if (prefersReducedMotion() || (Math.abs(to - from) < precision && Math.abs(velocity) < velPrecision)) {
      if (onUpdate) onUpdate(to, 0);
      if (onComplete) onComplete();
      return {
        stop() {},
        current: () => to,
        currentVelocity: () => 0,
      };
    }

    const x0 = from - to;
    const v0 = velocity;
    const startMs = performance.now();
    let rafId = null;
    let stopped = false;
    let curVal = from;
    let curVel = v0;

    const tick = (nowMs) => {
      if (stopped) return;
      const tSec = Math.max(0, (nowMs - startMs) / 1000);
      const { x, v } = evaluateSpring(x0, v0, damping, response, tSec);
      curVal = to + x;
      curVel = v;

      const settled = (Math.abs(x) < precision && Math.abs(v) < velPrecision) || tSec > 2.5;
      if (settled) {
        curVal = to;
        curVel = 0;
        if (onUpdate) onUpdate(to, 0);
        rafId = null;
        if (onComplete) onComplete();
        return;
      }

      if (onUpdate) onUpdate(curVal, curVel);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return {
      stop() {
        stopped = true;
        if (rafId != null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      },
      current: () => curVal,
      currentVelocity: () => curVel,
    };
  }

  // Reads current translateX/translateY from computed transform.
  function getCurrentTranslate(el) {
    if (!el) return { x: 0, y: 0 };
    const style = window.getComputedStyle(el).transform;
    if (!style || style === "none") return { x: 0, y: 0 };
    try {
      const m = new DOMMatrix(style);
      return { x: m.m41 || 0, y: m.m42 || 0 };
    } catch {
      return { x: 0, y: 0 };
    }
  }

  // Sliding thumb state for segmented controls and navigation bars
  const thumbState = new WeakMap();
  const segKeyMap = new Map();
  const BARS = ".seg, .filter-tabs, .mobile-nav, .range-chips, .sv-jumpbar";
  const ACTIVE = ".seg-btn.active, .filter-tab.active, .mobile-nav-btn.active, .range-chip.active, :scope > button[aria-current]";

  function getSegKey(container) {
    if (container.dataset.segKey) return container.dataset.segKey;
    const label = container.getAttribute("aria-label");
    if (!label) return null;
    const hostId = container.closest("[id]")?.id || "";
    return `${hostId}:${label}`;
  }

  function syncSegmentedControl(container, { animate = true } = {}) {
    if (!container) return;
    const active = container.querySelector(ACTIVE);
    if (!active) return;

    const targetX = active.offsetLeft;
    const targetW = active.offsetWidth;
    if (!targetW) return;

    const segKey = getSegKey(container);
    const prev = (segKey && segKeyMap.get(segKey)) || thumbState.get(container);
    const fromX = prev ? (prev.springX ? prev.springX.current() : prev.x) : targetX;
    const fromW = prev ? (prev.springW ? prev.springW.current() : prev.w) : targetW;
    const velX = prev?.springX ? prev.springX.currentVelocity() : 0;
    const velW = prev?.springW ? prev.springW.currentVelocity() : 0;
    if (prev?.springX) prev.springX.stop();
    if (prev?.springW) prev.springW.stop();

    let thumb = container.querySelector(":scope > .seg-thumb");
    if (!thumb) {
      thumb = document.createElement("span");
      thumb.className = "seg-thumb";
      thumb.setAttribute("aria-hidden", "true");
      container.insertBefore(thumb, container.firstChild);
    }
    container.classList.add("has-seg-thumb");
    thumb.style.top = `${active.offsetTop}px`;
    thumb.style.height = `${active.offsetHeight}px`;

    const moved = Math.abs(fromX - targetX) > 0.5 || Math.abs(fromW - targetW) > 0.5;
    const shouldAnimate = animate && !prefersReducedMotion() && Boolean(prev && fromW > 0 && moved);
    if (!shouldAnimate) {
      thumb.style.width = `${targetW}px`;
      thumb.style.transform = `translate3d(${targetX}px, 0, 0)`;
      const settled = { x: targetX, w: targetW, springX: null, springW: null };
      thumbState.set(container, settled);
      if (segKey) segKeyMap.set(segKey, settled);
      return;
    }

    const state = {
      x: fromX,
      w: fromW,
      springX: null,
      springW: null,
    };
    const render = () => {
      thumb.style.width = `${state.w.toFixed(1)}px`;
      thumb.style.transform = `translate3d(${state.x.toFixed(1)}px, 0, 0)`;
    };
    // Paint initial frame at prior coordinates before starting spring
    render();

    state.springX = animateSpring({
      from: fromX,
      to: targetX,
      velocity: velX,
      damping: 1.0,
      response: 0.28,
      onUpdate: (val) => {
        state.x = val;
        render();
      },
      onComplete: () => {
        state.springX = null;
      },
    });
    state.springW = animateSpring({
      from: fromW,
      to: targetW,
      velocity: velW,
      damping: 1.0,
      response: 0.28,
      onUpdate: (val) => {
        state.w = val;
        render();
      },
      onComplete: () => {
        state.springW = null;
      },
    });
    thumbState.set(container, state);
    if (segKey) segKeyMap.set(segKey, state);
  }

  function syncAllSegmentedControls({ animate = false } = {}) {
    document.querySelectorAll(BARS).forEach((el) => {
      if (el.getClientRects().length) {
        syncSegmentedControl(el, { animate });
      }
    });
  }

  // Drag along a bar: the thumb follows the finger and resists past either end.
  function bindDragSelect() {
    let drag = null;
    let swallow = false;

    const items = (bar) => [...bar.querySelectorAll(":scope > button")];

    document.addEventListener("pointerdown", (e) => {
      const bar = e.target.closest?.(BARS);
      const thumb = bar?.querySelector(":scope > .seg-thumb");
      // A bar that scrolls keeps its horizontal drags
      if (!thumb || e.button !== 0 || bar.scrollWidth > bar.clientWidth + 1) return;
      drag = { bar, thumb, id: e.pointerId, startX: e.clientX, startY: e.clientY, on: false, x: 0, tracker: new VelocityTracker(100) };
    });

    document.addEventListener(
      "pointermove",
      (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (!drag.on) {
          if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) drag = null;
          if (!drag || Math.abs(dx) < 8) return;
          drag.on = true;
          const state = thumbState.get(drag.bar);
          state?.springX?.stop();
          state?.springW?.stop();
        }
        const all = items(drag.bar);
        const min = all[0].offsetLeft;
        const max = all[all.length - 1].offsetLeft;
        const width = drag.thumb.offsetWidth;
        let x = e.clientX - drag.bar.getBoundingClientRect().left - width / 2;
        if (x < min) x = min + rubberband(x - min, drag.bar.clientWidth, 0.35);
        else if (x > max) x = max + rubberband(x - max, drag.bar.clientWidth, 0.35);
        drag.x = x;
        drag.tracker.add(x);
        drag.thumb.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`;
      },
      { passive: true }
    );

    function release(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const { bar, thumb, on, x, tracker } = drag;
      drag = null;
      if (!on) return;
      const velocity = tracker.velocity();
      const width = thumb.offsetWidth;
      // Less carry than a scroll: a quick drag should not jump past the tab under the finger
      const landing = x + width / 2 + project(velocity, 0.97);
      const centre = (el) => el.offsetLeft + el.offsetWidth / 2;
      const target = items(bar).reduce((best, el) => (Math.abs(centre(el) - landing) < Math.abs(centre(best) - landing) ? el : best));
      // The spring back into place starts where the finger left off, at its speed
      const from = { x, w: width, springX: { current: () => x, currentVelocity: () => velocity, stop() {} }, springW: null };
      thumbState.set(bar, from);
      const key = getSegKey(bar);
      if (key) segKeyMap.set(key, from);
      swallow = true;
      setTimeout(() => (swallow = false), 60);
      if (e.type === "pointerup" && !target.matches(ACTIVE.replace(":scope > ", ""))) target.click();
      else syncSegmentedControl(bar);
    }
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", release);
    document.addEventListener(
      "click",
      (e) => {
        if (!swallow || !e.isTrusted) return;
        swallow = false;
        e.preventDefault();
        e.stopPropagation();
      },
      true
    );
  }

  const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

  // Fade and rise, using `translate` so an element's own skew is left alone.
  function reveal(el, { delay = 0, distance = 10, duration = 240 } = {}) {
    if (!el?.animate) return null;
    const still = prefersReducedMotion();
    return el.animate(
      [{ opacity: 0, translate: still ? "0 0" : `0 ${distance}px` }, { opacity: 1, translate: "0 0" }],
      { duration, delay: still ? 0 : delay, easing: EASE_OUT, fill: "backwards" }
    );
  }

  function stagger(elements, { step = 35, max = 8 } = {}) {
    [...elements]
      .filter((el) => el.getClientRects().length)
      .slice(0, max)
      .forEach((el, i) => reveal(el, { delay: i * step }));
  }

  // <details> panels fade and slide as they open, and fade before they close.
  function bindAccordions(selector) {
    document.addEventListener("click", (e) => {
      const summary = e.target.closest?.("summary");
      const details = summary?.parentElement;
      if (!details?.matches(selector)) return;
      e.preventDefault();
      const body = [...details.children].filter((el) => el !== summary);
      if (!details.open || details.dataset.closing) {
        delete details.dataset.closing;
        body.forEach((el) => el.getAnimations?.().forEach((a) => a.cancel()));
        details.open = true;
        body.forEach((el) => reveal(el, { distance: -8, duration: 220 }));
        return;
      }
      details.dataset.closing = "true";
      body.forEach((el) => el.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: "forwards" }));
      // Timed rather than tied to the animation, which pauses on a hidden page
      setTimeout(() => {
        if (!details.dataset.closing) return;
        delete details.dataset.closing;
        details.open = false;
        body.forEach((el) => el.getAnimations?.().forEach((a) => a.cancel()));
      }, prefersReducedMotion() ? 0 : 120);
    });
  }

  bindDragSelect();
  bindAccordions(".sv-more, .coach-more, .activity-insight-more");

  window.Fluid = {
    BARS,
    reveal,
    stagger,
    project,
    rubberband,
    VelocityTracker,
    evaluateSpring,
    animateSpring,
    getCurrentTranslate,
    syncSegmentedControl,
    syncAllSegmentedControls,
  };
})();
