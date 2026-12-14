// /app dashboard. Everything still runs against the local fork exactly as before: the browser seals the terms with
// ML-KEM-768 + X25519 (lib/seal.mjs), the local relay deposits and places on the anvil fork, the keeper fills there.
// Views are hash-routed: #overview #seal #orders #book #fills #reserve #verify. No new numbers are invented: every
// figure comes from /api/board (live pools), /api/book (the fork), /api/fork/balances, /api/series, /api/verify.
import { boot, $, $$, setK, getJSON, postJSON, fmtInt, fmtPrice, fmtUsd, every, short, hexChunks, tokenLogo, reduced } from "./common.js";
import * as S from "../../lib/seal.mjs";

const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const DEMO_CAP_USDG = 10000; // the fork faucet's own limit for one deposit is 100,000 USDG / 1,000 tokens
let board = boot.board || { board: [] };
let fork = boot.fork || {};
let book = { orders: [], log: [], txs: [] };
let bal = {}; // token address (lower) -> bigint, deposited in SealedOrders on the fork
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const rows = () => board.board || [];
const bySym = (s) => rows().find((r) => r.symbol === s);
const byToken = (a) => rows().find((r) => r.token.toLowerCase() === String(a).toLowerCase());
const hm = (t) => (t ? new Date(t * 1000).toISOString().slice(11, 16) : "--:--");
const dmy = (t) => (t ? new Date(t * 1000).toISOString().slice(5, 16).replace("T", " ") : "-");

// ---------------------------------------------------------------- session account (local fork only)
const acct = (() => { let a = localStorage.getItem("obs.acct"); if (!a) { a = S.hex(S.randomBytes(20)); localStorage.setItem("obs.acct", a); } return a; })();
const mine = () => JSON.parse(localStorage.getItem("obs.orders") || "{}");
const saveMine = (m) => localStorage.setItem("obs.orders", JSON.stringify(m, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
const favs = new Set(JSON.parse(localStorage.getItem("obs.favs") || '["NVDA","TSLA","AAPL"]'));
const saveFavs = () => localStorage.setItem("obs.favs", JSON.stringify([...favs]));
setK("acctShort", short(acct));
$("#copy-acct").addEventListener("click", async () => { try { await navigator.clipboard.writeText(acct); toast("Session address copied."); } catch { toast(acct); } });

// ---------------------------------------------------------------- toasts + confirm dialog
function toast(msg, err) {
  const t = document.createElement("div"); t.className = "toast" + (err ? " err" : ""); t.textContent = msg;
  $("#toasts").appendChild(t); setTimeout(() => t.remove(), err ? 7000 : 4200);
}
function confirmBox(title, text, yes) {
  const d = $("#confirm");
  $("#dlg-h").textContent = title; $("#dlg-p").textContent = text; $("#dlg-yes").textContent = yes;
  return new Promise((res) => {
    const done = (v) => { d.close(); $("#dlg-yes").onclick = $("#dlg-no").onclick = null; res(v); };
    $("#dlg-yes").onclick = () => done(true); $("#dlg-no").onclick = () => done(false);
    d.onclose = () => res(false);
    d.showModal(); $("#dlg-no").focus();
  });
}

// ---------------------------------------------------------------- units
function toUnits(str, d) {
  const s = String(str).trim().replace(/,/g, "");
  if (!/^\d*\.?\d*$/.test(s) || s === "" || s === ".") throw new Error("Enter a number.");
  const [i, f = ""] = s.split(".");
  return BigInt(i || "0") * 10n ** BigInt(d) + BigInt((f + "0".repeat(d)).slice(0, d) || "0");
}
const fromUnits = (v, d) => Number(v) / 10 ** d;
const roundUp = (x) => { const p = 10 ** Math.floor(Math.log10(Math.max(x, 1e-9))); for (const m of [1, 2, 5, 10]) if (m * p >= x - 1e-12) return m * p; return 10 * p; };
const fmtAmt = (n, sym) => (sym === "USDG" ? fmtPrice(n) + " USDG" : `${n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(4) : n.toPrecision(4)} ${sym}`);
const KIND = ["Buy", "Sell", "Take-profit"];

// order terms -> plain numbers (what the browser knows about its own orders)
function readTerms(o) {
  const t = o.terms, k = Number(t.kind), buy = k === 0, d = o.decimals;
  const inN = buy ? fromUnits(BigInt(t.amountIn), 6) : fromUnits(BigInt(t.amountIn), d);
  const outN = buy ? fromUnits(BigInt(t.minOut), d) : fromUnits(BigInt(t.minOut), 6);
  return { k, buy, inN, outN, limit: buy ? inN / outN : outN / inN, expiry: Number(t.expiry) };
}
function sentenceFor(sym, k, size, limit, days) {
  const w = days === 1 ? "within 1 day" : `within ${days} days`;
  if (k === 0) return `Buy <em>${esc(fmtPrice(size))} USDG</em> of ${sym} if the price drops to <em>${esc(fmtPrice(limit))}</em> or lower, ${w}.`;
  if (k === 1) return `Sell <em>${esc(fmtAmt(size, sym))}</em> if the price rises to <em>${esc(fmtPrice(limit))}</em> or higher, ${w}.`;
  return `Take profit on <em>${esc(fmtAmt(size, sym))}</em> when the price reaches <em>${esc(fmtPrice(limit))}</em> or higher, ${w}.`;
}

// ---------------------------------------------------------------- router
const VIEWS = ["overview", "seal", "orders", "book", "fills", "reserve", "verify"];
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "overview";
  $$(".view").forEach((s) => (s.hidden = s.dataset.view !== v));
  $$("[data-v]").forEach((a) => (a.dataset.v === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.title = `Obsign app: ${$(`#v-${v} h1`).textContent.toLowerCase()}`;
  if (v === "seal" && wiz.step === 2) loadChart();
}
addEventListener("hashchange", () => { route(); scrollTo(0, 0); });

// ---------------------------------------------------------------- top bar + overview
// PERF 1: tables are rewritten only when their HTML actually changed (the 8 s refresh used to repaint every table)
const put = (sel, html) => { const el = $(sel); if (el && el.__h !== html) { el.__h = html; el.innerHTML = html; } };
const clock = () => setK("clock", new Date().toISOString().slice(11, 19));
clock(); setInterval(() => document.hidden || clock(), 1000);
function paintTop() {
  setK("netPill", fork.status === "ready" ? `Local fork of Robinhood Chain · block ${fmtInt(board.block)}` : `Local fork: ${fork.status || "off"}`);
}
function balanceValue() {
  let usd = 0; const parts = [];
  for (const [tok, v] of Object.entries(bal)) {
    if (tok === USDG.toLowerCase()) { const n = fromUnits(v, 6); usd += n; parts.push(fmtPrice(n) + " USDG"); continue; }
    const r = byToken(tok); if (!r) continue;
    const n = fromUnits(v, r.decimals); usd += n * r.mid; parts.push(fmtAmt(n, r.symbol));
  }
  return { usd, parts };
}
function myOrders() {
  const m = mine();
  return book.orders.filter((o) => o.owner.toLowerCase() === acct.toLowerCase() && m[o.id] && m[o.id].contract === fork.contract).map((o) => ({ ...o, me: m[o.id] }));
}
const now = () => Math.floor(Date.now() / 1000);
const statusOf = (o) => (o.status === "filled" ? "filled" : o.status === "cancelled" ? "cancelled" : o.expiry < now() ? "expired" : o.revealed ? "revealed" : "sealed");

function paintOverview() {
  const { usd, parts } = balanceValue();
  setK("sBal", usd ? (usd < 1e5 ? "$" + usd.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 }) : fmtUsd(usd)) : "0");
  setK("sBalSub", parts.length ? parts.join(" · ") : "nothing deposited yet");
  setK("balTop", parts.length ? `Balance ${parts.slice(0, 2).join(" · ")}${parts.length > 2 ? " …" : ""}` : "Balance 0 on the fork");
  const my = myOrders();
  const open = my.filter((o) => ["sealed", "revealed"].includes(statusOf(o)));
  const filled = my.filter((o) => o.status === "filled");
  setK("sOpen", fmtInt(open.length)); setK("sOpenSub", open.length ? `${open.filter((o) => !o.revealed).length} still sealed` : "none yet");
  setK("sFilled", fmtInt(filled.length)); setK("sFilledSub", filled.length ? `last #${filled[0].id}` : "through the real pools");
  const fees = feeTotals();
  setK("sFees", fees.usd ? (fees.usd < 1000 ? "$" + fees.usd.toFixed(2) : fmtUsd(fees.usd)) : "0");
  setK("sFeesSub", fees.n ? `${fees.n} fill${fees.n > 1 ? "s" : ""} on the fork, 10 bps each` : "no fills on the fork yet");
  setK("nMine", my.length || ""); setK("nAll", book.orders.length || ""); setK("nFills", book.orders.filter((o) => o.fill).length || "");
  $("#first").hidden = my.length > 0;
  // activity: placed / filled / revealed / cancelled, newest first
  const ev = [];
  for (const o of book.orders) {
    const who = o.owner.toLowerCase() === acct.toLowerCase() ? "you" : o.demo ? "fork demo" : short(o.owner);
    if (o.placedAt) ev.push({ t: o.placedAt, b: o.placedBlock, i: "s", what: `Order #${o.id} placed`, sub: `${who}, 1,449 B sealed`, tx: o.placeTx });
    if (o.fill) ev.push({ t: o.fill.time, b: o.fill.block, i: "f", what: `Order #${o.id} filled`, sub: `${who}, through the real pool`, tx: o.fill.tx });
    if (o.reveal) ev.push({ t: o.reveal.time, b: o.reveal.block, i: "r", what: `Order #${o.id} revealed`, sub: `${who}, terms now public`, tx: o.reveal.tx });
    if (o.cancel) ev.push({ t: o.cancel.time, b: o.cancel.block, i: "c", what: `Order #${o.id} cancelled`, sub: who, tx: o.cancel.tx });
  }
  ev.sort((a, b) => (b.b || 0) - (a.b || 0));
  const ico = { s: "◆", f: "✓", r: "◇", c: "×" };
  put("#feed", ev.slice(0, 9).map((e) => `<li><time>${hm(e.t)} UTC</time><span class="ico ${e.i}" aria-hidden="true">${ico[e.i]}</span><span class="ev"><b>${e.what}</b><br><small>${esc(e.sub)}</small></span><span class="dim num" title="fork transaction">tx ${short(e.tx)}</span></li>`).join("")
    || `<li><span class="dim">Nothing on the fork yet.</span></li>`);
  put("#top-toks", rows().slice(0, 8).map((r) => `<tr><td><div class="sym">${tokenLogo(r.symbol, 30)}<div><b>${r.symbol}</b><small>${esc(r.name)}</small></div></div></td><td class="r num">${fmtPrice(r.mid)}<br><span class="liq">${fmtUsd(r.tvl)} liq.</span></td><td class="r"><a class="chip" style="display:inline-grid;place-items:center;text-decoration:none" href="#seal" data-seal="${r.symbol}">Seal</a></td></tr>`).join(""));
}
function feeTotals() {
  let usd = 0, n = 0; const by = {};
  for (const o of book.orders) {
    if (!o.fill) continue; n++;
    const usdg = o.fill.tokenOut.toLowerCase() === USDG.toLowerCase();
    const r = usdg ? null : byToken(o.fill.tokenOut);
    const amt = usdg ? fromUnits(o.fill.fee, 6) : r ? fromUnits(o.fill.fee, r.decimals) : 0;
    const sym = usdg ? "USDG" : r?.symbol || short(o.fill.tokenOut);
    by[sym] = (by[sym] || 0) + amt;
    usd += usdg ? amt : r ? amt * r.mid : 0;
  }
  return { usd, n, by };
}

// ---------------------------------------------------------------- wizard
const wiz = { step: 1, sym: null, k: 0, exp: 604800 };
function go(n) {
  wiz.step = n;
  $$("#v-seal .step").forEach((s) => (s.hidden = Number(s.dataset.step) !== n));
  $$(".prog li").forEach((li) => { const s = Number(li.dataset.s); li.classList.toggle("on", s === n); li.classList.toggle("done", s < n); });
  $(".prog .track i").style.width = `${(n / 3) * 100}%`;
  $(".prog .track").setAttribute("aria-valuenow", n);
  if (n === 2) { paintPicked(); loadChart(); quote(); }
  if (n === 3) paintReview();
}
$$("[data-go]").forEach((b) => b.addEventListener("click", () => go(Number(b.dataset.go))));

function paintGrid() {
  const q = $("#q-tok").value.trim().toLowerCase();
  const favOnly = $("#fav-only").getAttribute("aria-pressed") === "true";
  const list = rows().filter((r) => (!q || r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)) && (!favOnly || favs.has(r.symbol)))
    .sort((a, b) => (favs.has(b.symbol) - favs.has(a.symbol)) || b.tvl - a.tvl);
  put("#tok-grid", list.map((r) => `<div class="tcard" role="listitem"><button class="pick" type="button" data-pick="${r.symbol}">${tokenLogo(r.symbol, 40)}<b>${r.symbol}</b><small>${esc(r.name)}</small><span class="px num"><span>${fmtPrice(r.mid)}</span><span>${fmtUsd(r.tvl)} liq.</span></span></button><button class="star" type="button" data-fav="${r.symbol}" aria-pressed="${favs.has(r.symbol)}" aria-label="Favourite ${r.symbol}">${favs.has(r.symbol) ? "★" : "☆"}</button></div>`).join("")
    || `<div class="empty" style="grid-column:1/-1"><p>${favOnly ? "No favourites yet. Tap the star on any stock to keep it here." : "No stock token matches that search."}</p><button class="btn ghost sm" type="button" id="clear-q">Show all</button></div>`);
  setK("gridNote", `${list.length} of ${rows().length} stock tokens with a USDG pool · live pool prices at block ${fmtInt(board.block)}`);
}
$("#q-tok").addEventListener("input", paintGrid);
$("#fav-only").addEventListener("click", (e) => { const b = e.currentTarget; b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true")); paintGrid(); });
document.addEventListener("click", (e) => {
  const f = e.target.closest("[data-fav]");
  if (f) { const s = f.dataset.fav; favs.has(s) ? favs.delete(s) : favs.add(s); saveFavs(); paintGrid(); return; }
  const p = e.target.closest("[data-pick]");
  if (p) { pick(p.dataset.pick); go(2); return; }
  const sl = e.target.closest("[data-seal]");
  if (sl) { pick(sl.dataset.seal); setTimeout(() => go(2)); return; }
  if (e.target.closest("#clear-q")) { $("#q-tok").value = ""; $("#fav-only").setAttribute("aria-pressed", "false"); paintGrid(); }
});

function pick(sym) {
  wiz.sym = sym; series = null;
  history.replaceState(null, "", `?sym=${sym}${location.hash}`);
  setDefaults();
}
const R = () => bySym(wiz.sym);
function paintPicked() {
  const r = R(); if (!r) return;
  $("#picked").innerHTML = `${tokenLogo(r.symbol, 40)}<div><b>${r.symbol}</b><small>${esc(r.name)}</small></div><div class="big"><b class="num">${fmtPrice(r.mid)}</b><small>USDG · pool ${short(r.pool)} · ${r.fee / 1e4}% fee</small></div><button class="chip" type="button" data-go="1">Change stock</button>`;
  $("#picked [data-go]").addEventListener("click", () => go(1));
}
function setKind(k) {
  wiz.k = k;
  $$(".tabs [data-k2]").forEach((b) => b.setAttribute("aria-selected", String(Number(b.dataset.k2) === k)));
  setDefaults();
  if (wiz.step === 2) { paintChart(); quote(); }
}
$$(".tabs [data-k2]").forEach((b) => b.addEventListener("click", () => setKind(Number(b.dataset.k2))));
$(".tabs").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const k = (wiz.k + (e.key === "ArrowRight" ? 1 : 2)) % 3; setKind(k); $(`.tabs [data-k2="${k}"]`).focus();
});

function sizeCfg() {
  const r = R(), buy = wiz.k === 0;
  if (buy) return { unit: "USDG", d: 6, max: DEMO_CAP_USDG, step: 10, presets: [["100", 100], ["500", 500], ["1,000 USDG", 1000]] };
  const tokMax = Math.min(1000, Math.floor((DEMO_CAP_USDG / r.mid) * 100) / 100);
  const v = (usd) => Math.max(0.01, Math.round((usd / r.mid) * 100) / 100);
  return { unit: r.symbol, d: r.decimals, max: tokMax, step: tokMax > 50 ? 0.1 : 0.01, presets: [[`≈100 USDG`, v(100)], [`≈500`, v(500)], [`≈1,000`, v(1000)]] };
}
function setDefaults() {
  const r = R(); if (!r) return;
  const c = sizeCfg(), buy = wiz.k === 0;
  setK("sizeLab", buy ? "Size, USDG" : `Size, ${r.symbol} tokens`);
  setK("limLab", buy ? "Limit price, USDG (at most)" : wiz.k === 2 ? "Take-profit price, USDG (at least)" : "Limit price, USDG (at least)");
  $("#size-r").max = c.max; $("#size-r").step = c.step;
  $("#size").value = String(c.presets[1][1]); $("#size-r").value = c.presets[1][1];
  $("#size-q").innerHTML = c.presets.map(([l, v]) => `<button class="chip" type="button" data-size="${v}">${l}</button>`).join("") + `<button class="chip" type="button" data-size="${c.max}" title="The demo faucet's cap for one order">Max</button>`;
  const steps = buy ? [-1, -2, -5] : wiz.k === 1 ? [1, 5, 10] : [1, 5, 10];
  $("#lim-q").innerHTML = `<button class="chip" type="button" data-lim="0">Market ${fmtPrice(r.mid)}</button>` + steps.map((p) => `<button class="chip" type="button" data-lim="${p}">${p > 0 ? "+" : ""}${p}%</button>`).join("");
  setLimitPct(buy ? -2 : wiz.k === 1 ? 2 : 5);
  sizeAlt();
}
function setLimitPct(p) { const r = R(); $("#limit").value = (Math.round(r.mid * (1 + p / 100) * 100) / 100).toFixed(2); limAlt(); }
function sizeAlt() {
  const r = R(); const n = Number($("#size").value.replace(/,/g, ""));
  setK("sizeAlt", Number.isFinite(n) && n > 0 ? (wiz.k === 0 ? `≈ ${(n / r.mid).toFixed(4)} ${r.symbol}` : `≈ ${fmtPrice(n * r.mid)} USDG`) : "");
}
function limAlt() {
  const r = R(); const l = Number($("#limit").value);
  setK("limAlt", Number.isFinite(l) && l > 0 ? `${((l / r.mid - 1) * 100).toFixed(2)}% vs pool` : "");
}
$("#size-q").addEventListener("click", (e) => { const b = e.target.closest("[data-size]"); if (!b) return; $("#size").value = b.dataset.size; $("#size-r").value = b.dataset.size; changed(); });
$("#lim-q").addEventListener("click", (e) => { const b = e.target.closest("[data-lim]"); if (!b) return; setLimitPct(Number(b.dataset.lim)); changed(); });
$("#size-r").addEventListener("input", () => { $("#size").value = $("#size-r").value; changed(); });
$("#size").addEventListener("input", () => { const n = Number($("#size").value); if (Number.isFinite(n)) $("#size-r").value = n; changed(); });
$("#limit").addEventListener("input", changed);
$("#exp-q").addEventListener("click", (e) => {
  const b = e.target.closest("[data-exp]"); if (!b) return;
  wiz.exp = Number(b.dataset.exp);
  $$("#exp-q [data-exp]").forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-checked", String(on)); });
  paintSentence();
});
let qt = 0;
function changed() { sizeAlt(); limAlt(); paintSentence(); paintChart(); $("#err2").textContent = ""; clearTimeout(qt); qt = setTimeout(quote, 350); }
function paintSentence() {
  const r = R(); if (!r) return;
  const size = Number($("#size").value.replace(/,/g, "")), lim = Number($("#limit").value);
  $("#sentence").innerHTML = size > 0 && lim > 0 ? sentenceFor(r.symbol, wiz.k, size, lim, wiz.exp / 86400) : "Enter a size and a limit price.";
}

// live quote vs the limit (exact, from the pool's ticks on the server)
let qSeq = 0;
async function quote() {
  const r = R(); if (!r) return;
  const buy = wiz.k === 0, seq = ++qSeq;
  paintSentence();
  let amountIn;
  try { amountIn = toUnits($("#size").value, buy ? 6 : r.decimals); } catch { $("#qline").textContent = "Enter a size."; return; }
  if (amountIn === 0n) { $("#qline").textContent = "Enter a size."; return; }
  try {
    const qq = await getJSON(`/api/quote?pool=${r.pool}&tokenIn=${buy ? USDG : r.token}&amountIn=${amountIn}`);
    if (seq !== qSeq) return;
    const outN = buy ? fromUnits(BigInt(qq.net), r.decimals) : fromUnits(BigInt(qq.net), 6);
    const inN = buy ? fromUnits(amountIn, 6) : fromUnits(amountIn, r.decimals);
    const px = buy ? inN / outN : outN / inN, lim = Number($("#limit").value);
    const away = ((buy ? px / lim : lim / px) - 1) * 100;
    $("#qline").innerHTML = `Right now this size would ${buy ? "buy" : "sell for"} <b>${buy ? outN.toFixed(4) + " " + r.symbol : fmtPrice(outN) + " USDG"}</b> after the 10 bps fee, <b>${fmtPrice(px)}</b> per token (block ${fmtInt(qq.block)}).<br>` +
      (Number.isFinite(away) ? (away <= 0 ? `<span class="warn">Your limit is already met: the keeper would fill this on its next pass.</span>` : `The price has to ${buy ? "drop" : "rise"} ${away.toFixed(2)}% before it fills. Until then the order stays sealed.`) : "") +
      (qq.partial ? `<br><span class="warn">This pool is too thin for the full size right now.</span>` : "");
  } catch (e) { if (seq === qSeq) $("#qline").textContent = "Live quote unavailable: " + e.message; }
}

// small live price chart with the limit line (real swaps from /api/series)
let series = null; const seriesCache = {};
async function loadChart() {
  const r = R(); if (!r) return;
  if (seriesCache[r.symbol]) { series = seriesCache[r.symbol]; return paintChart(); }
  setK("chartCap", "Reading real swaps…"); paintChart();
  try { const s = await getJSON(`/api/series?sym=${r.symbol}`); if (s.points?.length > 1) { seriesCache[r.symbol] = s; if (wiz.sym === r.symbol) series = s; } } catch {}
  paintChart();
}
function paintChart() {
  const svg = $("#chart"), r = R(); if (!r) return;
  const lim = Number($("#limit").value);
  const pts = series?.points || [];
  const W = 600, H = 170, P = 10;
  if (pts.length < 2) {
    svg.innerHTML = `<line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="rgba(236,230,218,.25)" stroke-dasharray="2 4"/><text x="${W / 2}" y="${H / 2 - 10}" fill="rgba(236,230,218,.5)" font-size="12" text-anchor="middle" font-family="monospace">no swaps in the window: price from the pool only</text>`;
    setK("chartCap", series === null ? "Reading real swaps…" : `pool price ${fmtPrice(r.mid)} USDG`); setK("chartLim", lim > 0 ? `limit ${fmtPrice(lim)}` : ""); return;
  }
  const ys = pts.map((p) => p[1]).concat(lim > 0 ? [lim] : []);
  let lo = Math.min(...ys), hi = Math.max(...ys); const pad = (hi - lo) * 0.12 || hi * 0.01; lo -= pad; hi += pad;
  const t0 = pts[0][0], t1 = pts.at(-1)[0];
  const X = (t) => P + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * P), Y = (v) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("");
  const ly = lim > 0 ? Y(lim) : null;
  svg.innerHTML = `<path d="${d} L${X(t1)},${H} L${X(t0)},${H}Z" fill="rgba(236,230,218,.05)"/><path d="${d}" fill="none" stroke="#ece6da" stroke-width="1.4" vector-effect="non-scaling-stroke"/>` +
    (ly != null ? `<line x1="0" x2="${W}" y1="${ly}" y2="${ly}" stroke="#d9b66a" stroke-width="1.2" stroke-dasharray="6 5" vector-effect="non-scaling-stroke"/>` : "") +
    `<circle cx="${X(t1)}" cy="${Y(pts.at(-1)[1])}" r="3.2" fill="#ece6da"/>`;
  setK("chartCap", `${pts.length} real swaps, last ${Math.max(1, Math.round((t1 - t0) / 3600))} h`);
  setK("chartLim", lim > 0 ? `- - your limit ${fmtPrice(lim)}` : "");
}

// review
function buildTerms() {
  const r = R(), k = wiz.k, buy = k === 0;
  const amountIn = toUnits($("#size").value, buy ? 6 : r.decimals);
  const limit = toUnits($("#limit").value, 6);
  if (amountIn === 0n || limit === 0n) throw new Error("Size and limit must be above zero.");
  const capN = buy ? DEMO_CAP_USDG : 1000;
  if (fromUnits(amountIn, buy ? 6 : r.decimals) > capN) throw new Error(`The fork demo caps one order at ${buy ? fmtInt(DEMO_CAP_USDG) + " USDG" : "1,000 tokens"}.`);
  // buy: tokens out >= USDG in / limit. sell or take-profit: USDG out >= tokens in x limit. Both after the 10 bps fee.
  const minOut = buy ? (amountIn * 10n ** BigInt(r.decimals)) / limit : (amountIn * limit) / 10n ** BigInt(r.decimals);
  const expiry = Math.floor(Date.now() / 1000) + wiz.exp;
  return { r, terms: { owner: acct, pool: r.pool, tokenIn: buy ? USDG : r.token, tokenOut: buy ? r.token : USDG, amountIn, minOut, expiry, kind: k } };
}
$("#to-review").addEventListener("click", () => { try { buildTerms(); go(3); } catch (e) { $("#err2").textContent = e.message; } });
const gasOf = (re) => { const t = (book.txs || []).filter((x) => re.test(x.label) && x.gasUsed); return t.length ? Math.round(t.reduce((s, x) => s + Number(x.gasUsed), 0) / t.length) : null; };
async function paintReview() {
  $("#review").hidden = false; $("#done").hidden = true; $("#plist").innerHTML = ""; $("#err3").textContent = "";
  $("#seal-go").disabled = false; $("#back3").disabled = false;
  let built; try { built = buildTerms(); } catch (e) { $("#err3").textContent = e.message; $("#seal-go").disabled = true; return; }
  const { r, terms } = built, buy = wiz.k === 0, d = buy ? 6 : r.decimals, sym = buy ? "USDG" : r.symbol;
  const size = fromUnits(terms.amountIn, d), lim = Number($("#limit").value);
  setK("sentence3", ""); $("[data-k=sentence3]").innerHTML = sentenceFor(r.symbol, wiz.k, size, lim, wiz.exp / 86400);
  const have = bal[terms.tokenIn.toLowerCase()] || 0n;
  const need = have < terms.amountIn ? roundUp(fromUnits(terms.amountIn - have, d)) : 0;
  wiz.deposit = need;
  $("#pub-list").innerHTML = [
    [`<span class="tip" tabindex="0" data-tip="keccak256 of the terms and a random salt. It binds the contract to these exact terms.">Commitment</span>`, "32 bytes"],
    [`<span class="tip" tabindex="0" data-tip="Your terms encrypted to the keeper's key with ML-KEM-768 + X25519 and XChaCha20-Poly1305. Opaque to everyone else.">Ciphertext</span>`, "1,449 bytes"],
    ["Expiry", new Date(terms.expiry * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC"],
    ["Owner", short(acct) + " (session)"],
    ["Deposit", need ? `${fmtAmt(need, sym)} (token and amount are visible)` : "none, your balance covers it"],
  ].map(([a, b]) => `<li><span>${a}</span><span>${b}</span></li>`).join("");
  $("#priv-list").innerHTML = [["Stock", r.symbol], ["Side", KIND[wiz.k]], ["Size", fmtAmt(size, sym)], ["Limit price", fmtPrice(lim) + " USDG"], ["Salt", "32 random bytes"]].map(([a, b]) => `<li><span>${a}</span><span>${esc(b)}</span></li>`).join("");
  const gP = gasOf(/^place/), gD = gasOf(/^deposit/), gF = gasOf(/^fill/);
  const feeN = buy ? size * 0.001 : size * lim * 0.001;
  $("#cost-list").innerHTML = [["Place", gP ? `≈ ${fmtInt(gP)} gas` : "measured after the first place"], ["Deposit", need ? (gD ? `≈ ${fmtInt(gD)} gas` : "one deposit tx") : "not needed"], ["Fill (paid by the keeper)", gF ? `≈ ${fmtInt(gF)} gas` : "-"], ["Fee on fill", `10 bps ≈ ${buy ? fmtPrice(feeN) + " USDG" : fmtPrice(feeN) + " USDG"}`]].map(([a, b]) => `<li><span>${a}</span><span>${b}</span></li>`).join("");
  setK("kFp", fork.keeper?.fingerprint ? short(fork.keeper.fingerprint) : "fork not running");
  $("#scr").classList.remove("ct");
  $("#scr").textContent = `stock     ${r.symbol}\nside      ${KIND[wiz.k].toLowerCase()}\nsize      ${fmtAmt(size, sym)}\nlimit     ${fmtPrice(lim)} USDG\nexpiry    ${new Date(terms.expiry * 1000).toISOString().slice(0, 16)} UTC`;
}
// the terms scramble into the ciphertext: plaintext chars swap to hex from left to right
function scramble(el, plain, cipherHex) {
  const target = hexChunks(cipherHex, 4).slice(0, 360);
  if (reduced) { el.textContent = target + " …"; el.classList.add("ct"); return Promise.resolve(); }
  return new Promise((res) => {
    const H = "0123456789abcdef", t0 = performance.now(), dur = 900;
    const len = Math.max(plain.length, target.length);
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      let s = "";
      for (let i = 0; i < len; i++) {
        const edge = p * len * 1.15 - i;
        s += edge > 8 ? target[i] || "" : edge > 0 ? (target[i] === " " ? " " : H[(Math.random() * 16) | 0]) : plain[i] || "";
      }
      el.textContent = s; if (p > 0.5) el.classList.add("ct");
      p < 1 ? requestAnimationFrame(tick) : (el.textContent = target + " …", res());
    };
    requestAnimationFrame(tick);
  });
}
const pstep = (txt) => { const li = document.createElement("li"); li.innerHTML = `<span>${txt}</span><span>…</span>`; $("#plist").appendChild(li); return (right) => (li.lastChild.textContent = right); };
$("#seal-go").addEventListener("click", async () => {
  $("#err3").textContent = "";
  $("#seal-go").disabled = true; $("#back3").disabled = true;
  try {
    if (!fork.keeper?.publicKey || !fork.contract) throw new Error("The local fork is not running, so there is no keeper key to seal to. Start it with npm start.");
    const { r, terms } = buildTerms(), buy = wiz.k === 0;
    const ctx = { chainId: fork.chainId, contract: fork.contract };
    const pub = S.unpackPublic(fork.keeper.publicKey), salt = S.newSalt();
    const t0 = performance.now();
    const blob = S.seal(pub, S.encodeTerms(terms, salt), ctx);
    const ms = performance.now() - t0;
    const commitment = S.commitment(terms, salt, ctx);
    const s1 = pstep(`Sealed in this browser: ${blob.length.toLocaleString("en-US")} bytes, commitment ${short(commitment)}`);
    await scramble($("#scr"), $("#scr").textContent, S.hex(blob));
    s1(`${ms.toFixed(1)} ms`);
    if (wiz.deposit) {
      const d = buy ? 6 : r.decimals;
      const s2 = pstep(`Deposit ${fmtAmt(wiz.deposit, buy ? "USDG" : r.symbol)} to your fork balance (fork faucet)`);
      const rr = await postJSON("/api/fork/fund", { owner: acct, token: terms.tokenIn, amount: toUnits(String(wiz.deposit), d).toString() });
      s2(`gas ${fmtInt(rr.gasUsed)}`);
    }
    const s3 = pstep("Place: commitment + ciphertext");
    const rp = await postJSON("/api/fork/place", { owner: acct, commitment, ciphertext: S.hex(blob), expiry: terms.expiry });
    s3(`#${rp.id}, gas ${fmtInt(rp.gasUsed)}`);
    const m = mine();
    m[rp.id] = { terms, salt, sym: r.symbol, decimals: r.decimals, contract: fork.contract, commitment };
    saveMine(m);
    $("[data-k=doneLine]").innerHTML = `Order #${rp.id} is on the fork at block ${fmtInt(rp.block)}. ${sentenceFor(r.symbol, wiz.k, fromUnits(terms.amountIn, buy ? 6 : r.decimals), Number($("#limit").value), wiz.exp / 86400)}`;
    $("#review").hidden = true; $("#done").hidden = false;
    toast(`Order #${rp.id} sealed and placed on the fork.`);
    refresh();
  } catch (e) { $("#err3").textContent = e.message; $("#seal-go").disabled = false; $("#back3").disabled = false; toast(e.message, true); }
});
$("#again").addEventListener("click", () => go(1));

// ---------------------------------------------------------------- my orders
function distance(o) {
  const r = bySym(o.me.sym); if (!r) return "-";
  const t = readTerms(o.me);
  const away = t.buy ? (r.mid / t.limit - 1) * 100 : (t.limit / r.mid - 1) * 100;
  return away <= 0 ? `<span class="warn">limit met</span>` : `${t.buy ? "drop" : "rise"} ${away.toFixed(2)}%`;
}
function paintMine() {
  const my = myOrders();
  if (!my.length) { put("#my-wrap", `<div class="empty"><p>You have no orders on the fork yet. Your first one takes three steps.</p><a class="btn" href="#seal">Seal an order</a></div>`); return; }
  put("#my-wrap", `<table class="tbl cards"><thead><tr><th scope="col">#</th><th scope="col">Order</th><th scope="col">Status</th><th scope="col" class="r">Distance to limit</th><th scope="col">Expires, UTC</th><th scope="col" class="r">Actions</th></tr></thead><tbody>` +
    my.map((o) => {
      const t = readTerms(o.me), st = statusOf(o), sym = t.buy ? "USDG" : o.me.sym;
      const held = (bal[o.me.terms.tokenIn.toLowerCase()] || 0n) > 0n;
      const acts = st === "sealed" || st === "revealed" ? `<button type="button" data-act="cancel" data-id="${o.id}">Cancel</button>${o.revealed ? "" : `<button type="button" data-act="reveal" data-id="${o.id}">Reveal</button>`}` : held ? `<button type="button" data-act="withdraw" data-id="${o.id}">Withdraw</button>` : `<span class="dim">balance withdrawn</span>`;
      return `<tr class="mine"><td><span class="id">${o.id}</span></td><td class="wide"><div class="sym" style="display:flex;gap:10px;align-items:center">${tokenLogo(o.me.sym, 30)}<div class="terms">${KIND[t.k]} ${fmtAmt(t.inN, sym)} ${t.buy ? "of " + o.me.sym : ""} at ${fmtPrice(t.limit)}<small>${o.revealed ? "revealed: now public" : "decrypted in this browser only"}</small></div></div></td>` +
        `<td><span class="st ${st}">${st}</span></td><td class="r num">${st === "sealed" || st === "revealed" ? distance(o) : "-"}</td><td class="num">${dmy(t.expiry)}</td><td class="wide"><div class="acts">${acts}</div></td></tr>`;
    }).join("") + `</tbody></table><p class="fig">Distance = how far the live pool price must move before the order can fill. Withdraw returns your whole fork balance of that token.</p>`);
}
async function act(kind, id) {
  const m = mine()[id]; if (!m) return;
  const texts = {
    cancel: ["Cancel this order?", `Order #${id} will be closed on the fork. ${book.orders.find((o) => o.id === id)?.revealed ? "Its terms are already public." : "Its terms stay sealed."} Your balance stays deposited until you withdraw it.`, "Cancel order"],
    reveal: ["Reveal this order?", `The terms of order #${id} become public on the fork, so any keeper can fill it. This cannot be undone.`, "Reveal terms"],
    withdraw: ["Withdraw your balance?", `Your whole fork balance of ${m.terms.tokenIn.toLowerCase() === USDG.toLowerCase() ? "USDG" : m.sym} goes back to your session account on the fork.`, "Withdraw"],
  }[kind];
  if (!(await confirmBox(...texts))) return;
  try {
    if (kind === "cancel") await postJSON("/api/fork/cancel", { owner: acct, id });
    if (kind === "reveal") await postJSON("/api/fork/reveal", { owner: acct, id, terms: m.terms, salt: m.salt });
    if (kind === "withdraw") await postJSON("/api/fork/withdraw", { owner: acct, token: m.terms.tokenIn });
    toast({ cancel: `Order #${id} cancelled.`, reveal: `Order #${id} revealed: any keeper can fill it now.`, withdraw: "Withdrawn to your session account on the fork." }[kind]);
    refresh();
  } catch (e) { toast(e.message, true); }
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-act]"); if (b) act(b.dataset.act, Number(b.dataset.id)); });

// ---------------------------------------------------------------- book, fills, reserve, verify
function paintBook() {
  put("#book-rows", book.orders.map((o) => {
    const me = o.owner.toLowerCase() === acct.toLowerCase(), st = statusOf(o);
    return `<tr class="${me ? "mine" : ""}"><td><span class="id">${o.id}</span></td><td>${me ? "you" : o.demo ? "fork demo" : ""} <span class="dim num">${short(o.owner)}</span></td><td class="wide"><span class="hex">${o.commitment.slice(0, 18)}…${o.commitment.slice(-6)}</span></td><td class="r num">${o.ctBytes.toLocaleString("en-US")} B</td><td class="num">${dmy(o.placedAt)}</td><td><span class="st ${st}">${st}</span></td></tr>`;
  }).join("") || `<tr><td colspan="6"><div class="empty"><p>The book is empty. Seal the first order.</p><a class="btn" href="#seal">Seal an order</a></div></td></tr>`);
}
function tokAmt(addr, v) {
  const usdg = addr.toLowerCase() === USDG.toLowerCase(), r = usdg ? null : byToken(addr);
  return usdg ? fmtPrice(fromUnits(v, 6)) + " USDG" : r ? fmtAmt(fromUnits(v, r.decimals), r.symbol) : short(addr);
}
function paintFills() {
  const fl = book.orders.filter((o) => o.fill);
  put("#fill-wrap", fl.length ? `<table class="tbl cards"><thead><tr><th scope="col">#</th><th scope="col">Stock</th><th scope="col" class="r">Paid in</th><th scope="col" class="r">Received</th><th scope="col" class="r">Fee</th><th scope="col">Time, UTC</th><th scope="col">Tx</th></tr></thead><tbody>` +
    fl.map((o) => { const sym = byToken(o.fill.tokenIn)?.symbol || byToken(o.fill.tokenOut)?.symbol || "?"; return `<tr><td><span class="id">${o.id}</span></td><td><div style="display:flex;gap:8px;align-items:center">${tokenLogo(sym, 26)}${sym}</div></td><td class="r num">${tokAmt(o.fill.tokenIn, o.fill.amountIn)}</td><td class="r num">${tokAmt(o.fill.tokenOut, o.fill.amountOut)}</td><td class="r num">${tokAmt(o.fill.tokenOut, o.fill.fee)}</td><td class="num">${dmy(o.fill.time)}</td><td class="num dim">${short(o.fill.tx)} · ${fmtInt(o.fill.block)}</td></tr>`; }).join("") + `</tbody></table>`
    : `<div class="empty"><p>No fills on the fork yet. The keeper fills an order the moment the live pool quote meets its limit.</p><a class="btn" href="#seal">Seal an order</a></div>`);
  put("#klog", (book.log || []).map((l) => `<li><span class="num">${new Date(l.at * 1000).toISOString().slice(11, 19)}</span><span>#${l.id}</span><span class="${l.action === "filled" ? "f" : ""}">${esc(l.action)}${l.gas ? `, gas ${fmtInt(l.gas)}` : ""}</span></li>`).join("") || `<li><span>-</span><span></span><span>no keeper decisions yet</span></li>`);
}
function paintReserve() {
  const f = feeTotals();
  put("#fee-list", Object.entries(f.by).map(([s, n]) => `<li><span class="dim">fees</span>${tokenLogo(s, 26)}<span class="ev"><b class="num">${s === "USDG" ? fmtPrice(n) : n.toPrecision(4)} ${s}</b></span><span></span></li>`).join("") || `<li><span class="dim">No fees yet: the reserve fills up with 10 bps of every fill.</span></li>`);
  put("#res-kv", [["Reserve (fork)", fork.reserve ? `${fork.reserve} <span class="dim">(address on the local fork)</span>` : "-"], ["SealedOrders (fork)", fork.contract || "-"], ["Fee", "10 bps of every fill, taken in the token received"], __TOKEN__ ? ["Buyback & burn", "planned: the buyback hook can be set once and never changed"] : ["What it does", "announced at launch; its one destination can be set once and never changed"], ["Total, all fills", f.usd ? "≈ $" + f.usd.toFixed(2) : "0"]].map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join(""));
}
function paintVerify() {
  put("#ver-kv", [["Session account", acct], ["Keeper key", fork.keeper?.fingerprint ? `${fork.keeper.fingerprint} (ML-KEM-768 1,184 B + X25519 32 B)` : "fork not running"], ["SealedOrders (fork)", fork.contract || "-"], ["Forked at block", fmtInt(fork.forkBlock)], ["Your sealed orders", `${myOrders().length}, terms kept in this browser's storage only`]].map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join(""));
}
getJSON("/api/verify").then((v) => {
  const fm = v.forge?.match(/(\d+) tests passed, (\d+) failed/); if (fm) setK("vForge", `${fm[1]}/${+fm[1] + +fm[2]}`);
  const np = v.npm?.match(/ℹ pass (\d+)/), nf = v.npm?.match(/ℹ fail (\d+)/); if (np) setK("vNpm", `${np[1]}/${+np[1] + +(nf?.[1] || 0)}`);
}).catch(() => {});

// ---------------------------------------------------------------- data refresh
async function refresh() {
  try {
    const [b, bl] = await Promise.all([getJSON("/api/book"), getJSON(`/api/fork/balances?owner=${acct}`).catch(() => ({ balances: {} }))]);
    book = b; fork = b.fork || fork;
    bal = Object.fromEntries(Object.entries(bl.balances || {}).map(([k, v]) => [k.toLowerCase(), BigInt(v)]));
  } catch {}
  paintTop(); paintOverview(); paintMine(); paintBook(); paintFills(); paintReserve(); paintVerify();
}

// ---------------------------------------------------------------- start
paintTop(); paintGrid();
const q0 = new URLSearchParams(location.search).get("sym");
pick(bySym(q0) ? q0 : bySym("NVDA") ? "NVDA" : rows()[0]?.symbol);
if (bySym(q0) && location.hash === "#seal") go(2); else go(1);
route();
refresh();
every(8000, refresh);
every(30000, async () => { board = await getJSON("/api/board"); paintTop(); paintGrid(); });
