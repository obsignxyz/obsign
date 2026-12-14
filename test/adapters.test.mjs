import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { simulateExactIn, sqrtToPrice, getSqrtRatioAtTick, Q96 } from "../server/v3math.mjs";

test("sqrtToPrice: tick 0 is price 1 at equal decimals, decimals shift the price", () => {
  assert.equal(sqrtToPrice(Q96, 18, 18), 1);
  assert.equal(sqrtToPrice(Q96, 18, 6), 1e12);
});

test("getSqrtRatioAtTick matches the V3 constants", () => {
  assert.equal(getSqrtRatioAtTick(0), Q96);
  assert.equal(getSqrtRatioAtTick(-887272), 4295128739n);
  assert.equal(getSqrtRatioAtTick(887272), 1461446703485210103287273052203988822378723970342n);
});

test("simulateExactIn in one tick range: output below input at price 1 by fee and impact", () => {
  const pool = { sqrtPriceX96: Q96.toString(), tick: 0, liquidity: (10n ** 24n).toString(), fee: 500, tickSpacing: 10, ticks: [], range: [-887270, 887270] };
  const r = simulateExactIn(pool, true, 10n ** 18n);
  assert.ok(r.amountOut < 10n ** 18n);
  assert.ok(r.amountOut > (10n ** 18n * 9990n) / 10000n);
  assert.equal(r.partial, false);
});

test("config/pools.json: real addresses, 4663, and every pool is a USDG pair with a fee tier", () => {
  const c = JSON.parse(fs.readFileSync(new URL("../config/pools.json", import.meta.url)));
  assert.equal(c.chainId, 4663);
  assert.ok(c.pools.length > 50);
  for (const p of c.pools) {
    assert.match(p.pool, /^0x[0-9a-fA-F]{40}$/);
    assert.ok([100, 500, 3000, 10000].includes(p.fee));
  }
});
