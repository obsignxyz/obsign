// Finds every stock-token/USDG Uniswap V3 pool with liquidity on Robinhood Chain (read-only) and writes config/pools.json.
import fs from "node:fs";
import { initRpc } from "../server/rpc.mjs";
import { client } from "../server/chain.mjs";
import { discoverPools } from "../server/pools.mjs";
await initRpc();
const { tokens } = JSON.parse(fs.readFileSync(new URL("../config/tokens.json", import.meta.url)));
const block = Number(await client.getBlockNumber());
const out = [];
for (const t of tokens.filter((t) => t.kind !== "stable")) {
  try {
    const ps = await discoverPools(t);
    for (const p of ps) out.push({ symbol: t.symbol, name: t.name, token: t.address, decimals: t.decimals, kind: t.kind, pool: p.address, fee: p.fee, usdg: Math.round(p.usdgBalance) });
  } catch (e) { console.error(t.symbol, e.message); }
}
fs.writeFileSync(new URL("../config/pools.json", import.meta.url), JSON.stringify({ chainId: 4663, block, at: new Date().toISOString(), pools: out }, null, 1));
console.log("block", block, "pools", out.length, "tokens", new Set(out.map((p) => p.symbol)).size);
console.log(out.sort((a, b) => b.usdg - a.usdg).slice(0, 15).map((p) => `${p.symbol} ${p.fee} $${p.usdg}`).join("\n"));
