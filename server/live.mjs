// Live, read-only data from Robinhood Chain mainnet: every stock-token/USDG Uniswap V3 pool in config/pools.json
// (price from slot0, USDG and token balances), the latest block, and full pool reads (ticks) for exact quotes.
import fs from "node:fs";
import { parseAbi } from "viem";
import { client } from "./chain.mjs";
import { readPool } from "./pools.mjs";
import { simulateExactIn, sqrtToPrice } from "./v3math.mjs";
import { probe, rpcState } from "./rpc.mjs";

const CFG = JSON.parse(fs.readFileSync(new URL("../config/pools.json", import.meta.url), "utf8"));
export const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const POOL = parseAbi(["function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)", "function token0() view returns (address)", "function liquidity() view returns (uint128)"]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);

export const state = { board: [], block: null, blockAt: 0, boardAt: 0, errors: [], sources: {} };
const token0 = new Map();
const mark = (key, ok, err) => { state.sources[key] = { ok, at: Math.floor(Date.now() / 1000), error: ok ? "" : String(err).slice(0, 160) }; };

export async function refreshBlock() {
  try {
    const b = await client.getBlock();
    state.block = Number(b.number);
    state.blockAt = Number(b.timestamp);
    mark("block", true);
  } catch (e) { mark("block", false, e.message); }
}

export async function refreshBoard() {
  try {
    const pools = CFG.pools.filter((p) => p.symbol !== "WETH"); // stock tokens and ETF tokens only
    const need = pools.filter((p) => !token0.has(p.pool));
    if (need.length) {
      const r = await client.multicall({ allowFailure: true, contracts: need.map((p) => ({ address: p.pool, abi: POOL, functionName: "token0" })) });
      need.forEach((p, i) => r[i].result && token0.set(p.pool, r[i].result.toLowerCase()));
    }
    const r = await client.multicall({
      allowFailure: true,
      contracts: pools.flatMap((p) => [
        { address: p.pool, abi: POOL, functionName: "slot0" },
        { address: p.pool, abi: POOL, functionName: "liquidity" },
        { address: USDG, abi: ERC20, functionName: "balanceOf", args: [p.pool] },
        { address: p.token, abi: ERC20, functionName: "balanceOf", args: [p.pool] },
      ]),
    });
    const by = new Map();
    pools.forEach((p, i) => {
      const [s0, liq, ub, tb] = r.slice(4 * i, 4 * i + 4);
      if (s0.status !== "success" || !liq.result) return;
      const stockIs0 = token0.get(p.pool) === p.token.toLowerCase();
      const p01 = sqrtToPrice(s0.result[0], stockIs0 ? p.decimals : 6, stockIs0 ? 6 : p.decimals);
      const mid = stockIs0 ? p01 : 1 / p01;
      const usdg = Number(ub.result ?? 0n) / 1e6, tokens = Number(tb.result ?? 0n) / 10 ** p.decimals;
      const row = by.get(p.symbol) || { symbol: p.symbol, name: p.name, token: p.token, decimals: p.decimals, pools: [] };
      row.pools.push({ address: p.pool, fee: p.fee, mid, usdg: Math.round(usdg), tokens, tvl: Math.round(usdg + tokens * mid), stockIs0 });
      by.set(p.symbol, row);
    });
    state.board = [...by.values()].map((row) => {
      row.pools.sort((a, b) => b.tvl - a.tvl);
      const best = row.pools[0];
      return { ...row, mid: best.mid, pool: best.address, fee: best.fee, tvl: row.pools.reduce((s, p) => s + p.tvl, 0) };
    }).filter((r) => r.tvl > 0 && Number.isFinite(r.mid)).sort((a, b) => b.tvl - a.tvl);
    state.boardAt = Math.floor(Date.now() / 1000);
    mark("pools", true);
  } catch (e) { mark("pools", false, e.message); }
}

const fullReads = new Map();
/** Full read (ticks) of one mainnet pool, cached for 20 s. */
export async function poolRead(address) {
  const c = fullReads.get(address.toLowerCase());
  if (c && Date.now() - c.t < 20e3) return c.p;
  const row = state.board.find((r) => r.pools.some((p) => p.address.toLowerCase() === address.toLowerCase()));
  if (!row) throw new Error("unknown pool " + address);
  const p = await readPool(address, { address: row.token, decimals: row.decimals });
  fullReads.set(address.toLowerCase(), { t: Date.now(), p });
  mark("quotes", true);
  return p;
}

/** Exact-input quote on the live mainnet pool. Returns gross and net (after Obsign's 10 bps) output as bigint. */
export async function quoteExactIn(poolAddress, tokenIn, amountIn) {
  const p = await poolRead(poolAddress);
  const zeroForOne = p.token0.toLowerCase() === tokenIn.toLowerCase();
  const r = simulateExactIn(p, zeroForOne, BigInt(amountIn));
  const out = r.amountOut;
  return { out, net: out - (out * 10n) / 10_000n, partial: r.partial, used: r.amountInUsed, mid: p.mid, readAt: p.readAt, block: state.block };
}

export const findToken = (sym) => state.board.find((r) => r.symbol === sym);
export const findPool = (address) => {
  for (const r of state.board) for (const p of r.pools) if (p.address.toLowerCase() === String(address).toLowerCase()) return { row: r, pool: p };
  return null;
};

export async function statusReport(extra = {}) {
  let rpcProbe = null;
  try { rpcProbe = await probe(); } catch (e) { rpcProbe = { error: e.message }; }
  return { now: Math.floor(Date.now() / 1000), block: state.block, blockAt: state.blockAt, boardAt: state.boardAt, pools: state.board.reduce((s, r) => s + r.pools.length, 0), tokens: state.board.length, sources: state.sources, rpc: { ...rpcState(), probe: rpcProbe }, ...extra };
}

export function start() {
  refreshBlock();
  refreshBoard();
  setInterval(refreshBlock, 12e3).unref();
  setInterval(refreshBoard, 30e3).unref();
}
