// PERF 1: long tasks during page LOAD (what Lighthouse TBT sees), CPU-throttled from the start.
//   node scripts/perf-loadtrace.mjs [mobile|desktop] [rate]
import { launch, BASE } from "./browser.mjs";
const mode = process.argv[2] || "mobile", rate = +(process.argv[3] || 4);
const b = await launch();
const ctx = await b.newContext(mode === "mobile" ? { viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true } : { viewport: { width: 1350, height: 940 } });
const pg = await ctx.newPage();
if (process.env.BLOCK) await pg.route(new RegExp(process.env.BLOCK), (r) => r.abort());
const cdp = await ctx.newCDPSession(pg);
await cdp.send("Emulation.setCPUThrottlingRate", { rate });
await cdp.send("Tracing.start", { categories: "toplevel,devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.stack,v8.execute,blink,gpu,cc", transferMode: "ReturnAsStream" });
await pg.goto(BASE + "/", { waitUntil: "load" });
await pg.waitForTimeout(9000);
const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
await cdp.send("Tracing.end");
const { stream } = await done;
let data = "";
for (;;) { const c = await cdp.send("IO.read", { handle: stream }); data += c.base64Encoded ? Buffer.from(c.data, "base64").toString() : c.data; if (c.eof) break; }
const ev = JSON.parse(data).traceEvents;
const names = {};
for (const e of ev) if (e.ph === "M" && e.name === "thread_name") names[e.pid + ":" + e.tid] = e.args.name;
const main = ev.filter((e) => names[e.pid + ":" + e.tid] === "CrRendererMain" && e.ph === "X");
const t0 = Math.min(...main.map((e) => e.ts));
const longs = main.filter((e) => /RunTask/.test(e.name) && e.dur > 50000);
for (const e of main.filter(e=>e.name==="Layout"&&e.dur>20000)) console.log("LAYOUT",(e.dur/1000).toFixed(0),JSON.stringify(e.args));
for (const L of longs) {
  const inner = main.filter((e) => e.ts >= L.ts && e.ts + (e.dur || 0) <= L.ts + L.dur && e !== L && e.dur > 8000 && !/RunTask/.test(e.name));
  console.log(`LONG ${(L.dur / 1000).toFixed(0)} ms at ${((L.ts - t0) / 1000).toFixed(0)} ms`);
  for (const e of inner.slice(0, 16)) { const d = e.args?.data || {}; console.log(`   ${(e.dur / 1000).toFixed(1).padStart(6)} ms ${e.name} ${d.functionName || ""} ${(d.url || "").split("/").pop()}${d.lineNumber != null ? ":" + d.lineNumber + ":" + d.columnNumber : ""}`); }
}
await b.close();
