// one-off: what destroys a LayerTreeHost during home load (desktop 1x)
import { launch, BASE } from "./browser.mjs";
const mode = process.argv[2] || "desktop";
const b = await launch();
const ctx = await b.newContext(mode === "mobile" ? { viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true } : { viewport: { width: 1350, height: 940 } });
const pg = await ctx.newPage();
pg.on("console", (m) => console.log("console:", m.text().slice(0, 120)));
const cdp = await ctx.newCDPSession(pg);
await cdp.send("Tracing.start", { categories: "toplevel,devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.stack,v8.execute,blink,cc,loading,gpu", transferMode: "ReturnAsStream" });
await pg.goto(BASE + "/", { waitUntil: "load" });
await pg.waitForTimeout(5000);
const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
await cdp.send("Tracing.end");
const { stream } = await done;
let data = "";
for (;;) { const c = await cdp.send("IO.read", { handle: stream }); data += c.base64Encoded ? Buffer.from(c.data, "base64").toString() : c.data; if (c.eof) break; }
const ev = JSON.parse(data).traceEvents;
const names = {}; for (const e of ev) if (e.ph === "M" && e.name === "thread_name") names[e.pid + ":" + e.tid] = e.args.name;
const D = ev.filter((e) => /LayerTreeHost::~|ProxyMain::Stop|CreateViewCommandBuffer/.test(e.name));
for (const d of D) {
  console.log("EV", d.name, (d.dur / 1e3).toFixed(0), names[d.pid + ":" + d.tid], d.pid);
  const anc = ev.filter((e) => e.pid === d.pid && e.tid === d.tid && e.ph === "X" && e.ts <= d.ts && e.ts + e.dur >= d.ts + d.dur && e !== d);
  for (const a of anc) console.log("   in", a.name, JSON.stringify(a.args?.data?.stackTrace?.[0] || a.args?.data?.url || a.args?.data?.functionName || "").slice(0, 160));
}
await b.close();
