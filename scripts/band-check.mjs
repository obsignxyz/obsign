// viewport shots across the band's pinned scroll: node scripts/band-check.mjs
import { launch, BASE } from "./browser.mjs";
const b = await launch(); const pg = await b.newPage({ viewport: { width: 1440, height: 900 } });
await pg.goto(BASE + "/", { waitUntil: "load" }); await pg.waitForTimeout(2000);
const top = await pg.evaluate(() => { const r = document.querySelector("#band").getBoundingClientRect(); return [r.top + scrollY, r.height]; });
let i = 0;
for (const f of [-0.35, 0, 0.45, 0.85]) {
  const y = Math.round(top[0] + (f < 0 ? f * 900 : f * (top[1] - 900)));
  await pg.evaluate((y) => scrollTo(0, y), y); await pg.waitForTimeout(1500);
  await pg.screenshot({ path: `shots/redesign2/_tmp/band-${i++}.png` });
}
await b.close();
