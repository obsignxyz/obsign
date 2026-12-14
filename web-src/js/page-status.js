import { $, setK, getJSON, fmtInt, ago, utc, short } from "./common.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const dot = (k) => `<span class="dot ${k}" aria-hidden="true"></span>`;

function row(name, ok, at, detail, now, maxAge) {
  const stale = at && now - at > maxAge;
  const k = ok === false ? "bad" : !at ? "wait" : stale ? "wait" : "ok";
  const word = k === "bad" ? "error" : k === "wait" ? (at ? "stale" : "waiting") : "ok";
  return `<tr><td>${name}</td><td>${dot(k)}${word}</td><td>${at ? `${ago(now - at)}<br><span class="dim">${utc(at)}</span>` : "-"}</td><td class="m hide-s">${esc(detail)}</td></tr>`;
}

async function paint() {
  const s = await getJSON("/api/status");
  const n = s.now, src = s.sources || {}, pr = s.rpc?.probe || {};
  const rows = [];
  for (const [key, label] of [["official", "Robinhood Chain RPC (official)"], ["mirror", "Robinhood Chain RPC (publicnode mirror)"]]) {
    const p = pr[key];
    rows.push(row(label, p && !p.error, p && !p.error ? n - (p.ageSec || 0) : 0, p ? (p.error || `${p.host} · block ${fmtInt(p.block)} · ${p.ms} ms${s.rpc.using === key ? " · in use" : ""}`) : "not probed", n, 120));
  }
  rows.push(row("Block number", src.block?.ok, src.block?.at, src.block?.error || `block ${fmtInt(s.block)}, every 12 s`, n, 60));
  rows.push(row("Pool reads (multicall)", src.pools?.ok, src.pools?.at, src.pools?.error || `${s.pools} pools across ${s.tokens} stock tokens, every 30 s`, n, 120));
  rows.push(row("Exact quotes (tick reads)", src.quotes?.ok, src.quotes?.at, src.quotes?.error || "on demand, cached 20 s", n, 900));
  const f = s.fork || {};
  rows.push(row("Local fork (anvil)", f.status === "ready" ? true : f.status === "error" ? false : null, f.status === "ready" ? n : 0, f.error || `${f.status}, chain ${f.chainId}, forked at block ${fmtInt(f.forkBlock)}`, n, 60));
  const k = s.keeper;
  rows.push(row("Keeper", k ? !k.lastError : null, k?.lastTick, k ? (k.lastError || `${fmtInt(k.ticks)} passes, ${fmtInt(k.fills)} fill${k.fills === 1 ? "" : "s"} since start`) : "not started", n, 60));
  $("#srcs").innerHTML = rows.join("");

  $("#fork").innerHTML = [["state", f.status || "-"], ["chain id", f.chainId], ["fork block", fmtInt(f.forkBlock)], ["SealedOrders", f.contract], ["Reserve", f.reserve], ["note", "Local fork only. Nothing on this machine sends to mainnet."]]
    .map(([a, b]) => `<dt>${a}</dt><dd>${esc(b ?? "-")}</dd>`).join("");
  const kk = f.keeper || {};
  $("#keep").innerHTML = [["key fingerprint", kk.fingerprint], ["fork address", kk.address ? short(kk.address) : "-"], ["key made", kk.createdAt ? kk.createdAt.replace("T", " ").slice(0, 16) + " UTC" : "-"], ["passes", fmtInt(k?.ticks)], ["fills", fmtInt(k?.fills)], ["last pass", k?.lastTick ? utc(k.lastTick) : "-"], ["server up since", utc(s.server?.startedAt)]]
    .map(([a, b]) => `<dt>${a}</dt><dd>${esc(b ?? "-")}</dd>`).join("");
}

const clock = () => setK("clock", new Date().toISOString().slice(11, 19));
clock(); setInterval(clock, 1000);
paint().catch((e) => ($("#srcs").innerHTML = `<tr><td colspan="4">${esc(e.message)}</td></tr>`));
setInterval(() => { if (!document.hidden) paint().catch(() => {}); }, 15000);
