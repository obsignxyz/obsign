// The hero light, PERF 1: the same lights and dust as POLISH 1 (fx-light-still.js keeps the Canvas 2D maths, used for
// the still frame on phones / low power), now drawn by the GPU in ONE WebGL2 canvas behind the figure.
//   1. Once per resize, every light layer (8 beams, 2 streak layers inside the main beam, the warm bounce glow) is
//      rendered into one small atlas texture by a shader (the same beam formula, so nothing is computed per pixel on the
//      CPU and there is no long task at start-up).
//   2. Every frame, one full-screen pass at HALF resolution adds the 11 layers with their own breathing / sway / fade
//      (uniforms only) into a buffer; a second pass adds that buffer to the canvas (soft light, upscaling is invisible).
//   3. All dust (about 1,300-1,700 motes in the beams + the big soft motes near the edges) is ONE static points buffer:
//      position, drift, respawn, lighting by every beam, twinkle and glints are computed in the vertex shader from the
//      time. JS per frame = ~40 uniforms, two draw calls.
// The canvas is premultiplied and drawn additively, so it needs no CSS blend mode (it only adds light to the dark room).
// Glints on the crown and mask and the rim sweep are CSS / Web Animations on the compositor (mountGlints, mountRim).
// Pixel ratio min(devicePixelRatio, 1.25) and <= 3.5 Mpx; adaptive tiers (fx-loop.js) lower fps, motes, shafts, dpr.
// The renderer itself is fx-light-gl.js; it runs in worker-light.js on an OffscreenCanvas (main thread free).
import { smallPixels } from "./gl-util.js";
import { addJob, quality, onQuality, warm, feed } from "./fx-loop.js";
import { createHeroGL } from "./fx-light-gl.js";

const TAU = Math.PI * 2;
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// ------------------------------------------------------------------ the WebGL light: in a Worker when possible
/** Mounts the WebGL hero light on `canvas`. Preferred: the canvas is handed to a Worker (OffscreenCanvas) that owns
 *  the WebGL context, compiles the shaders and draws every frame, so the page's main thread does none of it (no GPU
 *  waits at start-up, no per-frame JS). The page still decides when it runs (on screen, tab visible) and at which
 *  quality tier; the worker sends its frame intervals back to the one adaptive-quality judge (fx-loop.js).
 *  Fallback without OffscreenCanvas: the same renderer on the page's one rAF. Resolves false without WebGL2 (the
 *  caller paints a still frame instead). */
export async function mountLight(canvas, { count = 1300 } = {}) {
  const host = canvas.parentElement;
  const dims = () => { const r = host.getBoundingClientRect(); return [r.width, r.height, devicePixelRatio || 1]; };
  let rt = 0;
  const onResize = (fn) => addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(fn, 150); });
  if (canvas.transferControlToOffscreen && typeof OffscreenCanvas !== "undefined") {
    const off = canvas.transferControlToOffscreen();
    const w = new Worker("/js/worker-light.js", { type: "module" });
    const ok = await new Promise((res) => {
      w.onmessage = (e) => { const m = e.data; if (m.type === "ready") res(true); else if (m.type === "fail") res(false); else if (m.type === "iv") feed(m.list); };
      w.onerror = () => res(false);
      w.postMessage({ type: "init", canvas: off, count, dims: dims(), tier: quality() }, [off]);
    });
    if (!ok) { w.terminate(); canvas.replaceWith(canvas.cloneNode()); return false; } // a transferred canvas cannot draw 2D
    let visible = false;
    const run = () => w.postMessage({ type: "run", on: visible && !document.hidden });
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) warm(); run(); }).observe(host);
    document.addEventListener("visibilitychange", run);
    onResize(() => w.postMessage({ type: "size", dims: dims() }));
    onQuality((q) => w.postMessage({ type: "tier", tier: q, dims: dims() }));
    canvas.classList.add("gl");
    return true;
  }
  const hero = await createHeroGL(canvas, { count }).catch(() => null);
  if (!hero) return false;
  const size = () => hero.resize(...dims(), quality());
  size();
  onResize(size);
  onQuality(size);
  const job = addJob(host, (t) => hero.frame(t));
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); job.stop(); canvas.style.display = "none"; });
  canvas.classList.add("gl");
  return true;
}

// ------------------------------------------------------------------ CSS parts (all devices, compositor only)
// a four-point flare: hot core + thin horizontal and vertical streaks (the old canvas sprite, as an image once)
function flareURL(r = 40) {
  const c = document.createElement("canvas");
  c.width = c.height = r * 2;
  const g = c.getContext("2d", { willReadFrequently: true }); // CPU canvas: toDataURL without a GPU readback
  const core = g.createRadialGradient(r, r, 0, r, r, r * 0.32);
  core.addColorStop(0, "rgba(255,252,240,1)"); core.addColorStop(0.35, "rgba(255,230,180,.55)"); core.addColorStop(1, "rgba(255,200,120,0)");
  g.fillStyle = core; g.fillRect(0, 0, r * 2, r * 2);
  for (const [w, h] of [[r * 2, r * 0.07], [r * 0.07, r * 1.5]]) {
    const lg = w > h ? g.createLinearGradient(0, 0, r * 2, 0) : g.createLinearGradient(0, r - h / 2, 0, r + h / 2);
    lg.addColorStop(0, "rgba(255,220,160,0)"); lg.addColorStop(0.5, "rgba(255,244,220,.85)"); lg.addColorStop(1, "rgba(255,220,160,0)");
    g.fillStyle = lg; g.fillRect(r - w / 2, r - h / 2, w, h);
  }
  return c.toDataURL("image/png");
}
// the glint spots: the brightest pixels of the crown and mask, a few apart (read once from a 160 px copy)
async function findGlints(fig) {
  const GW = 160, GH = Math.round(GW * fig.naturalHeight / fig.naturalWidth);
  const px = await smallPixels(fig, GW, GH), cand = [];
  seed = 29;
  for (let y = Math.round(GH * 0.07); y < GH * 0.6; y++) for (let x = 0; x < GW; x++) {
    const k = (y * GW + x) * 4;
    if (px[k + 3] < 250) continue;
    const L = 0.3 * px[k] + 0.59 * px[k + 1] + 0.11 * px[k + 2], warm = px[k] - px[k + 2];
    const s = L > 200 ? L : warm > 40 && L > 130 ? L * 1.15 : 0;
    if (s) cand.push([s + rnd() * 30, x / GW, y / GH]);
  }
  cand.sort((a, b) => b[0] - a[0]);
  const out = [];
  for (const [, u, v] of cand) {
    if (out.length >= 22) break;
    if (out.every((o) => Math.hypot(o.u - u, (o.v - v) * 1.1) > 0.05)) out.push({ u, v, P: 3.5 + rnd() * 6, ph: rnd(), r: 0.75 + rnd() * 0.6, face: v > 0.3 && v < 0.55 && Math.abs(u - 0.49) < 0.12 });
  }
  return out;
}
const pauseOffscreen = (el, anims) => new IntersectionObserver(([e]) => anims.forEach((a) => (e.isIntersecting ? a.play() : a.pause()))).observe(el);

/** Glints flash on the crown and mask, each once per its own period: 22 small elements, opacity + scale only. */
export async function mountGlints(stage, fig) {
  if (!fig.complete || !fig.naturalWidth) await fig.decode();
  const wrap = document.createElement("div");
  wrap.className = "glints"; wrap.setAttribute("aria-hidden", "true");
  wrap.style.setProperty("--flare", `url(${flareURL()})`);
  const setK = () => wrap.style.setProperty("--gk", Math.max(0.6, fig.getBoundingClientRect().height / 820).toFixed(3));
  setK(); addEventListener("resize", setK);
  const anims = [];
  // k = sin(pi * u / 0.12) over the first 12% of the period, then dark; size 0.5 + 0.5k
  const kf = [];
  for (let i = 0; i <= 8; i++) { const u = (i / 8) * 0.12, k = Math.sin(Math.PI * u / 0.12); kf.push({ offset: u, opacity: k, transform: `scale(${(0.5 + 0.5 * k).toFixed(3)})` }); }
  kf.push({ offset: 1, opacity: 0, transform: "scale(.5)" });
  for (const g of await findGlints(fig)) {
    const el = document.createElement("i"), b = document.createElement("b");
    const r = (g.face ? 15 : 11) * g.r;
    el.style.cssText = `left:${(g.u * 100).toFixed(2)}%;top:${(g.v * 100).toFixed(2)}%;--gs:${(2 * r).toFixed(1)};opacity:${g.face ? 0.9 : 0.6};rotate:${(0.2 + g.ph * 0.6).toFixed(3)}rad`;
    el.append(b); wrap.append(el);
    anims.push(b.animate(kf, { duration: g.P * 1000, iterations: Infinity, delay: -g.ph * g.P * 1000 }));
  }
  (fig.parentElement.tagName === "PICTURE" ? fig.parentElement : fig).after(wrap);
  pauseOffscreen(wrap, anims);
  return true;
}

/** The rim light sweeps the crown and mask on an 18 s loop (was --lx/--ly set by JS every frame): a radial highlight
 *  moves inside the figure-shaped masks with transform only; its strength breathes with opacity only. */
export function mountRim(rim) {
  rim.innerHTML = `<div class="ri"><i class="sheen"><b></b></i><i class="edge"><b></b></i></div>`;
  // the old gradient was "circle at lx ly" sized to the farthest corner of the rim box (aspect 1728 / 1924), so its
  // radius grows as it moves off-centre: translate + scale reproduce it exactly
  const w = 1728 / 1924, h = 1, R0 = Math.hypot(0.5 * w, 0.75 * h);
  const kf = [];
  for (let i = 0; i <= 72; i++) {
    const t = (i / 72) * 18, sw = Math.sin((t / 18) * TAU), lift = Math.sin((t / 18) * TAU * 2 + 1);
    const lx = 0.5 + sw * 0.3, ly = 0.25 + lift * 0.06;
    const R = Math.hypot(Math.max(lx, 1 - lx) * w, Math.max(ly, 1 - ly) * h);
    kf.push({ offset: i / 72, transform: `translate(${(((lx - 0.5) * w) / (2 * R0)) * 100}%, ${(((ly - 0.25) * h) / (2 * R0)) * 100}%) scale(${(R / R0).toFixed(4)})` });
  }
  const anims = [...rim.querySelectorAll("b")].map((b) => b.animate(kf, { duration: 18000, iterations: Infinity, delay: -8000 }));
  const ok = [];
  const P = TAU / 0.37 * 1000; // --li = 0.62 + 0.22 * (0.5 + 0.5 sin(0.37 t))
  for (let i = 0; i <= 24; i++) { const t = (i / 24) * (P / 1000); ok.push({ offset: i / 24, opacity: (0.62 + 0.22 * (0.5 + 0.5 * Math.sin(t * 0.37))).toFixed(3) }); }
  anims.push(rim.firstChild.animate(ok, { duration: P, iterations: Infinity }));
  pauseOffscreen(rim, anims);
}
