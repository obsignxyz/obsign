// The film-grain tile (web/img/grain.png): 256x256 grey noise, used fixed over every page with mix-blend-mode overlay.
import fs from "node:fs";
import { launch } from "./browser.mjs";
const b = await launch(); const pg = await b.newPage();
const url = await pg.evaluate(() => {
  const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); const d = x.createImageData(160, 160);
  let s = 12345; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < d.data.length; i += 4) { const v = Math.round(128 + ((r() + r() + r()) / 3 - 0.5) * 255 * 1.6); const g = Math.max(0, Math.min(255, v)); d.data[i] = d.data[i + 1] = d.data[i + 2] = g; d.data[i + 3] = 255; }
  x.putImageData(d, 0, 0); return c.toDataURL("image/png");
});
fs.writeFileSync("web/img/grain.png", Buffer.from(url.split(",")[1], "base64")); await b.close(); console.log("grain.png", fs.statSync("web/img/grain.png").size);
// the page dust (web/img/dust.png): sparse warm specks on transparent, tiled behind every page like Noctra's star dust
{
  const b2 = await launch(); const p2 = await b2.newPage();
  const u2 = await p2.evaluate(() => {
    const c = document.createElement("canvas"); c.width = c.height = 512; const x = c.getContext("2d");
    let s = 777; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) { const big = r() < 0.06; x.fillStyle = `rgba(236,230,218,${(big ? 0.35 : 0.1) + r() * 0.25})`; x.beginPath(); x.arc(r() * 512, r() * 512, big ? 0.9 + r() * 0.8 : 0.35 + r() * 0.45, 0, 7); x.fill(); }
    return c.toDataURL("image/png");
  });
  fs.writeFileSync("web/img/dust.png", Buffer.from(u2.split(",")[1], "base64")); await b2.close(); console.log("dust.png", fs.statSync("web/img/dust.png").size);
}
