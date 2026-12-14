// POLISH 1 owner change check: hero frames 1 s apart with the pointer NOT moving (lights + dust must change), then the
// same instant compared with the pointer moved left / right (layer transforms and rim vars must not depend on it).
// node scripts/polish1-lights.mjs [outDir]
import fs from "node:fs";
import { launch, BASE } from "./browser.mjs";
const out = process.argv[2] || "shots/polish1";
fs.mkdirSync(out, { recursive: true });
const b = await launch();
const pg = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
pg.on("pageerror", (e) => errs.push(e.message));
pg.on("console", (m) => m.type() === "error" && errs.push(m.text()));
await pg.goto(BASE + "/", { waitUntil: "load" });
await pg.mouse.move(720, 450);
await pg.waitForFunction(() => document.documentElement.classList.contains("light-on"), null, { timeout: 15000 });
await pg.waitForTimeout(2500);
const state = () => pg.evaluate(() => {
  const q = (s) => document.querySelector(s), t = (s) => getComputedStyle(q(s)).transform;
  return { fig: t(".poster .fig"), word: t(".poster .word"), room: t(".poster .room"), light: t(".poster .light") };
});
const px = async (file) => { const buf = await pg.screenshot({ path: file }); return buf; };
const shots = [];
for (let i = 0; i < 3; i++) { shots.push(await px(`${out}/hero-still-t${i}.png`)); if (i < 2) await pg.waitForTimeout(1000); }
const s0 = await state();
// difference between frames (pointer still)
const diff = (a, c) => { let n = 0; const m = Math.min(a.length, c.length); for (let i = 0; i < m; i++) if (a[i] !== c[i]) n++; return n; };
const res = { stillFrameBytesDiffer: [diff(shots[0], shots[1]), diff(shots[1], shots[2])], transformsPointerCentre: s0 };
// move the pointer hard left, then right: transforms must stay "none"
for (const x of [20, 1420]) { for (let i = 0; i < 12; i++) { await pg.mouse.move(x, 300 + i * 20); await pg.waitForTimeout(50); } await pg.waitForTimeout(1200); await pg.screenshot({ path: `${out}/hero-pointer-${x < 720 ? "left" : "right"}.png` }); res["transformsPointer" + x] = await state(); }
res.pointerChangesTransforms = JSON.stringify(res.transformsPointer20) !== JSON.stringify(s0) || JSON.stringify(res.transformsPointer1420) !== JSON.stringify(s0);
res.listeners = await pg.evaluate(() => typeof getEventListeners === "function" ? "n/a" : "n/a");
fs.writeFileSync(`${out}/lights-report.json`, JSON.stringify({ res, errors: errs }, null, 2));
console.log(JSON.stringify(res, null, 1)); console.log("errors:", errs.length ? errs : 0);
await b.close();
