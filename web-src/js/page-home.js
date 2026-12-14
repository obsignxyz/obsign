import { boot, $, $$, setK, getJSON, reduced, reveal, fmtInt, fmtPrice, fmtUsd, ago, every, explorer, hexChunks, short, tokenLogo } from "./common.js";

const html = document.documentElement;
const desktop = matchMedia("(min-width: 901px)").matches;
const fine = matchMedia("(pointer: fine)").matches;
const lowPower = (navigator.hardwareConcurrency || 8) <= 4 || navigator.connection?.saveData;
const motionOK = !reduced && !lowPower;

// ---------------------------------------------------------------- live numbers
let board = boot.board || {};
let book = null;
const clock = () => setK("clock", new Date().toISOString().slice(11, 16));
clock();
setInterval(clock, 15e3);

function paintBoard() {
  if (!board.board) return;
  setK("tokens2", fmtInt(board.tokens));
  setK("block", fmtInt(board.block));
  setK("liveAt", board.block ? `Read at block ${fmtInt(board.block)}, ${ago(Math.floor(Date.now() / 1000) - board.boardAt)}. Read-only, nothing is sent.` : "Read from Robinhood Chain.");
  const rows = board.board.slice(0, 8);
  const maxTvl = Math.max(...rows.map((r) => r.tvl));
  $("#live-rows").innerHTML = rows.map((r) => `<tr>
    <td><div class="sym">${tokenLogo(r.symbol, 32)}<div><b>${r.symbol}</b><small>${r.name}</small></div></div></td>
    <td class="r num">${fmtPrice(r.mid)}</td>
    <td class="r num hide-s">${fmtUsd(r.tvl)}<span class="depth" style="width:${Math.max(2, Math.round((r.tvl / maxTvl) * 72))}px" aria-hidden="true"></span></td>
    <td class="r num hide-s">${r.pools.length}</td>
    <td class="r"><a href="${explorer(r.pool)}" rel="noopener" style="text-transform:none">${short(r.pool)}</a> <span class="dim">${r.fee / 1e4}%</span></td></tr>`).join("");
}

// the barcode under the hero: the bits of a real commitment hash, one bar per bit pair (not a retail symbology)
function barcode(hash) {
  const svg = $("#barcode");
  if (!svg || svg.dataset.h === hash) return;
  const hex = hash.replace(/^0x/, "");
  let x = 0, out = `<rect x="0" y="0" width="2" height="34" fill="#ece6da"/>`;
  x = 4;
  for (const c of hex) {
    const v = parseInt(c, 16);
    const w1 = 1 + (v & 1), g1 = 1 + ((v >> 1) & 1), w2 = 1 + ((v >> 2) & 1), g2 = 1 + ((v >> 3) & 1);
    out += `<rect x="${x}" width="${w1 * 0.9}" height="34" fill="#ece6da"/>`;
    x += w1 * 0.9 + g1 * 0.9;
    out += `<rect x="${x}" width="${w2 * 0.9}" height="34" fill="#ece6da"/>`;
    x += w2 * 0.9 + g2 * 0.9;
  }
  out += `<rect x="${x + 2}" width="2" height="34" fill="#ece6da"/>`;
  svg.setAttribute("viewBox", `0 0 ${(x + 4).toFixed(1)} 34`);
  svg.innerHTML = out;
  svg.dataset.h = hash;
}

function paintBook() {
  if (!book) return;
  const latest = book.orders.find((o) => o.ctHead);
  if (latest) {
    const h = hexChunks(latest.ctHead) + " …";
    setK("howHex", h);
    setK("leakHex", h + " " + hexChunks(latest.commitment.slice(2, 50)) + " …");
    setK("howHexMeta", `order #${latest.id}: ${latest.ctBytes.toLocaleString("en-US")} bytes, commitment ${short(latest.commitment)} (local fork)`);
  }
  const open = book.orders.find((o) => o.status === "open" && o.demo) || book.orders.find((o) => o.commitment);
  if (open) {
    barcode(open.commitment);
    setK("barHash", `${open.commitment.slice(0, 18)}…${open.commitment.slice(-6)} · commitment of sealed order #${open.id}, local fork`);
  }
  const fill = book.txs?.find((t) => /^fill/.test(t.label));
  if (fill?.gasUsed) setK("fillGas", fmtInt(fill.gasUsed)); // a real fill tx on the fork, not the whole forge test
  if (fill) setK("howFill", `${fill.label}  status ok\ngas used  ${fmtInt(fill.gasUsed)}\nfork block ${fmtInt(fill.block)}\ntx ${short(fill.hash)}`);
  const filled = book.orders.filter((o) => o.fill);
  setK("reserveFork", filled.length ? `${filled.length} fill${filled.length > 1 ? "s" : ""} so far` : "no fills yet");
}

paintBoard();
getJSON("/api/book").then((b) => { book = b; paintBook(); }).catch(() => {});
getJSON("/api/verify").then((v) => {
  const fm = v.forge?.match(/(\d+) tests passed, (\d+) failed/);
  if (fm) setK("forgePass", `${fm[1]}/${+fm[1] + +fm[2]}`);
  const np = v.npm?.match(/ℹ pass (\d+)/), nf = v.npm?.match(/ℹ fail (\d+)/);
  if (np) setK("npmPass", `${np[1]}/${+np[1] + +(nf?.[1] || 0)}`);
}).catch(() => {});
every(30e3, async () => { board = await getJSON("/api/board"); paintBoard(); });
every(20e3, async () => { book = await getJSON("/api/book"); paintBook(); });

// ---------------------------------------------------------------- the real NVDA series, for the leak card and the band
const series = getJSON("/api/series?sym=NVDA").then((s) => {
  const pts = s.points;
  if (!pts?.length) throw new Error("no series");
  const last = pts.at(-1)[1], lo = Math.min(...pts.map((p) => p[1]));
  setK("leakLimit", fmtPrice(lo));
  setK("leakLimit2", "@ " + fmtPrice(lo));
  setK("bandPx", fmtPrice(last));
  setK("bandSrc", `${pts.length} real swaps · ${((pts.at(-1)[0] - pts[0][0]) / 3600).toFixed(0)} h · limit at ${fmtPrice(lo)}`);
  return { pts, lo };
}).catch(() => {
  const nv = board.board?.find((r) => r.symbol === "NVDA");
  if (nv) { setK("leakLimit", fmtPrice(nv.mid * 0.97)); setK("bandPx", fmtPrice(nv.mid)); }
  return null;
});

// ---------------------------------------------------------------- band captions follow the scroll (works without WebGL)
const band = $("#band");
const caps = $$("#band .caps p");
let bandP = 0;
function bandProgress() {
  const r = band.getBoundingClientRect();
  const span = r.height - innerHeight;
  bandP = span > 0 ? Math.min(1, Math.max(0, -r.top / span)) : 0.5;
  const i = bandP < 0.3 ? 0 : bandP < 0.68 ? 1 : 2;
  caps.forEach((c, j) => c.classList.toggle("on", j === i));
  band.classList.toggle("chart", i === 1);
  return bandP;
}
// only while the band is on screen: IntersectionObserver fires after layout, so nothing forces the first layout at load
// (a rAF read here still forced it: 224 ms at 4x CPU on phones)
new IntersectionObserver(([e]) => {
  if (e.isIntersecting) { bandProgress(); addEventListener("scroll", bandProgress, { passive: true }); }
  else { removeEventListener("scroll", bandProgress); bandProgress(); }
}).observe(band);

// ---------------------------------------------------------------- the particle band: real ciphertext bytes
const ct = getJSON("/api/ciphertext").then((c) => {
  setK("bandMeta", `Sealed order #${c.id} on the local fork · ${c.bytes.toLocaleString("en-US")} bytes · commitment ${short(c.commitment)}`);
  return c.ciphertext;
}).catch(() => null);

const useGL = desktop && motionOK;
// built only when the band reaches the viewport: none of its work competes with the first paint or the hero
const nearBand = new Promise((res) => { const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); res(); } }, { rootMargin: desktop ? "35% 0px" : "0px 0px 15% 0px" }); io.observe(band); });
Promise.all([ct, series, nearBand]).then(async ([hex, s]) => {
  const fx = await import("./fx-band.js");
  fx.mountBand($("#dust"), { hex, series: s, live: useGL, progress: () => bandP });
}).catch((e) => console.warn("band off:", e.message));

// ---------------------------------------------------------------- the hero lights
// POLISH 1 look, PERF 1 rendering. Desktop: every beam and all the dust in ONE WebGL2 canvas (fx-light.js), on the page's
// one rAF (fx-loop.js). Phones and low-power devices: no WebGL, one still frame of the same light (Canvas 2D, painted
// once) and the CSS parts. Everywhere: glints on the crown and mask + the rim sweep are Web Animations (transform and
// opacity on the compositor). Starts after the load event, so the first paint never waits on it.
const gpuFX = desktop && motionOK;
if (!reduced) {
  const fig = $(".poster .fig");
  const still = () => import("./fx-light-still.js").then((m) => m.mountLightStill($("#light"), $("#light-front"), { count: desktop ? 1300 : 380, fig }));
  const gpu = () => import("./fx-light.js").then((m) => m.mountLight($("#light"), { count: 1300 })).catch((e) => { console.warn("webgl light off:", e.message); return false; });
  const go = () => (gpuFX ? gpu().then((ok) => ok || still()) : still())
    .then(async (ok) => {
      if (!ok) return;
      const css = await import("./fx-light.js");
      css.mountRim($(".poster .rim"));
      await css.mountGlints($(".poster .stage"), fig);
      html.classList.add("light-on");
    }).catch((e) => console.warn("light off:", e.message));
  addEventListener("load", () => ("requestIdleCallback" in window ? requestIdleCallback(go, { timeout: 1500 }) : setTimeout(go, 400)), { once: true });
}

// ---------------------------------------------------------------- POLISH 1: the dust in the photos moves
// "The leak": motes flow along the golden swirl of vortex.jpg and the light in the figure's hand pulses (no zoom, no
// pointer parallax, the photo itself stays still). STRUCTURE: a lighter drift along the streaks around the mask.
// PERF 1: the dust is WebGL (fx-flow.js), desktop only; built when the section comes near the viewport. Phones keep
// the still photos; the hand light still pulses there (a Web Animation, compositor only).
function whenNear(host, fn) {
  const io = new IntersectionObserver(([e]) => { if (!e.isIntersecting) return; io.disconnect(); fn().catch((err) => console.warn("flow off:", err.message)); }, { rootMargin: "40% 0px" });
  io.observe(host);
}
async function ready(img) { if (!img.complete || !img.naturalWidth) { img.loading = "eager"; await img.decode(); } }
function flowWhenNear(sel, opts) {
  const host = $(sel);
  const img = host?.querySelector("img"), cv = host?.querySelector("canvas.motes");
  if (!img || !cv) return;
  whenNear(host, async () => { await ready(img); const { mountFlow } = await import("./fx-flow.js"); await mountFlow(cv, img, opts); });
}
const LEAK_LIGHT = [0.569, 0.305];
if (gpuFX) {
  flowWhenNear("#leak .stage", { count: 900, bokeh: 9, sense: "swirl", center: [0.5, 0.52], light: LEAK_LIGHT, size: 1 });
  flowWhenNear("#how figure", { count: 220, bokeh: 0, sense: "out", center: [0.47, 0.5], speed: 0.45, size: 0.75 });
}
if (!reduced && $("#leak .glow")) {
  const st = $("#leak .stage"), img = st.querySelector("img");
  whenNear(st, async () => { await ready(img); const { mountGlow } = await import("./fx-flow.js"); mountGlow(img, $("#leak .glow"), LEAK_LIGHT); });
}

// ---------------------------------------------------------------- smooth scroll + reveals
// PERF 1: no GSAP / ScrollTrigger any more (their ticker and rAF ran every frame forever). Lenis is driven by the
// page's one rAF (fx-loop.js) and only while it moves; reveals use one IntersectionObserver (same 90% line, 70 ms stagger).
const REVEAL = ".secnum, .sec .h2, .step, .sbf figure, .leak figure, .lists > div, .nums a, .flow li, .plates a, .faq > div, .intro p, .live-tbl";
function reveals() {
  $$(REVEAL).forEach((e) => e.classList.add("rise"));
  const io = new IntersectionObserver((es) => {
    let i = 0;
    for (const e of es) { if (!e.isIntersecting) continue; io.unobserve(e.target); const el = e.target; setTimeout(() => el.classList.add("in"), i++ * 70); }
  }, { rootMargin: "0px 0px -10% 0px" });
  $$(".rise").forEach((e) => io.observe(e));
}
async function initMotion() {
  reveals();
  if (!fine) return;
  const [{ default: Lenis }, loop] = await Promise.all([import("lenis"), import("./fx-loop.js")]);
  loop.setLenis(new Lenis({ lerp: 0.1, anchors: true, autoRaf: false }));
}
// phones: one IntersectionObserver does the reveals
if (!reduced && !desktop) { $$(REVEAL).forEach((e) => e.classList.add("rise")); reveal(); }
if (!reduced && desktop) {
  const evs = ["scroll", "wheel", "touchstart", "keydown", "pointermove", "pointerdown"];
  let started = false;
  const once = () => { if (started) return; started = true; evs.forEach((e) => removeEventListener(e, once)); initMotion().catch((e) => console.warn("motion off:", e.message)); };
  evs.forEach((e) => addEventListener(e, once, { passive: true }));
  // read scrollY after the first frame: reading it while the module evaluates forces the whole first layout synchronously
  requestAnimationFrame(() => { if (scrollY > 0) once(); });
  addEventListener("load", () => ("requestIdleCallback" in window ? requestIdleCallback(once, { timeout: 2500 }) : setTimeout(once, 1200)), { once: true });
}
