// PERF 1 look check: hero frames 1 s apart (it must still move), The leak and STRUCTURE frames, console messages.
//   node scripts/perf1-shots.mjs [outDir] [w] [h] [dpr] [query]
import fs from "node:fs";
import { launch, BASE } from "./browser.mjs";
const out = process.argv[2] || "shots/perf1";
const [w, h, dpr] = [+(process.argv[3] || 1440), +(process.argv[4] || 900), +(process.argv[5] || 1)];
const query = process.argv[6] || "";
fs.mkdirSync(out, { recursive: true });
const b = await launch();
const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
const pg = await ctx.newPage();
const msgs = [];
pg.on("pageerror", (e) => msgs.push("PAGEERROR " + e.message));
pg.on("console", (m) => msgs.push(m.type() + " " + m.text()));
await pg.goto(BASE + "/" + query, { waitUntil: "load" });
await pg.waitForFunction(() => document.documentElement.classList.contains("light-on"), null, { timeout: 15000 }).catch(() => msgs.push("light-on never set"));
await pg.waitForTimeout(3000);
const tag = `${w}x${h}@${dpr}`;
const shots = [];
for (let i = 0; i < 3; i++) { shots.push(await pg.screenshot({ path: `${out}/hero-${tag}-t${i}.png` })); if (i < 2) await pg.waitForTimeout(1000); }
const diff = (a, c) => { let n = 0; const m = Math.min(a.length, c.length); for (let i = 0; i < m; i++) if (a[i] !== c[i]) n++; return n; };
const state = await pg.evaluate(() => ({
  gl: document.querySelector("#light").classList.contains("gl"),
  glints: document.querySelectorAll(".glints i").length,
  rimAnims: document.querySelector(".poster .rim").getAnimations({ subtree: true }).length,
  blend: [...document.querySelectorAll("canvas")].map((c) => c.id + ":" + getComputedStyle(c).mixBlendMode),
}));
for (const [sel, name] of [["#leak .stage", "leak"], ["#how figure", "structure"]]) {
  await pg.evaluate((s) => document.querySelector(s).scrollIntoView({ block: "center" }), sel);
  await pg.waitForTimeout(3500);
  const el = await pg.$(sel);
  const a = await el.screenshot({ path: `${out}/${name}-${tag}-t0.png` });
  await pg.waitForTimeout(1000);
  const c = await el.screenshot({ path: `${out}/${name}-${tag}-t1.png` });
  state[name + "Differ"] = diff(a, c);
}
state.heroFramesDiffer = [diff(shots[0], shots[1]), diff(shots[1], shots[2])];
console.log(JSON.stringify(state));
console.log(msgs.join("\n") || "no console messages");
fs.writeFileSync(`${out}/check-${tag}.json`, JSON.stringify({ state, msgs }, null, 1));
await b.close();
