// Placeholder images for img/ until the owner's Gemini images arrive. Drawn in a headless Chrome canvas: grainy
// monochrome plates, god-ray beams, a dim masked figure. Never overwrites a real image: a file is (re)drawn only when it
// is missing or still listed in img/PLACEHOLDERS.json. Drop a real file with the same name and it wins; the build
// (scripts/build-web.mjs) copies img/ to web/img/ and the list shrinks by itself.
// node scripts/placeholders.mjs [--force]
import fs from "node:fs";
import path from "node:path";
import { launch } from "./browser.mjs";

const IMG = path.resolve("img");
// img/owner/ holds the owner's real images: this script never reads, writes or deletes anything in it
const OWNER = path.join(IMG, "owner");
const guard = (f) => { if (path.resolve(IMG, f).startsWith(OWNER)) throw new Error("refusing to touch img/owner/" + f); return f; };
fs.mkdirSync(IMG, { recursive: true });
const listFile = path.join(IMG, "PLACEHOLDERS.json");
const list = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, "utf8")) : {};
const JOBS = [
  ["hero-mask.jpg", 1920, 1080], ["hero-mask-cut.png", 1920, 1080], ["seal-detail.jpg", 1200, 1500], ["vortex.jpg", 1200, 1500],
  ["plate-1.jpg", 800, 1000], ["plate-2.jpg", 800, 1000], ["plate-3.jpg", 800, 1000], ["plate-4.jpg", 800, 1000],
];
// a listed file only counts as a placeholder while its size still matches what this script wrote
const isPh = (f) => list[f] && fs.existsSync(path.join(IMG, f)) && fs.statSync(path.join(IMG, f)).size === list[f].size;
for (const f of Object.keys(list)) if (!isPh(f) && fs.existsSync(path.join(IMG, f))) delete list[f];
const todo = JOBS.map(([f, ...r]) => [guard(f), ...r]).filter(([f]) => !fs.existsSync(path.join(IMG, f)) || (process.argv.includes("--force") && isPh(f)));
if (!todo.length) { console.log("all images are real files, nothing to draw"); process.exit(0); }

const DRAW = String.raw`
// ---------- helpers
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const reseed = (s) => (seed = s);
function grain(ctx, w, h, amt, s = 99) {
  reseed(s);
  const d = ctx.getImageData(0, 0, w, h), p = d.data;
  for (let i = 0; i < p.length; i += 4) { if (!p[i + 3]) continue; const n = (rnd() - 0.5) * amt; p[i] += n; p[i + 1] += n; p[i + 2] += n; }
  ctx.putImageData(d, 0, 0);
}
function vignette(ctx, w, h, k = 0.85) {
  const g = ctx.createRadialGradient(w / 2, h * 0.42, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
  g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0," + k + ")");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}
function dust(ctx, n, x0, y0, x1, y1, r0, r1, a, col = "236,230,218") {
  for (let i = 0; i < n; i++) {
    const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0), r = r0 + Math.pow(rnd(), 3) * (r1 - r0);
    ctx.fillStyle = "rgba(" + col + "," + (a * (0.3 + rnd() * 0.7)).toFixed(3) + ")";
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  }
}
function beams(ctx, w, h, ox, oy, list, blur) {
  ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.filter = "blur(" + blur + "px)";
  for (const [ang, spread, a, len] of list) {
    const L = len * h, a0 = ang - spread, a1 = ang + spread;
    const g = ctx.createLinearGradient(ox, oy, ox + Math.sin(ang) * L, oy + Math.cos(ang) * L);
    g.addColorStop(0, "rgba(220,232,226," + a + ")"); g.addColorStop(0.55, "rgba(200,214,208," + a * 0.45 + ")"); g.addColorStop(1, "rgba(200,214,208,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(ox, oy);
    ctx.lineTo(ox + Math.sin(a0) * L, oy + Math.cos(a0) * L); ctx.lineTo(ox + Math.sin(a1) * L, oy + Math.cos(a1) * L); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
function sepia(ctx, w, h) {
  // monochrome warm tone: map luminance onto charcoal -> bone
  const d = ctx.getImageData(0, 0, w, h), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const l = (p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11) / 255;
    p[i] = 21 + l * (236 - 21); p[i + 1] = 20 + l * (226 - 20); p[i + 2] = 19 + l * (206 - 19);
  }
  ctx.putImageData(d, 0, 0);
}

// ---------- the masked figure (hero). Coordinates in a 1920x1080 frame, head centred at x 960.
function room(ctx, w, h) {
  const g = ctx.createRadialGradient(960, 120, 40, 960, 520, 1200);
  g.addColorStop(0, "#26332f"); g.addColorStop(0.35, "#121b19"); g.addColorStop(1, "#060908");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // architecture: pilasters and an arch, barely there
  ctx.save(); ctx.globalAlpha = 0.5;
  for (const [x, wd] of [[250, 90], [470, 60], [1390, 60], [1580, 90]]) {
    const pg = ctx.createLinearGradient(x, 0, x + wd, 0);
    pg.addColorStop(0, "rgba(40,54,50,.0)"); pg.addColorStop(0.3, "rgba(52,68,63,.55)"); pg.addColorStop(1, "rgba(10,14,13,.0)");
    ctx.fillStyle = pg; ctx.fillRect(x, 0, wd, h);
  }
  ctx.strokeStyle = "rgba(70,90,84,.35)"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(960, 420, 520, Math.PI, 0); ctx.stroke();
  ctx.beginPath(); ctx.arc(960, 420, 560, Math.PI, 0); ctx.stroke();
  ctx.restore();
  // floor glow
  const f = ctx.createRadialGradient(960, 1080, 10, 960, 1080, 700);
  f.addColorStop(0, "rgba(60,74,68,.35)"); f.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = f; ctx.fillRect(0, 600, w, 480);
}
function body(ctx) {
  // the red cloth: shoulders down to the frame edge
  ctx.save();
  const g = ctx.createLinearGradient(0, 470, 0, 1080);
  g.addColorStop(0, "#7a1616"); g.addColorStop(0.3, "#4a0c0d"); g.addColorStop(1, "#120404");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(905, 455); ctx.bezierCurveTo(850, 520, 720, 540, 650, 610); ctx.bezierCurveTo(590, 680, 560, 900, 520, 1080);
  ctx.lineTo(1400, 1080); ctx.bezierCurveTo(1360, 900, 1330, 680, 1270, 610); ctx.bezierCurveTo(1200, 540, 1070, 520, 1015, 455); ctx.closePath(); ctx.fill();
  // folds
  ctx.filter = "blur(6px)"; ctx.lineCap = "round";
  for (const [x0, x1, a, wd] of [[820, 700, 0.35, 26], [900, 860, 0.25, 18], [1040, 1110, 0.3, 22], [1110, 1240, 0.35, 28], [760, 600, 0.3, 30], [960, 980, 0.2, 14]]) {
    ctx.strokeStyle = "rgba(20,2,2," + a + ")"; ctx.lineWidth = wd;
    ctx.beginPath(); ctx.moveTo(x0, 600); ctx.bezierCurveTo(x0 - 20, 760, x1 + 30, 880, x1, 1080); ctx.stroke();
    ctx.strokeStyle = "rgba(200,60,50," + a * 0.45 + ")"; ctx.lineWidth = wd * 0.35;
    ctx.beginPath(); ctx.moveTo(x0 + 22, 600); ctx.bezierCurveTo(x0 + 2, 760, x1 + 52, 880, x1 + 22, 1080); ctx.stroke();
  }
  ctx.filter = "none";
  // gold collar
  const c = ctx.createLinearGradient(860, 0, 1060, 0);
  c.addColorStop(0, "#4a3612"); c.addColorStop(0.5, "#d8b464"); c.addColorStop(1, "#4a3612");
  ctx.strokeStyle = c; ctx.lineWidth = 12;
  ctx.beginPath(); ctx.ellipse(960, 478, 92, 30, 0, 0.1, Math.PI - 0.1); ctx.stroke();
  for (let i = 0; i < 9; i++) { const t = 0.25 + i * 0.33; ctx.fillStyle = "#e6c77a"; ctx.beginPath(); ctx.arc(960 + Math.cos(t) * 92, 478 + Math.sin(t) * 30, 4, 0, 7); ctx.fill(); }
  ctx.restore();
}
function head(ctx, cut) {
  ctx.save();
  if (!cut) {
  // hood: red cloth over the head
  const hg = ctx.createRadialGradient(960, 240, 20, 960, 360, 230);
  hg.addColorStop(0, "#a3231f"); hg.addColorStop(0.6, "#5e1011"); hg.addColorStop(1, "#250606");
  ctx.fillStyle = hg;
  ctx.beginPath(); ctx.moveTo(960, 170); ctx.bezierCurveTo(1060, 170, 1100, 260, 1100, 360); ctx.bezierCurveTo(1100, 420, 1130, 470, 1170, 520); ctx.bezierCurveTo(1060, 510, 860, 510, 750, 520); ctx.bezierCurveTo(790, 470, 820, 420, 820, 360); ctx.bezierCurveTo(820, 260, 860, 170, 960, 170); ctx.fill();
  // neck shadow
  ctx.fillStyle = "#0d0807"; ctx.beginPath(); ctx.ellipse(960, 448, 60, 40, 0, 0, 7); ctx.fill();
  }
  // the mask
  const mg = ctx.createRadialGradient(935, 270, 10, 960, 330, 150);
  mg.addColorStop(0, "#f3ecde"); mg.addColorStop(0.45, "#cfc6b5"); mg.addColorStop(0.85, "#6e665b"); mg.addColorStop(1, "#2b2622");
  ctx.fillStyle = mg; ctx.beginPath(); ctx.ellipse(960, 330, 88, 118, 0, 0, 7); ctx.fill();
  // brow ridge + nose
  ctx.filter = "blur(3px)";
  ctx.strokeStyle = "rgba(255,250,240,.55)"; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(960, 300); ctx.lineTo(958, 368); ctx.stroke();
  ctx.strokeStyle = "rgba(60,50,40,.55)"; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.moveTo(968, 304); ctx.lineTo(972, 372); ctx.stroke();
  ctx.filter = "none";
  // eyes: almond voids
  ctx.fillStyle = "#070505";
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(960 + s * 36, 306, 24, 9, s * -0.18, 0, 7); ctx.fill(); }
  // mouth slit
  ctx.strokeStyle = "rgba(20,14,12,.8)"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(944, 404); ctx.lineTo(976, 404); ctx.stroke();
  // gold filigree on the brow
  ctx.strokeStyle = "rgba(184,145,63,.85)"; ctx.lineWidth = 2.2;
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(960, 268); ctx.bezierCurveTo(960 + s * 20, 250, 960 + s * 48, 262, 960 + s * 62, 284); ctx.stroke();
    ctx.beginPath(); ctx.arc(960 + s * 62, 290, 6, 0, 7); ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(960, 262, 5, 0, 7); ctx.stroke();
  // crown
  const cg = ctx.createLinearGradient(870, 0, 1050, 0);
  cg.addColorStop(0, "#5a4216"); cg.addColorStop(0.35, "#e2c27a"); cg.addColorStop(0.55, "#fff0c4"); cg.addColorStop(0.75, "#b8913f"); cg.addColorStop(1, "#4a3410");
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.moveTo(872, 222);
  const pts = [[872, 222], [880, 150], [912, 196], [935, 122], [960, 186], [985, 122], [1008, 196], [1040, 150], [1048, 222]];
  for (const [x, y] of pts) ctx.lineTo(x, y);
  ctx.quadraticCurveTo(960, 238, 872, 222); ctx.fill();
  ctx.fillStyle = "#f6dc96";
  for (const [x, y] of [[880, 146], [935, 117], [985, 117], [1040, 146]]) { ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); }
  ctx.fillStyle = "#9e1b1b"; ctx.beginPath(); ctx.arc(960, 210, 9, 0, 7); ctx.fill();
  ctx.fillStyle = "rgba(255,240,200,.9)"; ctx.beginPath(); ctx.arc(957, 207, 2.5, 0, 7); ctx.fill();
  ctx.restore();
}
function glow(ctx) {
  ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.filter = "blur(40px)";
  ctx.fillStyle = "rgba(240,210,140,.16)"; ctx.beginPath(); ctx.ellipse(960, 175, 150, 60, 0, 0, 7); ctx.fill();
  ctx.fillStyle = "rgba(255,250,240,.08)"; ctx.beginPath(); ctx.ellipse(940, 280, 60, 70, 0, 0, 7); ctx.fill();
  ctx.restore();
}
function lowKey(f, w, h) {
  // light only from above: darken everything away from the crown, then pull the colour down
  const x = f.getContext("2d", { willReadFrequently: true });
  x.globalCompositeOperation = "source-atop";
  const g = x.createRadialGradient(960, 140, 30, 960, 420, 820);
  g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(0.28, "rgba(0,0,0,.12)"); g.addColorStop(0.55, "rgba(0,0,0,.55)"); g.addColorStop(1, "rgba(0,0,0,.9)");
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  x.globalCompositeOperation = "source-over";
  const d = x.getImageData(0, 0, w, h), p = d.data;
  for (let i = 0; i < p.length; i += 4) { const l = p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11; p[i] = p[i] * 0.72 + l * 0.28; p[i + 1] = p[i + 1] * 0.72 + l * 0.28; p[i + 2] = p[i + 2] * 0.72 + l * 0.28 + 3; }
  x.putImageData(d, 0, 0);
}
function hero(ctx, w, h, cut) {
  const f = document.createElement("canvas"); f.width = w; f.height = h;
  const fx = f.getContext("2d", { willReadFrequently: true });
  if (!cut) body(fx);
  head(fx, cut); if (!cut) glow(fx); lowKey(f, w, h);
  if (!cut) {
    room(ctx, w, h);
    beams(ctx, w, h, 960, -260, [[0, 0.07, 0.3, 1.3], [-0.2, 0.035, 0.16, 1.2], [0.19, 0.045, 0.18, 1.25], [-0.4, 0.03, 0.1, 1.1], [0.38, 0.03, 0.1, 1.1], [0.07, 0.02, 0.2, 1.3], [-0.08, 0.015, 0.18, 1.3]], 18);
    reseed(3); dust(ctx, 1400, 520, 0, 1400, 1080, 0.6, 3.2, 0.55);
  }
  ctx.filter = "blur(1.6px)"; ctx.drawImage(f, 0, 0); ctx.filter = "none";
  if (!cut) {
    // light falls over the figure too, with dust caught in it
    beams(ctx, w, h, 960, -260, [[0, 0.05, 0.1, 1.3], [0.12, 0.012, 0.08, 1.3]], 26);
    reseed(4); ctx.save(); ctx.globalCompositeOperation = "lighter"; dust(ctx, 500, 700, 0, 1220, 900, 0.5, 2.2, 0.35); ctx.restore();
    vignette(ctx, w, h, 0.88);
  }
  grain(ctx, w, h, 30, 5);
  if (cut) {
    // keep only the head and crown: fade out below the collar so the title can run over the shoulders
    ctx.globalCompositeOperation = "destination-in";
    const g = ctx.createLinearGradient(0, 452, 0, 470);
    g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "source-over";
  }
}

// ---------- seal-detail: the mask, its right half dissolving into particles
function sealDetail(ctx, w, h) {
  ctx.fillStyle = "#0b0b0a"; ctx.fillRect(0, 0, w, h);
  beams(ctx, w, h, w * 0.5, -300, [[0, 0.09, 0.16, 1.5], [0.18, 0.04, 0.08, 1.4]], 26);
  const cx = w * 0.5, cy = h * 0.46, rx = 260, ry = 350;
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, cx + 10, h); ctx.clip();
  const mg = ctx.createRadialGradient(cx - 80, cy - 120, 20, cx, cy, 420);
  mg.addColorStop(0, "#f5efe2"); mg.addColorStop(0.5, "#bdb4a3"); mg.addColorStop(1, "#1d1b18");
  ctx.fillStyle = mg; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, 7); ctx.fill();
  ctx.fillStyle = "#050404"; ctx.beginPath(); ctx.ellipse(cx - 105, cy - 60, 70, 26, 0.18, 0, 7); ctx.fill();
  ctx.restore();
  // the other half as particles sampled on the ellipse, drifting right
  reseed(11);
  for (let i = 0; i < 9000; i++) {
    const a = rnd() * Math.PI - Math.PI / 2, rr = Math.sqrt(rnd());
    let x = cx + Math.cos(a) * rx * rr, y = cy + Math.sin(a) * ry * rr;
    const t = (x - cx) / rx; // 0 at seam, 1 at the edge
    x += Math.pow(rnd(), 2) * 520 * t * t + rnd() * 30 * t; y += (rnd() - 0.5) * 140 * t * t;
    const eye = Math.hypot((x - (cx + 105)) / 70, (y - (cy - 60)) / 26) < 1 && t < 0.5;
    if (eye) continue;
    const l = 0.85 - t * 0.5;
    ctx.fillStyle = "rgba(236,230,218," + (l * (0.4 + rnd() * 0.6)).toFixed(3) + ")";
    ctx.beginPath(); ctx.arc(x, y, 0.7 + Math.pow(rnd(), 4) * 3.2, 0, 7); ctx.fill();
  }
  reseed(12); dust(ctx, 700, 0, 0, w, h, 0.5, 1.6, 0.35);
  vignette(ctx, w, h, 0.75); sepia(ctx, w, h);
  ctx.filter = "blur(.8px)"; ctx.drawImage(ctx.canvas, 0, 0); ctx.filter = "none";
  grain(ctx, w, h, 30, 8);
}

// ---------- vortex: streams of glyphs and particles spiralling into a centre, a tiny figure before it
function vortex(ctx, w, h) {
  ctx.fillStyle = "#0a0a09"; ctx.fillRect(0, 0, w, h);
  const cx = w * 0.5, cy = h * 0.4;
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, 360);
  core.addColorStop(0, "rgba(250,244,230,.95)"); core.addColorStop(0.12, "rgba(220,210,190,.5)"); core.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = core; ctx.fillRect(0, 0, w, h);
  reseed(21);
  ctx.font = "15px monospace"; const HEX = "0123456789abcdef";
  for (let i = 0; i < 16000; i++) {
    const arm = i % 5, t = rnd(), r = 30 + Math.pow(t, 0.8) * 900;
    const a = arm * (Math.PI * 2 / 5) + Math.log(r) * 2.3 + (rnd() - 0.5) * 0.35;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * 0.62;
    const al = Math.max(0, 0.9 - t * 0.75) * (0.3 + rnd() * 0.7);
    ctx.fillStyle = "rgba(236,230,218," + al.toFixed(3) + ")";
    if (i % 9 === 0 && r > 140) ctx.fillText(HEX[(i * 7) % 16], x, y);
    else { ctx.beginPath(); ctx.arc(x, y, 0.6 + Math.pow(rnd(), 5) * 2.6 * (1 - t * 0.5), 0, 7); ctx.fill(); }
  }
  // floor
  const fl = ctx.createLinearGradient(0, h * 0.78, 0, h);
  fl.addColorStop(0, "rgba(10,10,9,0)"); fl.addColorStop(0.3, "rgba(10,10,9,.92)"); fl.addColorStop(1, "#080807");
  ctx.fillStyle = fl; ctx.fillRect(0, h * 0.74, w, h);
  // the tiny figure
  const fx = cx, fy = h * 0.83;
  const pool = ctx.createRadialGradient(fx, fy - 20, 4, fx, fy - 20, 260);
  pool.addColorStop(0, "rgba(220,212,196,.55)"); pool.addColorStop(0.5, "rgba(160,152,140,.18)"); pool.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = pool; ctx.fillRect(fx - 300, fy - 300, 600, 560);
  ctx.fillStyle = "#050505";
  ctx.beginPath(); ctx.arc(fx, fy - 46, 6.5, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.moveTo(fx - 9, fy - 38); ctx.lineTo(fx + 9, fy - 38); ctx.lineTo(fx + 7, fy - 8); ctx.lineTo(fx + 5, fy + 14); ctx.lineTo(fx + 1, fy + 14); ctx.lineTo(fx, fy - 6); ctx.lineTo(fx - 1, fy + 14); ctx.lineTo(fx - 5, fy + 14); ctx.lineTo(fx - 7, fy - 8); ctx.closePath(); ctx.fill();
  ctx.save(); ctx.globalAlpha = 0.25; ctx.filter = "blur(4px)"; ctx.fillRect(fx - 2, fy + 14, 3, 60); ctx.restore();
  vignette(ctx, w, h, 0.7); sepia(ctx, w, h);
  ctx.filter = "blur(.7px)"; ctx.drawImage(ctx.canvas, 0, 0); ctx.filter = "none";
  grain(ctx, w, h, 30, 9);
}

// ---------- plates: celestial diagrams, one per page
function plate(ctx, w, h, k) {
  ctx.fillStyle = "#0d0c0b"; ctx.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h * 0.48;
  // a soft light on the subject, so every plate has one lit object
  const lg = ctx.createRadialGradient(cx, cy - 40, 0, cx, cy - 40, 460);
  lg.addColorStop(0, "rgba(236,230,218,.16)"); lg.addColorStop(1, "rgba(236,230,218,0)");
  ctx.fillStyle = lg; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(236,230,218,.7)"; ctx.fillStyle = "rgba(236,230,218,.95)"; ctx.lineWidth = 1.6;
  reseed(40 + k);
  if (k === 1) { // App: orbits around a small sealed disc
    for (let i = 1; i <= 6; i++) { ctx.globalAlpha = 0.25 + i * 0.08; ctx.beginPath(); ctx.ellipse(cx, cy, 55 * i, 55 * i * 0.42, -0.3, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(cx + Math.cos(i * 1.7) * 55 * i, cy + Math.sin(i * 1.7) * 55 * i * 0.42, 3 + i % 3, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1; const g = ctx.createRadialGradient(cx - 10, cy - 10, 2, cx, cy, 46); g.addColorStop(0, "#f4eee2"); g.addColorStop(1, "#4a4640"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 44, 0, 7); ctx.fill();
  } else if (k === 2) { // Verify: a lattice, one point checked
    for (let i = -6; i <= 6; i++) for (let j = -8; j <= 8; j++) { const x = cx + i * 48 + j * 17, y = cy + j * 40; ctx.globalAlpha = Math.max(0, 1 - Math.hypot(i, j * 0.8) / 10); ctx.beginPath(); ctx.arc(x, y, 3.4, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 0.8; ctx.beginPath(); ctx.moveTo(cx - 200, cy + 160); ctx.lineTo(cx + 34, cy + 40); ctx.lineTo(cx + 17 + 48, cy - 40); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx + 65, cy - 40, 16, 0, 7); ctx.stroke();
  } else if (k === 3) { // Docs: phases of a moon, a reading table
    for (let i = 0; i < 5; i++) { const y = cy - 300 + i * 150, f = i / 4; ctx.globalAlpha = 0.9; const g = ctx.createRadialGradient(cx - 14, y - 14, 4, cx, y, 58); g.addColorStop(0, "#efe9dc"); g.addColorStop(1, "#57524a"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, y, 56, 0, 7); ctx.fill(); ctx.fillStyle = "#0d0c0b"; ctx.beginPath(); ctx.arc(cx + 112 * f - 30, y, 58, 0, 7); ctx.fill(); ctx.strokeStyle = "rgba(236,230,218,.3)"; ctx.beginPath(); ctx.arc(cx, y, 56, 0, 7); ctx.stroke(); }
  } else { // Manifesto: a figure under a ray-star
    ctx.globalAlpha = 0.6; for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2, r = i % 2 ? 260 : 340; ctx.beginPath(); ctx.moveTo(cx, cy - 120); ctx.lineTo(cx + Math.cos(a) * r, cy - 120 + Math.sin(a) * r); ctx.stroke(); }
    ctx.globalAlpha = 1; const g = ctx.createRadialGradient(cx, cy - 120, 2, cx, cy - 120, 70); g.addColorStop(0, "#fffaf0"); g.addColorStop(1, "rgba(13,12,11,0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy - 120, 70, 0, 7); ctx.fill();
    ctx.fillStyle = "#050505"; ctx.beginPath(); ctx.arc(cx, cy + 200, 14, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(cx - 26, cy + 220); ctx.lineTo(cx + 26, cy + 220); ctx.lineTo(cx + 40, cy + 380); ctx.lineTo(cx - 40, cy + 380); ctx.fill();
  }
  ctx.globalAlpha = 1; dust(ctx, 1600, 0, 0, w, h, 0.4, 1.8, 0.55);
  vignette(ctx, w, h, 0.7); sepia(ctx, w, h);
  ctx.filter = "blur(.7px)"; ctx.drawImage(ctx.canvas, 0, 0); ctx.filter = "none";
  grain(ctx, w, h, 34, 50 + k);
}

window.render = (name, w, h) => {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (name === "hero-mask.jpg") hero(ctx, w, h, false);
  else if (name === "hero-mask-cut.png") hero(ctx, w, h, true);
  else if (name === "seal-detail.jpg") sealDetail(ctx, w, h);
  else if (name === "vortex.jpg") vortex(ctx, w, h);
  else plate(ctx, w, h, +name.match(/\d/)[0]);
  return c.toDataURL(name.endsWith(".png") ? "image/png" : "image/jpeg", 0.8);
};
`;

const b = await launch();
const pg = await b.newPage();
await pg.setContent(`<script>${DRAW}</script>`);
for (const [f, w, h] of todo) {
  const url = await pg.evaluate(([f, w, h]) => window.render(f, w, h), [f, w, h]);
  const buf = Buffer.from(url.split(",")[1], "base64");
  fs.writeFileSync(path.join(IMG, f), buf);
  list[f] = { size: buf.length, note: "procedural placeholder (scripts/placeholders.mjs); replace with the real image, same name" };
  console.log(f, w + "x" + h, Math.round(buf.length / 1024) + "k");
}
await b.close();
fs.writeFileSync(listFile, JSON.stringify(list, null, 2));
