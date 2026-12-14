// shots/redesign1/vs-refs.jpg: our pages next to the two owner references. The reference images themselves are not
// on this machine, so the left column quotes their description from REDESIGN-1.md point by point and the right column
// shows our matching screenshot, with what we judged weaker underneath. node scripts/vs-refs.mjs (after shots-r1.mjs)
import fs from "node:fs";
import { launch } from "./browser.mjs";
const D = "shots/redesign1/";
const img = (f) => "data:image/png;base64," + fs.readFileSync(D + f).toString("base64");
const ROWS = [
  ["A. Poster \"FOR JUDGEMENT\" (HDR.PSD)", "One cinematic grainy photograph: a baroque masked figure, gold crown, red cloth, god-rays from above in a dark teal-black room. HUGE ornamental title BEHIND the subject, head overlapping the letters. Small \"FOR\" above. Two short uppercase blocks left/right. Tiny labels in the four corners. Barcode bottom centre. Heavy film grain.", "home-1440-00.png", process.env.W1 || ""],
  ["B. Noctra: page system", "Near-black charcoal, warm off-white type, huge condensed italic serif CAPS headlines, body in uppercase monospace, a wide grainy band of white particles across the page like a galaxy.", "home-1440-02.png", process.env.W2 || ""],
  ["B. Noctra: the band as data", "(ours) the same band tightens into the real NVDA pool line, limit in gold, then scatters.", "home-1440-03.png", process.env.W3 || ""],
  ["B. Noctra: \"STRUCTURE\" 01 / 02", "Numbered 01 / 02 columns with hairlines around a centre image; grainy monochrome sepia imagery.", "home-1440-05.png", process.env.W4 || ""],
  ["B. Noctra: \"DOME EXPERIENCE\"", "Title + text left, big image right (a vortex with a tiny human silhouette).", "home-1440-06.png", process.env.W5 || ""],
  ["B. Noctra: \"OTHER PROGRAMS\"", "4-up grid of image plates at the end; cream rectangular button (\"BUY TICKET\").", "home-1440-08.png", process.env.W6 || ""],
  ["Phone (390)", "Mobile: stills + CSS, particles become a static image, no horizontal scroll.", "home-390-00.png", process.env.W7 || ""],
];
const html = `<body style="margin:0;background:#0e0d0c;color:#ece6da;font:14px/1.5 monospace;width:1800px">
<h1 style="font:italic 600 54px Georgia;margin:30px 40px 6px;text-transform:uppercase">Obsign redesign 1 vs the references</h1>
<p style="margin:0 40px 24px;color:#999">Left: the reference as REDESIGN-1.md describes it (the owner's images are not on this machine). Right: ours, ${new Date().toISOString().slice(0, 16)} UTC.</p>
${ROWS.map(([t, ref, shot, weak]) => `<div style="display:grid;grid-template-columns:520px 1fr;gap:28px;margin:0 40px 26px;border-top:1px solid #333;padding-top:16px">
<div><b style="font-size:18px">${t}</b><p style="color:#bbb">${ref}</p>${weak ? `<p style="color:#d9b66a">Ours weaker: ${weak}</p>` : ""}</div>
<img src="${img(shot)}" style="width:${shot.includes("390") ? 300 : 1180}px;border:1px solid #333"></div>`).join("")}</body>`;
const b = await launch();
const pg = await b.newPage({ viewport: { width: 1800, height: 1000 } });
await pg.setContent(html);
await pg.waitForTimeout(500);
await pg.screenshot({ path: D + "vs-refs.jpg", fullPage: true, type: "jpeg", quality: 70 });
await b.close();
console.log("wrote", D + "vs-refs.jpg");
