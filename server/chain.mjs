// Read-only viem client for Robinhood Chain mainnet over the failover RPC (server/rpc.mjs), with Multicall3 batching.
// Never signs, never sends.
import { createPublicClient, defineChain } from "viem";
import { transport } from "./rpc.mjs";

export const robinhood = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

export const client = createPublicClient({ chain: robinhood, transport, batch: { multicall: { batchSize: 4096, wait: 16 } } });

export const ADDR = {
  USDG: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  V3_FACTORY: "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA",
  V2_FACTORY: "0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f",
  ROUTER: "0xcaf681a66d020601342297493863e78c959e5cb2",
  MULTICALL3: "0xcA11bde05977b3631167028862bE2a173976CA11",
};

export const explorer = (a) => `https://robinhoodchain.blockscout.com/address/${a}`;
