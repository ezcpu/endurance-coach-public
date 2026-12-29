// Opens every screen in headless Chrome at phone widths and lists anything cut off.
// Run with: npm run check:layout   (set CHROME_PATH if Chrome is installed elsewhere)
// It works on a temporary copy of the app, without .env, so no keys are used and no data changes.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const WIDTHS = [320, 360, 375, 390, 430];
const APP_PORT = 4611;
const DEBUG_PORT = 9355;
// Long, open-ended rows that are meant to be swiped. A fixed set of choices does not belong here.
const SCROLLERS = [".block-phases-strip", ".ios-race-carousel", ".chat-table-wrap", ".chat-followups", ".coach-context-strip"];
// Cards whose artwork runs past the edge on purpose. Their text is still checked.
const BLEEDS = [".act-hero"];

const root = path.join(__dirname, "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "layout-check-"));
const chromePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find((p) => fs.existsSync(p));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs in the page. Reports content that is cut off or pushes past the screen.
function findCutOff(scrollers, bleeds) {
  const problems = new Set();
  const name = (el) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
    const text = (el.innerText || el.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : cls ? `.${cls}` : ""} "${text}"`;
  };
  if (document.documentElement.scrollWidth > innerWidth) problems.add("page scrolls sideways");
  for (const el of document.body.querySelectorAll("*")) {
    if (el.closest("svg, .sr-only, [hidden], .hidden") || el.closest(scrollers.join(",") || "x-none")) continue;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    if (style.visibility === "hidden" || style.display === "none" || box.width < 2 || box.height < 2) continue;
    // Closed sheets and drawers sit off screen
    if (box.right <= 0 || box.left >= innerWidth || box.top >= innerHeight * 8) continue;
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (el.scrollWidth > el.clientWidth + 1 && style.overflowX !== "visible" && el.clientWidth > 1 && !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !el.matches(bleeds.join(","))) {
      problems.add(`content hidden inside ${name(el)}`);
    }
    if (!ownText && !/^(BUTTON|INPUT|SELECT)$/.test(el.tagName)) continue;
    let edge = { left: 0, right: innerWidth };
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).overflowX === "visible") continue;
      const b = p.getBoundingClientRect();
      edge = { left: Math.max(edge.left, b.left), right: Math.min(edge.right, b.right) };
    }
    if (box.right > edge.right + 1 || box.left < edge.left - 1) problems.add(`cut off: ${name(el)}`);
  }
  return [...problems];
}

async function main() {
  if (!chromePath) throw new Error("Chrome not found. Set CHROME_PATH.");
  for (const item of ["public", "lib", "data", "server.js", "package.json"]) {
    fs.cpSync(path.join(root, item), path.join(work, "app", item), { recursive: true });
  }
  fs.rmSync(path.join(work, "app", "data", "push.json"), { force: true });

  const env = { ...process.env, PORT: String(APP_PORT), HOST: "127.0.0.1", GEMINI_API_KEY: "", GARMIN_READ_ONLY_API_KEY: "" };
  const server = spawn(process.execPath, ["server.js"], { cwd: path.join(work, "app"), env, stdio: "ignore" });
  const chrome = spawn(
    chromePath,
    ["--headless=new", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${path.join(work, "profile")}`, "--hide-scrollbars", "about:blank"],
    { stdio: "ignore" }
  );

  let failures = 0;
  try {
    let target;
    for (let i = 0; i < 50 && !target; i++) {
      await wait(200);
      target = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)
        .then((r) => r.json())
        .then((list) => list.find((t) => t.type === "page"))
        .catch(() => null);
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve) => (ws.onopen = resolve));
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.onmessage = (message) => {
      const data = JSON.parse(message.data);
      if (data.method === "Runtime.exceptionThrown") errors.push(data.params.exceptionDetails.exception?.description);
      pending.get(data.id)?.(data);
    };
    const send = (method, params = {}) =>
      new Promise((resolve) => {
        pending.set(++id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });
    const run = async (expression) =>
      (await send("Runtime.evaluate", { expression: `(async()=>{${expression}})()`, awaitPromise: true, returnByValue: true })).result.result.value;

    await send("Runtime.enable");
    await send("Page.enable");
    const url = `http://127.0.0.1:${APP_PORT}/`;
    await send("Page.navigate", { url });
    await wait(1500);
    await run(`localStorage.setItem('setup-later','1')`);

    const click = (selector) => `const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true;`;
    const view = (nav) => click(`[data-nav="${nav}"]`);
    const openActivity = [view("activities"), click("#activities-full-feed .activity-card-v2")];
    const screens = [
      ["Today", [view("overview")]],
      ["Today, long sync label", [view("overview"), `document.getElementById('garmin-label').textContent='Activities not synced'; return true;`]],
      ["Plan: schedule", [view("training"), click('[data-plan-tab="schedule"]')]],
      ["Plan: calendar", [view("training"), click('[data-plan-tab="calendar"]')]],
      ["Plan: trends", [view("training"), click('[data-plan-tab="trends"]')]],
      ["Add workout sheet", [view("training"), click('[data-plan-tab="schedule"]'), click("[data-add-workout]")]],
      ["Activities", [view("activities")]],
      ["Activity: splits", openActivity],
      ["Activity: charts", [...openActivity, click('[data-act-tab="charts"]')]],
      ["Activity: details", [...openActivity, click('[data-act-tab="details"]')]],
      ["Races", [view("races")]],
      ["Add race sheet", [view("races"), click("[data-open-race-form]")]],
      ["Race plan", [view("races"), click(".race-panel[data-race-id]")]],
      ["Coach", [view("coaching")]],
      ["Settings", [view("overview"), click("#btn-open-settings")]],
    ];

    // Today again with nothing planned, which shows the suggestion and its extra button
    const clearToday = `const s = await (await fetch('/api/snapshot')).json(); const snap = s.snapshot || s;
      for (const w of snap.workouts.filter((w) => w.date === snap.verdict.todayIso)) await fetch('/api/workouts/item?id=' + encodeURIComponent(w.id), { method: 'DELETE' });`;

    const check = async (width, label, steps) => {
      await send("Page.navigate", { url: "about:blank" });
      await send("Page.navigate", { url });
      await wait(1800);
      for (const step of steps) {
        if ((await run(step)) === false) {
          console.log(`${width}px  ${label}: could not open`);
          failures++;
          return;
        }
        await wait(700);
      }
      for (const problem of (await run(`return (${findCutOff})(${JSON.stringify(SCROLLERS)}, ${JSON.stringify(BLEEDS)})`)) || []) {
        console.log(`${width}px  ${label}: ${problem}`);
        failures++;
      }
    };

    for (const phase of ["planned", "suggested"]) {
      if (phase === "suggested") await run(clearToday);
      for (const width of WIDTHS) {
        await send("Emulation.setDeviceMetricsOverride", { width, height: 812, deviceScaleFactor: 1, mobile: true });
        if (phase === "planned") for (const [label, steps] of screens) await check(width, label, steps);
        else await check(width, "Today with a suggestion", [view("overview")]);
      }
    }
    for (const error of errors) console.log(`page error: ${error}`);
    failures += errors.length;
    ws.close();
  } finally {
    chrome.kill();
    server.kill();
    await wait(800);
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  console.log(failures ? `${failures} layout problem(s)` : "No layout problems.");
  process.exitCode = failures ? 1 : 0;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
