// Screenshots of every page at 1440 and 390 into shots/, plus horizontal overflow and console errors per page.
// node scripts/shots.mjs [page ...]   (needs npm start). SCROLLS=1 also captures home at several scroll stops.
import fs from "node:fs";
import { launch, BASE } from "./browser.mjs";
const pages = process.argv.slice(2).length ? process.argv.slice(2) : ["/", "/app", "/verify", "/docs", "/status", "/manifesto"];
fs.mkdirSync("shots", { recursive: true });
const b = await launch();
const report = [];
for (const [vw, vh, tag] of [[1440, 900, "1440"], [390, 844, "390"]]) {
  for (const p of pages) {
    const ctx = await b.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1, isMobile: vw < 500, hasTouch: vw < 500 });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on("pageerror", (e) => errs.push("pageerror: " + e.message));
    pg.on("console", (m) => m.type() === "error" && errs.push("console: " + m.text()));
    pg.on("response", (r) => r.status() >= 400 && errs.push(`http ${r.status()} ${r.url()}`));
    await pg.goto(BASE + p, { waitUntil: "load" });
    await pg.waitForTimeout(+(process.env.WAIT || 4500));
    const name = (p === "/" ? "home" : p.slice(1)) + "-" + tag;
    await pg.screenshot({ path: `shots/${name}.png` });
    await pg.evaluate(() => { document.documentElement.classList.remove("js"); document.querySelectorAll(".rise").forEach((e) => e.classList.add("in")); });
    // content-visibility:auto skips off-screen sections; a full-page capture must render them all
    await pg.evaluate(() => document.querySelectorAll(".sec, .close").forEach((e) => (e.style.contentVisibility = "visible"))); await pg.waitForTimeout(600);
    await pg.screenshot({ path: `shots/${name}-full.png`, fullPage: true });
    if (process.env.SCROLLS && p === "/" && vw > 500) {
      await pg.evaluate(() => document.documentElement.classList.add("js"));
      for (const y of (process.env.SCROLLS.split(",").map(Number))) { await pg.evaluate((y) => window.scrollTo(0, y), y); await pg.waitForTimeout(1600); await pg.screenshot({ path: `shots/home-1440-at${y}.png` }); }
    }
    const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
    report.push(`${name.padEnd(16)} scrollWidth ${sw} (viewport ${vw})${sw > vw ? " OVERFLOW" : ""}  errors ${errs.length}${errs.length ? " " + errs.join(" | ").slice(0, 300) : ""}`);
    await ctx.close();
  }
}
await b.close();
console.log(report.join("\n"));
