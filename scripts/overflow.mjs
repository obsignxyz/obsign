// lists elements wider than the viewport: node scripts/overflow.mjs <path#hash> [width]
import { launch, BASE } from "./browser.mjs";
const [p = "/app#overview", w = "390"] = process.argv.slice(2);
const b = await launch(); const pg = await b.newPage({ viewport: { width: +w, height: 844 }, isMobile: true });
await pg.goto(BASE + p, { waitUntil: "networkidle" }); await pg.waitForTimeout(1500);
console.log(await pg.evaluate((W) => [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.right > W + 1 && r.width > 0; }).slice(0, 12).map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`).join("\n"), +w));
await b.close();
