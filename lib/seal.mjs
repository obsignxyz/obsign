// Obsign seal format v1. Shared by the browser (/app, /verify) and the Node keeper.
//
// Hybrid KEM: ML-KEM-768 (FIPS 203) + X25519, combined with HKDF-SHA256, then XChaCha20-Poly1305.
//   ikm   = ss_mlkem (32) || ss_x25519 (32)
//   info  = "obsign/seal/v1" || ct_mlkem || epk_x25519 || pk_mlkem || pk_x25519
//   key   = HKDF-SHA256(ikm, salt = "obsign-v1", info, 32)
//   aad   = "obsign:" || chainId (8, big endian) || contract (20)
// Blob   = 0x01 || epk (32) || ct_mlkem (1088) || nonce (24) || aead ciphertext (plaintext + 16 tag)
// The key stays secret unless BOTH ML-KEM-768 and X25519 are broken.
//
// Plaintext = abi.encode(owner, pool, tokenIn, tokenOut, amountIn, minOut, expiry, kind, salt): 9 words, 288 bytes.
// Commitment = keccak256(abi.encode(chainId, contract, owner, pool, tokenIn, tokenOut, amountIn, minOut, expiry, kind, salt)),
// identical to SealedOrders.commit().
import { ml_kem768 } from "@noble/post-quantum/ml-kem";
import { x25519 } from "@noble/curves/ed25519";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";
import { keccak_256 } from "@noble/hashes/sha3";
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { randomBytes, bytesToHex, hexToBytes, concatBytes, utf8ToBytes } from "@noble/hashes/utils";

export const VERSION = 1;
export const SIZES = { epk: 32, kemCt: 1088, nonce: 24, tag: 16, plaintext: 288, kemPk: 1184, xPk: 32 };
export const BLOB_LEN = 1 + SIZES.epk + SIZES.kemCt + SIZES.nonce + SIZES.plaintext + SIZES.tag; // 1449

const enc = utf8ToBytes;
export const hex = (b) => "0x" + bytesToHex(b);
export const unhex = (h) => hexToBytes(String(h).replace(/^0x/, ""));

/** Keeper key pair. seed: optional 96 bytes (64 for ML-KEM, 32 for X25519) for deterministic keys in tests. */
export function keygen(seed) {
  const s = seed || randomBytes(96);
  const kem = ml_kem768.keygen(s.slice(0, 64));
  const xSk = s.slice(64, 96);
  return { kemPk: kem.publicKey, kemSk: kem.secretKey, xPk: x25519.getPublicKey(xSk), xSk };
}

/** Public key bundle as one hex string: pk_mlkem (1184) || pk_x25519 (32). */
export const packPublic = (k) => hex(concatBytes(k.kemPk, k.xPk));
export function unpackPublic(h) {
  const b = unhex(h);
  if (b.length !== SIZES.kemPk + SIZES.xPk) throw new Error("bad public key length");
  return { kemPk: b.slice(0, SIZES.kemPk), xPk: b.slice(SIZES.kemPk) };
}
/** 8-byte fingerprint shown in the UI so a user can check which keeper key they sealed to. */
export const fingerprint = (pub) => bytesToHex(sha256(concatBytes(pub.kemPk, pub.xPk)).slice(0, 8));

function aad(chainId, contract) {
  const c = new Uint8Array(8);
  new DataView(c.buffer).setBigUint64(0, BigInt(chainId));
  return concatBytes(enc("obsign:"), c, unhex(contract));
}

function derive(ssKem, ssX, kemCt, epk, pub) {
  return hkdf(sha256, concatBytes(ssKem, ssX), enc("obsign-v1"), concatBytes(enc("obsign/seal/v1"), kemCt, epk, pub.kemPk, pub.xPk), 32);
}

/** Seal plaintext bytes to the keeper public key. rnd: optional { kemSeed(32), eSk(32), nonce(24) } for test vectors. */
export function seal(pub, plaintext, { chainId, contract }, rnd = {}) {
  const { cipherText: kemCt, sharedSecret: ssKem } = ml_kem768.encapsulate(pub.kemPk, rnd.kemSeed);
  const eSk = rnd.eSk || randomBytes(32);
  const epk = x25519.getPublicKey(eSk);
  const ssX = x25519.getSharedSecret(eSk, pub.xPk);
  const key = derive(ssKem, ssX, kemCt, epk, pub);
  const nonce = rnd.nonce || randomBytes(24);
  const ct = xchacha20poly1305(key, nonce, aad(chainId, contract)).encrypt(plaintext);
  return concatBytes(new Uint8Array([VERSION]), epk, kemCt, nonce, ct);
}

/** Open a blob with the keeper secret key. Throws on any tampering (wrong key, wrong chain/contract, flipped byte). */
export function open(keys, blob, { chainId, contract }) {
  if (blob[0] !== VERSION) throw new Error("unknown seal version");
  let o = 1;
  const epk = blob.slice(o, (o += SIZES.epk));
  const kemCt = blob.slice(o, (o += SIZES.kemCt));
  const nonce = blob.slice(o, (o += SIZES.nonce));
  const ct = blob.slice(o);
  const ssKem = ml_kem768.decapsulate(kemCt, keys.kemSk);
  const ssX = x25519.getSharedSecret(keys.xSk, epk);
  const key = derive(ssKem, ssX, kemCt, epk, { kemPk: keys.kemPk, xPk: keys.xPk });
  return xchacha20poly1305(key, nonce, aad(chainId, contract)).decrypt(ct);
}

// ------------------------------------------------------------------ terms encoding (ABI words, no viem needed)
const word = (v) => {
  const b = new Uint8Array(32);
  let x = BigInt(v);
  if (x < 0n) throw new Error("negative");
  for (let i = 31; i >= 0; i--) { b[i] = Number(x & 0xffn); x >>= 8n; }
  if (x) throw new Error("overflow");
  return b;
};
const addrWord = (a) => { const b = new Uint8Array(32); b.set(unhex(a), 12); if (unhex(a).length !== 20) throw new Error("bad address " + a); return b; };
const readWord = (b, i) => b.slice(i * 32, i * 32 + 32).reduce((x, y) => (x << 8n) | BigInt(y), 0n);
const readAddr = (b, i) => "0x" + bytesToHex(b.slice(i * 32 + 12, i * 32 + 32));

export const KINDS = ["limit buy", "limit sell", "take-profit"];

/** terms: { owner, pool, tokenIn, tokenOut, amountIn, minOut, expiry, kind }, salt: 0x-hex 32 bytes */
export function encodeTerms(t, salt) {
  return concatBytes(addrWord(t.owner), addrWord(t.pool), addrWord(t.tokenIn), addrWord(t.tokenOut), word(t.amountIn), word(t.minOut), word(t.expiry), word(t.kind), unhex(salt));
}

export function decodeTerms(b) {
  if (b.length !== SIZES.plaintext) throw new Error("bad plaintext length");
  return {
    terms: { owner: readAddr(b, 0), pool: readAddr(b, 1), tokenIn: readAddr(b, 2), tokenOut: readAddr(b, 3), amountIn: readWord(b, 4), minOut: readWord(b, 5), expiry: Number(readWord(b, 6)), kind: Number(readWord(b, 7)) },
    salt: hex(b.slice(256, 288)),
  };
}

export function commitment(t, salt, { chainId, contract }) {
  return hex(keccak_256(concatBytes(word(chainId), addrWord(contract), encodeTerms(t, salt))));
}

export const newSalt = () => hex(randomBytes(32));
export { randomBytes, bytesToHex, hexToBytes };
