// shots/redesign2/vs-refs.jpg: the owner's targets next to ours. Row 1: ref/target-hero.jpg | our hero at the same
// aspect (1440x676). Row 2: ref/target-page.jpg | our home from the hero to OTHER ROOMS at the same height.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { launch, BASE } from "./browser.mjs";
fs.mkdirSync("shots/redesign2/_tmp", { recursive: true });
const b = await launch();
const pg = await b.newPage({ viewport: { width: 1440, height: 676 } });
await pg.goto(BASE + "/", { waitUntil: "load" }); await pg.waitForTimeout(4000);
await pg.screenshot({ path: "shots/redesign2/_tmp/hero-676.png" });
await pg.setViewportSize({ width: 1440, height: 900 });
await pg.goto(BASE + "/", { waitUntil: "load" }); await pg.waitForTimeout(3000);
const H = await pg.evaluate(() => document.documentElement.scrollHeight);
for (let y = 0; y < H; y += 700) { await pg.evaluate((y) => scrollTo(0, y), y); await pg.waitForTimeout(100); }
await pg.evaluate(() => { document.querySelectorAll(".rise").forEach((e) => e.classList.add("in")); scrollTo(0, 0); document.querySelector(".band").style.height = "100vh"; });
await pg.waitForTimeout(1200);
const end = await pg.evaluate(() => { const r = document.querySelector(".pages").getBoundingClientRect(); return Math.round(r.bottom + scrollY); });
await pg.screenshot({ path: "shots/redesign2/_tmp/page-full.png", fullPage: true, clip: { x: 0, y: 0, width: 1440, height: end } });
await b.close();
execFileSync("python", ["-I", "-c", `
from PIL import Image, ImageDraw
th=Image.open('ref/target-hero.jpg').convert('RGB'); oh=Image.open('shots/redesign2/_tmp/hero-676.png').convert('RGB')
w=1200; th=th.resize((w,int(th.height*w/th.width))); oh=oh.resize((w,int(oh.height*w/oh.width)))
tp=Image.open('ref/target-page.jpg').convert('RGB'); op=Image.open('shots/redesign2/_tmp/page-full.png').convert('RGB')
ph=2400; tp=tp.resize((int(tp.width*ph/tp.height),ph)); op=op.resize((int(op.width*ph/op.height),ph))
W=2*w+60; Hh=max(th.height,oh.height)+60+ph+60
s=Image.new('RGB',(W,Hh),(40,40,40)); d=ImageDraw.Draw(s)
s.paste(th,(20,40)); s.paste(oh,(w+40,40)); y=40+max(th.height,oh.height)+40
s.paste(tp,(20+(w-tp.width)//2,y)); s.paste(op,(w+40+(w-op.width)//2,y))
d.text((20,12),'TARGET ref/target-hero.jpg',fill=(255,255,255)); d.text((w+40,12),'OURS 1440x676',fill=(255,255,255))
d.text((20,y-24),'TARGET ref/target-page.jpg',fill=(255,255,255)); d.text((w+40,y-24),'OURS home, hero to OTHER ROOMS (band shown 1 screen tall)',fill=(255,255,255))
s.save('shots/redesign2/vs-refs.jpg',quality=86)
print(s.size)`], { stdio: "inherit" });
