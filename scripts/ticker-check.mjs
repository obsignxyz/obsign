// Checks the ticker gate in a real browser against the running server (reads web/ per request).
// node scripts/ticker-check.mjs pre|launched [shotsDir]   - pre: no ticker/CA/buy anywhere in the rendered DOM;
// launched: the CA box shows the CA, Copy is enabled, Buy $OBSIGN points at the Pons link, the token section is back.
import fs from "node:fs";
import { launch, BASE } from "./browser.mjs";

const mode = process.argv[2];
const shots = process.argv[3];
if (!["pre", "launched"].includes(mode)) throw new Error("usage: ticker-check.mjs pre|launched [shotsDir]");
const PAGES = ["/", "/app", "/verify", "/manifesto", "/docs", "/status", "/nope"];
const TICKER = /\$obsign|OBSIGN/i;
const b = await launch();
let fail = 0;
const ok = (c, msg) => { console.log(`${c ? "ok  " : "FAIL"} ${msg}`); if (!c) fail++; };
for (const p of PAGES) {
  const pg = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await pg.goto(BASE + p, { waitUntil: "networkidle" });
  const d = await pg.evaluate(() => ({
    html: document.documentElement.outerHTML,
    text: document.body.innerText,
    title: document.title,
    metas: [...document.querySelectorAll("meta")].map((m) => m.content || "").join(" | "),
    navLinks: [...document.querySelectorAll(".nav .links a, .nav .right a")].map((a) => a.textContent.trim()),
    ca: document.getElementById("lb-ca")?.textContent ?? null,
    copyDisabled: document.getElementById("lb-copy")?.disabled ?? null,
    buyHref: document.getElementById("lb-buy")?.getAttribute("href") ?? null,
    token: !!document.getElementById("token"),
    reserve: document.querySelector("#reserve h2")?.textContent ?? null,
  }));
  if (mode === "pre") {
    // the product name "Obsign" stays; only the uppercase ticker form / $-form are banned. Case-insensitive $obsign,
    // case-sensitive OBSIGN (CSS text-transform is not applied to innerText checks of source HTML).
    ok(!/\$obsign/i.test(d.html) && !/OBSIGN/.test(d.html), `${p} rendered HTML: no $OBSIGN / OBSIGN`);
    ok(!/\$obsign/i.test(d.text + d.title + d.metas), `${p} visible text, title, meta: no $OBSIGN`);
    ok(!/CA soon|Buy \$|pons|lockey/i.test(d.text + d.html.replace(/<script[\s\S]*?<\/script>/g, "")), `${p}: no CA box, buy button or Pons/LOCKEY link`);
    ok(d.ca === null && d.buyHref === null, `${p}: nav has no CA/Buy controls (links: ${d.navLinks.join(", ")})`);
    if (p === "/") ok(!d.token && d.reserve === "The reserve", `/: section retitled "${d.reserve}", no #token`);
  } else {
    if (p === "/app") ok(/buy back and burn \$OBSIGN/.test(d.html), "/app (own shell, no shared nav): Reserve view names $OBSIGN again");
    else ok(/Buy \$OBSIGN/.test(d.html) && d.ca === "0x1111...2222" && d.copyDisabled === false && d.buyHref === "https://example.invalid/pons-test", `${p}: CA box ${d.ca}, copy enabled ${d.copyDisabled === false}, buy -> ${d.buyHref}`);
    if (p === "/") ok(d.token && /buys back and burns \$OBSIGN/.test(d.html) && (d.html.match(/href="https:\/\/example\.invalid\/pons-test"/g) || []).length >= 2, "/: token section (buyback and burn $OBSIGN, Buy button -> Pons link) is back");
  }
  if (shots && (p === "/" || p === "/app")) {
    fs.mkdirSync(shots, { recursive: true });
    const n = p === "/" ? "home" : "app";
    await pg.waitForTimeout(1200);
    await pg.screenshot({ path: `${shots}/${n}-1440-${mode}.png` });
    if (p === "/") {
      // step down the page so ScrollTrigger fires, then force the reveals on (same as full-home.mjs) and frame the section
      const H = await pg.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y < H; y += 700) { await pg.evaluate((y) => scrollTo(0, y), y); await pg.waitForTimeout(120); }
      await pg.evaluate(() => document.querySelectorAll(".rise").forEach((e) => e.classList.add("in")));
      await pg.evaluate(() => { const s = document.getElementById("reserve") || document.getElementById("token"); window.lenis?.stop?.(); scrollTo(0, s.getBoundingClientRect().top + scrollY - 40); });
      await pg.waitForTimeout(1500);
      await pg.screenshot({ path: `${shots}/home-1440-${mode}-reserve.png` });
      await pg.evaluate(() => scrollTo(0, document.body.scrollHeight));
      await pg.waitForTimeout(1200);
      await pg.screenshot({ path: `${shots}/home-1440-${mode}-foot.png` });
    } else {
      await pg.goto(BASE + "/app#reserve", { waitUntil: "networkidle" });
      await pg.waitForTimeout(1000);
      await pg.screenshot({ path: `${shots}/app-1440-${mode}-reserve.png` });
    }
  }
  await pg.close();
}
await b.close();
console.log(fail ? `${fail} FAILED` : `all ${mode} checks passed`);
process.exit(fail ? 1 : 0);
