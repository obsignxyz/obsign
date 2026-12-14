# Normalises the fetched logos (80x80, contained, transparent) and picks a badge tone per logo, so a dark logo on a
# transparent background gets a light badge and a white one a dark badge. Rewrites web/img/tokens/index.json as
# { TICKER: { f: file, t: "l" | "d" } }. Called by scripts/fetch-token-logos.mjs.  python -I scripts/logo-normalize.py <root>
import sys, os, json
from PIL import Image
root = sys.argv[1]
d = os.path.join(root, "web", "img", "tokens")
idx = json.load(open(os.path.join(d, "index.json")))
out = {}
for sym, v in idx.items():
    f = v if isinstance(v, str) else v["f"]
    t = "d"; full = 0
    if f.endswith(".png"):
        p = os.path.join(d, f)
        im = Image.open(p).convert("RGBA")
        if im.size != (80, 80):
            im.thumbnail((80, 80), Image.LANCZOS)
            c = Image.new("RGBA", (80, 80), (0, 0, 0, 0)); c.paste(im, ((80 - im.width) // 2, (80 - im.height) // 2)); im = c
            im.save(p, optimize=True)
        px = [(r, g, b, a) for r, g, b, a in im.get_flattened_data() if a > 128]
        cover = len(px) / (80 * 80)
        lum = sum(0.2126 * r + 0.7152 * g + 0.0722 * b for r, g, b, a in px) / max(1, len(px))
        # mostly-transparent logos drawn in dark ink need a light badge
        if cover < 0.6 and lum < 110: t = "l"
        full = 1 if cover > 0.9 else 0  # an opaque square logo fills the round badge edge to edge
    out[sym] = {"f": f, "t": t, "c": full}
json.dump(out, open(os.path.join(d, "index.json"), "w"))
print("tones:", sum(1 for v in out.values() if v["t"] == "l"), "light badges,", sum(1 for v in out.values() if v["t"] == "d"), "dark")
