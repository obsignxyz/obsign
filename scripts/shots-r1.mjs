// REDESIGN 1 checks: home at 10 scroll stops (1440) + stops at 390, every other page at 1440 and 390, into
// shots/redesign1/. For each shot: share of the most common colour (quantised to 16 levels per channel; > 60% = a
// near-empty frame = FAIL), horizontal overflow, console/page/HTTP errors. node scripts/shots-r1.mjs [home|pages]
import fs from "node:fs";
import { launch, BASE } from "./browser.mjs";
const OUT = "shots/redesign1";
fs.mkdirSync(OUT, { recursive: true });
const which = process.argv[2] || "all";
const b = await launch();
const rows = [];

async function flatShare(pg, buf) {
  return pg.evaluate(async (b64) => {
    const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
    const c = new OffscreenCanvas(img.width, img.height), x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, img.width, img.height).data, m = new Map();
    for (let i = 0; i < d.length; i += 16) { const k = (d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4); m.set(k, (m.get(k) || 0) + 1); }
    return Math.max(...m.values()) / (d.length / 16);
  }, buf.toString("base64"));
}

async function page(path, vw, vh, stops) {
  const ctx = await b.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1, isMobile: vw < 500, hasTouch: vw < 500 });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  pg.on("console", (m) => m.type() === "error" && errs.push("console: " + m.text()));
  pg.on("response", (r) => r.status() >= 400 && errs.push(`http ${r.status()} ${r.url()}`));
  await pg.goto(BASE + path, { waitUntil: "load" });
  await pg.waitForTimeout(+(process.env.WAIT || 3500));
  const name = (path === "/" ? "home" : path.slice(1)) + "-" + vw;
  const H = await pg.evaluate(() => document.documentElement.scrollHeight);
  for (const s of stops) {
    const y = typeof s === "number" && s <= 1 ? Math.round(s * (H - vh)) : s;
    await pg.evaluate((y) => window.scrollTo(0, y), y);
    await pg.waitForTimeout(1300);
    const file = `${OUT}/${name}${stops.length > 1 ? "-" + String(stops.indexOf(s)).padStart(2, "0") : ""}.png`;
    const buf = await pg.screenshot({ path: file });
    const f = await flatShare(pg, buf);
    rows.push(`${file.padEnd(40)} y=${String(y).padStart(6)}  flat ${(f * 100).toFixed(0).padStart(3)}%${f > 0.6 ? "  FAIL near-empty" : ""}`);
  }
  if (stops.length === 1) {
    await pg.evaluate(() => document.querySelectorAll(".rise").forEach((e) => e.classList.add("in")));
    await pg.screenshot({ path: `${OUT}/${name}-full.png`, fullPage: true });
  }
  const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
  rows.push(`${name.padEnd(16)} scrollWidth ${sw} (viewport ${vw})${sw > vw ? " OVERFLOW" : ""}  errors ${errs.length}${errs.length ? " " + errs.join(" | ").slice(0, 400) : ""}`);
  await ctx.close();
}

if (which !== "pages") {
  await page("/", 1440, 900, [0, 0.07, 0.13, 0.19, 0.25, 0.33, 0.45, 0.6, 0.78, 1]);
  await page("/", 390, 844, [0, 0.08, 0.16, 0.26, 0.38, 0.55, 0.75, 1]);
}
if (which !== "home") for (const p of ["/app", "/verify", "/docs", "/status", "/manifesto", "/nope"]) for (const [w, h] of [[1440, 900], [390, 844]]) await page(p, w, h, [0]);
await b.close();
console.log(rows.join("\n"));
