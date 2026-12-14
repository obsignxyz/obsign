// Stock-token logos, fetched ONCE and stored locally (the pages never hotlink): web/img/tokens/<TICKER>.png|svg and
// web/img/tokens/index.json { TICKER: file }. Logos identify the stock, as finance apps do; they belong to their owners.
// Order per ticker: 1) the token icon from the Robinhood Chain Blockscout API, 2) a public stock-logo source
// (financialmodelingprep image-stock), 3) a monogram badge (ticker initials on a tinted circle). Never a broken image.
// Log of the source per ticker: data/token-logos.log. node scripts/fetch-token-logos.mjs [--force]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const OUT = path.join(root, "web", "img", "tokens");
fs.mkdirSync(OUT, { recursive: true });
const force = process.argv.includes("--force");
const { tokens } = JSON.parse(fs.readFileSync(path.join(root, "config", "tokens.json"), "utf8"));
const pools = JSON.parse(fs.readFileSync(path.join(root, "config", "pools.json"), "utf8")).pools;
const listed = new Set(pools.map((p) => p.symbol));
const list = tokens.filter((t) => listed.has(t.symbol) || t.symbol === "USDG");

const PNG = [0x89, 0x50, 0x4e, 0x47], JPG = [0xff, 0xd8, 0xff];
const isImg = (b) => b.length > 200 && (PNG.every((v, i) => b[i] === v) || JPG.every((v, i) => b[i] === v));
async function get(url) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 15000);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { "user-agent": "obsign-logo-fetch/1.0", accept: "image/*,application/json" } });
    return { status: r.status, type: r.headers.get("content-type") || "", body: Buffer.from(await r.arrayBuffer()) };
  } catch (e) { return { status: 0, type: "", body: Buffer.alloc(0), err: e.message }; } finally { clearTimeout(t); }
}

// a tinted monogram: hue from the ticker, so each badge differs but stays in the page's muted range
function monogram(sym) {
  let h = 0; for (const c of sym) h = (h * 31 + c.charCodeAt(0)) % 360;
  const txt = sym.length <= 3 ? sym : sym.slice(0, 2);
  const fs_ = txt.length === 1 ? 20 : txt.length === 2 ? 16 : 12.5;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="hsl(${h} 22% 24%)"/><circle cx="20" cy="20" r="19.5" fill="none" stroke="hsl(${h} 30% 52%)" stroke-opacity=".5"/><text x="20" y="20" dy=".35em" text-anchor="middle" font-family="IBM Plex Mono, ui-monospace, monospace" font-size="${fs_}" font-weight="500" fill="#ece6da" letter-spacing=".02em">${txt}</text></svg>`;
}

const index = {}, log = [`# token logos, ${new Date().toISOString()} (UTC)`];
let explorerBlocked = false;
for (const t of list) {
  const sym = t.symbol;
  const have = fs.readdirSync(OUT).find((f) => f.startsWith(sym + ".") && f !== "index.json");
  if (have && !force) { index[sym] = have; log.push(`${sym.padEnd(6)} kept      ${have}`); continue; }
  let src = null, file = null;
  // 1) Robinhood Chain Blockscout token icon
  if (!explorerBlocked) {
    const r = await get(`https://robinhoodchain.blockscout.com/api/v2/tokens/${t.address}`);
    if (r.status === 200 && r.type.includes("json")) {
      try {
        const icon = JSON.parse(r.body.toString()).icon_url;
        if (icon) { const i = await get(icon); if (i.status === 200 && isImg(i.body)) { file = `${sym}.png`; fs.writeFileSync(path.join(OUT, file), i.body); src = `explorer ${icon}`; } }
      } catch {}
    } else if (r.status === 403 || r.status === 0) { explorerBlocked = true; log.push(`explorer API refused (${r.status || r.err}): bot wall, skipping it for the rest`); }
  }
  // 2) public stock-logo source (not for the chain's own tokens)
  if (!file && t.kind !== "eth" && t.kind !== "stable") {
    const url = `https://financialmodelingprep.com/image-stock/${encodeURIComponent(sym)}.png`;
    const r = await get(url);
    if (r.status === 200 && isImg(r.body)) { file = `${sym}.png`; fs.writeFileSync(path.join(OUT, file), r.body); src = `fmp ${url}`; }
    else src = `fmp miss (${r.status})`;
  }
  // 3) monogram
  if (!file) { file = `${sym}.svg`; fs.writeFileSync(path.join(OUT, file), monogram(sym)); src = `monogram${src ? " after " + src : ""}`; }
  index[sym] = file;
  log.push(`${sym.padEnd(6)} ${file.padEnd(10)} ${src}`);
}
fs.writeFileSync(path.join(OUT, "index.json"), JSON.stringify(index));
process.stdout.write(execFileSync("python", ["-I", path.join(root, "scripts", "logo-normalize.py"), root], { encoding: "utf8" }));
fs.mkdirSync(path.join(root, "data"), { recursive: true });
fs.writeFileSync(path.join(root, "data", "token-logos.log"), log.join("\n") + "\n");
const n = Object.values(index);
console.log(`${n.length} tokens: ${n.filter((f) => f.endsWith(".png")).length} logos, ${n.filter((f) => f.endsWith(".svg")).length} monograms -> web/img/tokens/`);
