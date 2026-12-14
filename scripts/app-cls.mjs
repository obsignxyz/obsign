// which elements shift on /app at phone size, and what is above #v-overview
import { launch, BASE } from "./browser.mjs";
const b = await launch();
const pg = await (await b.newContext({ viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true })).newPage();
await pg.addInitScript(() => { window.__ls = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ls.push({ v: +e.value.toFixed(3), t: Math.round(e.startTime), src: e.sources.map((s) => (s.node?.id || s.node?.className || s.node?.nodeName) + " " + JSON.stringify([s.previousRect.y, s.currentRect.y, s.previousRect.height, s.currentRect.height])) }); }).observe({ type: "layout-shift", buffered: true }); });
const cdp = await pg.context().newCDPSession(pg); await cdp.send("Network.enable"); await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
await pg.goto(BASE + "/app", { waitUntil: "load" });
await pg.waitForTimeout(8000);
console.log(JSON.stringify(await pg.evaluate(() => window.__ls), null, 1));
console.log(await pg.evaluate(() => [...document.querySelector("#main").children].slice(0, 6).map((e) => e.tagName + "#" + e.id + "." + e.className + " h=" + e.offsetHeight).join("\n")));
await b.close();
