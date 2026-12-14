// The keeper. Holds the ML-KEM-768 + X25519 secret key (generated locally into data/keeper-key.json, never committed),
// opens sealed orders from the fork contract, watches the live mainnet pool quote (read-only), and fills on the local
// fork when the sealed limit is met. It can only fill or wait: the contract checks the commitment on every fill.
//
// Two logs: the PUBLIC log (served to the page) says only order id + decision, never terms. The PRIVATE log
// (data/keeper-private.log, local file) has the numbers, as a real keeper's own log would.
import fs from "node:fs";
import path from "node:path";
import * as S from "../lib/seal.mjs";

export const KEY_FILE = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "data", "keeper-key.json");

export function loadOrCreateKeys(file = KEY_FILE) {
  if (fs.existsSync(file)) {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    return { kemPk: S.unhex(j.kemPk), kemSk: S.unhex(j.kemSk), xPk: S.unhex(j.xPk), xSk: S.unhex(j.xSk), createdAt: j.createdAt };
  }
  const k = S.keygen();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ note: "Obsign keeper secret key. Local only, never commit.", createdAt: new Date().toISOString(), kemPk: S.hex(k.kemPk), kemSk: S.hex(k.kemSk), xPk: S.hex(k.xPk), xSk: S.hex(k.xSk) }, null, 1), { mode: 0o600 });
  return { ...k, createdAt: new Date().toISOString() };
}

/**
 * Pure decision for one open order. Inputs are plain values so tests can cover every branch.
 * order: { id, owner, expiry, status }, opened: { terms } | { error }, now: unix s, balance: bigint (owner's tokenIn
 * balance in the contract), quote: { net: bigint, partial: bool } | null (live mainnet quote for amountIn).
 */
export function decide({ order, opened, now, balance, quote }) {
  if (order.status !== "open") return { action: "skip", reason: order.status };
  if (!opened || opened.error) return { action: "skip", reason: "cannot open: not sealed to this key or tampered" };
  const t = opened.terms;
  if (t.owner.toLowerCase() !== order.owner.toLowerCase() || t.expiry !== order.expiry) return { action: "skip", reason: "sealed terms do not match the order (fill would revert)" };
  if (now > order.expiry) return { action: "skip", reason: "expired" };
  if (balance < t.amountIn) return { action: "wait", reason: "owner balance below order size" };
  if (!quote) return { action: "wait", reason: "no live quote" };
  if (quote.partial) return { action: "wait", reason: "pool too thin for the full size" };
  if (quote.net >= t.minOut) return { action: "fill", reason: "live quote meets the sealed limit" };
  return { action: "hold", reason: "limit not reached" };
}

/** bps the live net output is below (+) or above (-) the sealed minOut. For the private log only. */
export const gapBps = (net, minOut) => (minOut > 0n ? Number(((minOut - net) * 100000n) / minOut) / 10 : 0);

export function createKeeper({ fork, live, intervalMs = 15e3, log = () => {} }) {
  const keys = loadOrCreateKeys();
  const pub = { kemPk: keys.kemPk, xPk: keys.xPk };
  const opened = new Map(); // order id -> { terms } | { error }
  const publicLog = [];
  const privateFile = path.join(path.dirname(KEY_FILE), "keeper-private.log");
  const last = new Map(); // id -> last public action, so the public log records changes, not every tick
  const stats = { ticks: 0, fills: 0, lastTick: 0, lastError: "" };

  const pubLine = (id, action, extra = {}) => {
    if (last.get(id) === action && action !== "filled") return;
    last.set(id, action);
    publicLog.unshift({ at: Math.floor(Date.now() / 1000), id, action, ...extra });
    publicLog.length = Math.min(publicLog.length, 300);
  };
  const privLine = (s) => fs.appendFileSync(privateFile, `${new Date().toISOString()} ${s}\n`);

  async function tick() {
    if (fork.state.status !== "ready") return;
    stats.ticks++;
    stats.lastTick = Math.floor(Date.now() / 1000);
    const ctx = { chainId: fork.CHAIN_ID, contract: fork.state.deploy.SealedOrders };
    let book;
    try { book = await fork.readBook(); } catch (e) { stats.lastError = e.message; return; }
    const now = await fork.forkNow();
    for (const o of book) {
      if (o.status !== "open") { if (o.status === "cancelled") pubLine(o.id, "cancelled by owner"); continue; }
      if (!opened.has(o.id) && o.placed) {
        try { opened.set(o.id, S.decodeTerms(S.open(keys, S.unhex(o.placed.ciphertext), ctx))); } catch (e) { opened.set(o.id, { error: e.message }); }
      }
      const op = opened.get(o.id);
      let balance = 0n, quote = null;
      if (op?.terms) {
        try { balance = await fork.balanceOf(op.terms.owner, op.terms.tokenIn); } catch { /* treated as 0 */ }
        try { quote = await live.quoteExactIn(op.terms.pool, op.terms.tokenIn, op.terms.amountIn); } catch (e) { stats.lastError = "quote: " + e.message; }
      }
      const d = decide({ order: o, opened: op, now, balance, quote });
      if (op?.terms && quote) privLine(`#${o.id} ${d.action} (${d.reason}) live net ${quote.net} vs sealed min ${op.terms.minOut} gap ${gapBps(quote.net, op.terms.minOut)} bps, block ${quote.block}`);
      else privLine(`#${o.id} ${d.action} (${d.reason})`);
      if (d.action !== "fill") { pubLine(o.id, d.action === "hold" ? "holding, sealed" : d.reason); continue; }
      const t = op.terms;
      const terms = { owner: t.owner, pool: t.pool, tokenIn: t.tokenIn, tokenOut: t.tokenOut, amountIn: t.amountIn, minOut: t.minOut, expiry: BigInt(t.expiry), kind: t.kind };
      try {
        const rc = await fork.write(fork.KEEPER_ADDR, ctx.contract, fork.ABI.orders, "fill", [BigInt(o.id), terms, op.salt], `fill #${o.id}`);
        stats.fills++;
        privLine(`#${o.id} FILLED tx ${rc.transactionHash} gas ${Number(rc.gasUsed)}`);
        pubLine(o.id, "filled", { tx: rc.transactionHash, gas: Number(rc.gasUsed) });
        log(`[keeper] filled #${o.id} gas ${Number(rc.gasUsed)}`);
      } catch (e) {
        // live mainnet met the limit but the fork's copy of the pool did not (the fork is a snapshot): wait
        privLine(`#${o.id} fill refused on fork: ${e.message}`);
        pubLine(o.id, "live quote met the limit, fork pool did not yet");
      }
    }
  }

  let timer = null;
  return {
    pub, publicKeyHex: S.packPublic(pub), fingerprint: S.fingerprint(pub), createdAt: keys.createdAt,
    tick, log: publicLog, stats,
    start() { const run = async () => { try { await tick(); } catch (e) { stats.lastError = e.message; } timer = setTimeout(run, intervalMs); }; run(); },
    stop() { clearTimeout(timer); },
  };
}
