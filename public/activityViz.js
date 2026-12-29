/* Route map, pace / heart rate / elevation charts and distance splits for one activity,
   drawn from the parsed .fit file. The map is the route's own shape: no map tiles are
   loaded, so no location leaves this server. */
(function () {
  "use strict";

  const W = 420;
  const H = 76;
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const clock = (sec) => {
    const s = Math.round(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  };

  // Runs read as minutes per km, everything else as km/h
  const speedText = (mps, isRun) => {
    if (mps == null || mps <= 0.3) return "—";
    return isRun ? `${clock(1000 / mps)} /km` : `${(mps * 3.6).toFixed(1)} km/h`;
  };

  // A short moving average, so GPS jitter does not read as surging
  function smooth(values, span = 3) {
    return values.map((v, i) => {
      if (v == null) return null;
      const near = values.slice(Math.max(0, i - span), i + span + 1).filter((n) => n != null);
      return near.reduce((a, b) => a + b, 0) / near.length;
    });
  }

  const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

  function mapHtml(data, speeds) {
    const pts = data.series.map((p, i) => ({ ...p, i })).filter((p) => p.x != null);
    if (!data.route || pts.length < 2) return "";
    const pad = 150;
    const sorted = speeds.filter((v) => v != null && v > 0.3).sort((a, b) => a - b);
    const cuts = sorted.length ? [quantile(sorted, 0.25), quantile(sorted, 0.5), quantile(sorted, 0.75)] : [];
    const band = (v) => (v == null || !cuts.length ? 2 : 1 + cuts.filter((c) => v > c).length);
    // Join neighbouring points of the same band into one line
    const lines = [];
    for (let k = 1; k < pts.length; k++) {
      const b = band(speeds[pts[k].i]);
      const last = lines[lines.length - 1];
      if (last && last.band === b) last.pts.push(pts[k]);
      else lines.push({ band: b, pts: [pts[k - 1], pts[k]] });
    }
    const path = (list) => list.map((p) => `${p.x},${p.y}`).join(" ");
    const start = pts[0];
    const end = pts[pts.length - 1];
    const box = `${-pad} ${-pad} ${data.route.width + pad * 2} ${data.route.height + pad * 2}`;
    // Widening strokes of the route, alternately filled and cleared, read as contour lines
    const rings = [250, 190, 130, 70]
      .map((w) => `<polyline class="av-ring" style="stroke-width:${w}" points="${path(pts)}"></polyline><polyline class="av-gap" style="stroke-width:${w - 7}" points="${path(pts)}"></polyline>`)
      .join("");
    return `
      <figure class="av-map">
        <svg viewBox="${box}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Route of this activity, stronger colour where faster">
          <g aria-hidden="true">${rings}</g>
          <polyline class="av-route-case" points="${path(pts)}"></polyline>
          <g class="av-route">${lines.map((l) => `<polyline class="b${l.band}" points="${path(l.pts)}"></polyline>`).join("")}</g>
          <circle class="av-start" cx="${start.x}" cy="${start.y}" r="5"></circle>
          <circle class="av-end" cx="${end.x}" cy="${end.y}" r="5"></circle>
          <circle class="av-you" r="7" hidden></circle>
        </svg>
      </figure>`;
  }

  const span = (sec) => (sec < 60 ? `${sec} s` : sec < 3600 ? `${sec / 60} min` : `${sec / 3600} h`);

  // Rides get best efforts in place of distance splits: watts with a meter, speed without
  function rideHtml(ride, act) {
    const efforts = ride?.efforts || [];
    if (!efforts.length) return "";
    const power = efforts[0].watts != null;
    const value = (e) => (power ? e.watts : e.speedMps);
    const top = Math.max(...efforts.map(value)) || 1;
    // Garmin's own figures where it sends them, so this page never shows two different ones
    const normalised = act?.normPowerW ?? ride.normalisedW;
    const average = act?.avgPowerW ?? ride.avgW;
    const variability = normalised && average ? (normalised / average).toFixed(2) : null;
    const tiles = power
      ? [
          ["Normalised", normalised, "W"],
          ["Average", average, "W"],
          ["Max", ride.maxW, "W"],
          ["Work", ride.workKj, "kJ"],
          ["Variability", variability, ""],
          ["Cadence", ride.cadence, "rpm"],
          ["Coasting", ride.coastingPct, "%"],
        ].filter((t) => t[1] != null)
      : ride.cadence != null
        ? [["Cadence", ride.cadence, "rpm"]]
        : [];
    return `
      ${tiles.length ? `<dl class="av-tiles tabular">${tiles.map(([label, v, unit]) => `<div><dt>${label}</dt><dd>${v}<small>${unit}</small></dd></div>`).join("")}</dl>` : ""}
      <table class="av-splits tabular">
        <caption>${power ? "Best power" : "Best speed"}</caption>
        <thead><tr><th scope="col">Time</th><th scope="col">${power ? "Watts" : "km/h"}</th><th scope="col" class="av-bar-col"><span class="sr-only">Compared</span></th></tr></thead>
        <tbody>
          ${efforts
            .map(
              (e) =>
                `<tr><th scope="row">${span(e.sec)}</th><td>${power ? e.watts : (e.speedMps * 3.6).toFixed(1)}</td><td class="av-bar-col"><i style="width:${Math.max(4, Math.round((value(e) / top) * 100))}%"></i></td></tr>`
            )
            .join("")}
        </tbody>
      </table>`;
  }

  function rideStory(ride) {
    const efforts = ride?.efforts || [];
    const long = efforts.find((e) => e.sec === 1200) || efforts.find((e) => e.sec === 300);
    if (!long) return "";
    return long.watts != null
      ? `Best ${span(long.sec)}: ${long.watts} W.`
      : `Best ${span(long.sec)}: ${(long.speedMps * 3.6).toFixed(1)} km/h.`;
  }

  // One line about how the session went, worked out from the full splits only
  function story(data) {
    const full = (data.splits || []).filter((r) => r.distanceM >= (data.splitUnitM || 1000) - 5);
    if (full.length < 3) return "";
    const mean = (list) => list.reduce((a, r) => a + r.speedMps, 0) / list.length;
    const half = Math.floor(full.length / 2);
    const change = mean(full.slice(-half)) / mean(full.slice(0, half)) - 1;
    const speeds = full.map((r) => r.speedMps);
    const spread = (Math.max(...speeds) - Math.min(...speeds)) / mean(full);
    if (change > 0.02) return "Negative split: you finished faster than you started.";
    if (spread < 0.05) return "Metronome pacing from start to finish.";
    if (change < -0.05) return "Quick out, steadier home.";
    const best = full.indexOf(full.reduce((a, r) => (r.speedMps > a.speedMps ? r : a)));
    const unitKm = (data.splitUnitM || 1000) / 1000;
    return `Fastest at ${unitKm === 1 ? `km ${best + 1}` : `${best * unitKm}–${(best + 1) * unitKm} km`}.`;
  }

  // One measure per chart, each on its own scale, all sharing the same horizontal axis
  function chartHtml({ key, title, values, xs, format, area, clip }) {
    const known = values.filter((v) => v != null);
    if (known.length < 4) return "";
    const sorted = [...known].sort((a, b) => a - b);
    let lo = clip ? quantile(sorted, 0.03) : sorted[0];
    let hi = clip ? quantile(sorted, 0.97) : sorted[sorted.length - 1];
    if (hi - lo < 1e-6) hi = lo + 1;
    // A flat course should look flat
    if (key === "alt" && hi - lo < 20) {
      const mid = (hi + lo) / 2;
      lo = mid - 10;
      hi = mid + 10;
    }
    const y = (v) => H - 4 - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - 10);
    const pts = values.map((v, i) => (v == null ? null : `${(xs[i] * W).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean);
    const first = pts[0].split(",")[0];
    const last = pts[pts.length - 1].split(",")[0];
    return `
      <div class="av-chart av-${key}">
        <div class="av-chart-head"><span>${title}</span><span class="av-range">${format(sorted[0], sorted[sorted.length - 1])}</span></div>
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
          ${area ? `<polygon points="${first},${H} ${pts.join(" ")} ${last},${H}"></polygon>` : ""}
          <polyline points="${pts.join(" ")}"></polyline>
          <line class="av-hair" y1="0" y2="${H}" hidden></line>
        </svg>
      </div>`;
  }

  function splitsHtml(data, isRun) {
    const rows = data.splits || [];
    if (!rows.length) return "";
    const unitKm = (data.splitUnitM || 1000) / 1000;
    const fastest = Math.max(...rows.map((r) => r.speedMps));
    const climbs = rows.some((r) => r.elevChangeM != null);
    const hearts = rows.some((r) => r.avgHrBpm != null);
    return `
      <table class="av-splits tabular">
        <caption>${unitKm === 1 ? "Kilometre splits" : `${unitKm} km splits`}</caption>
        <thead><tr><th scope="col">km</th><th scope="col">${isRun ? "Pace" : "km/h"}</th><th scope="col" class="av-bar-col"><span class="sr-only">Speed compared</span></th>${climbs ? '<th scope="col">Elev</th>' : ""}${hearts ? '<th scope="col">HR</th>' : ""}</tr></thead>
        <tbody>
          ${rows
            .map((r, i) => {
              const partial = r.distanceM < data.splitUnitM - 5;
              const label = partial ? ((i * data.splitUnitM + r.distanceM) / 1000).toFixed(2) : String(r.index * unitKm);
              const value = isRun ? clock(1000 / r.speedMps) : (r.speedMps * 3.6).toFixed(1);
              const elev = r.elevChangeM == null ? "—" : `${r.elevChangeM > 0 ? "+" : ""}${r.elevChangeM} m`;
              return `<tr><th scope="row">${label}</th><td>${value}</td><td class="av-bar-col"><i class="${r.speedMps === fastest ? "is-best" : ""}" style="width:${Math.max(8, Math.round((r.speedMps / fastest) * 100))}%"></i></td>${climbs ? `<td>${elev}</td>` : ""}${hearts ? `<td>${r.avgHrBpm ?? "—"}</td>` : ""}</tr>`;
            })
            .join("")}
        </tbody>
      </table>`;
  }

  // Each part goes where the page wants it: route art, charts, splits and the one-line story
  function render(data, act, hosts) {
    if (!hosts?.splits) return;
    const series = Array.isArray(data?.series) ? data.series : [];
    const isRun = data?.sport === "running" || act?.sport === "running";
    const speeds = smooth(series.map((p) => p.spd));
    const useDistance = series.length > 1 && series.every((p) => p.d != null) && series[series.length - 1].d > 0;
    const end = series.length ? (useDistance ? series[series.length - 1].d : series[series.length - 1].t) || 1 : 1;
    const xs = series.map((p) => Math.min(1, (useDistance ? p.d : p.t) / end));
    const moving = speeds.map((v) => (v != null && v > 0.3 ? v : null));

    const paceChart = chartHtml({
      key: "speed",
      title: isRun ? "Pace" : "Speed",
      values: moving,
      xs,
      clip: true,
      format: () => (isRun ? "Faster is higher" : "km/h"),
    });
    const heartChart = chartHtml({
      key: "hr",
      title: "Heart rate",
      values: series.map((p) => p.hr),
      xs,
      format: (lo, hi) => `${lo}–${hi} bpm`,
    });
    const powerChart = data?.ride && series.some((p) => p.pwr > 0)
      ? chartHtml({
          key: "power",
          title: "Power",
          values: smooth(series.map((p) => p.pwr ?? null), 1),
          xs,
          format: () => `max ${data.ride.maxW} W`,
        })
      : "";
    // Zero means stopped or coasting, so it leaves a gap rather than a dive
    const cadenceChart = chartHtml({
      key: "cad",
      title: "Cadence",
      values: smooth(series.map((p) => (p.cad > 0 ? p.cad : null)), 1),
      xs,
      clip: true,
      format: (lo, hi) => `${lo}–${hi} ${isRun ? "spm" : "rpm"}`,
    });
    const climbChart = chartHtml({
      key: "alt",
      title: "Elevation",
      values: series.map((p) => p.alt ?? null),
      xs,
      area: true,
      format: (lo, hi) => `${Math.round(lo)}–${Math.round(hi)} m`,
    });
    // Riders look at power and cadence first
    const charts =
      data?.sport === "cycling"
        ? [powerChart, cadenceChart, paceChart, heartChart, climbChart]
        : [paceChart, heartChart, cadenceChart, climbChart];
    const chartsHtml = charts.join("");

    const map = mapHtml(data, speeds);
    if (hosts.map) hosts.map.innerHTML = map;
    const ride = data?.sport === "cycling" || act?.sport === "cycling";
    hosts.splits.innerHTML = ride ? rideHtml(data?.ride, act) : splitsHtml(data || {}, isRun);
    if (hosts.story) hosts.story.textContent = ride ? rideStory(data?.ride) : story(data || {});
    if (hosts.charts) {
      hosts.charts.innerHTML = chartsHtml
        ? `<div class="av-charts" tabindex="0" role="slider" aria-label="Point in the activity" aria-valuemin="0" aria-valuemax="${series.length - 1}" aria-valuenow="0"><p class="av-readout" aria-live="polite">Touch or drag a chart to inspect any point</p>${chartsHtml}<div class="av-axis"><span>Start</span><span>${useDistance ? `${(end / 1000).toFixed(2)} km` : clock(end)}</span></div></div>`
        : "";
      bindScrub(hosts.charts, hosts.map?.querySelector(".av-you"), series, xs, speeds, isRun);
    }
    if (hosts.map) drawIn(hosts.map);
  }

  // One finger position drives every chart and the dot on the map
  function bindScrub(host, you, series, xs, speeds, isRun) {
    const box = host.querySelector(".av-charts");
    if (!box) return;
    const readout = box.querySelector(".av-readout");
    const hairs = [...box.querySelectorAll(".av-hair")];
    let index = 0;

    const show = (i) => {
      index = Math.max(0, Math.min(series.length - 1, i));
      const p = series[index];
      hairs.forEach((h) => {
        h.removeAttribute("hidden");
        h.setAttribute("x1", (xs[index] * W).toFixed(1));
        h.setAttribute("x2", (xs[index] * W).toFixed(1));
      });
      if (you && p.x != null) {
        you.removeAttribute("hidden");
        you.setAttribute("cx", p.x);
        you.setAttribute("cy", p.y);
      }
      const parts = [
        p.d != null ? `${(p.d / 1000).toFixed(2)} km` : clock(p.t),
        speedText(speeds[index], isRun),
        p.hr != null ? `${p.hr} bpm` : null,
        p.pwr != null && !isRun ? `${p.pwr} W` : null,
        p.cad > 0 ? `${p.cad} ${isRun ? "spm" : "rpm"}` : null,
        p.alt != null ? `${Math.round(p.alt)} m` : null,
      ].filter(Boolean);
      readout.textContent = parts.join(" · ");
      box.setAttribute("aria-valuenow", String(index));
      box.setAttribute("aria-valuetext", parts.join(", "));
    };

    const nearest = (clientX) => {
      const r = box.querySelector("svg").getBoundingClientRect();
      const at = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      let best = 0;
      for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - at) < Math.abs(xs[best] - at)) best = i;
      return best;
    };

    box.addEventListener("pointerdown", (e) => {
      try {
        box.setPointerCapture(e.pointerId);
      } catch {
        // The pointer has already lifted; the reading still updates
      }
      show(nearest(e.clientX));
    });
    box.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse" || e.buttons) show(nearest(e.clientX));
    });
    // The page's tab swipe must not take a sideways drag that starts on a chart
    box.addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });
    box.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      show(index + step * Math.max(1, Math.round(series.length / 100)));
    });
  }

  // The route traces itself once when the activity opens
  function drawIn(host) {
    if (reduced()) return;
    host.querySelectorAll(".av-route polyline, .av-route-case").forEach((line, i, all) => {
      const length = line.getTotalLength?.();
      if (!length || !line.animate) return;
      const whole = line.classList.contains("av-route-case");
      const count = Math.max(1, all.length - 1);
      line.animate(
        [
          { strokeDasharray: `${length} ${length}`, strokeDashoffset: length },
          { strokeDasharray: `${length} ${length}`, strokeDashoffset: 0 },
        ],
        {
          duration: whole ? 900 : Math.max(60, 900 / count),
          delay: whole ? 0 : ((i - 1) / count) * 900,
          easing: "linear",
          fill: "backwards",
        }
      );
    });
  }

  window.ActivityViz = { render };
})();
