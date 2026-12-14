// PERF 1: ONE requestAnimationFrame for the whole page. Every effect (hero light, the dust in "The leak" and STRUCTURE,
// the particle band) and Lenis register here instead of running their own loops.
// - An effect does no work at all while its element is off-screen (IntersectionObserver), and the loop stops completely
//   when nothing is visible and Lenis is at rest, or when the tab is hidden.
// - Adaptive quality: the loop watches frame intervals. A frame is "late" when it took more than 1.5x the display's
//   own frame period (estimated from the fastest recent frames, so a 50 Hz or 120 Hz screen is judged against itself).
//   More than 10% late frames over 2 s (= an average above ~18 ms on a 60 Hz screen) steps quality down one tier;
//   under 2% for 8 s steps it back up. Effects read `quality()` and re-size / thin out on `onQuality`.
const jobs = new Set();
let raf = 0, last = 0, lenis = null, wakeUntil = 0;

export const TIERS = [
  { name: "full", fps: 60, motes: 1, dpr: 1.25, shafts: true },
  { name: "30fps", fps: 30, motes: 1, dpr: 1.25, shafts: true },
  { name: "lighter", fps: 30, motes: 0.6, dpr: 1, shafts: true },
  { name: "low", fps: 30, motes: 0.4, dpr: 0.75, shafts: false },
];
let tier = 0;
const qSubs = new Set();
export const quality = () => TIERS[tier];
export const onQuality = (fn) => qSubs.add(fn);
const setTier = (n, why) => {
  if (n === tier || n < 0 || n >= TIERS.length) return;
  tier = n;
  console.info(`[obsign fx] quality tier ${tier} (${TIERS[tier].name}): ${why}`);
  qSubs.forEach((f) => f(TIERS[tier]));
};
// a fixed tier for tests: ?fxtier=2
const forced = +(new URLSearchParams(location.search).get("fxtier") ?? -1);
if (forced >= 0 && forced < TIERS.length) tier = forced;

// ------------------------------------------------------------------ adaptive quality
const iv = new Float32Array(120);
let ivN = 0, period = 16.7, lateWin = [], evalAt = 0, goodSince = 0, logged = false, warmUntil = 0;
function watch(now, dt) {
  if (forced >= 0) return;
  if (dt <= 0 || dt > 250) { lateWin = []; return; } // a stall from a hidden tab or a debugger, not a slow frame
  if (now < warmUntil) return; // the first 3 s after an effect appears (image decode, shader compile) are not judged
  iv[ivN++ % iv.length] = dt;
  if (ivN >= 30) { // display period = the 10th percentile of recent intervals
    const s = Array.from(iv.subarray(0, Math.min(ivN, iv.length))).sort((a, b) => a - b);
    period = Math.min(34, Math.max(6, s[Math.floor(s.length * 0.1)]));
  }
  lateWin.push([now, dt > period * 1.5]);
  while (lateWin.length && now - lateWin[0][0] > 2000) lateWin.shift();
  if (!logged && ivN > 60) { logged = true; console.info(`[obsign fx] quality tier ${tier} (${TIERS[tier].name}), display ~${(1000 / period).toFixed(0)} Hz`); }
  if (!logged) return;
  if (now < evalAt || lateWin.length < 20) return;
  const late = lateWin.filter((x) => x[1]).length / lateWin.length;
  if (late > 0.1) { setTier(tier + 1, `${Math.round(late * 100)}% late frames in 2 s`); evalAt = now + 2500; lateWin = []; goodSince = now; }
  else if (late < 0.02) { if (!goodSince) goodSince = now; if (tier > 0 && now - goodSince > 8000) { setTier(tier - 1, "headroom for 8 s"); evalAt = now + 2500; goodSince = now; } }
  else goodSince = now;
}

// ------------------------------------------------------------------ the loop
function tick(now) {
  raf = 0;
  if (document.hidden) { last = 0; return; }
  const dt = last ? now - last : 0;
  last = now;
  let busy = false;
  if (lenis) { lenis.raf(now); if (lenis.isScrolling) busy = true; }
  let any = false;
  for (const j of jobs) {
    if (!j.visible) continue;
    any = true;
    const cap = Math.min(j.fps || 60, quality().fps);
    // a 30 fps job draws every other display frame (a little slack so a 59 Hz screen does not drop to 20)
    if (cap < 60 && j.last && now - j.last < 1000 / cap - 4) continue;
    const jdt = j.last ? Math.min(0.1, (now - j.last) / 1000) : 0;
    j.last = now;
    j.frame(now / 1000, jdt);
  }
  if (any) watch(now, dt); else lateWin = [];
  if (any || busy || now < wakeUntil) raf = requestAnimationFrame(tick);
  else last = 0;
}
export function kick() { if (!raf && !document.hidden) raf = requestAnimationFrame(tick); }
document.addEventListener("visibilitychange", () => { last = 0; for (const j of jobs) j.last = 0; kick(); });
// input wakes the loop so Lenis can animate the scroll it receives
const wake = () => { wakeUntil = performance.now() + 1200; kick(); };
for (const e of ["wheel", "touchstart", "touchmove", "keydown", "pointerdown", "scroll"]) addEventListener(e, wake, { passive: true });

/** Registers an effect: frame(tSeconds, dtSeconds) runs only while `el` is on screen. Returns { stop() }. */
export function addJob(el, frame, { fps = 60, margin = "0px" } = {}) {
  const j = { el, frame, fps, visible: false, last: 0 };
  jobs.add(j);
  const io = new IntersectionObserver(([e]) => { j.visible = e.isIntersecting; j.last = 0; if (j.visible) { warmUntil = Math.max(warmUntil, performance.now() + 3000); lateWin = []; kick(); } }, { rootMargin: margin });
  io.observe(el);
  return { stop() { io.disconnect(); jobs.delete(j); } };
}
export function setLenis(l) { lenis = l; kick(); }
/** An effect that draws elsewhere (the hero light in its Worker) reports its frame intervals here: [[epoch ms, dt]]. */
export function feed(list) { for (const [at, dt] of list) watch(at - performance.timeOrigin, dt); }
/** Do not judge the next 3 s (an effect just appeared). */
export function warm() { warmUntil = Math.max(warmUntil, performance.now() + 3000); lateWin = []; }
