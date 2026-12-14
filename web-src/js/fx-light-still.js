// PERF 1: this Canvas 2D version now only paints ONE still frame of the hero light, for phones and low-power devices
// (no WebGL there). Desktop uses the WebGL version in fx-light.js; both share the same beams, maths and colours.
// Glints and the rim sweep are CSS on every device (fx-light.js mountGlints / mountRim), so they are skipped here.
// The hero light (POLISH 1, owner change: NO camera, NO pointer; many lights, each animated on its own).
// Two Canvas 2D layers so the figure sits between them:
//   back  = every beam + the warm bounce glow + the dust in the beams (BEHIND the figure and the title)
//   front = glints that sparkle on the crown and mask (sampled from the figure's own bright pixels) + a few big
//           out-of-focus motes near the edges (IN FRONT of the figure)
// Light sources: the wide main beam from the top (soft, spreads into a broad glow behind the shoulders), a slanted
// beam from upper left and one from upper right (lower intensity, different warmth), five thin stray shafts that cross
// each other and fade in and out at their own times, and a low warm bounce glow behind the figure. Each breathes on its
// own clock. Every mote is lit by the sum of all beams at its position, so dust is brighter where beams cross.
// The rim light on the figure (.rim, CSS) gets its position from a slow automatic sweep here, never from the pointer.
// Canvas 2D on purpose (no WebGL on phones). 30 fps cap, backing store <= 1.5 dpr and ~2 Mpx, paused off-screen and in
// hidden tabs. Reduced motion never loads this module (the page shows the static plate).
const TAU = Math.PI * 2;
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function noise1() {
  const tab = Array.from({ length: 256 }, () => rnd());
  return (x) => { const i = Math.floor(x), f = x - i, a = tab[((i % 256) + 256) % 256], b = tab[(((i + 1) % 256) + 256) % 256]; return a + (b - a) * f * f * (3 - 2 * f); };
}

function sprite(r, soft, rim, gold) {
  const c = document.createElement("canvas");
  c.width = c.height = r * 2;
  const g = c.getContext("2d", { willReadFrequently: true }), gr = g.createRadialGradient(r, r, 0, r, r, r);
  if (rim) {
    gr.addColorStop(0, "rgba(255,226,180,.5)"); gr.addColorStop(0.7, "rgba(255,226,180,.56)"); gr.addColorStop(0.86, "rgba(255,220,170,.72)"); gr.addColorStop(1, "rgba(255,220,170,0)");
  } else {
    gr.addColorStop(0, gold ? "rgba(255,226,170,1)" : "rgba(255,248,232,1)"); gr.addColorStop(soft, gold ? "rgba(236,180,96,.6)" : "rgba(255,226,170,.55)"); gr.addColorStop(1, "rgba(220,160,80,0)");
  }
  g.fillStyle = gr; g.fillRect(0, 0, r * 2, r * 2);
  return c;
}
// a four-point flare: hot core + thin horizontal and vertical streaks
function flare(r) {
  const c = document.createElement("canvas");
  c.width = c.height = r * 2;
  const g = c.getContext("2d", { willReadFrequently: true });
  const core = g.createRadialGradient(r, r, 0, r, r, r * 0.32);
  core.addColorStop(0, "rgba(255,252,240,1)"); core.addColorStop(0.35, "rgba(255,230,180,.55)"); core.addColorStop(1, "rgba(255,200,120,0)");
  g.fillStyle = core; g.fillRect(0, 0, r * 2, r * 2);
  for (const [w, h] of [[r * 2, r * 0.07], [r * 0.07, r * 1.5]]) {
    const lg = w > h ? g.createLinearGradient(0, 0, r * 2, 0) : g.createLinearGradient(0, r - h / 2, 0, r + h / 2);
    lg.addColorStop(0, "rgba(255,220,160,0)"); lg.addColorStop(0.5, "rgba(255,244,220,.85)"); lg.addColorStop(1, "rgba(255,220,160,0)");
    g.fillStyle = lg; g.fillRect(r - w / 2, r - h / 2, w, h);
  }
  return c;
}

// the light sources, in stage units (x of W, y of H). dir = angle from straight down (rad, + = toward the right).
// sig = angular half-width, spread = how much wider it gets per screen height, amp = peak alpha, rgb = warmth,
// br = [speed, phase] of its breathing, fade = [period s, phase, duty] for shafts that come and go (null = always on)
export const BEAMS = [
  { id: "main", x: 0.5, y: -0.12, dir: 0, sig: 0.25, spread: 0.7, amp: 0.36, rgb: [255, 218, 160], br: [0.31, 0], fade: null, motes: 0.46, streaks: true },
  { id: "left", x: 0.02, y: -0.16, dir: 0.6, sig: 0.085, spread: 0.45, amp: 0.15, rgb: [236, 226, 206], br: [0.23, 1.7], fade: null, motes: 0.16 },
  { id: "right", x: 0.99, y: -0.12, dir: -0.56, sig: 0.08, spread: 0.45, amp: 0.13, rgb: [255, 196, 128], br: [0.19, 4.1], fade: null, motes: 0.15 },
  { id: "s1", x: 0.3, y: -0.08, dir: 0.24, sig: 0.026, spread: 0.25, amp: 0.14, rgb: [255, 230, 190], br: [0.5, 0.4], fade: [13, 0, 0.55], motes: 0.05 },
  { id: "s2", x: 0.72, y: -0.08, dir: -0.3, sig: 0.022, spread: 0.25, amp: 0.12, rgb: [255, 214, 160], br: [0.43, 2.2], fade: [17, 0.35, 0.5], motes: 0.05 },
  { id: "s3", x: 0.16, y: -0.1, dir: 0.46, sig: 0.018, spread: 0.2, amp: 0.1, rgb: [240, 230, 214], br: [0.37, 3.3], fade: [11, 0.6, 0.45], motes: 0.04 },
  { id: "s4", x: 0.86, y: -0.1, dir: -0.44, sig: 0.02, spread: 0.2, amp: 0.1, rgb: [255, 206, 146], br: [0.29, 5.1], fade: [15, 0.15, 0.5], motes: 0.04 },
  { id: "s5", x: 0.58, y: -0.1, dir: 0.13, sig: 0.016, spread: 0.2, amp: 0.09, rgb: [255, 238, 206], br: [0.47, 1.1], fade: [19, 0.8, 0.42], motes: 0.05 },
];

export function mountLightStill(back, front, { count = 1400, fig = null } = {}) {
  const still = true, rim = null;
  // CPU-backed on purpose: it is painted once, and an accelerated 2D context made the main thread wait ~120 ms for
  // the GPU channel at start-up on phones
  const bx = back.getContext("2d", { willReadFrequently: true }), fx = front?.getContext("2d", { willReadFrequently: true });
  if (!bx) return false;
  const host = back.parentElement;
  const SHARP = sprite(16, 0.32), GOLD = sprite(16, 0.36, false, true), GLOW = sprite(32, 0.18), BOKEH = sprite(48, 0, true), FLARE = flare(40);
  let W = 0, H = 0, K = 1;
  const B = BEAMS.map((b) => ({ ...b }));

  // brightness of one beam at a point, 0..1 (same maths as its drawn layer, so its motes fade at its edge)
  const beamAt = (b, x, y) => {
    const dx = x - b.px, dy = y - b.py, s = Math.sin(b.dir), c = Math.cos(b.dir);
    const along = dx * s + dy * c;
    if (along <= 0) return 0;
    const perp = dx * c - dy * s, r = along / H, sig = b.sig * (1 + b.spread * r);
    const a = Math.atan2(perp, along) / sig;
    return Math.exp(-a * a) * smooth(0.02, 0.24, r) * (1 - 0.6 * smooth(0.45, 1.4, r));
  };
  // its current strength (breathing x fade in/out), recomputed once per frame
  const level = (b, t) => {
    const br = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(t * b.br[0] + b.br[1]) * Math.sin(t * b.br[0] * 0.53 + b.br[1] * 1.7));
    if (!b.fade) return br;
    const [P, ph, duty] = b.fade, u = ((t / P + ph) % 1 + 1) % 1;
    // a soft sine swell over `duty` of the period, dark for the rest
    const on = u < duty ? Math.sin(Math.PI * u / duty) : 0;
    return br * Math.pow(on, 0.8);
  };

  function layer(fn, w, h) {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true }), d = g.createImageData(w, h), p = d.data;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const [r, gg, b, a] = fn((i + 0.5) / w * W, (j + 0.5) / h * H), k = (j * w + i) * 4;
      p[k] = r; p[k + 1] = gg; p[k + 2] = b; p[k + 3] = a;
    }
    g.putImageData(d, 0, 0);
    return c;
  }

  // the figure box in stage px + the glint spots: the brightest pixels of the crown and mask, a few apart
  let F = null, glints = [];
  function figureBox() {
    if (!fig || !fig.naturalWidth) return null;
    const hr = host.getBoundingClientRect(), r = fig.getBoundingClientRect();
    return { x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height };
  }
  function findGlints() {
    if (!fig?.naturalWidth) return [];
    const GW = 160, GH = Math.round(GW * fig.naturalHeight / fig.naturalWidth);
    const c = document.createElement("canvas"); c.width = GW; c.height = GH;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(fig, 0, 0, GW, GH);
    const px = g.getImageData(0, 0, GW, GH).data, cand = [];
    for (let y = Math.round(GH * 0.07); y < GH * 0.6; y++) for (let x = 0; x < GW; x++) {
      const k = (y * GW + x) * 4;
      if (px[k + 3] < 250) continue;
      const L = 0.3 * px[k] + 0.59 * px[k + 1] + 0.11 * px[k + 2], warm = px[k] - px[k + 2];
      // gold edges (warm and bright) and porcelain highlights (very bright)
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

  let streakA = null, streakB = null, bounce = null, build = 0;
  function size() {
    const r = host.getBoundingClientRect();
    W = Math.round(r.width); H = Math.round(r.height);
    K = Math.min(1.5, devicePixelRatio || 1, Math.sqrt(2.0e6 / Math.max(1, W * H)));
    for (const c of [back, front]) if (c) { c.width = Math.round(W * K); c.height = Math.round(H * K); }
    const narrow = W / H < 1;
    for (const b of B) {
      b.px = b.x * W; b.py = b.y * H;
      b.sig = BEAMS.find((o) => o.id === b.id).sig * (narrow ? 1.35 : 1);
    }
    const lw = Math.min(300, Math.round(W / 5)), lh = Math.round(lw * H / W);
    // the main beam is painted now, every other layer one per task afterwards (no long task at start-up);
    // draw() skips a layer until it exists, so the side beams and shafts simply fade in as they arrive
    const gen = ++build;
    const paint = (b) => layer((x, y) => [...b.rgb, Math.round(255 * Math.min(1, beamAt(b, x, y) * b.amp))], lw, lh);
    for (const b of B) b.img = null;
    B[0].img = paint(B[0]);
    const later = [...B.slice(1).map((b) => () => { b.img = paint(b); })];
    // fine streaks inside the main beam, two layers that sway against each other
    const main = B[0];
    const streaks = (s) => {
      seed = s; const n = noise1(), n2 = noise1();
      return layer((x, y) => {
        const ang = Math.atan2(x - main.px, y - main.py), c = beamAt(main, x, y);
        let v = n(ang * 46 + 10) * 0.65 + n2(ang * 113 + 40) * 0.35; v = v * v * v;
        return [255, 226, 178, Math.round(255 * Math.min(1, v * c * 1.1))];
      }, lw, lh);
    };
    streakA = streakB = bounce = null;
    later.push(() => { streakA = streaks(5); }, () => { streakB = streaks(9); });
    // the warm bounce glow, low and behind the figure, so the silhouette separates from the dark room
    later.unshift(() => { bounce = layer((x, y) => {
      const dx = (x - W * 0.5) / (W * (narrow ? 0.5 : 0.3)), dy = (y - H * 0.8) / (H * 0.3);
      const v = Math.exp(-(dx * dx + dy * dy) * 1.6);
      return [255, 160, 88, Math.round(255 * v * 0.2)];
    }, lw, lh); });
    // the still frame itself is painted in three tasks too: beams, then the dust, then the front layer
    later.push(() => draw(8, 0, 1), () => draw(8, 0, 2), () => draw(8, 0, 3));
    const next = () => { if (gen !== build || !later.length) return; later.shift()(); setTimeout(next, 0); };
    setTimeout(next, 0);
    F = figureBox();
    spawnAll();
  }

  // ---------------------------------------------------------------- motes: each belongs to one beam
  let motes = [], fronts = [];
  const pick = () => { let u = rnd() * B.reduce((s, b) => s + b.motes, 0); for (const b of B) { u -= b.motes; if (u <= 0) return b; } return B[0]; };
  function place(m, anywhere) {
    const b = m.b, s = Math.sin(b.dir), c = Math.cos(b.dir);
    for (let tries = 0; tries < 20; tries++) {
      const along = (0.18 + Math.sqrt(rnd()) * 1.05) * H, sig = b.sig * (1 + b.spread * along / H);
      const ang = Math.max(-1.2, Math.min(1.2, gauss() * sig * (b.id === "main" && rnd() < 0.4 ? 2.2 : 0.85))), perp = Math.tan(ang) * along;
      m.x = b.px + along * s + perp * c; m.y = b.py + along * c - perp * s;
      if (m.x > -20 && m.x < W + 20 && m.y > 0 && m.y < H) break;
    }
    if (!anywhere) m.a = 0;
  }
  function mote(depth) {
    const m = { b: pick(), z: depth, vx: 0, vy: 0, a: 1, ph: rnd() * TAU, tw: 0.6 + rnd() * 2.2, gold: rnd() < 0.42 };
    if (depth < 0.1) { m.kind = 2; m.r = 5 + rnd() * 9; m.o = 0.035 + rnd() * 0.05; }
    else if (depth < 0.36) { m.kind = 1; m.r = 1.3 + rnd() * 2; m.o = 0.42 + rnd() * 0.35; }
    else { m.kind = 0; m.r = 0.7 + rnd() * 1.1; m.o = 0.8 + rnd() * 0.2; }
    place(m, true);
    return m;
  }
  function spawnAll() {
    seed = 17;
    const n = Math.round(count * Math.min(1.3, Math.max(0.45, (W * H) / (1440 * 900))));
    motes = Array.from({ length: n }, () => mote(rnd() < 0.06 ? rnd() * 0.1 : 0.1 + rnd() * 0.9));
    fronts = Array.from({ length: Math.max(5, Math.round(n / 60)) }, () => {
      const m = { z: 0.02, vx: 0, vy: 0, a: 1, ph: rnd() * TAU, tw: 0.5 + rnd(), kind: rnd() < 0.7 ? 2 : 1 };
      m.r = m.kind === 2 ? 9 + rnd() * 14 : 1.6 + rnd() * 1.6; m.o = m.kind === 2 ? 0.03 + rnd() * 0.035 : 0.5;
      const left = rnd() < 0.5; m.x = left ? rnd() * W * 0.24 : W * (0.76 + rnd() * 0.24); m.y = H * (0.08 + rnd() * 0.8);
      return m;
    });
  }

  function step(m, t, dt) {
    const sp = 0.35 + (1 - m.z) * 0.9;
    m.vx += gauss() * 0.018 * dt; m.vy += gauss() * 0.018 * dt;
    m.vx *= 0.965; m.vy *= 0.965;
    const air = Math.sin(m.x * 0.0042 + t * 0.07) * 0.09 + Math.sin(m.y * 0.003 - t * 0.05) * 0.04;
    m.x += (m.vx + Math.sin(t * 0.11 + m.ph) * 0.03) * sp * dt;
    m.y += (m.vy - air + 0.035) * sp * dt;
  }

  const drawBeam = (ctx, b, img, alpha, sway, scale) => {
    if (alpha < 0.004) return;
    ctx.save(); ctx.translate(b.px, b.py); ctx.rotate(sway); ctx.scale(scale, 1); ctx.translate(-b.px, -b.py);
    ctx.globalAlpha = Math.min(1, alpha); ctx.drawImage(img, 0, 0, W, H); ctx.restore();
  };

  // part: 0 = everything, 1 = beams only, 2 = the dust only (added on top), 3 = the front layer only
  function draw(t, dt, part = 0) {
    for (const b of B) b.lv = level(b, t);
    if (part < 2) {
    bx.setTransform(K, 0, 0, K, 0, 0);
    bx.globalCompositeOperation = "source-over";
    bx.clearRect(0, 0, W, H);
    bx.globalCompositeOperation = "lighter";
    // bounce glow first (deepest), then the beams
    if (bounce) { bx.globalAlpha = 0.7 + 0.3 * Math.sin(t * 0.21 + 0.8); bx.drawImage(bounce, 0, 0, W, H); }
    for (const b of B) if (b.img) drawBeam(bx, b, b.img, b.lv, Math.sin(t * 0.045 + b.br[1]) * (b.fade ? 0.03 : 0.012), b.id === "main" ? 0.95 + 0.08 * b.lv : 1);
    const main = B[0];
    if (streakA) drawBeam(bx, main, streakA, (0.4 + 0.35 * (0.5 + 0.5 * Math.sin(t * 0.23))) * main.lv, Math.sin(t * 0.05) * 0.018, 0.94 + 0.08 * main.lv);
    if (streakB) drawBeam(bx, main, streakB, (0.35 + 0.35 * (0.5 + 0.5 * Math.sin(t * 0.19 + 2.1))) * main.lv, -Math.sin(t * 0.04 + 2) * 0.022, 1.04 - 0.06 * main.lv);
    }
    if (part === 1) return;
    if (part === 0 || part === 2) {
    bx.setTransform(K, 0, 0, K, 0, 0); bx.globalCompositeOperation = "lighter";

    for (const m of motes) {
      if (dt) step(m, t, dt);
      const own = beamAt(m.b, m.x, m.y);
      if (m.y > H + 30 || m.y < -30 || m.x < -40 || m.x > W + 40 || own < 0.002) { place(m, false); continue; }
      m.a = Math.min(1, m.a + 0.02 * (dt || 50));
      // light at this point = every beam's contribution (so motes are brighter where beams cross)
      let L = 0;
      for (const b of B) if (b.lv > 0.01) L += (b === m.b ? own : beamAt(b, m.x, m.y)) * b.lv * (b.id === "main" ? 1 : 1.6);
      const tw = 0.55 + 0.45 * Math.sin(t * m.tw + m.ph);
      const glint = L > 0.5 ? Math.pow(Math.max(0, Math.sin(t * m.tw * 1.7 + m.ph * 3)), 12) * Math.min(1.5, L) * 1.4 : 0;
      const o = m.o * m.a * Math.min(1.15, 0.1 + L * 0.95) * tw + glint * m.o;
      if (o < 0.012) continue;
      const img = m.kind === 2 ? BOKEH : m.kind === 1 ? GLOW : m.gold ? GOLD : SHARP;
      const r = m.r * (m.kind === 2 ? 1 : 3) * (1 + glint * 0.6);
      bx.globalAlpha = Math.min(1, o);
      bx.drawImage(img, m.x - r, m.y - r, r * 2, r * 2);
    }
    }
    if (part === 2) return;

    // the rim light on the figure sweeps by itself: a slow pass over the crown and mask (18 s), never the pointer
    if (rim) {
      const sw = Math.sin((t / 18) * TAU), lift = Math.sin((t / 18) * TAU * 2 + 1);
      rim.style.setProperty("--lx", (50 + sw * 30).toFixed(2) + "%");
      rim.style.setProperty("--ly", (25 + lift * 6).toFixed(2) + "%");
      rim.style.setProperty("--li", (0.62 + 0.22 * (0.5 + 0.5 * Math.sin(t * 0.37))).toFixed(3));
    }

    if (fx && (part === 0 || part === 3)) {
      fx.setTransform(K, 0, 0, K, 0, 0);
      fx.globalCompositeOperation = "source-over"; fx.clearRect(0, 0, W, H);
      fx.globalCompositeOperation = "lighter";
      // glints on the crown and mask: each flashes briefly once per its own period
      if (F && glints.length) for (const g of glints) {
        const u = ((t / g.P + g.ph) % 1 + 1) % 1, k = u < 0.12 ? Math.sin(Math.PI * u / 0.12) : 0;
        if (k < 0.02) continue;
        const r = (g.face ? 15 : 11) * g.r * (0.5 + 0.5 * k) * Math.max(0.6, F.h / 820);
        fx.globalAlpha = Math.min(1, k * (g.face ? 0.9 : 0.6));
        fx.save(); fx.translate(F.x + g.u * F.w, F.y + g.v * F.h); fx.rotate(0.2 + g.ph * 0.6); fx.drawImage(FLARE, -r, -r, r * 2, r * 2); fx.restore();
      }
      for (const m of fronts) {
        if (dt) { step(m, t, dt * 0.6); if (m.y > H + 40) m.y = -30; if (m.y < -40) m.y = H + 30; }
        fx.globalAlpha = Math.max(0, m.o * (0.6 + 0.4 * Math.sin(t * m.tw + m.ph)));
        const r = m.r * (m.kind === 1 ? 3 : 1);
        fx.drawImage(m.kind === 2 ? BOKEH : GLOW, m.x - r, m.y - r, r * 2, r * 2);
      }
    }
  }

  // the still frame is painted ONCE, after the last layer exists (size() ends its chain with draw); scratch canvases
  // are CPU-backed (willReadFrequently) so no GPU resources are made and dropped on phones (PERF 1)
  size();
  let rt = 0;
  addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(size, 150); });
  return true;
}
