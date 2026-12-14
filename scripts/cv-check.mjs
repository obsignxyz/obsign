// checks that sections with content-visibility render when scrolled to (1440 and 390)
import { launch, BASE } from "./browser.mjs";
const b = await launch();
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const pg = await (await b.newContext({ viewport: { width: w, height: h } })).newPage();
  const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
  await pg.goto(BASE + "/", { waitUntil: "load" });
  for (const id of ["how", "live", "faq"]) {
    await pg.evaluate((id) => document.getElementById(id).scrollIntoView(), id);
    await pg.waitForTimeout(1500);
    await pg.screenshot({ path: `shots/cv-${id}-${w}.png` });
  }
  const H = await pg.evaluate(() => document.documentElement.scrollHeight);
  console.log(w, "scrollHeight", H, "errors", errs.length);
}
await b.close();
