// PERF 1: frame-time sampling in headless Chrome (real GPU through ANGLE d3d11).
// For each scenario x viewport x CPU throttle: 10 s of requestAnimationFrame intervals (avg fps, p95 frame), long tasks
// (PerformanceObserver), main-thread busy time (CDP Performance.getMetrics TaskDuration delta) and the JS time spent in
// each rAF callback (grouped by callback, so the most expensive effect per frame is named).
// Harness ceiling on this PC (data/perf/blank.mjs, empty page): 52.7 fps avg, p95 18.1 ms; rAF never beats ~17 ms here,
// headless or headful, so "drop" (frames over 25 ms) and the per-frame work are the numbers that show real cost.
// One trace per scenario at 1440x900 DPR 2 1x sums thread time: renderer main vs compositor vs GPU process.
//   node scripts/perf-measure.mjs <label> [outDir] [--quick] [--only=hero,leak] [--trace]
import fs from "node:fs";
import { launch, BASE } from "./browser.mjs";

const label = process.argv[2] || "run";
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6) || "data/perf";
const quick = process.argv.includes("--quick");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const doTrace = process.argv.includes("--trace");
const SECS = quick ? 5 : 10;
fs.mkdirSync(out, { recursive: true });

const SCEN = [
  { id: "hero", path: "/", desc: "hero idle" },
  { id: "leak", path: "/", sel: "#leak", desc: "scroll through The leak" },
  { id: "structure", path: "/", sel: "#how figure", desc: "scroll through STRUCTURE" },
  { id: "app", path: "/app", desc: "/app idle" },
].filter((s) => !only || only.includes(s.id));
const VIEWS = [
  { w: 1440, h: 900, dpr: 1 }, { w: 1440, h: 900, dpr: 2 },
  { w: 2560, h: 1440, dpr: 1 }, { w: 2560, h: 1440, dpr: 2 },
];
const RATES = [1, 4];

// installed before any page script: wraps rAF so each callback's JS time is attributed to it
const PROBE = () => {
  const P = (window.__perf = { frames: [], long: [], cb: {}, on: false });
  const key = (f) => {
    const s = String(f);
    const m = s.match(/draw\(|frame\(|tick|lenis|raf|render|update|step|loop/i);
    return (f.name || "anon") + ":" + s.length + ":" + (m ? m[0] : "") ;
  };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (f) => raf((t) => {
    if (!P.on) return f(t);
    const a = performance.now(); f(t); const d = performance.now() - a;
    const k = f.__k || (f.__k = key(f));
    const c = P.cb[k] || (P.cb[k] = { n: 0, ms: 0, src: String(f).slice(0, 140) });
    c.n++; c.ms += d;
  });
  try { new PerformanceObserver((l) => { if (P.on) for (const e of l.getEntries()) P.long.push(Math.round(e.duration)); }).observe({ type: "longtask", buffered: false }); } catch {}
  let last = 0;
  const tick = (t) => { if (P.on) { if (last) P.frames.push(t - last); last = t; } else last = 0; raf(tick); };
  raf(tick);
};

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

async function run(b, sc, v, rate, trace) {
  const ctx = await b.newContext({ viewport: { width: v.w, height: v.h }, deviceScaleFactor: v.dpr });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on("pageerror", (e) => errs.push(e.message));
  pg.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await pg.addInitScript(PROBE);
  const cdp = await ctx.newCDPSession(pg);
  await cdp.send("Performance.enable");
  await pg.goto(BASE + sc.path, { waitUntil: "load" });
  await pg.waitForTimeout(sc.id === "app" ? 3000 : 4500); // the light mounts after load + idle, then fades in
  let y0 = 0, y1 = 0;
  if (sc.sel) {
    // start one screen above the section, scroll through it with the wheel (starts Lenis like a real visit)
    const r = await pg.evaluate((s) => { const e = document.querySelector(s).getBoundingClientRect(); return { top: e.top + scrollY, h: e.height }; }, sc.sel);
    y0 = Math.max(0, r.top - v.h * 0.8); y1 = r.top + r.h - v.h * 0.2;
    await pg.mouse.move(v.w / 2, v.h / 2);
    await pg.evaluate((y) => scrollTo(0, y), y0);
    await pg.mouse.wheel(0, 1); await pg.waitForTimeout(1500);
  }
  if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  if (trace) await cdp.send("Tracing.start", { categories: "toplevel,disabled-by-default-devtools.timeline,gpu,viz", transferMode: "ReturnAsStream" });
  const m0 = (await cdp.send("Performance.getMetrics")).metrics;
  await pg.evaluate(() => { __perf.on = true; });
  const t0 = Date.now();
  if (sc.sel) {
    const steps = SECS * 10, dy = (y1 - y0) / steps;
    for (let i = 0; i < steps; i++) { await pg.mouse.wheel(0, dy); await pg.waitForTimeout(100); }
  } else await pg.waitForTimeout(SECS * 1000);
  const wall = (Date.now() - t0) / 1000;
  const P = await pg.evaluate(() => { __perf.on = false; return __perf; });
  const m1 = (await cdp.send("Performance.getMetrics")).metrics;
  let threads = null;
  if (trace) threads = await stopTrace(cdp);
  if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const g = (m, n) => m.find((x) => x.name === n)?.value || 0;
  const fr = P.frames.filter((x) => x < 1000);
  const avg = fr.reduce((s, x) => s + x, 0) / Math.max(1, fr.length);
  const cbs = Object.entries(P.cb).map(([k, c]) => ({ k, perFrameMs: +(c.ms / Math.max(1, c.n)).toFixed(2), n: c.n, src: c.src })).sort((a, c) => c.perFrameMs * c.n - a.perFrameMs * a.n).slice(0, 5);
  const res = {
    scen: sc.id, view: `${v.w}x${v.h}@${v.dpr}`, cpu: rate + "x",
    fps: +(1000 / avg).toFixed(1), drop: +((fr.filter((x) => x > 25).length / Math.max(1, fr.length)) * 100).toFixed(1), p95: +pct(fr, 0.95).toFixed(1), p99: +pct(fr, 0.99).toFixed(1), frames: fr.length,
    longTasks: P.long.length, longMax: P.long.length ? Math.max(...P.long) : 0,
    mainBusyPct: +(((g(m1, "TaskDuration") - g(m0, "TaskDuration")) / wall) * 100).toFixed(1),
    scriptPct: +(((g(m1, "ScriptDuration") - g(m0, "ScriptDuration")) / wall) * 100).toFixed(1),
    stylePct: +((((g(m1, "RecalcStyleDuration") - g(m0, "RecalcStyleDuration")) + (g(m1, "LayoutDuration") - g(m0, "LayoutDuration"))) / wall) * 100).toFixed(1),
    rafTop: cbs, threads, errors: errs,
  };
  await ctx.close();
  return res;
}

async function stopTrace(cdp) {
  const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
  await cdp.send("Tracing.end");
  const { stream } = await done;
  let data = "";
  for (;;) { const c = await cdp.send("IO.read", { handle: stream }); data += c.base64Encoded ? Buffer.from(c.data, "base64").toString() : c.data; if (c.eof) break; }
  await cdp.send("IO.close", { handle: stream });
  const ev = JSON.parse(data).traceEvents || JSON.parse(data);
  const names = {}, busy = {};
  for (const e of ev) if (e.ph === "M" && e.name === "thread_name") names[e.pid + ":" + e.tid] = e.args.name;
  // top-level task time per thread (ThreadControllerImpl::RunTask / RunTask), in ms
  // union of the top-level task intervals per thread (nested RunTask events are not counted twice); idle waits skipped
  const iv = {};
  for (const e of ev) if (e.ph === "X" && /^(ThreadControllerImpl::RunTask|RunTask|ThreadPool_RunTask)$/.test(e.name) && e.dur < 2e6) (iv[e.pid + ":" + e.tid] ||= []).push([e.ts, e.ts + e.dur]);
  for (const [k, list] of Object.entries(iv)) {
    const n = names[k] || "?";
    if (/VSync/.test(n)) continue;
    list.sort((x, y) => x[0] - y[0]);
    let tot = 0, cs = -1, ce = -1;
    for (const [s0, e0] of list) { if (s0 > ce) { if (ce > cs) tot += ce - cs; cs = s0; ce = e0; } else ce = Math.max(ce, e0); }
    if (ce > cs) tot += ce - cs;
    busy[n] = (busy[n] || 0) + tot / 1000;
  }
  const out = {};
  for (const [n, ms] of Object.entries(busy).sort((a, c) => c[1] - a[1]).slice(0, 5)) out[n] = +(ms / SECS).toFixed(1); // ms of work per second
  return out;
}

const b = await launch();
const rows = [];
for (const sc of SCEN) for (const v of VIEWS) for (const rate of RATES) {
  if (quick && !(v.w === 1440 && v.dpr === 2) && !(v.w === 2560 && v.dpr === 1)) continue;
  if (process.argv.includes("--trace-only") && !(v.w === 1440 && v.dpr === 2 && rate === 1)) continue;
  const trace = doTrace && v.w === 1440 && v.dpr === 2 && rate === 1;
  const r = await run(b, sc, v, rate, trace);
  rows.push(r);
  console.log(`${r.scen.padEnd(9)} ${r.view.padEnd(13)} cpu ${r.cpu}  fps ${String(r.fps).padStart(5)}  p95 ${String(r.p95).padStart(5)} ms  drop ${r.drop}%  long ${r.longTasks} (max ${r.longMax})  main ${r.mainBusyPct}% (js ${r.scriptPct}%, style+layout ${r.stylePct}%)  top raf ${r.rafTop[0] ? r.rafTop[0].k + " " + r.rafTop[0].perFrameMs + "ms" : "-"}${r.threads ? "  threads " + JSON.stringify(r.threads) : ""}${r.errors.length ? "  ERR " + r.errors.length : ""}`);
}
await b.close();
fs.writeFileSync(`${out}/${label}.json`, JSON.stringify(rows, null, 1));
console.log("saved", `${out}/${label}.json`);
