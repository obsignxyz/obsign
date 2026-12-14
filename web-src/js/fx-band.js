// The particle band: the real ciphertext of one sealed order drawn as a constellation. Each of its 1,449 bytes is one
// star (x = byte index, height and size = byte value), thousands of dust grains seeded from the same bytes fill the band.
// On scroll the dust tightens into the real NVDA pool price line (with the limit drawn in gold), then scatters again.
// live: WebGL points at 30 fps while visible, driven by the page's one rAF (fx-loop.js, PERF 1); off-screen = no work. Otherwise one static Canvas2D frame of the band (phones, reduced motion).
import { addJob } from "./fx-loop.js";
import { linkProgram } from "./gl-util.js";
const yieldTask = () => new Promise((r) => setTimeout(r, 0));
const DUST_GL = 38000, DUST_STILL = 11000, LIM = 520; // the still frame (phones) uses fewer, slightly brighter grains

const bandY = (x) => 0.54 - (x - 0.5) * 0.07 + Math.sin(x * 5.2) * 0.045 + Math.sin(x * 13.7 + 1) * 0.014;

function bytesFrom(hex) {
  if (hex) { const s = hex.replace(/^0x/, ""); const b = new Uint8Array(s.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(s.substr(i * 2, 2), 16); return b; }
  const b = new Uint8Array(1449); let x = 2463534242; for (let i = 0; i < b.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; b[i] = x & 255; } return b;
}

// PERF 1: built in slices of 4,000 grains with a yield between them (one 300 ms task before)
async function build(bytes, series, DUST) {
  let seed = bytes[0] * 65536 + bytes[1] * 256 + bytes[2] + 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const gauss = () => { let u = 0; for (let i = 0; i < 4; i++) u += rnd(); return (u - 2) / 0.58; };
  const N = bytes.length + DUST + LIM;
  const A = new Float32Array(N * 2), B = new Float32Array(N * 2), S = new Float32Array(N * 3); // size, alpha, gold
  // the price line: y in [0.3, 0.72], the lowest price touches the limit at y 0.72
  let pts = series?.pts?.map((p) => p[1]);
  if (!pts || pts.length < 8) pts = Array.from({ length: 64 }, (_, i) => 100 + Math.sin(i / 6) * 3 + Math.sin(i / 2.3));
  const lo = Math.min(...pts), hi = Math.max(...pts);
  const price = (t) => { const f = t * (pts.length - 1), i = Math.floor(f), k = f - i; const v = pts[i] + (pts[Math.min(i + 1, pts.length - 1)] - pts[i]) * k; return 0.72 - ((v - lo) / (hi - lo || 1)) * 0.42; };
  let j = 0;
  for (let i = 0; i < bytes.length; i++, j++) {
    const v = bytes[i] / 255, x = (i + rnd() * 0.8) / bytes.length;
    // the brightest bytes become the round "stars" scattered above and below the band (as in the owner's band),
    // the rest sit inside it as bright grains
    const star = v > 0.86, side = bytes[i] & 1 ? 1 : -1;
    A[j * 2] = -0.02 + x * 1.04; A[j * 2 + 1] = star ? bandY(x) + side * (0.09 + rnd() * (side < 0 ? 0.33 : 0.22)) : bandY(x) + (v - 0.5) * 0.09 + gauss() * 0.012;
    B[j * 2] = 0.06 + x * 0.88; B[j * 2 + 1] = price(x) + gauss() * 0.004;
    S[j * 3] = star ? 3 + Math.pow((v - 0.86) / 0.14, 3) * 13 : 1.2 + v * 1.6; S[j * 3 + 1] = star ? 0.78 : 0.45 + v * 0.4; S[j * 3 + 2] = 0;
  }
  for (let i = 0; i < DUST; i++, j++) {
    if (i % 4000 === 3999) await yieldTask();
    const x = rnd(), core = rnd() < 0.55;
    A[j * 2] = -0.04 + x * 1.08; A[j * 2 + 1] = bandY(x) + gauss() * (core ? 0.03 : 0.062) * (0.8 + 0.5 * Math.sin(x * 9 + 2) ** 2);
    B[j * 2] = 0.06 + x * 0.88; B[j * 2 + 1] = price(x) + gauss() * (core ? 0.008 : 0.03);
    S[j * 3] = 0.8 + Math.pow(rnd(), 6) * 2; S[j * 3 + 1] = 0.45 + rnd() * 0.55; S[j * 3 + 2] = 0;
  }
  for (let i = 0; i < LIM; i++, j++) {
    const x = rnd();
    A[j * 2] = x; A[j * 2 + 1] = bandY(x) + gauss() * 0.08;
    const d = i / LIM; // dashes along the limit
    B[j * 2] = 0.06 + d * 0.88; B[j * 2 + 1] = 0.72 + 0.012 + gauss() * 0.0012;
    const gap = Math.floor(d * 60) % 2 === 1; S[j * 3] = 2.6; S[j * 3 + 1] = gap ? 0 : 1; S[j * 3 + 2] = 1;
  }
  return { N, A, B, S };
}

function drawStatic(canvas, d) {
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const c = canvas.getContext("2d");
  c.scale(dpr, dpr);
  const phone = w < 700;
  const nB = d.N - d.dust - LIM;
  let i = 0;
  c.fillStyle = "#ece6da";
  // drawn in slices between tasks so it never blocks input
  const slice = () => {
    const end = Math.min(d.N, i + 1500);
    for (; i < end; i++) {
      if (d.S[i * 3 + 2]) continue;
      const ax = d.A[i * 2], ay = d.A[i * 2 + 1];
      // phones: the diagonal is straightened and the band made taller, so it fills a narrow screen
      const x = ax * w, y = (phone ? 0.5 + (ay - bandY(ax)) * (i >= nB ? 2.4 : 1.15) : ay) * h, r = d.S[i * 3] * 0.5;
      c.globalAlpha = Math.min(1, d.S[i * 3 + 1] * (i >= nB ? 1.35 : 1));
      if (i >= nB) c.fillRect(x - r, y - r, r * 2, r * 2); else { c.beginPath(); c.arc(x, y, r, 0, 6.283); c.fill(); }
    }
    if (i < d.N) setTimeout(slice, 0);
  };
  slice();
}

const VERT = `attribute vec2 a; attribute vec2 b; attribute vec3 s;
uniform float uK; uniform float uX; uniform float uT; uniform float uPx; uniform vec2 uRes;
varying float vA; varying float vG; varying float vS;
void main(){
  float id = float(gl_VertexID_fallback);
  vec2 p = mix(a, b, uK);
  vec2 c = vec2(.5, .58);
  p += (a - c) * uX * vec2(.18, .7);
  float ph = s.x * 13.7 + a.x * 91.0;
  p += vec2(sin(uT * .23 + ph), cos(uT * .19 + ph * 1.3)) * (0.0025 + uX * .01) * (1.0 - uK * .85);
  gl_Position = vec4(p.x * 2. - 1., 1. - p.y * 2., 0., 1.);
  gl_PointSize = max(1.0, s.x * uPx * (1.0 + uK * .1 * (1.0 - s.z)));
  vA = s.y * (1.0 - uX * .35) * (s.z > .5 ? uK : 1.0);
  vG = s.z * uK; vS = s.x;
}`.replace("float id = float(gl_VertexID_fallback);", "");
const FRAG = `precision mediump float; varying float vA; varying float vG; varying float vS;
void main(){ vec2 q = gl_PointCoord - .5; float d = length(q); if (d > .5) discard;
  float e = vS > 4.5 ? smoothstep(.5, .4, d) : smoothstep(.5, .12, d);
  vec3 col = mix(vec3(.925,.902,.855), vec3(.85,.66,.32), vG);
  gl_FragColor = vec4(col * e * vA, e * vA); }`;

export async function mountBand(canvas, { hex, series, live, progress }) {
  const DUST = live ? DUST_GL : DUST_STILL;
  const d = await build(bytesFrom(hex), series, DUST);
  d.dust = DUST;
  if (!live) { drawStatic(canvas, d); addEventListener("resize", () => drawStatic(canvas, d)); return; }
  const gl = canvas.getContext("webgl", { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: "low-power" });
  if (!gl) { drawStatic(canvas, d); return; }
  const { p: pr } = await linkProgram(gl, VERT, FRAG, ["a", "b", "s"]);
  gl.useProgram(pr);
  const buf = (i, arr, n) => { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 0, 0); };
  buf(0, d.A, 2); buf(1, d.B, 2); buf(2, d.S, 3);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const U = (n) => gl.getUniformLocation(pr, n);
  const uK = U("uK"), uX = U("uX"), uT = U("uT"), uPx = U("uPx");
  let dpr = 1;
  function size() {
    dpr = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(canvas.clientWidth * dpr); canvas.height = Math.round(canvas.clientHeight * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1f(uPx, dpr * Math.max(0.8, Math.min(1.25, canvas.clientWidth / 1440)));
  }
  size();
  addEventListener("resize", size);
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  let k = 0, x = 0;
  const t0 = performance.now();
  function frame(now) {
    const p = progress();
    // ease toward the scroll target so a fast flick still morphs smoothly
    const tk = ss(0.22, 0.42, p) * (1 - ss(0.68, 0.86, p)), tx = ss(0.7, 1, p);
    k += (tk - k) * 0.14; x += (tx - x) * 0.14;
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(uK, k); gl.uniform1f(uX, x); gl.uniform1f(uT, (now - t0) / 1000);
    gl.drawArrays(gl.POINTS, 0, d.N);
  }
  frame(performance.now());
  addJob(canvas, (t) => frame(t * 1000), { fps: 30 });
  return true;
}
