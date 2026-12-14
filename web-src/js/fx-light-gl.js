// PERF 1: the hero light's WebGL2 renderer, with no DOM access, so it runs in a Worker on an OffscreenCanvas
// (worker-light.js; the page's main thread never waits on the GPU, not even for the context or the shaders) or, where
// OffscreenCanvas is missing, on the page (fx-light.js). What it draws is described in fx-light.js.
import { BEAMS } from "./fx-light-still.js";
import { linkProgram } from "./gl-util.js";

const TAU = Math.PI * 2;
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const NB = BEAMS.length; // 8

// ------------------------------------------------------------------ shaders
const BEAM_FN = `
uniform vec4 uB[${NB}];   // px, py (stage px), dir, sig
uniform vec4 uB2[${NB}];  // spread, light weight (level x 1 or 1.6), amp, 1 = shaft switched off by the quality tier
uniform vec2 uView;       // stage W, H in css px
float beamAt(int i, vec2 p) {
  vec4 b = uB[i]; vec2 d = p - b.xy; float s = sin(b.z), c = cos(b.z);
  float along = d.x * s + d.y * c;
  if (along <= 0.) return 0.;
  float perp = d.x * c - d.y * s, r = along / uView.y, sig = b.w * (1. + uB2[i].x * r);
  float a = atan(perp, along) / sig;
  return exp(-a * a) * smoothstep(.02, .24, r) * (1. - .6 * smoothstep(.45, 1.4, r));
}`;

const VS_QUAD = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;

// layer generator: renders one tile of the atlas (non-premultiplied rgb + alpha, like the old ImageData layers)
const FS_GEN = `#version 300 es
precision highp float;
${BEAM_FN}
uniform int uMode;        // 0..7 beam, 8 = streak A, 9 = streak B, 10 = bounce
uniform vec4 uTile;       // x, y, w, h in atlas px
uniform vec3 uRgb;
uniform float uNarrow;
uniform highp sampler2D uNoise; // R32F 256 x 4: streak A (two tables), streak B (two tables)
out vec4 o;
float n1(int row, float x) {
  float i = floor(x), f = x - i;
  int a = int(mod(i, 256.)), b = int(mod(i + 1., 256.));
  float va = texelFetch(uNoise, ivec2(a, row), 0).r, vb = texelFetch(uNoise, ivec2(b, row), 0).r;
  return va + (vb - va) * f * f * (3. - 2. * f);
}
void main() {
  vec2 q = (gl_FragCoord.xy - uTile.xy) / uTile.zw;   // 0..1 across the tile, v = 0 is the top of the stage
  vec2 p = q * uView;
  float a = 0.;
  if (uMode < 8) a = beamAt(uMode, p) * uB2[uMode].z;
  else if (uMode < 10) {
    int r0 = uMode == 8 ? 0 : 2;
    float ang = atan(p.x - uB[0].x, p.y - uB[0].y), c = beamAt(0, p);
    float v = n1(r0, ang * 46. + 10.) * .65 + n1(r0 + 1, ang * 113. + 40.) * .35; v = v * v * v;
    a = v * c * 1.1;
  } else {
    float dx = (p.x - uView.x * .5) / (uView.x * (uNarrow > .5 ? .5 : .3)), dy = (p.y - uView.y * .8) / (uView.y * .3);
    a = exp(-(dx * dx + dy * dy) * 1.6) * .2;
  }
  o = vec4(uRgb, floor(clamp(a, 0., 1.) * 255. + .5) / 255.);
}`;

// per frame, half resolution: sum of the 11 layers, each with its own alpha, sway and width (canvas drawImage maths)
const NL = NB + 3;
const FS_BEAMS = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
uniform vec4 uL[${NL}];   // origin x, y, sway (rad), x scale
uniform float uLa[${NL}]; // alpha
uniform vec4 uT[${NL}];   // tile x, y, w, h in atlas uv
uniform vec2 uView, uRes, uTexel;
out vec4 o;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uRes * uView;
  vec4 acc = vec4(0.);
  for (int i = 0; i < ${NL}; i++) {
    float al = uLa[i];
    if (al < .004) continue;
    vec4 L = uL[i];
    vec2 d = p - L.xy; float c = cos(L.z), s = sin(L.z);
    vec2 q = vec2(d.x * c + d.y * s, -d.x * s + d.y * c); q.x /= L.w; q += L.xy;
    vec2 uv = q / uView;
    if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) continue;
    vec4 t = uT[i];
    vec4 tx = texture(uAtlas, t.xy + clamp(uv * t.zw, uTexel * .5, t.zw - uTexel * .5));
    acc += vec4(tx.rgb * tx.a, tx.a) * min(1., al);
  }
  o = min(acc, vec4(1.));
}`;

const FS_COPY = `#version 300 es
precision mediump float;
uniform sampler2D uTex; uniform vec2 uRes;
out vec4 o;
void main() { o = texture(uTex, gl_FragCoord.xy / uRes); }`;

// the dust: everything from the time and a few per-mote constants
const VS_MOTES = `#version 300 es
precision highp float;
${BEAM_FN}
in vec4 aA; // beam, depth z, kind (0 sharp, 1 glow, 2 bokeh), gold
in vec4 aB; // r, o, phase, twinkle speed
in vec4 aC; // seed, life (s), time offset, front (1 = big soft mote near the edges, not tied to a beam)
in vec2 aD; // front: start x, y (stage px)
uniform float uTime, uK;
uniform vec2 uRes;
out float vKind, vGold, vA;
uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float hf(uint x) { return float(hu(x) & 0xffffffu) / 16777216.; }
void hide() { gl_Position = vec4(2., 2., 0., 1.); gl_PointSize = 0.; vA = 0.; }
void main() {
  vKind = aA.z; vGold = aA.w;
  float t = uTime, z = aA.y, sp = .35 + (1. - z) * .9, ph = aB.z;
  vec2 p;
  if (aC.w > .5) {
    // big soft motes in front: they drift like the others at 0.6x speed and wrap top/bottom
    float sp6 = sp * .6, T0 = 0.;
    p = aD;
    p.x += 30. * sp6 * (-.03 / .11) * (cos(.11 * t + ph) - cos(.11 * T0 + ph));
    p.y += 30. * sp6 * (.035 * t + 1.2857 * (cos(.0042 * aD.x + .07 * t) - cos(.0042 * aD.x)) - .8 * (cos(.003 * aD.y - .05 * t) - cos(.003 * aD.y)));
    p.y = mod(p.y + 30., uView.y + 70.) - 30.;
    float a = aB.y * (.6 + .4 * sin(t * aB.w + ph));
    float r = aB.x * (aA.z > 1.5 ? 1. : 3.);
    vec2 c = p / uView * 2. - 1.;
    gl_Position = vec4(c.x, -c.y, 0., 1.);
    gl_PointSize = 2. * r * uK; vA = max(0., a);
    return;
  }
  int bi = int(aA.x + .5);
  if (uB2[bi].w > .5) { hide(); return; } // a shaft that is switched off (quality tier)
  // each mote lives a cycle of aC.y seconds, then reappears somewhere else in its beam (as the old respawn did)
  float life = aC.y, u = t + aC.z, cyc = floor(u / life), age = u - cyc * life, T0 = t - age;
  uint h = uint(aC.x) * 2654435761u + uint(cyc) * 40503u;
  vec4 b = uB[bi]; float s = sin(b.z), c = cos(b.z);
  float along = (.18 + sqrt(hf(h)) * 1.05) * uView.y, sig = b.w * (1. + uB2[bi].x * along / uView.y);
  float u1 = max(hf(h + 1u), 1e-6), u2 = hf(h + 2u);
  float g = sqrt(-2. * log(u1)) * cos(6.2831853 * u2);
  float ang = clamp(g * sig * ((bi == 0 && hf(h + 3u) < .4) ? 2.2 : .85), -1.2, 1.2), perp = tan(ang) * along;
  vec2 p0 = b.xy + along * vec2(s, c) + perp * vec2(c, -s);
  // drift: the old per-frame random walk + air currents, integrated in closed form
  float f1 = .25 + hf(h + 4u) * .45, f2 = .5 + hf(h + 5u) * .6, q1 = hf(h + 6u) * 6.283, q2 = hf(h + 7u) * 6.283;
  vec2 wander = sp * 5. * vec2(sin(f1 * t + q1) - sin(f1 * T0 + q1) + .6 * (sin(f2 * t + q2) - sin(f2 * T0 + q2)),
                               sin(f2 * t + q1) - sin(f2 * T0 + q1) + .6 * (sin(f1 * t + q2) - sin(f1 * T0 + q2)));
  p = p0 + wander;
  p.x += 30. * sp * (-.03 / .11) * (cos(.11 * t + ph) - cos(.11 * T0 + ph));
  p.y += 30. * sp * (.035 * age + 1.2857 * (cos(.0042 * p0.x + .07 * t) - cos(.0042 * p0.x + .07 * T0)) - .8 * (cos(.003 * p0.y - .05 * t) - cos(.003 * p0.y - .05 * T0)));
  if (p.y > uView.y + 30. || p.y < -30. || p.x < -40. || p.x > uView.x + 40.) { hide(); return; }
  float own = beamAt(bi, p);
  if (own < .002) { hide(); return; }
  float fade = clamp(age / 1.7, 0., 1.) * clamp((life - age) / 1.7, 0., 1.);
  // light here = every beam's contribution, so motes are brighter where beams cross
  float L = 0.;
  for (int i = 0; i < ${NB}; i++) { float w = uB2[i].y; if (w > .01) L += (i == bi ? own : beamAt(i, p)) * w; }
  float tw = .55 + .45 * sin(t * aB.w + ph);
  float gl = L > .5 ? pow(max(0., sin(t * aB.w * 1.7 + ph * 3.)), 12.) * min(1.5, L) * 1.4 : 0.;
  float a = aB.y * fade * min(1.15, .1 + L * .95) * tw + gl * aB.y;
  if (a < .012) { hide(); return; }
  float r = aB.x * (aA.z > 1.5 ? 1. : 3.) * (1. + gl * .6);
  vec2 cc = p / uView * 2. - 1.;
  gl_Position = vec4(cc.x, -cc.y, 0., 1.);
  gl_PointSize = 2. * r * uK; vA = min(1., a);
}`;

// the old sprite canvases as radial gradients (stops in unpremultiplied rgba)
const FS_MOTES = `#version 300 es
precision mediump float;
in float vKind, vGold, vA;
out vec4 o;
vec4 grad3(float d, vec4 c0, float s, vec4 c1, vec4 c2) { return d < s ? mix(c0, c1, d / s) : mix(c1, c2, (d - s) / (1. - s)); }
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  if (d >= 1. || vA <= 0.) discard;
  vec4 c;
  if (vKind > 1.5) { // bokeh: a soft disc with a brighter rim
    vec4 a0 = vec4(1., .886, .706, .5), a1 = vec4(1., .886, .706, .56), a2 = vec4(1., .863, .667, .72), a3 = vec4(1., .863, .667, 0.);
    c = d < .7 ? mix(a0, a1, d / .7) : d < .86 ? mix(a1, a2, (d - .7) / .16) : mix(a2, a3, (d - .86) / .14);
  } else if (vKind > .5) c = grad3(d, vec4(1., .973, .91, 1.), .18, vec4(1., .886, .667, .55), vec4(.863, .627, .314, 0.));
  else if (vGold > .5) c = grad3(d, vec4(1., .886, .667, 1.), .36, vec4(.925, .706, .376, .6), vec4(.863, .627, .314, 0.));
  else c = grad3(d, vec4(1., .973, .91, 1.), .32, vec4(1., .886, .667, .55), vec4(.863, .627, .314, 0.));
  o = vec4(c.rgb * c.a, c.a) * vA;
}`;

const level = (b, t) => {
  const br = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(t * b.br[0] + b.br[1]) * Math.sin(t * b.br[0] * 0.53 + b.br[1] * 1.7));
  if (!b.fade) return br;
  const [P, ph, duty] = b.fade, u = ((t / P + ph) % 1 + 1) % 1;
  const on = u < duty ? Math.sin(Math.PI * u / duty) : 0;
  return br * Math.pow(on, 0.8);
};

/** Builds the renderer on a canvas (HTMLCanvasElement or OffscreenCanvas). null when WebGL2 is missing.
 *  resize(cssW, cssH, devicePixelRatio, tier) then frame(seconds) every frame. */
export async function createHeroGL(canvas, { count = 1300 } = {}) {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
  if (!gl) return null;
  let q = { dpr: 1.25, motes: 1, shafts: true };
  // compiled in parallel, polled between tasks (no main-thread wait on the GPU)
  const [GEN, BEAM, COPY, MOTE] = await Promise.all([
    linkProgram(gl, VS_QUAD, FS_GEN, ["p"]), linkProgram(gl, VS_QUAD, FS_BEAMS, ["p"]),
    linkProgram(gl, VS_QUAD, FS_COPY, ["p"]), linkProgram(gl, VS_MOTES, FS_MOTES, ["aA", "aB", "aC", "aD"]),
  ]);

  // full-screen triangle
  const quadVao = gl.createVertexArray();
  gl.bindVertexArray(quadVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  // noise tables for the streaks (same generator and seeds as before: 5 and 9)
  const tables = new Float32Array(256 * 4);
  for (const [row, s] of [[0, 5], [2, 9]]) { seed = s; for (let k = 0; k < 512; k++) tables[row * 256 + k] = rnd(); }
  const noise = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, noise);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 256, 4, 0, gl.RED, gl.FLOAT, tables);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  // the dust: one static buffer (aA, aB, aC, aD interleaved = 14 floats per mote)
  seed = 17;
  const B = BEAMS.map((b) => ({ ...b }));
  const pick = () => { let u = rnd() * B.reduce((s, b) => s + b.motes, 0); for (let i = 0; i < B.length; i++) { u -= B[i].motes; if (u <= 0) return i; } return 0; };
  const MAXM = Math.round(count * 1.3), MAXF = Math.max(5, Math.round(MAXM / 60));
  const data = new Float32Array((MAXM + MAXF) * 14);
  for (let i = 0; i < MAXM; i++) {
    const z = rnd() < 0.06 ? rnd() * 0.1 : 0.1 + rnd() * 0.9, b = pick();
    let kind, r, o;
    if (z < 0.1) { kind = 2; r = 5 + rnd() * 9; o = 0.035 + rnd() * 0.05; }
    else if (z < 0.36) { kind = 1; r = 1.3 + rnd() * 2; o = 0.42 + rnd() * 0.35; }
    else { kind = 0; r = 0.7 + rnd() * 1.1; o = 0.8 + rnd() * 0.2; }
    const life = 18 + rnd() * 30;
    data.set([b, z, kind, rnd() < 0.42 ? 1 : 0, r, o, rnd() * TAU, 0.6 + rnd() * 2.2, Math.floor(rnd() * 1e6), life, rnd() * life, 0, 0, 0], i * 14);
  }
  const fronts = []; // fraction positions, scaled to px on resize
  for (let i = 0; i < MAXF; i++) {
    const kind = rnd() < 0.7 ? 2 : 1, r = kind === 2 ? 9 + rnd() * 14 : 1.6 + rnd() * 1.6, o = kind === 2 ? 0.03 + rnd() * 0.035 : 0.5;
    const left = rnd() < 0.5, fx = left ? rnd() * 0.24 : 0.76 + rnd() * 0.24, fy = 0.08 + rnd() * 0.8;
    fronts.push([fx, fy]);
    data.set([0, 0.02, kind, 0, r, o, rnd() * TAU, 0.5 + rnd(), 0, 1, 0, 1, 0, 0], (MAXM + i) * 14);
  }
  const moteVao = gl.createVertexArray();
  gl.bindVertexArray(moteVao);
  const moteBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, moteBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  [[0, 4, 0], [1, 4, 16], [2, 4, 32], [3, 2, 48]].forEach(([i, n, off]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 56, off); });
  gl.bindVertexArray(null);

  // atlas (4 x 3 tiles) + the half-resolution light buffer
  const atlas = gl.createTexture(), atlasFb = gl.createFramebuffer();
  const half = gl.createTexture(), halfFb = gl.createFramebuffer();
  let W = 0, H = 0, K = 1, cw = 0, ch = 0, hw = 0, hh = 0, lw = 0, lh = 0, AW = 0, AH = 0, nMotes = 0;
  const tileUv = new Float32Array(NL * 4);
  const tex = (t, w, h) => {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  const beamUniforms = (u, t) => {
    const b4 = new Float32Array(NB * 4), b24 = new Float32Array(NB * 4);
    B.forEach((b, i) => {
      b4.set([b.px, b.py, b.dir, b.sig], i * 4);
      const lv = t == null ? 1 : b.lv, on = q.shafts || !b.fade;
      b24.set([b.spread, on && lv > 0.01 ? lv * (b.id === "main" ? 1 : 1.6) : 0, b.amp, on ? 0 : 1], i * 4);
    });
    gl.uniform4fv(u.uB, b4); gl.uniform4fv(u.uB2, b24); gl.uniform2f(u.uView, W, H);
  };

  function resize(cssW, cssH, dpr, tier) {
    if (tier) q = tier;
    W = Math.max(1, Math.round(cssW)); H = Math.max(1, Math.round(cssH));
    K = Math.min(q.dpr, dpr || 1, Math.sqrt(3.5e6 / (W * H)));
    cw = Math.round(W * K); ch = Math.round(H * K);
    canvas.width = cw; canvas.height = ch;
    hw = Math.max(1, cw >> 1); hh = Math.max(1, ch >> 1);
    tex(half, hw, hh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, halfFb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, half, 0);
    const narrow = W / H < 1;
    for (const b of B) { b.px = b.x * W; b.py = b.y * H; b.sig = BEAMS.find((o) => o.id === b.id).sig * (narrow ? 1.35 : 1); }
    // the layers: same size as the old ImageData layers (W / 5, at most 300 px wide)
    lw = Math.min(300, Math.round(W / 5)); lh = Math.max(1, Math.round(lw * H / W));
    AW = lw * 4; AH = lh * 3;
    tex(atlas, AW, AH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, atlasFb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, atlas, 0);
    gl.disable(gl.BLEND);
    gl.useProgram(GEN.p); gl.bindVertexArray(quadVao);
    beamUniforms(GEN.u, null);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, noise); gl.uniform1i(GEN.u.uNoise, 1); gl.uniform1f(GEN.u.uNarrow, narrow ? 1 : 0);
    gl.enable(gl.SCISSOR_TEST);
    for (let i = 0; i < NL; i++) {
      const tx = (i % 4) * lw, ty = Math.floor(i / 4) * lh;
      gl.viewport(tx, ty, lw, lh); gl.scissor(tx, ty, lw, lh);
      gl.uniform1i(GEN.u.uMode, i);
      gl.uniform4f(GEN.u.uTile, tx, ty, lw, lh);
      const rgb = i < NB ? B[i].rgb : i < NB + 2 ? [255, 226, 178] : [255, 160, 88];
      gl.uniform3f(GEN.u.uRgb, rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      tileUv.set([tx / AW, ty / AH, lw / AW, lh / AH], i * 4);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // front motes: px positions for this stage size
    gl.bindBuffer(gl.ARRAY_BUFFER, moteBuf);
    const fd = new Float32Array(fronts.flatMap(([fx, fy]) => [fx * W, fy * H]));
    for (let i = 0; i < fronts.length; i++) gl.bufferSubData(gl.ARRAY_BUFFER, ((MAXM + i) * 14 + 12) * 4, fd.subarray(i * 2, i * 2 + 2));
    nMotes = Math.round(count * Math.min(1.3, Math.max(0.45, (W * H) / (1440 * 900))) * q.motes);
  }

  const t0 = performance.now() / 1000;
  const layerA = new Float32Array(NL), layerL = new Float32Array(NL * 4);
  function frame(now) {
    const t = now - t0 + 8;
    for (const b of B) b.lv = level(b, t);
    const main = B[0];
    // layer transforms + alphas (exactly the old drawBeam calls)
    for (let i = 0; i < NB; i++) {
      const b = B[i];
      layerL.set([b.px, b.py, Math.sin(t * 0.045 + b.br[1]) * (b.fade ? 0.03 : 0.012), b.id === "main" ? 0.95 + 0.08 * b.lv : 1], i * 4);
      layerA[i] = !q.shafts && b.fade ? 0 : b.lv;
    }
    layerL.set([main.px, main.py, Math.sin(t * 0.05) * 0.018, 0.94 + 0.08 * main.lv], NB * 4);
    layerA[NB] = (0.4 + 0.35 * (0.5 + 0.5 * Math.sin(t * 0.23))) * main.lv;
    layerL.set([main.px, main.py, -Math.sin(t * 0.04 + 2) * 0.022, 1.04 - 0.06 * main.lv], (NB + 1) * 4);
    layerA[NB + 1] = (0.35 + 0.35 * (0.5 + 0.5 * Math.sin(t * 0.19 + 2.1))) * main.lv;
    layerL.set([0, 0, 0, 1], (NB + 2) * 4);
    layerA[NB + 2] = 0.7 + 0.3 * Math.sin(t * 0.21 + 0.8);

    // pass 1: the light layers at half resolution
    gl.bindFramebuffer(gl.FRAMEBUFFER, halfFb);
    gl.viewport(0, 0, hw, hh);
    gl.disable(gl.BLEND);
    gl.useProgram(BEAM.p); gl.bindVertexArray(quadVao);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlas);
    gl.uniform1i(BEAM.u.uAtlas, 0);
    gl.uniform4fv(BEAM.u.uL, layerL); gl.uniform1fv(BEAM.u.uLa, layerA); gl.uniform4fv(BEAM.u.uT, tileUv);
    gl.uniform2f(BEAM.u.uView, W, H); gl.uniform2f(BEAM.u.uRes, hw, hh); gl.uniform2f(BEAM.u.uTexel, 1 / AW, 1 / AH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // pass 2: onto the canvas, then the dust, all additive ("lighter")
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(COPY.p);
    gl.bindTexture(gl.TEXTURE_2D, half);
    gl.uniform1i(COPY.u.uTex, 0); gl.uniform2f(COPY.u.uRes, cw, ch);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(MOTE.p); gl.bindVertexArray(moteVao);
    beamUniforms(MOTE.u, t);
    gl.uniform1f(MOTE.u.uTime, t); gl.uniform1f(MOTE.u.uK, K);
    gl.drawArrays(gl.POINTS, 0, nMotes);
    gl.drawArrays(gl.POINTS, MAXM, MAXF);
  }
  return { resize, frame, gl };
}
