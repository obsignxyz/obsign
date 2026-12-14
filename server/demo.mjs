// Seeds the local fork with a few sealed orders from three labelled fork demo accounts so the sealed book is not empty on
// first load. Limits come from the live mainnet quote at seed time: two sit away from the price (they stay sealed),
// one is set at the current quote so the keeper fills it on its first pass. Fork only; labelled "fork demo" in the UI.
import * as S from "../lib/seal.mjs";

export async function seedDemo({ fork, live, keeper, log = console.log }) {
  const so = fork.state.deploy.SealedOrders;
  if (Number(await fork.call(so, fork.ABI.orders, "orderCount")) > 0) return;
  const ctx = { chainId: fork.CHAIN_ID, contract: so };
  const now = await fork.forkNow();
  const ERC20 = [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] }];
  const plan = [
    { who: fork.DEMO[0], sym: "NVDA", kind: 0, usd: 500, offsetBps: -600 }, // limit buy 6% under the quote
    { who: fork.DEMO[1], sym: "TSLA", kind: 2, tokens: 0.4, offsetBps: 900 }, // take-profit 9% over the quote
    { who: fork.DEMO[2], sym: "QQQ", kind: 0, usd: 1000, offsetBps: 30 }, // 0.3% through the quote: fills on the first keeper pass
    { who: fork.DEMO[0], sym: "AMZN", kind: 1, tokens: 1, offsetBps: 450 }, // limit sell 4.5% over
    { who: fork.DEMO[2], sym: "SPY", kind: 0, usd: 300, offsetBps: -800, reveal: true }, // revealed on purpose: the /verify byte-flip fixture
  ];
  for (const o of plan) {
    const row = live.findToken(o.sym);
    if (!row) continue;
    const buy = o.kind === 0;
    const tokenIn = buy ? live.USDG : row.token, tokenOut = buy ? row.token : live.USDG;
    const amountIn = buy ? BigInt(o.usd) * 10n ** 6n : BigInt(Math.round(o.tokens * 1e6)) * 10n ** BigInt(row.decimals - 6);
    const q = await live.quoteExactIn(row.pool, tokenIn, amountIn);
    // buy: a lower price means more tokens out; sell: a higher price means more USDG out
    const minOut = (q.net * BigInt(10_000 + (buy ? -o.offsetBps : o.offsetBps))) / 10_000n;
    const terms = { owner: o.who, pool: row.pool, tokenIn, tokenOut, amountIn, minOut, expiry: now + 7 * 86400, kind: o.kind };
    const salt = S.newSalt();
    const blob = S.seal(keeper.pub, S.encodeTerms(terms, salt), ctx);
    await fork.faucet(o.who, tokenIn, amountIn, buy ? null : row.pool);
    await fork.write(o.who, tokenIn, ERC20, "approve", [so, amountIn], "approve (fork demo)");
    // round deposits, as the docs suggest: a balance is visible, a single order's size is not
    await fork.write(o.who, so, fork.ABI.orders, "deposit", [tokenIn, amountIn], "deposit (fork demo)");
    await fork.write(o.who, so, fork.ABI.orders, "place", [S.commitment(terms, salt, ctx), S.hex(blob), BigInt(terms.expiry)], "place (fork demo)");
    if (o.reveal) {
      const id = BigInt(Number(await fork.call(so, fork.ABI.orders, "orderCount")) - 1);
      await fork.write(o.who, so, fork.ABI.orders, "reveal", [id, { ...terms, expiry: BigInt(terms.expiry) }, salt], "reveal (fork demo)");
    }
    log(`[demo] sealed ${o.sym} ${S.KINDS[o.kind]} for a fork demo account`);
  }
}
