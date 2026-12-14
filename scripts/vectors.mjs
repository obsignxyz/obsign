// Extracts NIST ACVP ML-KEM-768 vectors (usnistgov/ACVP-Server, FIPS 203 internalProjection) into web/data so /verify can
// run them in the browser, and checks them here with the same library the browser uses.
import fs from "node:fs";
import { ml_kem768 } from "@noble/post-quantum/ml-kem";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
const kg = JSON.parse(fs.readFileSync("data/acvp/ML-KEM-keyGen-FIPS203.json", "utf8"));
const ed = JSON.parse(fs.readFileSync("data/acvp/ML-KEM-encapDecap-FIPS203.json", "utf8"));
const g768 = (j, fn) => j.testGroups.filter((g) => g.parameterSet === "ML-KEM-768" && (!fn || g.function === fn));
const keyGen = g768(kg)[0].tests.slice(0, 4).map((t) => ({ tcId: t.tcId, d: t.d, z: t.z, ek: t.ek, dk: t.dk }));
const encG = g768(ed, "encapsulation")[0];
const encap = encG.tests.slice(0, 4).map((t) => ({ tcId: t.tcId, ek: t.ek, m: t.m, c: t.c, k: t.k }));
const decG = g768(ed, "decapsulation")[0];
const decap = decG.tests.slice(0, 4).map((t) => ({ tcId: t.tcId, dk: t.dk ?? decG.dk, c: t.c, k: t.k }));
let ok = 0, n = 0;
for (const t of keyGen) { n++; const k = ml_kem768.keygen(hexToBytes(t.d + t.z)); if (bytesToHex(k.publicKey).toUpperCase() === t.ek.toUpperCase() && bytesToHex(k.secretKey).toUpperCase() === t.dk.toUpperCase()) ok++; }
for (const t of encap) { n++; const r = ml_kem768.encapsulate(hexToBytes(t.ek), hexToBytes(t.m)); if (bytesToHex(r.cipherText).toUpperCase() === t.c.toUpperCase() && bytesToHex(r.sharedSecret).toUpperCase() === t.k.toUpperCase()) ok++; }
for (const t of decap) { n++; if (bytesToHex(ml_kem768.decapsulate(hexToBytes(t.c), hexToBytes(t.dk))).toUpperCase() === t.k.toUpperCase()) ok++; }
fs.mkdirSync("web/data", { recursive: true });
fs.writeFileSync("web/data/mlkem768-vectors.json", JSON.stringify({ source: "NIST ACVP-Server gen-val/json-files ML-KEM-keyGen-FIPS203 and ML-KEM-encapDecap-FIPS203 (internalProjection), parameter set ML-KEM-768", keyGen, encap, decap }));
console.log(`node check: ${ok}/${n} ML-KEM-768 ACVP vectors pass; wrote web/data/mlkem768-vectors.json`);
