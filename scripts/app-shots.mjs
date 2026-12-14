// Screenshots of every /app view at 1440 and 390: shots/redesign2/app-<view>-<w>.png
import { launch, BASE } from "./browser.mjs";
const b = await launch(); const errs = [];
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500 });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errs.push(w + " " + e.message)); pg.on("console", (m) => m.type() === "error" && errs.push(w + " " + m.text()));
  await pg.goto(BASE + "/app#overview", { waitUntil: "networkidle" }); await pg.waitForTimeout(1500);
  for (const v of ["overview", "seal", "seal2", "seal3", "orders", "book", "fills", "reserve", "verify"]) {
    if (v === "seal2") { await pg.click('[data-pick="NVDA"]'); await pg.waitForTimeout(2500); }
    else if (v === "seal3") { await pg.click("#to-review"); await pg.waitForTimeout(600); }
    else { await pg.evaluate((v) => (location.hash = "#" + v), v); await pg.waitForTimeout(900); }
    await pg.screenshot({ path: `shots/redesign2/app-${v}-${w}.png`, fullPage: w < 500 });
  }
  console.log(w, "scrollWidth", await pg.evaluate(() => document.documentElement.scrollWidth));
  await ctx.close();
}
console.log("errors:", errs.length ? errs : 0); await b.close();
