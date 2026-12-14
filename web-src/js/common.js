// Shared browser helpers: boot JSON, fetch, formatting, reveal-on-scroll.
export const boot = (() => { try { return JSON.parse(document.getElementById("boot")?.textContent || "{}"); } catch { return {}; } })();
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const setK = (k, v) => $$(`[data-k="${k}"]`).forEach((e) => (e.textContent = v));
export const getJSON = async (u, opt) => { const r = await fetch(u, opt); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; };
export const postJSON = (u, body) => getJSON(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
export const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

export const fmtInt = (n) => (n == null || !Number.isFinite(+n) ? "-" : Math.round(+n).toLocaleString("en-US"));
export function fmtPrice(p) {
  if (!Number.isFinite(p)) return "-";
  const d = p >= 1000 ? 2 : p >= 1 ? 2 : 4;
  return p.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
export function fmtUsd(n) {
  if (!Number.isFinite(n)) return "-";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + "k";
  return "$" + Math.round(n);
}
export const ago = (sec) => (sec < 60 ? `${Math.max(0, Math.round(sec))} s ago` : sec < 3600 ? `${Math.round(sec / 60)} min ago` : `${Math.round(sec / 3600)} h ago`);
export const utc = (t) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
export const short = (a) => (a ? a.slice(0, 6) + "..." + a.slice(-4) : "");
export const explorer = (a) => `https://robinhoodchain.blockscout.com/address/${a}`;
export const hexChunks = (h, n = 4) => h.replace(/^0x/, "").match(new RegExp(`.{1,${n}}`, "g")).join(" ");

/** Reveal-on-scroll for .rise elements, one IntersectionObserver. */
export function reveal() {
  if (reduced) return;
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -8% 0px" });
  $$(".rise").forEach((e) => io.observe(e));
}

/** Runs fn every ms while the tab is visible. */
export function every(ms, fn) {
  let t = null;
  const run = async () => { try { await fn(); } catch { /* next round */ } t = setTimeout(run, ms); };
  document.addEventListener("visibilitychange", () => { clearTimeout(t); if (!document.hidden) run(); });
  t = setTimeout(run, ms);
}

/** A token mark: a small wax disc with the ticker initials (no third-party logos). */
// stock-token logos: stored locally by scripts/fetch-token-logos.mjs (never hotlinked); misses are monogram badges
import LOGOS from "../../web/img/tokens/index.json";
export function tokenLogo(sym, px = 28) {
  const L = LOGOS[sym];
  if (!L) return `<span class="tk mono-tk" style="--s:${px}px" aria-hidden="true">${sym.slice(0, 2)}</span>`;
  return `<span class="tk${L.t === "l" ? " l" : ""}${L.c ? " c" : ""}" style="--s:${px}px" aria-hidden="true"><img src="/img/tokens/${L.f}" width="${px}" height="${px}" alt="" loading="lazy" decoding="async"></span>`;
}
export const tick = (sym, px) => tokenLogo(sym, px);
