// one full-page shot of a page at a width (reveals forced on): node scripts/full-home.mjs [path] [width] [out]
import { launch, BASE } from "./browser.mjs";
const [p = "/", w = "1440", out = "shots/redesign2/_tmp/full.png"] = process.argv.slice(2);
const b = await launch(); const pg = await b.newPage({ viewport: { width: +w, height: 900 } });
await pg.goto(BASE + p, { waitUntil: "load" }); await pg.waitForTimeout(2500);
const H = await pg.evaluate(() => document.documentElement.scrollHeight);
for (let y = 0; y < H; y += 700) { await pg.evaluate((y) => scrollTo(0, y), y); await pg.waitForTimeout(120); }
await pg.evaluate(() => document.querySelectorAll(".rise").forEach((e) => e.classList.add("in")));
await pg.waitForTimeout(800);
await pg.screenshot({ path: out, fullPage: true }); console.log(H); await b.close();
