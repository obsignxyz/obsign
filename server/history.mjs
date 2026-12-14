// Real price series for one pool from its Uniswap V3 Swap events (sqrtPriceX96 after each swap), read-only from
// Robinhood Chain. Used for the price line on the home page and in /app. Cached for 5 minutes per pool.
import { rpc } from "./rpc.mjs";
import { sqrtToPrice } from "./v3math.mjs";

const SWAP = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const cache = new Map();

/** pool: { address, stockIs0, decimals }. Returns { points: [[unixTime, priceUsdg]], fromBlock, toBlock, swaps }. */
/** Cached 5 min; if a refresh fails, the last good series is served (marked stale) and the next call retries. One retry on the first fetch. */
export async function priceSeries(pool, opts = {}) {
  const key = pool.address.toLowerCase();
  const c = cache.get(key);
  if (c && Date.now() - c.t < 5 * 60e3) return c.v;
  try { return await fetchSeries(pool, opts); }
  catch (e) {
    if (c) return { ...c.v, stale: true };
    return await fetchSeries(pool, opts);
  }
}

async function fetchSeries(pool, { span = 200_000 } = {}) {
  const key = pool.address.toLowerCase();
  const head = parseInt(await rpc("eth_blockNumber"), 16);
  const from = head - span;
  const [logs, bFrom, bHead] = await Promise.all([
    rpc("eth_getLogs", [{ address: pool.address, topics: [SWAP], fromBlock: "0x" + from.toString(16), toBlock: "0x" + head.toString(16) }]),
    rpc("eth_getBlockByNumber", ["0x" + from.toString(16), false]),
    rpc("eth_getBlockByNumber", ["0x" + head.toString(16), false]),
  ]);
  const t0 = Number(bFrom.timestamp), t1 = Number(bHead.timestamp);
  const at = (b) => Math.round(t0 + ((b - from) / (head - from)) * (t1 - t0)); // block time interpolated between the two ends
  const points = logs.map((l) => {
    const sqrt = BigInt("0x" + l.data.slice(2 + 128, 2 + 192));
    const p01 = sqrtToPrice(sqrt, pool.stockIs0 ? pool.decimals : 6, pool.stockIs0 ? 6 : pool.decimals);
    return [at(parseInt(l.blockNumber, 16)), pool.stockIs0 ? p01 : 1 / p01];
  }).filter((p) => Number.isFinite(p[1]) && p[1] > 0);
  const v = { points, fromBlock: from, toBlock: head, fromTime: t0, toTime: t1, swaps: points.length, approxTime: true };
  cache.set(key, { t: Date.now(), v });
  return v;
}
