// POLISH 1 dust that flows along the streaks of a photo ("The leak" vortex, the STRUCTURE mask), PERF 1 on the GPU.
// The flow field still comes from the image itself: on a 200 px copy, the structure tensor of the luminance gives the
// direction of the golden arcs (perpendicular to the strongest gradient, averaged over ~2% of the width), with the sign
// picked so the dust turns around the figure ("swirl") or drifts away from the mask ("out"). It is computed once, in
// short steps that yield between them (no long task).
// PERF 1: instead of moving ~900 motes in JS every frame, the same per-frame rule is run ONCE at start for a pool of
// paths (spawn where the photo is warm and bright, follow the field with its own speed, 7% leave the light in the
// figure's hand) and the paths go to the GPU as a float texture. Each mote replays a path picked by hash for every life
// it lives (fade in and out, twinkle, glint and the trail of fast motes all in the vertex shader). JS per frame = one
// time uniform and three draw calls. The canvas is premultiplied and additive: no CSS blend mode.
// The light in the figure's hand pulses with a Web Animation on opacity (mountGlow, also used on phones).
import { addJob, quality, onQuality } from "./fx-loop.js";
import { linkProgram, smallPixels } from "./gl-util.js";

const TAU = Math.PI * 2;
const yieldTask = () => new Promise((r) => setTimeout(r, 0));

// direction field + spawn weights from the image (same-origin, already decoded)
async function field(img, sense, center) {
  const GW = 200, GH = Math.max(8, Math.round(GW * img.naturalHeight / img.naturalWidth));
  // decoded + downscaled off the main thread (drawing the photo into a canvas decoded it on the main thread: a
  // 50-75 ms long task at 4x CPU)
  const px = await smallPixels(img, GW, GH), N = GW * GH;
  const L = new Float32Array(N), warm = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2];
    L[i] = (0.3 * r + 0.59 * gg + 0.11 * b) / 255;
    warm[i] = Math.max(0, L[i] - 0.12) * (0.55 + Math.max(0, (r - b) / 255) * 3);
  }
  const blur = (a, rad) => { // separable box blur, twice
    const t = new Float32Array(N);
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < GH; y++) { let s = 0, n = 0; for (let x = -rad; x < GW + rad; x++) { if (x + rad < GW) { s += a[y * GW + x + rad]; n++; } if (x - rad - 1 >= 0) { s -= a[y * GW + x - rad - 1]; n--; } if (x >= 0 && x < GW) t[y * GW + x] = s / n; } }
      for (let x = 0; x < GW; x++) { let s = 0, n = 0; for (let y = -rad; y < GH + rad; y++) { if (y + rad < GH) { s += t[(y + rad) * GW + x]; n++; } if (y - rad - 1 >= 0) { s -= t[(y - rad - 1) * GW + x]; n--; } if (y >= 0 && y < GH) a[y * GW + x] = s / n; } }
    }
    return a;
  };
  await yieldTask();
  blur(L, 1);
  await yieldTask();
  const xx = new Float32Array(N), yy = new Float32Array(N), xy = new Float32Array(N);
  for (let y = 1; y < GH - 1; y++) for (let x = 1; x < GW - 1; x++) {
    const i = y * GW + x;
    const gx = L[i - GW + 1] + 2 * L[i + 1] + L[i + GW + 1] - L[i - GW - 1] - 2 * L[i - 1] - L[i + GW - 1];
    const gy = L[i + GW - 1] + 2 * L[i + GW] + L[i + GW + 1] - L[i - GW - 1] - 2 * L[i - GW] - L[i - GW + 1];
    xx[i] = gx * gx; yy[i] = gy * gy; xy[i] = gx * gy;
  }
  for (const a of [xx, yy, xy]) { await yieldTask(); blur(a, 4); }
  await yieldTask();
  blur(warm, 1);
  await yieldTask();
  const fx = new Float32Array(N), fy = new Float32Array(N), coh = new Float32Array(N);
  const aspect = GH / GW;
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const i = y * GW + x, a = xx[i], b = yy[i], d = xy[i];
    const th = 0.5 * Math.atan2(2 * d, a - b);
    let vx = -Math.sin(th), vy = Math.cos(th);
    const cv = Math.sqrt((a - b) ** 2 + 4 * d * d) / (a + b + 1e-6);
    const rx = x / GW - center[0], ry = (y / GH - center[1]) * aspect;
    const rl = Math.hypot(rx, ry) + 1e-6;
    const sx = sense === "out" ? rx / rl : -ry / rl, sy = sense === "out" ? ry / rl : rx / rl;
    if (vx * sx + vy * sy < 0) { vx = -vx; vy = -vy; }
    const w = Math.min(1, cv * 1.6);
    vx = vx * w + sx * (1 - w) * 0.6; vy = vy * w + sy * (1 - w) * 0.6;
    const l = Math.hypot(vx, vy) + 1e-6;
    fx[i] = vx / l; fy[i] = vy / l; coh[i] = cv;
  }
  await yieldTask();
  const cdf = new Float32Array(N);
  let s = 0;
  for (let i = 0; i < N; i++) { const floor = sense === "swirl" && i / GW > GH * 0.72 ? 0.3 : 1; s += warm[i] * warm[i] * (0.4 + coh[i]) * floor; cdf[i] = s; }
  return { GW, GH, fx, fy, cdf, total: s };
}

const S = 48, F = 202; // samples per path, frames per path (6.7 s at 30 fps, the longest life)
// the path pool: the old per-frame rule, run once. RG32F texture S+1 wide (last column: speed), NT tall.
async function paths(Fd, img, { NT, speed, light }) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const at = (u, v) => { const x = Math.min(Fd.GW - 1, Math.max(0, (u * Fd.GW) | 0)), y = Math.min(Fd.GH - 1, Math.max(0, (v * Fd.GH) | 0)); return y * Fd.GW + x; };
  const asp = img.naturalWidth / img.naturalHeight; // dW / dH of a cover-fitted photo
  const out = new Float32Array((S + 1) * NT * 2);
  for (let k = 0; k < NT; k++) {
    if (k % 64 === 63) await yieldTask();
    let u, v;
    if (light && rnd() < 0.07) { u = light[0] + (rnd() - 0.5) * 0.02; v = light[1] + (rnd() - 0.5) * 0.03; }
    else {
      const t = rnd() * Fd.total;
      let lo = 0, hi = Fd.cdf.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (Fd.cdf[mid] < t) lo = mid + 1; else hi = mid; }
      u = ((lo % Fd.GW) + rnd()) / Fd.GW; v = (((lo / Fd.GW) | 0) + rnd()) / Fd.GH;
    }
    let i = at(u, v), dx = Fd.fx[i], dy = Fd.fy[i], dead = false;
    const sp = (0.35 + rnd() * rnd() * 1.6) * speed, step = 0.0011;
    const row = k * (S + 1) * 2;
    let next = 0;
    for (let f = 0; f <= F; f++) {
      if (f >= next * F / (S - 1) - 1e-6 && next < S) {
        out[row + next * 2] = dead ? -9 : u; out[row + next * 2 + 1] = dead ? -9 : v; next++;
      }
      if (dead) continue;
      i = at(u, v);
      let fx = Fd.fx[i], fy = Fd.fy[i];
      if (fx * dx + fy * dy < 0) { fx = -fx; fy = -fy; }
      dx += (fx - dx) * 0.25; dy += (fy - dy) * 0.25;
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      u += dx * sp * step; v += dy * sp * step * asp;
      if (u < -0.02 || u > 1.02 || v < -0.02 || v > 1.02) dead = true;
    }
    out[row + S * 2] = sp; out[row + S * 2 + 1] = 0;
  }
  return out;
}

const VS = `#version 300 es
precision highp float;
in vec4 aA; // seed, life (s), time offset, kind (0 mote, 1 bokeh)
in vec4 aB; // bokeh: u0, v, r, o
in vec4 aC; // bokeh: phase, twinkle, speed, -
uniform highp sampler2D uPaths;
uniform float uTime, uK, uSize, uTrail, uNT;
uniform vec2 uView;            // canvas css px
uniform vec4 uCover;           // oX, oY, dW, dH (object-fit: cover of the photo)
out float vGold, vA, vKind;
uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float hf(uint x) { return float(hu(x) & 0xffffffu) / 16777216.; }
void hide() { gl_Position = vec4(2., 2., 0., 1.); gl_PointSize = 0.; vA = 0.; }
void place(vec2 p, float r) { vec2 c = p / uView * 2. - 1.; gl_Position = vec4(c.x, -c.y, 0., 1.); gl_PointSize = 2. * r * uK; }
void main() {
  float t = uTime;
  vKind = aA.w;
  if (aA.w > .5) { // big soft motes in front, drifting sideways
    if (uTrail > .5) { hide(); return; }
    float u = -.08 + mod(aB.x + .08 + aC.z * 30. * t, 1.16);
    vGold = 0.; vA = aB.w * (.6 + .4 * sin(t * aC.y + aC.x));
    place(vec2(u, aB.y) * uView, aB.z);
    return;
  }
  float life = aA.y, uu = t + aA.z, cyc = floor(uu / life), age = uu - cyc * life;
  uint h = uint(aA.x) * 2654435761u + uint(cyc) * 40503u;
  int k = int(hf(h) * uNT);
  float sp = texelFetch(uPaths, ivec2(${S}, k), 0).r;
  if (uTrail > .5 && sp <= .9) { hide(); return; }
  float f = age * 30. / (${F}. / ${S - 1}.);
  int i0 = int(floor(f)); float fr = f - float(i0);
  vec2 s0 = texelFetch(uPaths, ivec2(i0, k), 0).rg, s1 = texelFetch(uPaths, ivec2(min(i0 + 1, ${S - 1}), k), 0).rg;
  if (s0.x < -5. || s1.x < -5.) { hide(); return; } // the old mote left the photo here and respawned
  vec2 uv = mix(s0, s1, fr);
  float r = (.7 + hf(h + 1u) * hf(h + 2u) * 2.4) * uSize, tw = 1. + hf(h + 3u) * 3., ph = hf(h + 4u) * 6.2831853, o = .35 + hf(h + 5u) * .6;
  vGold = hf(h + 6u) < .55 ? 1. : 0.;
  float lf = sin(3.14159265 * min(1., age / life));
  float twk = .55 + .45 * sin(t * tw + ph);
  float gl = pow(max(0., sin(t * tw * .7 + ph * 2.)), 16.);
  float a = o * lf * twk + gl * .5 * lf;
  if (a < .02) { hide(); return; }
  vec2 p = uCover.xy + uv * uCover.zw;
  float rr = r * 3. * (1. + gl * .5);
  if (uTrail > .5) { // fast motes leave a short trail behind them
    vec2 d = (s1 - s0) * vec2(1., uCover.w / uCover.z); d = length(d) > 0. ? normalize(d) : vec2(0.);
    p -= d * sp * 7.; rr *= .8; a *= .4;
  }
  vA = min(1., a);
  place(p, rr);
}`;
const FS = `#version 300 es
precision mediump float;
in float vGold, vA, vKind;
out vec4 o;
vec4 grad3(float d, vec4 c0, float s, vec4 c1, vec4 c2) { return d < s ? mix(c0, c1, d / s) : mix(c1, c2, (d - s) / (1. - s)); }
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  if (d >= 1. || vA <= 0.) discard;
  vec4 c;
  if (vKind > .5) {
    vec4 a0 = vec4(1., .886, .69, .38), a1 = vec4(1., .871, .667, .44), a2 = vec4(1., .839, .627, .6), a3 = vec4(1., .839, .627, 0.);
    c = d < .72 ? mix(a0, a1, d / .72) : d < .88 ? mix(a1, a2, (d - .72) / .16) : mix(a2, a3, (d - .88) / .12);
  } else if (vGold > .5) c = grad3(d, vec4(1., .91, .729, 1.), .3, vec4(.941, .745, .424, .62), vec4(.839, .588, .275, 0.));
  else c = grad3(d, vec4(1., .98, .933, 1.), .28, vec4(1., .894, .698, .55), vec4(.863, .667, .353, 0.));
  o = vec4(c.rgb * c.a, c.a) * vA;
}`;

function cover(box, img) {
  const r = box.getBoundingClientRect(), W = r.width, H = r.height;
  const iw = img.naturalWidth, ih = img.naturalHeight, s = Math.max(W / iw, H / ih);
  const dW = iw * s, dH = ih * s;
  const pos = getComputedStyle(img).objectPosition.split(" ").map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : 0.5));
  return { W, H, dW, dH, oX: (W - dW) * pos[0], oY: (H - dH) * (pos[1] ?? 0.5) };
}

/** The light the figure holds pulses (two slow waves and a faint flicker), as a 60 s Web Animation on opacity. */
export function mountGlow(img, glow, light) {
  const place = () => {
    const c = cover(glow.parentElement, img), gs = c.dW * 0.16;
    Object.assign(glow.style, { left: `${c.oX + light[0] * c.dW - gs / 2}px`, top: `${c.oY + light[1] * c.dH - gs / 2}px`, width: `${gs}px`, height: `${gs}px` });
  };
  place();
  let rt = 0;
  addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(place, 150); });
  const kf = [], N = 480, D = 60;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * D, p = 0.5 + 0.3 * Math.sin(t * 1.3) * Math.sin(t * 0.47 + 1) + 0.08 * Math.sin(t * 7.1) * Math.sin(t * 3.3);
    kf.push({ offset: i / N, opacity: Math.max(0, Math.min(1, p)).toFixed(3) });
  }
  const a = glow.animate(kf, { duration: D * 1000, iterations: Infinity });
  new IntersectionObserver(([e]) => (e.isIntersecting ? a.play() : a.pause())).observe(glow.parentElement);
}

export async function mountFlow(canvas, img, {
  count = 700, bokeh = 10, sense = "swirl", center = [0.5, 0.5], speed = 1, light = null, size = 1,
} = {}) {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return false;
  const Fd = await field(img, sense, center);
  const NT = count > 400 ? 1024 : 512;
  const P = await paths(Fd, img, { NT, speed, light });
  const prog = await linkProgram(gl, VS, FS, ["aA", "aB", "aC"]);
  gl.useProgram(prog.p);
  const U = (n) => prog.u[n];
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, S + 1, NT, 0, gl.RG, gl.FLOAT, P);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.uniform1i(U("uPaths"), 0); gl.uniform1f(U("uNT"), NT); gl.uniform1f(U("uSize"), size);

  let seed = 13;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const data = new Float32Array((count + bokeh) * 12);
  for (let i = 0; i < count; i++) { const life = 2.2 + rnd() * 4.5; data.set([Math.floor(rnd() * 1e6), life, rnd() * life, 0], i * 12); }
  for (let i = 0; i < bokeh; i++) data.set([0, 1, 0, 1, rnd(), 0.1 + rnd() * 0.85, 16 + rnd() * 26, 0.05 + rnd() * 0.07, rnd() * TAU, 0.3 + rnd() * 0.5, 0.00012 + rnd() * 0.0002, 0], (count + i) * 12);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16); }
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);

  const box = canvas.parentElement;
  let n = count;
  function measure() {
    const c = cover(box, img), q = quality();
    const K = Math.min(q.dpr, devicePixelRatio || 1);
    canvas.width = Math.round(c.W * K); canvas.height = Math.round(c.H * K);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1f(U("uK"), K); gl.uniform2f(U("uView"), c.W, c.H); gl.uniform4f(U("uCover"), c.oX, c.oY, c.dW, c.dH);
    n = Math.round(count * Math.max(0.5, q.motes));
  }
  const uT = U("uTime"), uTrail = U("uTrail");
  const t0 = performance.now() / 1000;
  function frame(now) {
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(uT, now - t0);
    gl.uniform1f(uTrail, 1); gl.drawArrays(gl.POINTS, 0, n);
    gl.uniform1f(uTrail, 0); gl.drawArrays(gl.POINTS, 0, n);
    gl.drawArrays(gl.POINTS, count, bokeh);
  }
  measure();
  let rt = 0;
  addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(measure, 150); });
  onQuality(measure);
  const job = addJob(box, frame);
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); job.stop(); canvas.classList.remove("on"); });
  canvas.classList.add("on");
  return true;
}
