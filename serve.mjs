// Obsign local server: static site from web/, live read-only Robinhood Chain data under /api, the local fork demo
// (anvil + contracts + relay + keeper) under /api/fork. Listens on 127.0.0.1:5490. `npm start`.
// Mainnet is only read. Every write goes to the local anvil fork (server/fork.mjs refuses anything else).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { loadEnv } from "./server/env.mjs";
import { initRpc, upstream } from "./server/rpc.mjs";
import * as live from "./server/live.mjs";
import * as fork from "./server/fork.mjs";
import { createKeeper } from "./server/keeper.mjs";
import { startMainnetProxy } from "./scripts/rpc-proxy.mjs";
import { seedDemo } from "./server/demo.mjs";
import { priceSeries } from "./server/history.mjs";

loadEnv();
// after loadEnv: the admin module reads its secrets when it loads
const { handleAdmin, siteConfig, tokenLive, LAUNCH_PLACEHOLDER } = await import("./server/admin.mjs");
const PORT = +(process.env.PORT || 5490);
const HOST = process.env.HOST || "127.0.0.1";
const ROOT = fork.ROOT;
const WEB = path.join(ROOT, "web");
// the same pages built with the token UI on and placeholder CA / buy URL (npm run build); used once the admin sets launched
const WEB_LAUNCHED = path.join(ROOT, "web-launched");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".avif": "image/avif", ".jpg": "image/jpeg", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon", ".glsl": "text/plain" };
const PAGES = { "/": "index.html", "/app": "app.html", "/verify": "verify.html", "/docs": "docs.html", "/status": "status.html", "/manifesto": "manifesto.html" };
const RPC_METHODS = new Set(["eth_call", "eth_blockNumber", "eth_chainId", "eth_getBlockByNumber", "eth_getCode"]);
const now = () => Math.floor(Date.now() / 1000);
const big = (_, v) => (typeof v === "bigint" ? v.toString() : v);

function send(req, res, status, body, type, cache = "no-store") {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const headers = { "content-type": type, "cache-control": cache, "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };
  if (type.startsWith("text/html")) headers["content-security-policy"] = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'";
  const br = buf.length > 1024 && /br/.test(req.headers["accept-encoding"] || "") && /text|json|javascript|svg/.test(type);
  if (br) { headers["content-encoding"] = "br"; headers.vary = "accept-encoding"; }
  res.writeHead(status, headers);
  res.end(br ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }) : buf);
}
const json = (req, res, obj, status = 200) => send(req, res, status, JSON.stringify(obj, big), "application/json");
async function body(req) {
  const parts = [];
  let n = 0;
  for await (const d of req) { n += d.length; if (n > 32e3) throw Object.assign(new Error("too large"), { status: 413 }); parts.push(d); }
  try { return JSON.parse(Buffer.concat(parts).toString() || "{}"); } catch { throw Object.assign(new Error("bad json"), { status: 400 }); }
}

// ------------------------------------------------------------------ boot data
let keeper = null;
const boardPayload = () => ({
  now: now(), block: live.state.block, blockAt: live.state.blockAt, boardAt: live.state.boardAt,
  tokens: live.state.board.length, pools: live.state.board.reduce((s, r) => s + r.pools.length, 0),
  board: live.state.board.map(({ symbol, name, token, decimals, mid, pool, fee, tvl, pools }) => ({ symbol, name, token, decimals, mid, pool, fee, tvl, pools: pools.map(({ address, fee, mid, tvl, usdg }) => ({ address, fee, mid, tvl, usdg })) })),
});
const forkPayload = () => ({
  status: fork.state.status, error: fork.state.error, forkBlock: fork.state.forkBlock, chainId: fork.CHAIN_ID,
  contract: fork.state.deploy?.SealedOrders || null, reserve: fork.state.deploy?.Reserve || null,
  keeper: keeper ? { publicKey: keeper.publicKeyHex, fingerprint: keeper.fingerprint, address: fork.KEEPER_ADDR, createdAt: keeper.createdAt } : null,
});
let bookCache = { t: 0, v: null };
async function bookPayload() {
  if (fork.state.status !== "ready") return { orders: [], log: [], stats: null, fork: forkPayload() };
  if (Date.now() - bookCache.t > 3000 || !bookCache.v) {
    const rows = await fork.readBook();
    // the book is public on-chain data: owner, commitment, ciphertext size and head, expiry, status
    bookCache = { t: Date.now(), v: rows.map((r) => ({ id: r.id, owner: r.owner, demo: fork.DEMO.map((a) => a.toLowerCase()).includes(r.owner.toLowerCase()), expiry: r.expiry, status: r.status, revealed: r.revealed, commitment: r.commitment, ctBytes: r.placed ? (r.placed.ciphertext.length - 2) / 2 : 0, ctHead: r.placed?.ciphertext.slice(0, 98), placeTx: r.placed?.tx, placedAt: r.placed?.time || null, placedBlock: r.placed?.block || null, fill: r.fill, reveal: r.reveal, cancel: r.cancel })).reverse() };
  }
  return { orders: bookCache.v, log: keeper?.log.slice(0, 60) || [], stats: keeper?.stats || null, txs: fork.state.txs.slice(0, 40), fork: forkPayload() };
}
function bootTag() {
  return `<script id="boot" type="application/json">${JSON.stringify({ board: boardPayload(), fork: forkPayload() }, big).replace(/</g, "\\u003c")}</script>`;
}

// ------------------------------------------------------------------ fork relay (local fork demo only)
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a));
async function checkOwner(owner) {
  if (!isAddr(owner)) throw Object.assign(new Error("owner must be an address"), { status: 400 });
  const reserved = [fork.DEPLOYER, fork.KEEPER_ADDR, fork.STEWARD, ...fork.DEMO].map((a) => a.toLowerCase());
  if (reserved.includes(owner.toLowerCase())) throw Object.assign(new Error("reserved fork account"), { status: 403 });
  // only plain accounts (no code): the relay must never send as a pool or token contract on the fork
  if ((await fork.rpc("eth_getCode", [owner, "latest"])) !== "0x") throw Object.assign(new Error("owner must be an account without code"), { status: 403 });
}
const ERC20 = [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] }];

async function forkRoute(p, req, res) {
  if (fork.state.status !== "ready") return json(req, res, { error: "local fork is not running", fork: forkPayload() }, 503);
  const so = fork.state.deploy.SealedOrders;
  if (p === "/api/fork/balances") {
    const owner = new URL(req.url, "http://x").searchParams.get("owner");
    if (!isAddr(owner)) return json(req, res, { error: "owner" }, 400);
    const toks = [live.USDG, ...live.state.board.slice(0, 80).map((r) => r.token)];
    const out = {};
    for (const t of toks) { const b = await fork.balanceOf(owner, t); if (b > 0n) out[t] = b.toString(); }
    return json(req, res, { owner, balances: out });
  }
  if (req.method !== "POST") return json(req, res, { error: "POST only" }, 405);
  const b = await body(req);
  await checkOwner(b.owner);
  let rc;
  if (p === "/api/fork/fund") {
    // fork faucet + approve + deposit in one step. Deposits are per user and per token, never per order.
    const token = String(b.token);
    const row = token.toLowerCase() === live.USDG.toLowerCase() ? null : live.state.board.find((r) => r.token.toLowerCase() === token.toLowerCase());
    if (!row && token.toLowerCase() !== live.USDG.toLowerCase()) return json(req, res, { error: "unknown token" }, 400);
    const amount = BigInt(b.amount);
    if (amount <= 0n || amount > (row ? 10n ** BigInt(row.decimals) * 1000n : 100_000n * 10n ** 6n)) return json(req, res, { error: "amount out of range for the demo" }, 400);
    await fork.faucet(b.owner, token, amount, row?.pool);
    await fork.write(b.owner, token, ERC20, "approve", [so, amount], "approve (fork)");
    rc = await fork.write(b.owner, so, fork.ABI.orders, "deposit", [token, amount], "deposit");
  } else if (p === "/api/fork/place") {
    if (!/^0x[0-9a-f]{64}$/i.test(b.commitment) || !/^0x[0-9a-f]+$/i.test(b.ciphertext)) return json(req, res, { error: "commitment and ciphertext hex" }, 400);
    rc = await fork.write(b.owner, so, fork.ABI.orders, "place", [b.commitment, b.ciphertext, BigInt(b.expiry)], "place");
  } else if (p === "/api/fork/cancel") {
    rc = await fork.write(b.owner, so, fork.ABI.orders, "cancel", [BigInt(b.id)], `cancel #${b.id}`);
  } else if (p === "/api/fork/reveal") {
    const t = b.terms;
    rc = await fork.write(b.owner, so, fork.ABI.orders, "reveal", [BigInt(b.id), { owner: t.owner, pool: t.pool, tokenIn: t.tokenIn, tokenOut: t.tokenOut, amountIn: BigInt(t.amountIn), minOut: BigInt(t.minOut), expiry: BigInt(t.expiry), kind: Number(t.kind) }, b.salt], `reveal #${b.id}`);
  } else if (p === "/api/fork/withdraw") {
    const bal = await fork.balanceOf(b.owner, b.token);
    rc = await fork.write(b.owner, so, fork.ABI.orders, "withdraw", [b.token, bal], "withdraw");
  } else if (p === "/api/fork/try-fill") {
    // the "change one byte" demo on /verify: submit terms that differ from the commitment; the contract must refuse
    const t = b.terms;
    try {
      await fork.rpc("eth_call", [{ from: fork.KEEPER_ADDR, to: so, data: (await import("viem")).encodeFunctionData({ abi: fork.ABI.orders, functionName: "fill", args: [BigInt(b.id), { owner: t.owner, pool: t.pool, tokenIn: t.tokenIn, tokenOut: t.tokenOut, amountIn: BigInt(t.amountIn), minOut: BigInt(t.minOut), expiry: BigInt(t.expiry), kind: Number(t.kind) }, b.salt] }) }, "latest"]);
      return json(req, res, { reverted: false });
    } catch (e) { return json(req, res, { reverted: true, reason: fork.decodeRevert(e) }); }
  } else return json(req, res, { error: "unknown fork endpoint" }, 404);
  bookCache.t = 0;
  let orderId = null;
  if (p === "/api/fork/place") orderId = Number(await fork.call(so, fork.ABI.orders, "orderCount")) - 1;
  keeper?.tick().catch(() => {});
  return json(req, res, { ok: true, tx: rc.transactionHash, block: Number(rc.blockNumber), gasUsed: Number(rc.gasUsed), id: orderId });
}

// ------------------------------------------------------------------ verify artefacts
function verifyPayload() {
  const read = (f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), "utf8") : null);
  return { forge: read("data/verify/forge-test.txt"), npm: read("data/verify/npm-test.txt"), deploy: fork.state.deploy, fills: fork.state.txs.filter((t) => /^fill|^place|^deposit|^deploy/.test(t.label)).slice(0, 30) };
}

async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname.replace(/\/+$/, "") || "/";
  try {
    if (await handleAdmin(req, res, p)) return;
    if (p === "/rpc") {
      if (req.method !== "POST") return json(req, res, { error: "POST only" }, 405);
      const raw = JSON.stringify(await body(req));
      const list = [].concat(JSON.parse(raw));
      if (list.length > 10 || list.some((m) => !RPC_METHODS.has(m?.method))) return json(req, res, { jsonrpc: "2.0", id: null, error: { code: -32601, message: "read-only proxy: method not allowed" } }, 403);
      const r = await upstream(raw);
      return send(req, res, r.status, r.body, "application/json");
    }
    if (p === "/api/board") return json(req, res, boardPayload());
    if (p === "/api/quote") {
      const q = url.searchParams;
      const amountIn = BigInt(q.get("amountIn") || "0");
      if (!isAddr(q.get("pool")) || !isAddr(q.get("tokenIn")) || amountIn <= 0n) return json(req, res, { error: "pool, tokenIn, amountIn" }, 400);
      const r = await live.quoteExactIn(q.get("pool"), q.get("tokenIn"), amountIn);
      return json(req, res, { ...r, at: now() });
    }
    if (p === "/api/series") {
      const row = live.findToken(String(url.searchParams.get("sym") || "").toUpperCase());
      if (!row) return json(req, res, { error: "unknown symbol" }, 404);
      const best = row.pools[0];
      return json(req, res, { symbol: row.symbol, pool: best.address, fee: best.fee, mid: row.mid, ...(await priceSeries({ address: best.address, stockIs0: best.stockIs0, decimals: row.decimals })) });
    }
    if (p === "/api/keeper") return json(req, res, forkPayload());
    if (p === "/api/book") return json(req, res, await bookPayload());
    if (p === "/api/ciphertext") {
      // the full public ciphertext of one sealed order (what the chain stores), for the particle band on the home page
      if (fork.state.status !== "ready") return json(req, res, { error: "fork not ready" }, 503);
      const rows = await fork.readBook();
      const want = url.searchParams.get("id");
      const r = want != null ? rows.find((x) => String(x.id) === want) : [...rows].reverse().find((x) => x.placed && x.status === "open") || [...rows].reverse().find((x) => x.placed);
      if (!r?.placed) return json(req, res, { error: "no such order" }, 404);
      return json(req, res, { id: r.id, status: r.status, commitment: r.commitment, bytes: (r.placed.ciphertext.length - 2) / 2, ciphertext: r.placed.ciphertext });
    }
    if (p === "/api/verify") return json(req, res, verifyPayload());
    if (p === "/api/status") return json(req, res, await live.statusReport({ fork: forkPayload(), keeper: keeper?.stats || null, server: { startedAt: STARTED, port: PORT } }));
    if (p.startsWith("/api/fork/")) return await forkRoute(p, req, res);
    if (p.startsWith("/source/")) {
      const f = { "/source/SealedOrders.sol": "contracts/src/SealedOrders.sol", "/source/Reserve.sol": "contracts/src/Reserve.sol", "/source/Interfaces.sol": "contracts/src/Interfaces.sol", "/source/SealedOrders.t.sol": "contracts/test/SealedOrders.t.sol", "/source/Fork.t.sol": "contracts/test/Fork.t.sol", "/source/seal.mjs": "lib/seal.mjs", "/source/keeper.mjs": "server/keeper.mjs" }[p];
      if (!f) return json(req, res, { error: "unknown source file" }, 404);
      return send(req, res, 200, fs.readFileSync(path.join(ROOT, f)), "text/plain; charset=utf-8");
    }
    if (p === "/healthz") return json(req, res, { ok: true, now: now() });
    if (p.startsWith("/api/")) return json(req, res, { error: "unknown endpoint" }, 404);

    const page = PAGES[p];
    let rel;
    try { rel = decodeURIComponent(p); } catch { rel = "/__bad__"; }
    const cfg = siteConfig();
    const launched = tokenLive(cfg) && fs.existsSync(WEB_LAUNCHED);
    const html = (f) => {
      const text = fs.readFileSync(f, "utf8").replace("<!--BOOT-->", bootTag());
      return launched ? text.replaceAll(LAUNCH_PLACEHOLDER.ca, cfg.ca).replaceAll(LAUNCH_PLACEHOLDER.buy, cfg.buyUrl) : text;
    };
    // pages and their scripts come from the launched build once launched; everything else (img, fonts, brand) from web/.
    // A script missing from the active build falls back to the other one, so a page cached across the switch still loads.
    const trees = launched ? [WEB_LAUNCHED, WEB] : [WEB, WEB_LAUNCHED];
    const fromTree = (base) => (page ? path.join(base, page) : /\.html$|^\/(js)\//.test(rel) ? path.join(base, rel) : path.join(WEB, rel));
    const file = trees.map(fromTree).find((f) => (f.startsWith(WEB + path.sep) || f.startsWith(WEB_LAUNCHED + path.sep)) && fs.existsSync(f) && !fs.statSync(f).isDirectory());
    if (!file) {
      const nf = path.join(trees[0], "404.html");
      return send(req, res, 404, fs.existsSync(nf) ? html(nf) : "not found", "text/html; charset=utf-8");
    }
    const ext = path.extname(file);
    if (ext === ".html") return send(req, res, 200, html(file), TYPES[".html"]);
    const immutable = /\/(fonts|img)\//.test(file.replace(/\\/g, "/"));
    return send(req, res, 200, fs.readFileSync(file), TYPES[ext] || "application/octet-stream", immutable ? "public, max-age=31536000, immutable" : "public, max-age=60");
  } catch (e) {
    return json(req, res, { error: String(e.message).slice(0, 240) }, e.status || 500);
  }
}

const STARTED = now();
await initRpc();
http.createServer(handle).listen(PORT, HOST, () => console.log(`obsign on http://${HOST}:${PORT}`));
live.start();
if (process.env.FORK !== "0") {
  (async () => {
    await startMainnetProxy(fork.PROXY_PORT).catch((e) => { if (e.code !== "EADDRINUSE") throw e; });
    await fork.startFork();
    keeper = createKeeper({ fork, live, log: console.log });
    for (let i = 0; i < 60 && !live.state.board.length; i++) await new Promise((t) => setTimeout(t, 1000));
    await seedDemo({ fork, live, keeper }).catch((e) => console.error("[demo] seed failed:", e.message));
    keeper.start();
  })().catch((e) => console.error("[fork] failed:", e.message));
}
