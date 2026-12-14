// The /verify crypto checks, off the main thread: NIST ACVP ML-KEM-768 vectors and a full seal round-trip
// with every byte flipped. Same libraries and seal code as the app. Messages: {cmd: "vectors", V} | {cmd: "roundtrip"}.
import { ml_kem768 } from "@noble/post-quantum/ml-kem";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import * as S from "../../lib/seal.mjs";

const eq = (a, b) => bytesToHex(a).toUpperCase() === b.toUpperCase();

function vectors(V) {
  const rows = [];
  const run = (name, checks, fn) => {
    const t0 = performance.now();
    let pass = false;
    try { pass = fn(); } catch { pass = false; }
    rows.push({ name, checks, pass, ms: performance.now() - t0 });
    postMessage({ cmd: "vrow", row: rows.at(-1) });
  };
  for (const t of V.keyGen) run(`keyGen tc ${t.tcId}`, "ek, dk from (d, z)", () => { const k = ml_kem768.keygen(hexToBytes(t.d + t.z)); return eq(k.publicKey, t.ek) && eq(k.secretKey, t.dk); });
  for (const t of V.encap) run(`encap tc ${t.tcId}`, "c, K from (ek, m)", () => { const r = ml_kem768.encapsulate(hexToBytes(t.ek), hexToBytes(t.m)); return eq(r.cipherText, t.c) && eq(r.sharedSecret, t.k); });
  for (const t of V.decap) run(`decap tc ${t.tcId}`, "K from (dk, c)", () => eq(ml_kem768.decapsulate(hexToBytes(t.c), hexToBytes(t.dk)), t.k));
  postMessage({ cmd: "vdone", ok: rows.filter((r) => r.pass).length, n: rows.length });
}

function roundTrip() {
  const ctx = { chainId: 4663, contract: "0x" + "5e".repeat(20) };
  const k = S.keygen();
  const terms = { owner: "0x" + "a1".repeat(20), pool: "0x" + "11".repeat(20), tokenIn: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", tokenOut: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", amountIn: 500_000_000n, minOut: 3_870_000_000_000_000_000n, expiry: Math.floor(Date.now() / 1000) + 604800, kind: 0 };
  const salt = S.newSalt();
  let t0 = performance.now();
  const blob = S.seal({ kemPk: k.kemPk, xPk: k.xPk }, S.encodeTerms(terms, salt), ctx);
  const tSeal = performance.now() - t0;
  t0 = performance.now();
  const back = S.decodeTerms(S.open(k, blob, ctx));
  const tOpen = performance.now() - t0;
  const same = back.salt === salt && back.terms.minOut === terms.minOut && back.terms.amountIn === terms.amountIn;
  let refused = 0;
  t0 = performance.now();
  for (let i = 0; i < blob.length; i++) {
    const b = blob.slice(); b[i] ^= 0x01;
    try { S.open(k, b, ctx); } catch { refused++; }
    if (i % 100 === 0) postMessage({ cmd: "flip", i, of: blob.length });
  }
  postMessage({ cmd: "rt", len: blob.length, tSeal, tOpen, same, refused, tFlip: performance.now() - t0, fp: S.fingerprint(k) });
}

onmessage = (e) => {
  if (e.data.cmd === "vectors") vectors(e.data.V);
  if (e.data.cmd === "roundtrip") roundTrip();
};
