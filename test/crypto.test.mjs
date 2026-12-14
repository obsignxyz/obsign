import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../lib/seal.mjs";

const ctx = { chainId: 4663, contract: "0x0000000000000000000000000000000000005EA1" };
const terms = { owner: "0x00000000000000000000000000000000000A11cE", pool: "0x1111111111111111111111111111111111111111", tokenIn: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", tokenOut: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", amountIn: 1_800_000_000n, minOut: 9_990_000_000_000_000_000n, expiry: 1_800_000_000, kind: 0 };
const salt = "0x" + "01".repeat(32);

test("commitment equals the Solidity vector (SealedOrders.t.sol test_CommitmentVectorMatchesBrowser)", () => {
  assert.equal(S.commitment(terms, salt, ctx), "0x93a50c22aac895ff77fffa56f96bff967986cc55f4de062cfe1cb60de26980e1");
});

test("seal then open round-trips the exact terms", () => {
  const k = S.keygen();
  const blob = S.seal({ kemPk: k.kemPk, xPk: k.xPk }, S.encodeTerms(terms, salt), ctx);
  assert.equal(blob.length, S.BLOB_LEN);
  const { terms: t, salt: s } = S.decodeTerms(S.open(k, blob, ctx));
  assert.equal(s, salt);
  assert.equal(t.amountIn, terms.amountIn);
  assert.equal(t.minOut, terms.minOut);
  assert.equal(t.owner.toLowerCase(), terms.owner.toLowerCase());
  assert.equal(S.commitment(t, s, ctx), S.commitment(terms, salt, ctx));
});

test("two seals of the same terms look unrelated", () => {
  const k = S.keygen();
  const pub = { kemPk: k.kemPk, xPk: k.xPk };
  const a = S.seal(pub, S.encodeTerms(terms, salt), ctx), b = S.seal(pub, S.encodeTerms(terms, salt), ctx);
  assert.notEqual(S.hex(a), S.hex(b));
});

test("any flipped byte, wrong key, wrong chain or wrong contract fails to open", () => {
  const k = S.keygen(), other = S.keygen();
  const blob = S.seal({ kemPk: k.kemPk, xPk: k.xPk }, S.encodeTerms(terms, salt), ctx);
  for (const i of [1, 40, 600, 1130, 1200, blob.length - 1]) {
    const bad = blob.slice(); bad[i] ^= 1;
    assert.throws(() => S.open(k, bad, ctx), `byte ${i}`);
  }
  assert.throws(() => S.open(other, blob, ctx));
  assert.throws(() => S.open(k, blob, { ...ctx, chainId: 1 }));
  assert.throws(() => S.open(k, blob, { ...ctx, contract: "0x0000000000000000000000000000000000005EA2" }));
});

test("hybrid: breaking only X25519 or only ML-KEM is not enough (both secrets feed the key)", () => {
  const k = S.keygen();
  const blob = S.seal({ kemPk: k.kemPk, xPk: k.xPk }, S.encodeTerms(terms, salt), ctx);
  const wrongX = { ...k, xSk: S.keygen().xSk };
  const wrongKem = { ...k, kemSk: S.keygen().kemSk };
  assert.throws(() => S.open(wrongX, blob, ctx));
  assert.throws(() => S.open(wrongKem, blob, ctx));
});

test("public key pack/unpack and fingerprint", () => {
  const k = S.keygen(new Uint8Array(96).fill(7));
  const packed = S.packPublic(k);
  assert.equal((packed.length - 2) / 2, 1216);
  const u = S.unpackPublic(packed);
  assert.equal(S.fingerprint(u), S.fingerprint(k));
  assert.equal(S.fingerprint(k).length, 16);
});

test("ML-KEM-768 deterministic keygen is stable (sizes per FIPS 203)", () => {
  const a = S.keygen(new Uint8Array(96).fill(1)), b = S.keygen(new Uint8Array(96).fill(1));
  assert.equal(S.hex(a.kemPk), S.hex(b.kemPk));
  assert.equal(a.kemPk.length, 1184);
  assert.equal(a.kemSk.length, 2400);
});
