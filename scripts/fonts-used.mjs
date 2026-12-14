// which web fonts each page loads
import { launch, BASE } from "./browser.mjs";
const b = await launch();
const pg = await (await b.newContext({ viewport: { width: 412, height: 823 } })).newPage();
for (const p of ["/app", "/", "/verify"]) {
  await pg.goto(BASE + p, { waitUntil: "load" }); await pg.waitForTimeout(1500);
  console.log(p, await pg.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family + " " + f.weight).join(", ")));
}
await b.close();
