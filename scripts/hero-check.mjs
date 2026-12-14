// Hero check: 3 frames 1 s apart at 1440x900 (+ one at 390) to prove the dust moves behind the figure.
import { launch, BASE } from "./browser.mjs";
const out = process.argv[2] || "shots/redesign2";
const b = await launch();
const errs = [];
for (const [w, h, tag] of [[1440, 900, "1440"], [390, 844, "390"]]) {
  const pg = await b.newPage({ viewport: { width: w, height: h } });
  pg.on("pageerror", (e) => errs.push(tag + " " + e.message));
  pg.on("console", (m) => m.type() === "error" && errs.push(tag + " console " + m.text()));
  await pg.goto(BASE + "/", { waitUntil: "load" });
  await pg.waitForTimeout(3500);
  const n = tag === "1440" ? 3 : 1;
  for (let i = 0; i < n; i++) { await pg.screenshot({ path: `${out}/hero-${tag}-t${i}.png` }); if (i < n - 1) await pg.waitForTimeout(1000); }
  console.log(tag, await pg.evaluate(() => ({ on: document.documentElement.classList.contains("light-on"), sw: document.documentElement.scrollWidth })));
  await pg.close();
}
console.log("errors:", errs.length ? errs : 0);
await b.close();
