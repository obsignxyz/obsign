// PERF 1: find what a long task is. Scrolls like perf-measure's scenario at 4x CPU with a trace, prints every task
// over 50 ms with the JS functions / events inside it.   node scripts/perf-longtask.mjs [selector] [rate]
import { launch, BASE } from "./browser.mjs";
const sel = process.argv[2] || "#how figure", rate = +(process.argv[3] || 4);
const b = await launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const pg = await ctx.newPage();
const cdp = await ctx.newCDPSession(pg);
await pg.goto(BASE + "/", { waitUntil: "load" });
await pg.waitForTimeout(4500);
const r = await pg.evaluate((s) => { const e = document.querySelector(s).getBoundingClientRect(); return { top: e.top + scrollY, h: e.height }; }, sel);
const y0 = Math.max(0, r.top - 720), y1 = r.top + r.h - 180;
await pg.mouse.move(720, 450);
await pg.evaluate((y) => scrollTo(0, y), y0);
await pg.mouse.wheel(0, 1); await pg.waitForTimeout(1500);
await cdp.send("Emulation.setCPUThrottlingRate", { rate });
await cdp.send("Tracing.start", { categories: "toplevel,devtools.timeline,disabled-by-default-devtools.timeline,v8.execute", transferMode: "ReturnAsStream" });
for (let i = 0; i < 100; i++) { await pg.mouse.wheel(0, (y1 - y0) / 100); await pg.waitForTimeout(100); }
const done = new Promise((res) => cdp.once("Tracing.tracingComplete", res));
await cdp.send("Tracing.end");
const { stream } = await done;
let data = "";
for (;;) { const c = await cdp.send("IO.read", { handle: stream }); data += c.base64Encoded ? Buffer.from(c.data, "base64").toString() : c.data; if (c.eof) break; }
const ev = JSON.parse(data).traceEvents;
const names = {};
for (const e of ev) if (e.ph === "M" && e.name === "thread_name") names[e.pid + ":" + e.tid] = e.args.name;
const main = ev.filter((e) => names[e.pid + ":" + e.tid] === "CrRendererMain");
const longs = main.filter((e) => e.ph === "X" && /RunTask/.test(e.name) && e.dur > 50000);
for (const L of longs) {
  const inner = main.filter((e) => e.ph === "X" && e.ts >= L.ts && e.ts + (e.dur || 0) <= L.ts + L.dur && e !== L && e.dur > 3000 && !/RunTask/.test(e.name));
  console.log(`LONG ${(L.dur / 1000).toFixed(0)} ms`);
  for (const e of inner.slice(0, 14)) console.log(`   ${(e.dur / 1000).toFixed(1).padStart(6)} ms ${e.name} ${JSON.stringify(e.args?.data ? { fn: e.args.data.functionName, url: (e.args.data.url || "").split("/").pop(), line: e.args.data.lineNumber, type: e.args.data.type, frame: undefined } : {})}`);
}
if (!longs.length) console.log("no task over 50 ms");
await b.close();
