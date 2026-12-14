// End-to-end check of the /app dashboard in a real browser against the local fork (needs npm start):
// wizard pick NVDA -> set the order -> review -> seal + deposit + place, then My orders: reveal, cancel, withdraw
// (each through the confirm dialog), and the order in the Sealed book as "you". Writes data/verify/e2e-app.txt.
import fs from "node:fs";
import { launch, BASE } from "./browser.mjs";
const W = +(process.argv[2] || 1440);
const b = await launch();
const pg = await b.newPage({ viewport: { width: W, height: W < 500 ? 844 : 1000 } });
const errs = [], out = [];
pg.on("pageerror", (e) => errs.push(e.message));
pg.on("console", (m) => m.type() === "error" && errs.push(m.text()));
const log = (...a) => { const s = a.join(" "); out.push(s); console.log(s); };
const txt = async (sel) => (await pg.textContent(sel)).replace(/\s+/g, " ").trim();

await pg.goto(BASE + "/app#seal", { waitUntil: "networkidle" });
await pg.waitForSelector('[data-pick="NVDA"]', { timeout: 20000 });
await pg.fill("#q-tok", "nvd");
log("grid after search:", await pg.$$eval("#tok-grid [data-pick]", (e) => e.map((x) => x.dataset.pick).join(",")));
await pg.click('[data-pick="NVDA"]');
await pg.waitForFunction(() => !/Reading/.test(document.querySelector("#qline").textContent), null, { timeout: 30000 });
await pg.click('#size-q [data-size="500"]');
await pg.click('#lim-q [data-lim="-2"]');
await pg.waitForTimeout(1200);
log("sentence:", await txt("#sentence"));
log("quote:", await txt("#qline"));
await pg.click("#to-review");
await pg.waitForSelector('.step[data-step="3"]:not([hidden])');
log("on-chain:", await txt("#pub-list"));
log("private:", await txt("#priv-list"));
log("costs:", await txt("#cost-list"));
await pg.click("#seal-go");
await pg.waitForSelector("#done:not([hidden])", { timeout: 90000 });
log("steps:", await txt("#plist"));
log("done:", await txt('[data-k="doneLine"]'));

await pg.goto(BASE + "/app#orders"); await pg.waitForTimeout(800);
await pg.evaluate(() => location.hash = "#orders");
await pg.waitForSelector("#my-wrap tr.mine", { timeout: 30000 });
const row = async () => (await pg.$eval("#my-wrap tr.mine", (r) => r.textContent.replace(/\s+/g, " ").trim())).slice(0, 200);
log("my order:", await row());
const act = async (label) => {
  const btn = await pg.$(`#my-wrap tr.mine button:has-text("${label}")`);
  if (!btn) return log(`no ${label} button`);
  await btn.click();
  await pg.waitForSelector("#confirm[open]");
  log(`dialog: ${await txt("#dlg-h")} / ${await txt("#dlg-p")}`);
  await pg.click("#dlg-yes");
  await pg.waitForTimeout(6000);
  log(`after ${label}:`, await row(), "| toast:", (await pg.$$eval(".toast", (t) => t.map((x) => x.textContent).join(" / "))).slice(0, 160));
};
await act("Reveal");
await act("Cancel");
await act("Withdraw");
await pg.evaluate(() => location.hash = "#book"); await pg.waitForTimeout(600);
log("book row (you):", (await pg.$eval("#book-rows tr.mine", (r) => r.textContent.replace(/\s+/g, " ").trim())).slice(0, 160));
await pg.evaluate(() => location.hash = "#overview"); await pg.waitForTimeout(600);
log("overview stats:", await txt(".stats"));
log("page errors:", errs.length ? errs.join(" | ") : 0);
fs.mkdirSync("data/verify", { recursive: true });
fs.writeFileSync("data/verify/e2e-app.txt", `# npm run e2e, ${new Date().toISOString()} (UTC), viewport ${W}\n` + out.join("\n") + "\n");
await b.close();
