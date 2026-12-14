// Uniswap V3 stock/USDG pools on Robinhood Chain: discovery through the V3 factory, a full read of each pool
// (slot0, liquidity, initialized ticks around the price) in one multicall, and exact-input quotes via v3math.
import { parseAbi } from "viem";
import { client, ADDR } from "./chain.mjs";
import { simulateExactIn, sqrtToPrice, MIN_TICK, MAX_TICK } from "./v3math.mjs";

export const FEES = [100, 500, 3000, 10000];
const FACTORY = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const POOL = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
  "function liquidity() view returns (uint128)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
  "function token0() view returns (address)",
  "function tickBitmap(int16) view returns (uint256)",
  "function ticks(int24) view returns (uint128 liquidityGross, int128 liquidityNet, uint256, uint256, int56, uint160, uint32, bool initialized)",
]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const WORDS = 4; // bitmap words read on each side of the current price

const mc = (contracts) => client.multicall({ contracts, allowFailure: true });

/** All V3 USDG pools for one token with nonzero liquidity. */
export async function discoverPools(token) {
  const addrs = await mc(FEES.map((fee) => ({ address: ADDR.V3_FACTORY, abi: FACTORY, functionName: "getPool", args: [token.address, ADDR.USDG, fee] })));
  const found = FEES.map((fee, i) => ({ fee, address: addrs[i].result })).filter((p) => p.address && !/^0x0+$/.test(p.address));
  if (!found.length) return [];
  const r = await mc(found.flatMap((p) => [
    { address: p.address, abi: POOL, functionName: "liquidity" },
    { address: ADDR.USDG, abi: ERC20, functionName: "balanceOf", args: [p.address] },
  ]));
  return found.map((p, i) => ({ ...p, liquidity: r[2 * i].result ?? 0n, usdgBalance: Number(r[2 * i + 1].result ?? 0n) / 1e6 })).filter((p) => p.liquidity > 0n);
}

/** Full pool state for quoting: price, active liquidity and every initialized tick within WORDS bitmap words. */
export async function readPool(address, token) {
  const [s0, liq, fee, spacing, t0, usdgBal, tokBal] = await mc([
    { address, abi: POOL, functionName: "slot0" },
    { address, abi: POOL, functionName: "liquidity" },
    { address, abi: POOL, functionName: "fee" },
    { address, abi: POOL, functionName: "tickSpacing" },
    { address, abi: POOL, functionName: "token0" },
    { address: ADDR.USDG, abi: ERC20, functionName: "balanceOf", args: [address] },
    { address: token.address, abi: ERC20, functionName: "balanceOf", args: [address] },
  ]);
  if (s0.status !== "success") throw new Error(`slot0 failed for ${address}`);
  const [sqrtPriceX96, tick] = s0.result;
  const ts = Number(spacing.result);
  const compressed = Math.floor(Number(tick) / ts);
  const word0 = compressed >> 8;
  const words = [];
  for (let w = word0 - WORDS; w <= word0 + WORDS; w++) words.push(w);
  const bm = await mc(words.map((w) => ({ address, abi: POOL, functionName: "tickBitmap", args: [w] })));
  const tickIdx = [];
  words.forEach((w, i) => {
    let bits = bm[i].result ?? 0n;
    for (let b = 0; bits > 0n; b++, bits >>= 1n) if (bits & 1n) tickIdx.push(((w << 8) + b) * ts);
  });
  const tk = tickIdx.length ? await mc(tickIdx.map((t) => ({ address, abi: POOL, functionName: "ticks", args: [t] }))) : [];
  const ticks = tickIdx.map((t, i) => [t, (tk[i].result?.[1] ?? 0n).toString()]).sort((a, b) => a[0] - b[0]);
  const stockIs0 = t0.result.toLowerCase() === token.address.toLowerCase();
  const p01 = sqrtToPrice(sqrtPriceX96, stockIs0 ? token.decimals : 6, stockIs0 ? 6 : token.decimals);
  return {
    address, fee: Number(fee.result), tickSpacing: ts, token0: t0.result, stockIs0,
    sqrtPriceX96: sqrtPriceX96.toString(), tick: Number(tick), liquidity: liq.result.toString(),
    ticks, range: [Math.max(MIN_TICK, (word0 - WORDS) * 256 * ts), Math.min(MAX_TICK, ((word0 + WORDS + 1) * 256 - 1) * ts)],
    mid: stockIs0 ? p01 : 1 / p01, // USDG per stock token
    usdgBalance: Number(usdgBal.result ?? 0n) / 1e6, tokenBalance: Number(tokBal.result ?? 0n) / 10 ** token.decimals,
    decimals: token.decimals, readAt: Math.floor(Date.now() / 1000),
  };
}

/**
 * Quote a fixed USD size against a read pool. side "buy" = USDG in, stock out; "sell" = stock in (worth `usd` at mid), USDG out.
 * Returns the effective price per token, total cost vs mid in bps (fee + price impact), and the fee and impact parts.
 */
export function quote(pool, side, usd) {
  const feeBps = pool.fee / 100;
  if (side === "buy") {
    const amountIn = BigInt(Math.round(usd * 1e6));
    const r = simulateExactIn(pool, !pool.stockIs0, amountIn);
    const tokens = Number(r.amountOut) / 10 ** pool.decimals;
    const spent = Number(r.amountInUsed) / 1e6;
    const price = tokens > 0 ? spent / tokens : NaN;
    const costBps = (price / pool.mid - 1) * 1e4;
    return { side, usd, tokens, usdgIn: spent, price, costBps, feeBps, impactBps: costBps - feeBps, partial: r.partial, ticksCrossed: r.crossed };
  }
  const tokensIn = usd / pool.mid;
  const amountIn = BigInt(Math.round(tokensIn * 10 ** Math.min(pool.decimals, 15))) * 10n ** BigInt(Math.max(0, pool.decimals - 15));
  const r = simulateExactIn(pool, pool.stockIs0, amountIn);
  const got = Number(r.amountOut) / 1e6;
  const used = Number(r.amountInUsed) / 10 ** pool.decimals;
  const price = used > 0 ? got / used : NaN;
  const costBps = (1 - price / pool.mid) * 1e4;
  return { side, usd, tokens: used, usdgOut: got, price, costBps, feeBps, impactBps: costBps - feeBps, partial: r.partial, ticksCrossed: r.crossed };
}

/** Pick the pool with the cheapest round trip at `usd`; pools that cannot fill are last. */
export function bestPool(reads, usd) {
  const scored = reads.map((p) => {
    const b = quote(p, "buy", usd), s = quote(p, "sell", usd);
    return { p, b, s, score: (b.partial || s.partial ? 1e9 : 0) + b.costBps + s.costBps };
  }).sort((x, y) => x.score - y.score);
  return scored[0] || null;
}
