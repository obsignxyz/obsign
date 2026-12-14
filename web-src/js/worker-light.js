// PERF 1: the hero light runs here, on an OffscreenCanvas handed over by the page (fx-light.js mountLight). Context
// creation, shader compiles and every frame happen off the page's main thread. The page says when to run (hero on
// screen, tab visible) and which quality tier to use; this worker reports its frame intervals back so the page's one
// adaptive-quality judge (fx-loop.js) sees them.
import { createHeroGL } from "./fx-light-gl.js";

let hero = null, on = false, raf = 0, last = 0, lastDraw = 0, tier = { fps: 60, dpr: 1.25, motes: 1, shafts: true }, dims = [1, 1, 1];
let ivs = [];

function tick(now) {
  raf = 0;
  if (!on || !hero) { last = 0; return; }
  if (last) ivs.push([performance.timeOrigin + now, now - last]);
  last = now;
  const cap = tier.fps || 60;
  if (cap >= 60 || !lastDraw || now - lastDraw >= 1000 / cap - 4) { lastDraw = now; hero.frame(now / 1000); }
  if (ivs.length >= 30) { postMessage({ type: "iv", list: ivs }); ivs = []; }
  raf = requestAnimationFrame(tick);
}
const start = () => { if (!raf && on && hero) { last = 0; raf = requestAnimationFrame(tick); } };

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === "init") {
    tier = m.tier; dims = m.dims;
    try { hero = await createHeroGL(m.canvas, { count: m.count }); } catch { hero = null; }
    if (!hero) { postMessage({ type: "fail" }); return; }
    hero.resize(...dims, tier);
    hero.frame(performance.now() / 1000);
    postMessage({ type: "ready" });
    start();
  } else if (m.type === "size") { dims = m.dims; hero?.resize(...dims, tier); }
  else if (m.type === "tier") { tier = m.tier; dims = m.dims; hero?.resize(...dims, tier); }
  else if (m.type === "run") { on = m.on; if (on) start(); else { if (raf) cancelAnimationFrame(raf); raf = 0; last = 0; } }
};
