// "wow /14" for the home page. The visual study's detector (D:\Claude\pons-data\visual.cjs) is not on this machine,
// so the checks are re-implemented here with the same names and weights as 2026-12-08-once/scripts/wow.mjs:
// canvas >= 40% of the first screen 3 (any WebGL 1), ScrollTrigger 2 (GSAP only 1), and 1 each for smooth scroll,
// h1 >= 96px, custom cursor, split text, video, page transitions, blend or clip-path, sticky. Max 13 measurable of 14.
// Viewport 1280x720, 6 s wait, like the study.  node scripts/wow.mjs   (needs `npm start`)
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe", args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto((process.env.BASE || "http://127.0.0.1:5490") + "/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
const r = await page.evaluate(() => {
  const vw = innerWidth, vh = innerHeight;
  let canvasCover = 0, webgl = false;
  for (const c of document.querySelectorAll("canvas")) {
    const b = c.getBoundingClientRect(), cs = getComputedStyle(c);
    if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) continue;
    const w = Math.max(0, Math.min(vw, b.right) - Math.max(0, b.left)), h = Math.max(0, Math.min(vh, b.bottom) - Math.max(0, b.top));
    canvasCover = Math.max(canvasCover, Math.round((w * h * 100) / (vw * vh)));
    if (c.dataset.engine || c.getContext && (() => { try { return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } })()) webgl = true;
  }
  const all = [...document.querySelectorAll("body *")];
  const styles = all.map((e) => getComputedStyle(e));
  const h1 = document.querySelector("h1");
  const h1cs = h1 && getComputedStyle(h1);
  const sheets = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules].map((x) => x.cssText); } catch { return []; } }).join("\n");
  return {
    canvasCover, webgl,
    gsap: !!window.gsap, scrollTrigger: !!window.ScrollTrigger,
    smooth: !!(window.lenis || document.documentElement.classList.contains("lenis") || window.locomotiveScroll),
    h1px: h1cs ? parseFloat(h1cs.fontSize) : 0, h1font: h1cs ? h1cs.fontFamily.split(",")[0] : "",
    customCursor: styles.some((s) => s.cursor === "none") || !!document.querySelector("[class*=cursor]"),
    splitText: !!h1 && h1.querySelectorAll("span, div").length >= 3 && [...h1.querySelectorAll("span, div")].some((s) => getComputedStyle(s).display.startsWith("inline-block")),
    video: !!document.querySelector("video"),
    transitions: /@view-transition|::view-transition/.test(sheets) || !!document.querySelector("[data-barba], [data-swup]"),
    blend: styles.some((s) => s.mixBlendMode && s.mixBlendMode !== "normal"),
    clip: styles.some((s) => s.clipPath && s.clipPath !== "none"),
    sticky: styles.some((s) => s.position === "sticky"),
  };
});
await browser.close();
const parts = {
  "canvas covers 40%+ (3)": r.canvasCover >= 40 ? 3 : r.webgl ? 1 : 0, "ScrollTrigger (2)": r.scrollTrigger ? 2 : r.gsap ? 1 : 0, "smooth scroll": +r.smooth,
  "h1 >= 96px": +(r.h1px >= 96), "custom cursor": +r.customCursor, "split text": +r.splitText, video: +r.video, "page transitions": +r.transitions,
  "blend or clip-path": +(r.blend || r.clip), sticky: +r.sticky,
};
const wow = Object.values(parts).reduce((a, b) => a + b, 0);
console.log(`canvas ${r.canvasCover}% of first screen (webgl ${r.webgl}), h1 ${r.h1px}px ${r.h1font}`);
for (const [k, v] of Object.entries(parts)) console.log(`  ${v}  ${k}`);
console.log(`wow ${wow}/14${errors.length ? " ERRORS " + errors.join(" | ") : ""}`);
process.exit(wow >= 9 && !errors.length ? 0 : 1);
