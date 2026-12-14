# Obsign: claim audit (2026-12-14, UTC)

Every claim the public pages make, and the evidence behind it on this machine. "Fork" = the local anvil fork of
Robinhood Chain on 127.0.0.1:5491 (reads real state through the read-only proxy on :5492). Nothing is deployed on
mainnet, nothing was sent, published or pushed.

| Claim (page) | Status | Evidence |
|---|---|---|
| Price, size and target stay encrypted until the order fills (home hero, manifesto) | true on the fork | `lib/seal.mjs`; /app seals in the browser and shows the 1,449 ciphertext bytes; the contract stores only commitment + ciphertext (`contracts/src/SealedOrders.sol` `place`) |
| Post-quantum: ML-KEM-768 + X25519 (home, docs, verify) | true | `@noble/post-quantum` ML-KEM-768 + `@noble/curves` X25519 -> HKDF-SHA256 -> XChaCha20-Poly1305; NIST ACVP keyGen/encaps/decaps vectors pass in `npm test` and in the browser on /verify |
| 1,449 B per sealed order (home, verify) | true | ML-KEM ct 1,088 + X25519 32 + nonce/tag/body; /verify round-trip flips all 1,449 bytes and every flip is refused |
| The contract executes only the terms you sealed (home, FAQ) | true on the fork | `fill` checks the commitment; /api/fork/try-fill: minOut-1 -> `BadCommitment`, exact terms below limit -> `LimitNotMet`; fork test in `data/verify/forge-test.txt` |
| 26/26 contract tests pass, 19 unit + 7 fork (home "Check it yourself") | true | `data/verify/forge-test.txt`: "26 tests passed, 0 failed" (7 fork tests against the real NVDA and TSLA pools) |
| 25/25 Node tests pass (home) | true, re-run 2026-12-14 | `npm test`: 25 pass, 0 fail (`data/verify/npm-test.txt`) |
| Fill gas ~246k-251k through the real pool (home, docs) | measured on the fork | fork txs in `data/fork-deploy.json` + keeper log; docs table says "fork, two separate runs" |
| Live stock-token pools, prices, liquidity, latest block (home "The pools, now", status) | real, read-only | `server/live.mjs` multicalls slot0 / liquidity / balances on Robinhood Chain every 30 s; /status shows each source, last update, errors |
| Sealed orders / fills / fees on the book (home stats, /app) | demo, labelled | every number is from the local fork and labelled "local fork"; demo accounts are labelled as such |
| Keeper opens seals and fills when the limit is met (docs, FAQ) | true on the fork | `server/keeper.mjs`; public log has no terms, private log (gitignored) has numbers; keeper decisions covered by `npm test` |
| Keeper trust, deposit leak, thin pools, ECDSA signatures (FAQ, docs#limits) | honest limits | stated plainly on home FAQ and /docs#limits; "Is this quantum-proof trading? No." |
| 10 bps of every fill goes to the Reserve (home "The reserve", docs) | true on the fork; use at launch not yet set | `Reserve.sol`; fee taken in `fill`; page says what the reserve does "is announced at launch" and funds cannot move until its one destination is set |
| $OBSIGN token / CA / Buy (nav) | not launched | ticker gate in `scripts/build-web.mjs`: `launched=false ca=empty` -> token UI off, CA shows "CA soon" |
| Fill alerts on Telegram (footer, FAQ) | planned, said so | no bot built (by design: a bot would only ever see order ids) |
| Stop-loss (FAQ) | planned, said so | FAQ explains why a minOut check cannot express it |
| Live on mainnet (FAQ) | no, said so | "Not yet. The contracts run on a local fork..." |
| GitHub `github.com/obsignxyz/obsign`, X `@obsign` (nav, footer) | link targets only | these accounts are not created or verified from this machine; the owner must create/confirm them before publishing |

Not claimed anywhere: audits, partners, user counts, TVL of Obsign itself, mainnet volume.
