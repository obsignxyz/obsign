// Local fork demo: anvil forks Robinhood Chain mainnet through the read-only proxy, Obsign's contracts are deployed on
// the fork, and this module is the relay that sends the fork transactions for browser sessions. It refuses any URL that
// is not a local anvil, so nothing here can reach mainnet with a write. Mainnet itself is only ever read.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { encodeFunctionData, decodeFunctionResult, decodeEventLog, decodeErrorResult as decodeErr, encodeDeployData, keccak256, toHex, pad, numberToHex, parseAbi } from "viem";
import { tool } from "../scripts/tool.mjs";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
export const DATA = path.join(ROOT, "data");
export const FORK_PORT = +(process.env.FORK_PORT || 5491);
export const PROXY_PORT = +(process.env.PROXY_PORT || 5492);
export const FORK_URL = `http://127.0.0.1:${FORK_PORT}`;
export const CHAIN_ID = 4663;
export const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
export const FACTORY = "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA";
const DEPLOY_FILE = path.join(DATA, "fork-deploy.json");

// Fork-only actors: deterministic addresses with no mainnet history, auto-impersonated by anvil.
const actor = (label) => "0x" + keccak256(toHex("obsign.fork." + label)).slice(-40);
export const DEPLOYER = actor("deployer");
export const KEEPER_ADDR = actor("keeper");
export const STEWARD = actor("steward");
export const DEMO = ["ada", "bo", "cyd"].map((l) => actor("demo." + l));

const artifact = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8"));
export const ABI = { orders: artifact("SealedOrders").abi, reserve: artifact("Reserve").abi };
const BYTECODE = { orders: artifact("SealedOrders").bytecode.object, reserve: artifact("Reserve").bytecode.object };
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)", "function transfer(address,uint256) returns (bool)"]);

export const state = { status: "off", error: "", forkBlock: null, startedAt: 0, deploy: null, txs: [] };

let id = 0;
export async function rpc(method, params = []) {
  const r = await fetch(FORK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }), signal: AbortSignal.timeout(60e3) });
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(j.error.message || "fork rpc error"), { code: j.error.code, data: j.error.data });
  return j.result;
}
export const forkNow = async () => Number((await rpc("eth_getBlockByNumber", ["latest", false])).timestamp);

async function receipt(hash) {
  for (let i = 0; i < 600; i++) {
    const r = await rpc("eth_getTransactionReceipt", [hash]);
    if (r) return r;
    await new Promise((t) => setTimeout(t, 50));
  }
  throw new Error("no receipt for " + hash);
}

/** Send from a fork actor; returns the receipt. A revert throws with the decoded error name when the ABI knows it. */
export async function send(from, to, data, label) {
  try {
    await rpc("eth_call", [{ from, to, data }, "latest"]); // surface the revert reason before sending
  } catch (e) {
    throw new Error(`${label} would revert: ${decodeRevert(e)}`);
  }
  const hash = await rpc("eth_sendTransaction", [{ from, to: to || undefined, data, gas: numberToHex(6_000_000n) }]);
  const rc = await receipt(hash);
  const row = { label, hash, from, block: Number(rc.blockNumber), gasUsed: Number(rc.gasUsed), ok: rc.status === "0x1", at: Math.floor(Date.now() / 1000) };
  state.txs.unshift(row);
  state.txs.length = Math.min(state.txs.length, 200);
  if (!row.ok) throw new Error(`${label} reverted on the fork`);
  return rc;
}

export function decodeRevert(e) {
  const data = e?.data?.data || e?.data;
  if (typeof data === "string" && data.startsWith("0x") && data.length >= 10) {
    try {
      const { errorName, args } = decodeErrorResult(data);
      return errorName + (args?.length ? `(${args.map(String).join(", ")})` : "");
    } catch { /* unknown selector */ }
  }
  return String(e?.message || e).slice(0, 160);
}
const decodeErrorResult = (data) => decodeErr({ abi: ABI.orders, data });

export async function call(to, abi, functionName, args = [], from) {
  const data = await rpc("eth_call", [{ to, data: encodeFunctionData({ abi, functionName, args }), ...(from ? { from } : {}) }, "latest"]);
  return decodeFunctionResult({ abi, functionName, data });
}
export const write = (from, to, abi, functionName, args, label) => send(from, to, encodeFunctionData({ abi, functionName, args }), label || functionName);

// ------------------------------------------------------------------ faucet (fork only)
const slotCache = new Map();
/** Finds the balanceOf mapping slot of a token by writing a probe value on the fork. */
async function balanceSlot(token) {
  if (slotCache.has(token)) return slotCache.get(token);
  const probe = "0x00000000000000000000000000000000c1a99e01";
  for (let slot = 0; slot < 64; slot++) {
    for (const key of [keccak256(pad(probe) + pad(numberToHex(slot)).slice(2)), keccak256(pad(numberToHex(slot)) + pad(probe).slice(2))]) {
      const before = await rpc("eth_getStorageAt", [token, key, "latest"]);
      await rpc("anvil_setStorageAt", [token, key, pad(numberToHex(123456789n))]);
      const bal = await call(token, ERC20, "balanceOf", [probe]);
      await rpc("anvil_setStorageAt", [token, key, before]);
      if (bal === 123456789n) { const s = { key: (who) => (key === keccak256(pad(probe) + pad(numberToHex(slot)).slice(2)) ? keccak256(pad(who) + pad(numberToHex(slot)).slice(2)) : keccak256(pad(numberToHex(slot)) + pad(who).slice(2))) }; slotCache.set(token, s); return s; }
    }
  }
  slotCache.set(token, null);
  return null;
}

/** Gives a fork account ETH for gas and `amount` of a token. Storage write when the slot is found; otherwise the tokens
 *  are moved out of the deepest pool for that token (fork only, a sliver of its balance). */
export async function faucet(to, token, amount, poolFallback) {
  await rpc("anvil_setBalance", [to, numberToHex(10n ** 18n)]);
  if (!amount) return;
  const s = await balanceSlot(token);
  if (s) {
    const key = s.key(to);
    const cur = BigInt(await rpc("eth_getStorageAt", [token, key, "latest"]));
    await rpc("anvil_setStorageAt", [token, key, pad(numberToHex(cur + amount))]);
    if ((await call(token, ERC20, "balanceOf", [to])) >= amount) return;
  }
  if (!poolFallback) throw new Error("no faucet for token " + token);
  await rpc("anvil_setBalance", [poolFallback, numberToHex(10n ** 18n)]);
  await write(poolFallback, token, ERC20, "transfer", [to, amount], "faucet (fork)");
}

// ------------------------------------------------------------------ lifecycle
let anvil = null;
export async function startFork(log = console.log) {
  state.status = "starting";
  try {
    try { await rpc("eth_chainId"); log("[fork] reusing anvil already on :" + FORK_PORT); } catch {
      anvil = spawn(tool("anvil"), ["--fork-url", `http://127.0.0.1:${PROXY_PORT}`, "--port", String(FORK_PORT), "--chain-id", String(CHAIN_ID), "--auto-impersonate", "--silent", "--timeout", "60000", "--no-rate-limit"], { stdio: "ignore" });
      anvil.on("exit", (c) => { state.status = "off"; state.error = "anvil exited " + c; });
      process.on("exit", () => anvil?.kill());
      for (let i = 0; ; i++) {
        try { await rpc("eth_chainId"); break; } catch { if (i > 240) throw new Error("anvil did not start"); await new Promise((t) => setTimeout(t, 500)); }
      }
    }
    state.forkBlock = Number(await rpc("eth_blockNumber"));
    await rpc("anvil_setNextBlockBaseFeePerGas", ["0x0"]).catch(() => {});
    for (const a of [DEPLOYER, KEEPER_ADDR, STEWARD]) await rpc("anvil_setBalance", [a, numberToHex(10n ** 20n)]);
    state.deploy = await deploy();
    state.startedAt = Math.floor(Date.now() / 1000);
    state.status = "ready";
    state.error = "";
    log(`[fork] ready at fork block ${state.forkBlock}: SealedOrders ${state.deploy.SealedOrders}`);
  } catch (e) {
    state.status = "error";
    state.error = String(e.message).slice(0, 200);
    throw e;
  }
}

async function deploy() {
  const prev = fs.existsSync(DEPLOY_FILE) ? JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8")) : null;
  if (prev && (await rpc("eth_getCode", [prev.SealedOrders, "latest"])) !== "0x" && prev.codeHash === keccak256(BYTECODE.orders)) return prev;
  const r1 = await send(DEPLOYER, null, encodeDeployData({ abi: ABI.reserve, bytecode: BYTECODE.reserve, args: [STEWARD] }), "deploy Reserve");
  const r2 = await send(DEPLOYER, null, encodeDeployData({ abi: ABI.orders, bytecode: BYTECODE.orders, args: [FACTORY, r1.contractAddress] }), "deploy SealedOrders");
  const out = {
    network: "local anvil fork of Robinhood Chain mainnet", chainId: CHAIN_ID, forkBlock: state.forkBlock,
    Reserve: r1.contractAddress, SealedOrders: r2.contractAddress, block: Number(r2.blockNumber), factory: FACTORY, keeper: KEEPER_ADDR,
    deployGas: { Reserve: Number(r1.gasUsed), SealedOrders: Number(r2.gasUsed) }, codeHash: keccak256(BYTECODE.orders), deployedAt: Math.floor(Date.now() / 1000),
  };
  fs.writeFileSync(DEPLOY_FILE, JSON.stringify(out, null, 2));
  return out;
}

// ------------------------------------------------------------------ reads of the sealed book
const STATUS = ["none", "open", "filled", "cancelled"];
const blockTime = new Map();
export async function readBook() {
  const so = state.deploy.SealedOrders;
  const n = Number(await call(so, ABI.orders, "orderCount"));
  const logs = await rpc("eth_getLogs", [{ address: so, fromBlock: numberToHex(state.deploy.block), toBlock: "latest" }]);
  const ev = { placed: {}, filled: {}, revealed: {}, cancelled: {} };
  // block times for the activity feed (UTC), cached: fork blocks never change once mined
  for (const bn of new Set(logs.map((l) => l.blockNumber))) if (!blockTime.has(bn)) blockTime.set(bn, Number((await rpc("eth_getBlockByNumber", [bn, false])).timestamp));
  for (const l of logs) {
    let d;
    try { d = decodeEventLog({ abi: ABI.orders, data: l.data, topics: l.topics }); } catch { continue; }
    const k = d.eventName;
    const i = d.args.id !== undefined ? Number(d.args.id) : null;
    const meta = { tx: l.transactionHash, block: Number(l.blockNumber), time: blockTime.get(l.blockNumber) || null };
    if (k === "Placed") ev.placed[i] = { ...meta, ciphertext: d.args.ciphertext, commitment: d.args.commitment };
    if (k === "Filled") ev.filled[i] = { ...meta, filler: d.args.filler, tokenIn: d.args.tokenIn, tokenOut: d.args.tokenOut, amountIn: d.args.amountIn.toString(), amountOut: d.args.amountOut.toString(), fee: d.args.fee.toString() };
    if (k === "Revealed") ev.revealed[i] = { ...meta, salt: d.args.salt, terms: Object.fromEntries(Object.entries(d.args.terms).map(([a, b]) => [a, typeof b === "bigint" ? b.toString() : b])) };
    if (k === "Cancelled") ev.cancelled[i] = meta;
  }
  const rows = [];
  for (let i = 0; i < n; i++) {
    const o = await call(so, ABI.orders, "orders", [BigInt(i)]);
    rows.push({ id: i, owner: o.owner, expiry: Number(o.expiry), status: STATUS[o.status], revealed: o.revealed, commitment: o.commitment, placed: ev.placed[i] || null, fill: ev.filled[i] || null, reveal: ev.revealed[i] || null, cancel: ev.cancelled[i] || null });
  }
  return rows;
}

export const balanceOf = (user, token) => call(state.deploy.SealedOrders, ABI.orders, "balanceOf", [user, token]);
