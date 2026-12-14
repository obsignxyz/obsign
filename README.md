# Obsign

Sealed limit and take-profit orders for Robinhood Chain stock tokens. The browser encrypts the order terms with
ML-KEM-768 + X25519 (post-quantum hybrid), only a commitment and the ciphertext go on-chain, a keeper opens the seal
and fills through the real Uniswap V3 pool when the limit is met, and the contract executes only the exact terms that
were sealed.

Status: the contracts run on a **local anvil fork** of Robinhood Chain. Nothing is deployed to mainnet. Mainnet is only
read (pool prices, liquidity, swap logs, block number).

## Start

Needs Node 20+ and Foundry (`forge`, `anvil`). If they are not on PATH, put `ANVIL=...` and `FORGE=...` in `.env`.

```bash
npm install
cd contracts && forge install foundry-rs/forge-std --no-git && forge build && cd ..
npm start                 # http://127.0.0.1:5490
```

`npm start` (`serve.mjs`) starts, in order:

| Port | What |
| --- | --- |
| 5492 | read-only proxy to the Robinhood Chain RPC (official endpoint, publicnode mirror as failover). Refuses `eth_sendRawTransaction` and every other write. |
| 5491 | `anvil --fork-url http://127.0.0.1:5492 --chain-id 4663 --auto-impersonate`: the local fork. Reused if one is already running there. |
| 5490 | the site and API. On start it deploys `SealedOrders` + `Reserve` on the fork (address saved in `data/fork-deploy.json`), creates the keeper key (`data/keeper-key.json`, gitignored, never committed), seeds 5 labelled demo orders and starts the keeper (one pass every 15 s). |

`FORK=0 npm start` runs the site with live mainnet reads only, no fork. Other variables: `PORT`, `HOST`, `FORK_PORT`,
`PROXY_PORT`, `MAINNET_RPC`, `MAINNET_MIRROR`.

To start from a clean fork, stop the server, stop anvil on :5491 and delete `data/fork-deploy.json`.

## Tests

```bash
npm test                                     # 29 Node tests: seal round-trip and tamper, commitment vector shared
                                             # with Solidity, keeper decisions, pool math, NIST ML-KEM-768 vectors, admin settings
cd contracts && forge test -vv               # 19 unit tests (mock pools); the 7 fork tests skip without FORK_RPC
FORK_RPC=http://127.0.0.1:5492 forge test --gas-report   # + 7 tests against the real NVDA and TSLA pools
```

Saved outputs, also shown on `/verify`: `data/verify/forge-test.txt` (26/26), `data/verify/npm-test.txt` (25/25).

Site checks (server running):

```bash
npm run e2e        # real browser: seal, deposit, place, reveal, cancel, withdraw on the fork
npm run shots      # every page at 1440 and 390 into shots/, with overflow and console-error report
npm run wow        # motion/3D checklist score
npm run lh         # Lighthouse, desktop and mobile, every page (outputs in shots/lh/)
npm run build      # web-src/ -> web/
```

## Admin panel

`/admin` (not linked, noindex) holds the launch settings: token CA, buy URL and a **Launched** switch. Log in once per
session (12 h, HttpOnly SameSite=Strict cookie); saves after that need no password. While Launched is off, the site
shows no ticker, CA or buy button anywhere. Switching it on serves `web-launched/` (built by `npm run build` with
placeholders) with the saved values swapped in, so launch day needs no rebuild or redeploy.

```bash
node scripts/admin-hash.mjs '<password>'   # prints ADMIN_HASH and SESSION_SECRET for .env
```

Without both variables the panel stays locked. Settings are saved to `CONFIG_PATH` (default `data/site.json`).

## Layout

| Path | What |
| --- | --- |
| `contracts/src/SealedOrders.sol` | balances, place / cancel / reveal / fill, commitment check, direct V3 pool swap, 10 bps to the Reserve |
| `contracts/src/Reserve.sol` | receives the fee; can only pay a buyback contract the steward sets once |
| `lib/seal.mjs` | the seal format (shared by browser, keeper and tests) |
| `server/` | live reads (`live.mjs`, `history.mjs`), fork + relay (`fork.mjs`), keeper (`keeper.mjs`), demo orders (`demo.mjs`) |
| `serve.mjs` | HTTP server, API, CSP |
| `web-src/` → `web/` | pages, CSS, browser JS (three.js seal in a worker, GSAP + Lenis story) |
| `config/pools.json` | the 123 stock-token/USDG pools found by `scripts/discover.mjs` |

Pages: `/` home, `/app` seal and place an order, `/verify` checks you can run, `/docs`, `/status`, `/manifesto`.

## Safety rules this repo keeps

- Mainnet is read-only: the proxy drops writes, and the relay only signs on the local anvil (chain 4663 on :5491).
- The keeper secret key is created locally on first start and is gitignored.
- Demo orders come from labelled fork-only accounts. Fork numbers are labelled "local fork" wherever they appear.

MIT licence.
