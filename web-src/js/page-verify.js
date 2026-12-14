import { $, $$, setK, getJSON, postJSON, fmtInt, short } from "./common.js";
import { KINDS } from "../../lib/seal.mjs";

// The crypto checks run in a Web Worker (worker-verify.js) so the page stays responsive while they run.
const S = { KINDS };
const worker = new Worker("/js/worker-verify.js", { type: "module" });
const vrows = [];
const fmtMs = (n) => n.toFixed(1);
const nf = (n) => n.toLocaleString("en-US");
worker.onmessage = (e) => {
  const d = e.data;
  if (d.cmd === "vrow") {
    const r = d.row;
    vrows.push(`<tr><td>${r.name}</td><td>${r.checks}</td><td class="${r.pass ? "pass" : "fail"}">${r.pass ? "pass" : "FAIL"}</td><td>${fmtMs(r.ms)}</td></tr>`);
    $("#vrows").innerHTML = vrows.join("");
  }
  if (d.cmd === "vdone") setK("vScore", `${d.ok}/${d.n}`);
  if (d.cmd === "flip") $("#hyb").textContent = `Sealed and opened. Flipping byte ${nf(d.i)} of ${nf(d.of)}…`;
  if (d.cmd === "rt") {
    $("#hyb").innerHTML = `<table><tbody>
    <tr><td>sealed</td><td>${nf(d.len)} bytes in ${fmtMs(d.tSeal)} ms</td></tr>
    <tr><td>opened</td><td class="${d.same ? "pass" : "fail"}">${d.same ? "exact terms and salt back" : "MISMATCH"} in ${fmtMs(d.tOpen)} ms</td></tr>
    <tr><td>byte flips refused</td><td class="${d.refused === d.len ? "pass" : "fail"}">${nf(d.refused)} of ${nf(d.len)} (${d.tFlip.toFixed(0)} ms)</td></tr>
    <tr><td>keeper key</td><td>${d.fp}, made in this tab, discarded on reload</td></tr></tbody></table>`;
  }
};
let V = null;
async function vectors() {
  V = V || (await getJSON("/data/mlkem768-vectors.json"));
  vrows.length = 0;
  setK("vSrc", V.source);
  worker.postMessage({ cmd: "vectors", V });
}
vectors();
worker.postMessage({ cmd: "roundtrip" });
$("#rerun").addEventListener("click", vectors);

// ---------------------------------------------------------------- change one byte: real eth_call of fill on the fork
let fixture = null;
async function loadFixture() {
  const b = await getJSON("/api/book");
  const o = b.orders.find((x) => x.reveal && x.status === "open");
  if (!o) { $("#fterms").innerHTML = "<dt>order</dt><dd>No revealed open order on the fork right now (start the fork with npm start).</dd>"; return; }
  fixture = { id: o.id, terms: o.reveal.terms, salt: o.reveal.salt };
  paintTerms(fixture.terms);
}
function paintTerms(t, changed = "") {
  const rows = [["order", `#${fixture.id} (fork, revealed)`], ["owner", t.owner], ["pool", t.pool], ["tokenIn", t.tokenIn], ["tokenOut", t.tokenOut], ["amountIn", t.amountIn], ["minOut", t.minOut], ["expiry", t.expiry], ["kind", S.KINDS[t.kind]], ["salt", short(fixture.salt)]];
  $("#fterms").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd class="${k === changed ? "changed" : ""}">${v}</dd>`).join("");
}
$$("[data-flip]").forEach((btn) => btn.addEventListener("click", async () => {
  if (!fixture) return;
  const f = btn.dataset.flip;
  const t = { ...fixture.terms };
  if (f === "minOut") t.minOut = (BigInt(t.minOut) - 1n).toString();
  if (f === "amountIn") t.amountIn = (BigInt(t.amountIn) + 1n).toString();
  if (f === "owner") t.owner = "0x000000000000000000000000000000000000dEaD";
  paintTerms(t, f === "none" ? "" : f);
  $("#verdict").textContent = "Calling fill on the fork...";
  try {
    const r = await postJSON("/api/fork/try-fill", { owner: "0x000000000000000000000000000000000000c0de", id: fixture.id, terms: t, salt: fixture.salt });
    if (!r.reverted) $("#verdict").textContent = "Did not revert (the limit is met right now): the exact terms were accepted.";
    else if (/BadCommitment/.test(r.reason)) $("#verdict").innerHTML = `<span class="fail">Reverted: ${r.reason}</span>. The terms do not match the sealed commitment, so the contract stops before any swap.`;
    else $("#verdict").innerHTML = `<span class="pass">Passed the commitment check</span>, then reverted: ${r.reason}. The exact terms are accepted; the price is just not at the limit yet.`;
  } catch (e) { $("#verdict").textContent = e.message; }
}));
loadFixture().catch(() => {});

// ---------------------------------------------------------------- test output and fork transactions
getJSON("/api/verify").then((v) => {
  setK("forgeOut", v.forge || "Not run yet: npm run forge");
  setK("npmOut", v.npm || "Not run yet: npm test");
  const fm = v.forge?.match(/(\d+) tests passed, (\d+) failed/);
  setK("forgeScore", fm ? `${fm[1]}/${+fm[1] + +fm[2]}` : "-");
  const np = v.npm?.match(/ℹ pass (\d+)/), nf = v.npm?.match(/ℹ fail (\d+)/);
  setK("npmScore", np ? `${np[1]}/${+np[1] + +(nf?.[1] || 0)}` : "-");
  if (v.deploy) setK("deployInfo", `SealedOrders ${v.deploy.SealedOrders} on a fork of block ${fmtInt(v.deploy.forkBlock)}. Deploy gas ${fmtInt(v.deploy.deployGas?.SealedOrders)}.`);
}).catch(() => {});
async function txs() {
  const b = await getJSON("/api/book");
  $("#txrows").innerHTML = (b.txs || []).map((t) => `<tr><td>${t.label}</td><td>${fmtInt(t.gasUsed)}</td><td>${fmtInt(t.block)}</td><td>${short(t.hash)}</td></tr>`).join("") || `<tr><td colspan="4">No fork transactions yet.</td></tr>`;
}
txs().catch(() => {});
