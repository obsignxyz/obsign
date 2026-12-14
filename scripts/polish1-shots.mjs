// POLISH 1 checks: hero with the pointer at left / centre / right, the 4 image sections at 1440 (1x and 2x DPR),
// 3 frames 1 s apart of "The leak", which image file each <img> picked at 2x, console errors.
// node scripts/polish1-shots.mjs [outDir]
import fs from "node:fs";
import { launch, BASE } from "./browser.mjs";
const out = process.argv[2] || "shots/polish1";
const only = process.argv[3] || "all";
fs.mkdirSync(out, { recursive: true });
const b = await launch();
const errs = [];
const watch = (pg, tag) => {
  pg.on("pageerror", (e) => errs.push(tag + " " + e.message));
  pg.on("console", (m) => m.type() === "error" && errs.push(tag + " console " + m.text()));
};
const report = {};

if (only === "all" || only === "hero") {
  const pg = await b.newPage({ viewport: { width: 1440, height: 900 } });
  watch(pg, "hero");
  await pg.goto(BASE + "/", { waitUntil: "load" });
  await pg.mouse.move(720, 450);
  await pg.waitForTimeout(3000);
  for (const [x, tag] of [[40, "left"], [720, "centre"], [1400, "right"]]) {
    // walk the pointer there (the camera eases toward it), then wait for it to settle
    for (let i = 0; i < 10; i++) { await pg.mouse.move(x + (i % 2), 430 + i); await pg.waitForTimeout(60); }
    await pg.waitForTimeout(1800);
    await pg.screenshot({ path: `${out}/hero-pointer-${tag}.png` });
    report["hero-" + tag] = await pg.evaluate(() => {
      const t = (s) => getComputedStyle(document.querySelector(s)).transform;
      return { fig: t(".poster .fig"), word: t(".poster .word"), room: t(".poster .room"), lx: document.querySelector(".poster .rim").style.getPropertyValue("--lx") };
    });
  }
  await pg.close();
}

if (only === "all" || only === "leak") {
  const pg = await b.newPage({ viewport: { width: 1440, height: 900 } });
  watch(pg, "leak");
  await pg.goto(BASE + "/", { waitUntil: "load" });
  await pg.evaluate(() => document.querySelector("#leak").scrollIntoView({ block: "start" }));
  await pg.waitForTimeout(3500);
  const box = await pg.evaluate(() => { const r = document.querySelector("#leak .stage").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  for (let i = 0; i < 3; i++) { await pg.screenshot({ path: `${out}/leak-1440-t${i}.png`, clip: box }); if (i < 2) await pg.waitForTimeout(1000); }
  await pg.evaluate(() => document.querySelector("#how figure").scrollIntoView({ block: "center" }));
  await pg.waitForTimeout(2500);
  const fb = await pg.evaluate(() => { const r = document.querySelector("#how figure").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  for (let i = 0; i < 2; i++) { await pg.screenshot({ path: `${out}/structure-1440-t${i}.png`, clip: fb }); if (i < 1) await pg.waitForTimeout(1000); }
  await pg.close();
}

if (only === "all" || only === "images") {
  for (const dpr of [1, 2]) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: dpr });
    const pg = await ctx.newPage();
    watch(pg, "img" + dpr);
    await pg.goto(BASE + "/", { waitUntil: "load" });
    for (const [sel, tag] of [[".poster", "hero"], ["#how", "structure"], ["#leak", "leak"], [".sec.pages", "modules"]]) {
      await pg.evaluate((s) => document.querySelector(s).scrollIntoView({ block: "start" }), sel);
      await pg.waitForTimeout(1600);
      await pg.evaluate(async (s) => { await Promise.all([...document.querySelectorAll(s + " img")].map((i) => { i.loading = "eager"; return i.decode().catch(() => {}); })); }, sel);
      await pg.waitForTimeout(400);
      await pg.screenshot({ path: `${out}/img-${tag}-1440@${dpr}x.png` });
    }
    // which file each image picked, and whether it is ever drawn larger than the file (= upscaled)
    // (naturalWidth of a srcset image is density-corrected, so load the picked file again to get its real pixel size)
    report["dpr" + dpr] = await pg.evaluate(async (dpr) => Promise.all([...document.querySelectorAll("main img")].filter((i) => i.currentSrc && i.offsetWidth && !i.currentSrc.includes("/img/tokens/")).map(async (i) => {
      const f = new Image(); f.src = i.currentSrc; await f.decode();
      const need = i.getBoundingClientRect(), cover = getComputedStyle(i).objectFit === "cover";
      const s = cover ? Math.max(need.width / f.naturalWidth, need.height / f.naturalHeight) : need.width / f.naturalWidth;
      return `${i.currentSrc.replace(location.origin, "")} ${f.naturalWidth}x${f.naturalHeight} for a ${Math.round(need.width)}x${Math.round(need.height)} css px box: ${(s * dpr).toFixed(2)} device px per image px${s * dpr > 1.02 ? "  UPSCALED" : ""}`;
    })), dpr);
    await ctx.close();
  }
}
fs.writeFileSync(`${out}/report.json`, JSON.stringify({ report, errors: errs }, null, 2));
console.log(JSON.stringify(report, null, 1));
console.log("errors:", errs.length ? errs : 0);
await b.close();
