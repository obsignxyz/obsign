// Uniswap V3 swap math in BigInt, ported from TickMath / SqrtPriceMath / SwapMath (v3-core). Pure, no I/O.
// simulateExactIn walks initialized ticks exactly like the pool would, so a quote is what the pool returns,
// as long as the walk stays inside the loaded tick range (otherwise `partial` is set).

export const Q96 = 1n << 96n;
export const MIN_TICK = -887272;
export const MAX_TICK = 887272;
const MAX_U256 = (1n << 256n) - 1n;

const mulDiv = (a, b, d) => (a * b) / d;
const mulDivUp = (a, b, d) => { const p = a * b; return p / d + (p % d ? 1n : 0n); };
const divUp = (a, b) => a / b + (a % b ? 1n : 0n);

export function getSqrtRatioAtTick(tick) {
  const absTick = BigInt(Math.abs(tick));
  if (absTick > BigInt(MAX_TICK)) throw new Error("tick out of range");
  let r = absTick & 1n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
  const M = [
    0xfff97272373d413259a46990580e213an, 0xfff2e50f5f656932ef12357cf3c7fdccn, 0xffe5caca7e10e4e61c3624eaa0941cd0n,
    0xffcb9843d60f6159c9db58835c926644n, 0xff973b41fa98c081472e6896dfb254c0n, 0xff2ea16466c96a3843ec78b326b52861n,
    0xfe5dee046a99a2a811c461f1969c3053n, 0xfcbe86c7900a88aedcffc83b479aa3a4n, 0xf987a7253ac413176f2b074cf7815e54n,
    0xf3392b0822b70005940c7a398e4b70f3n, 0xe7159475a2c29b7443b29c7fa6e889d9n, 0xd097f3bdfd2022b8845ad8f792aa5825n,
    0xa9f746462d870fdf8a65dc1f90e061e5n, 0x70d869a156d2a1b890bb3df62baf32f7n, 0x31be135f97d08fd981231505542fcfa6n,
    0x9aa508b5b7a84e1c677de54f3e99bc9n, 0x5d6af8dedb81196699c329225ee604n, 0x2216e584f5fa1ea926041bedfe98n,
    0x48a170391f7dc42444e8fa2n,
  ];
  for (let i = 0; i < M.length; i++) if (absTick & (1n << BigInt(i + 1))) r = (r * M[i]) >> 128n;
  if (tick > 0) r = MAX_U256 / r;
  return (r >> 32n) + (r % (1n << 32n) === 0n ? 0n : 1n);
}

export function getAmount0Delta(a, b, L, roundUp) {
  if (a > b) [a, b] = [b, a];
  const n1 = L << 96n, n2 = b - a;
  return roundUp ? divUp(mulDivUp(n1, n2, b), a) : mulDiv(n1, n2, b) / a;
}

export function getAmount1Delta(a, b, L, roundUp) {
  if (a > b) [a, b] = [b, a];
  return roundUp ? mulDivUp(L, b - a, Q96) : mulDiv(L, b - a, Q96);
}

function nextSqrtFromInput(sqrtP, L, amountIn, zeroForOne) {
  if (zeroForOne) {
    const n1 = L << 96n;
    return mulDivUp(n1, sqrtP, n1 + amountIn * sqrtP);
  }
  return sqrtP + (amountIn << 96n) / L;
}

/** One SwapMath.computeSwapStep for exact input. */
export function computeSwapStep(cur, target, L, remaining, feePips) {
  const zeroForOne = cur >= target;
  const fee = BigInt(feePips);
  const lessFee = mulDiv(remaining, 1000000n - fee, 1000000n);
  let amountIn = zeroForOne ? getAmount0Delta(target, cur, L, true) : getAmount1Delta(cur, target, L, true);
  let next;
  if (lessFee >= amountIn) next = target;
  else next = L === 0n ? target : nextSqrtFromInput(cur, L, lessFee, zeroForOne);
  const max = next === target;
  if (!max) amountIn = zeroForOne ? getAmount0Delta(next, cur, L, true) : getAmount1Delta(cur, next, L, true);
  const amountOut = zeroForOne ? getAmount1Delta(next, cur, L, false) : getAmount0Delta(cur, next, L, false);
  const feeAmount = !max ? remaining - amountIn : mulDivUp(amountIn, fee, 1000000n - fee);
  return { next, amountIn, amountOut, feeAmount };
}

/**
 * Exact-input swap through a V3 pool.
 * pool: { sqrtPriceX96, tick, liquidity, fee, ticks: [[tick, liquidityNet], ...] sorted asc, range: [lo, hi] loaded tick range }
 * Returns { amountOut, amountInUsed, feePaid, partial, crossed, sqrtAfter }.
 */
export function simulateExactIn(pool, zeroForOne, amountIn) {
  let remaining = BigInt(amountIn), out = 0n, feePaid = 0n, crossed = 0;
  let sqrtP = BigInt(pool.sqrtPriceX96), tick = Number(pool.tick), L = BigInt(pool.liquidity);
  const ticks = pool.ticks;
  const [lo, hi] = pool.range || [MIN_TICK, MAX_TICK];
  let partial = false;
  for (let guard = 0; remaining > 0n && guard < 500; guard++) {
    let nextTick = null, net = 0n;
    if (zeroForOne) {
      for (let i = ticks.length - 1; i >= 0; i--) if (ticks[i][0] <= tick) { nextTick = ticks[i][0]; net = BigInt(ticks[i][1]); break; }
    } else {
      for (let i = 0; i < ticks.length; i++) if (ticks[i][0] > tick) { nextTick = ticks[i][0]; net = BigInt(ticks[i][1]); break; }
    }
    let edge = false;
    if (nextTick === null) { nextTick = zeroForOne ? Math.max(lo, MIN_TICK + 1) : Math.min(hi, MAX_TICK - 1); edge = true; }
    const target = getSqrtRatioAtTick(nextTick);
    if (L === 0n && edge) { partial = true; break; }
    const s = computeSwapStep(sqrtP, target, L, remaining, pool.fee);
    remaining -= s.amountIn + s.feeAmount;
    out += s.amountOut;
    feePaid += s.feeAmount;
    sqrtP = s.next;
    if (sqrtP === target) {
      if (edge) { if (remaining > 0n) partial = true; break; }
      L += zeroForOne ? -net : net;
      tick = zeroForOne ? nextTick - 1 : nextTick;
      crossed++;
    } else break;
  }
  return { amountOut: out, amountInUsed: BigInt(amountIn) - remaining, feePaid, partial: partial || remaining > 0n, crossed, sqrtAfter: sqrtP };
}

/** Mid price of token1 per token0 as a float, adjusted for decimals. */
export function sqrtToPrice(sqrtPriceX96, dec0, dec1) {
  const s = Number(BigInt(sqrtPriceX96)) / 2 ** 96;
  return s * s * 10 ** (dec0 - dec1);
}
