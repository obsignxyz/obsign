// Builds web/ from web-src/: inlines the shared CSS and partials into every page (no render-blocking stylesheet) and
// bundles the page scripts with esbuild (three.js lands in its own lazy chunk). `npm run build`.
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const src = (p) => path.join(root, "web-src", p);
const css = fs.readFileSync(src("site.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\n\s*/g, "\n");
const part = (n) => fs.readFileSync(src(`partials/${n}.html`), "utf8");
// Ticker gate (owner rule: no ticker anywhere public before launch). brand.json `launched` + `ca` decide it; the env vars
// OBSIGN_LAUNCHED=1 / OBSIGN_CA / OBSIGN_PONS override for testing the launched state without touching brand.json.
// In pages and partials: <!--@token-->launched markup<!--@else-->pre-launch markup<!--@/token--> (the else part is optional).
// In page scripts: the constant __TOKEN__ (esbuild define), so the unused branch is dropped from the bundle.
const brand = JSON.parse(fs.readFileSync(path.join(root, "brand.json"), "utf8"));
const CA = process.env.OBSIGN_CA ?? brand.ca ?? "";
const PONS = process.env.OBSIGN_PONS ?? brand.pons ?? "";
const LAUNCHED = process.env.OBSIGN_LAUNCHED ? process.env.OBSIGN_LAUNCHED === "1" : brand.launched === true;
const TOKEN = LAUNCHED && /^0x[0-9a-fA-F]{40}$/.test(CA);
const gate = (html, on, ca, pons) => html.replace(/<!--@token-->([\s\S]*?)(?:<!--@else-->([\s\S]*?))?<!--@\/token-->/g, (_, yes, no = "") => (on ? yes : no))
  .replaceAll("{{ca}}", on ? ca : "").replaceAll("{{pons}}", on ? pons : "");
function pages(outDir, on, ca, pons) {
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(src("pages"))) {
    let html = fs.readFileSync(src(`pages/${f}`), "utf8");
    html = html.replace("<!--@head-->", part("head")).replace("<!--@css-->", `<style>${css}</style>`).replace("<!--@nav-->", part("nav")).replace("<!--@foot-->", part("foot"));
    html = gate(html, on, ca, pons);
    if (/<!--@(token|else|\/token)-->/.test(html)) throw new Error(`${f}: unbalanced <!--@token--> block`);
    fs.writeFileSync(path.join(outDir, f), html);
  }
}
pages(path.join(root, "web"), TOKEN, CA, PONS);
console.log(`ticker gate: launched=${LAUNCHED} ca=${CA ? "set" : "empty"} -> token UI ${TOKEN ? "ON" : "OFF (pre-launch)"}`);
// web-launched/: the same pages and scripts with the token UI on and placeholder CA / buy URL. The admin panel's
// "launched" switch makes serve.mjs serve these with the saved values swapped in, so launch day needs no rebuild.
const { LAUNCH_PLACEHOLDER } = await import("../server/admin.mjs");
fs.rmSync(path.join(root, "web-launched"), { recursive: true, force: true });
pages(path.join(root, "web-launched"), true, LAUNCH_PLACEHOLDER.ca, LAUNCH_PLACEHOLDER.buy);
fs.rmSync(path.join(root, "web", "js"), { recursive: true, force: true });
// images: img/ (the source art, or the placeholders from scripts/placeholders.mjs) -> web/img/, same names
const imgSrc = path.join(root, "img");
if (fs.existsSync(imgSrc)) for (const f of fs.readdirSync(imgSrc)) if (/\.(jpe?g|png|webp|avif)$/i.test(f)) fs.copyFileSync(path.join(imgSrc, f), path.join(root, "web", "img", f));
// brand (owner picked the "Core" mark): brand/ -> web/brand/, plus an SVG favicon (white mark on charcoal) and a 180 px
// apple-touch icon cut from logo-512.png
fs.mkdirSync(path.join(root, "web", "brand"), { recursive: true });
for (const f of ["logo-mark-white.svg", "logo-mark-ink.svg", "favicon-64.png", "logo-192.png", "logo-512.png", "pfp-1080.png"]) fs.copyFileSync(path.join(root, "brand", f), path.join(root, "web", "brand", f));
const markPaths = fs.readFileSync(path.join(root, "brand", "logo-mark-white.svg"), "utf8").match(/<path[\s\S]*\/>/)[0];
fs.writeFileSync(path.join(root, "web", "brand", "favicon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="14" fill="#151413"/><g fill="#ece6da">${markPaths}</g></svg>
`);
// the source images (img/owner/, never written) -> web/img/o/ in the sizes the pages use (skips fresh files)
fs.mkdirSync(path.join(root, "web", "img", "o"), { recursive: true });
process.stdout.write(execFileSync("python", ["-I", path.join(root, "scripts", "owner-images.py"), root], { encoding: "utf8" }));
// phone-size copies of the hero (1280 wide), redrawn whenever the source image changes, so a new hero needs no code change
const VARIANTS = [["hero-mask.jpg", "hero-mask-1280.jpg", "image/jpeg"], ["hero-mask-cut.png", "hero-mask-cut-1280.webp", "image/webp"]];
const stale = VARIANTS.filter(([a, b]) => fs.existsSync(path.join(imgSrc, a)) && (!fs.existsSync(path.join(root, "web", "img", b)) || fs.statSync(path.join(root, "web", "img", b)).mtimeMs < fs.statSync(path.join(imgSrc, a)).mtimeMs));
if (stale.length) {
  const { launch } = await import("./browser.mjs");
  const b = await launch(); const pg = await b.newPage();
  for (const [a, out, type] of stale) {
    const data = "data:" + (a.endsWith(".png") ? "image/png" : "image/jpeg") + ";base64," + fs.readFileSync(path.join(imgSrc, a)).toString("base64");
    const url = await pg.evaluate(async ([data, type]) => { const i = new Image(); i.src = data; await i.decode(); const c = document.createElement("canvas"); c.width = 1280; c.height = Math.round(i.height * 1280 / i.width); c.getContext("2d").drawImage(i, 0, 0, c.width, c.height); return c.toDataURL(type, 0.74); }, [data, type]);
    fs.writeFileSync(path.join(root, "web", "img", out), Buffer.from(url.split(",")[1], "base64"));
  }
  await b.close();
}
const entries = fs.readdirSync(src("js")).filter((f) => /^(page|worker)-.*\.js$/.test(f)).map((f) => src(`js/${f}`));
const bundle = (outdir, on) => build({ entryPoints: entries, bundle: true, splitting: true, format: "esm", minify: true, outdir, entryNames: "[name]", chunkNames: "c-[name]-[hash]", target: "es2022", legalComments: "none", logLevel: "warning", define: { __TOKEN__: String(on) } });
await bundle(path.join(root, "web", "js"), TOKEN);
await bundle(path.join(root, "web-launched", "js"), true);
console.log("built", fs.readdirSync(path.join(root, "web")).filter((f) => f.endsWith(".html")).join(" "), "|", fs.readdirSync(path.join(root, "web", "js")).map((f) => `${f} ${Math.round(fs.statSync(path.join(root, "web", "js", f)).size / 1024)}k`).join(", "));
