# Web copies of the owner's images (img/owner/ is read-only: never written here or by placeholders.mjs).
# Writes web/img/o/*.webp|jpg in the sizes the pages use. Re-run by scripts/build-web.mjs when a source is newer.
# python -I scripts/owner-images.py <root>
import sys, os
from PIL import Image, ImageFilter, ImageChops, ImageDraw, ImageMath

root = sys.argv[1] if len(sys.argv) > 1 else "."
SRC = os.path.join(root, "img", "owner")
OUT = os.path.join(root, "web", "img", "o")
os.makedirs(OUT, exist_ok=True)

def fresh(src, out):
    return os.path.exists(out) and os.path.getmtime(out) >= os.path.getmtime(src) and os.path.getmtime(out) >= os.path.getmtime(__file__)

def resized(im, w):
    if im.width <= w: return im
    return im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)

def save(im, name, w, q=80, jpg=False):
    out = os.path.join(OUT, name)
    r = resized(im, w)
    if jpg: r.convert("RGB").save(out, "JPEG", quality=q, optimize=True, progressive=True)
    elif name.endswith(".avif"): r.save(out, "AVIF", quality=max(40, q - 22), speed=4)
    else: r.save(out, "WEBP", quality=q, method=6)
    print(f"{name} {r.size[0]}x{r.size[1]} {os.path.getsize(out)//1024}k")

def figure():
    # the cut came off a grey studio backdrop: a 4-8 px grey fringe and a few grey pockets sit on the edge.
    # Pull the edge in by 4 px, then feather 1.4 px, so the figure sits clean on the dark hero.
    src = os.path.join(SRC, "hero-figure-hq.png")
    if fresh(src, os.path.join(OUT, "figure-1400.webp")): return
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    a = im.getchannel("A")
    hard = a.point(lambda v: 255 if v > 24 else 0)
    # the cut has see-through pockets in the cloth (shoulders, chest). Close them on the lower body only (below the
    # hood, where the outline is soft cloth; the crown keeps its exact gaps), then paint them with the colour of the
    # surrounding cloth (normalised blur of the premultiplied image), so no backdrop shows through the figure.
    q = 4
    small = hard.resize((w // q, h // q), Image.BILINEAR).point(lambda v: 255 if v > 127 else 0)
    closed = small.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))
    flood = closed.copy(); ImageDraw.floodfill(flood, (0, 0), 128); ImageDraw.floodfill(flood, (w // q - 1, 0), 128)
    solid = flood.point(lambda v: 0 if v == 128 else 255).resize((w, h), Image.BILINEAR).filter(ImageFilter.GaussianBlur(2))
    band = Image.linear_gradient("L").resize((w, h))  # 0 at top -> 255 at bottom
    y0, y1 = int(h * 0.64), int(h * 0.70)
    band = band.point(lambda v: 0 if v * h / 255 < y0 else (255 if v * h / 255 > y1 else int(255 * (v * h / 255 - y0) / (y1 - y0))))
    add = ImageChops.multiply(ImageChops.subtract(solid, hard), band)  # new opaque pixels only
    if add.getbbox():
        black = Image.new("RGBA", (w, h), (0, 0, 0, 255))
        prem = Image.alpha_composite(black, im.copy()).convert("RGB")
        hm = hard.copy()
        pb = Image.composite(prem, Image.new("RGB", (w, h)), hm).filter(ImageFilter.GaussianBlur(28))
        ab = hm.filter(ImageFilter.GaussianBlur(28))
        fill = Image.merge("RGB", [ImageMath.lambda_eval(lambda e: e["convert"](e["c"] * 255 / e["max"](e["a"], 1), "L"), c=c, a=ab) for c in pb.split()])
        rgb = Image.composite(fill, im.convert("RGB"), add)
        a = ImageChops.lighter(a, add)
        hard = ImageChops.lighter(hard, add.point(lambda v: 255 if v > 24 else 0))
        im = rgb.convert("RGBA"); im.putalpha(a)
    core = hard.filter(ImageFilter.MinFilter(9)).filter(ImageFilter.GaussianBlur(1.4))
    a2 = ImageChops.multiply(a.point(lambda v: min(255, v * 2)), core)
    # bottom edge is the frame cut, keep it fully opaque there
    keep = Image.new("L", (w, h), 0); keep.paste(255, (0, h - 6, w, h))
    a2 = ImageChops.lighter(a2, ImageChops.multiply(keep, hard))
    im.putalpha(a2)
    im = im.crop((0, 380, w, h))  # drop the empty top band (alpha starts at y=457)
    # POLISH 1: every size the page can ask for at 2x DPR, never upscaled (1728 = the full width of the original)
    for wd, q in ((1728, 84), (1400, 84), (820, 80)):
        save(im, f"figure-{wd}.webp", wd, q)
        save(im, f"figure-{wd}.avif", wd, q)
    # the rim-light mask: only the outline band of the figure (alpha minus alpha pulled in by ~14 px, softened)
    a = im.getchannel("A")
    inner = a.filter(ImageFilter.MinFilter(9)).filter(ImageFilter.MinFilter(9)).filter(ImageFilter.MinFilter(11))
    rim = ImageChops.subtract(a, inner).filter(ImageFilter.GaussianBlur(5))
    rim = ImageChops.multiply(rim.point(lambda v: min(255, v * 2)), a)
    m = Image.new("RGBA", im.size, (255, 255, 255, 0)); m.putalpha(rim)
    save(m, "figure-rim-820.webp", 820, 70)

def plain(name, sizes, jpg_too=False, avif=False, q=80):
    src = os.path.join(SRC, name)
    base = os.path.splitext(name)[0]
    first = os.path.join(OUT, f"{base}-{sizes[0]}.webp")
    if fresh(src, first): return
    im = Image.open(src).convert("RGB")
    for s in sizes:
        if s > im.width: raise SystemExit(f"{name}: {s} px would upscale a {im.width} px original")
        save(im, f"{base}-{s}.webp", s, q)
        if avif: save(im, f"{base}-{s}.avif", s, q)
        if jpg_too: save(im, f"{base}-{s}.jpg", s, 80, jpg=True)

def touch_icon():
    src = os.path.join(root, "brand", "logo-512.png")
    out = os.path.join(root, "web", "brand", "apple-touch-icon.png")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if fresh(src, out): return
    Image.open(src).convert("RGB").resize((180, 180), Image.LANCZOS).save(out, optimize=True)
    print("apple-touch-icon.png 180x180")

def plate_cut():
    # hero-figure.png is pixel-aligned with hero-mask.jpg: the static fallback (no JS / reduced motion) lays it over
    # the plate so the head still overlaps the title
    src = os.path.join(SRC, "hero-figure.png")
    if fresh(src, os.path.join(OUT, "plate-cut-1920.webp")): return
    im = Image.open(src).convert("RGBA")
    save(im, "plate-cut-1920.webp", 1920, 80)

figure()
plate_cut()
touch_icon()
# POLISH 1 (owner's HD files, 2026-12-13): the largest size of each is the original width, so a 2x screen never gets
# an upscaled copy; srcset in the pages picks the smallest one that is sharp at the device's DPR
plain("hero-mask.jpg", [2870, 1920, 1280], jpg_too=True)
plain("hero-mask-mobile.jpg", [1075, 900], jpg_too=True)
plain("vortex.jpg", [2986, 2400, 1600, 1200], avif=True, q=82)
plain("particle-band.jpg", [2090, 1100])
plain("seal-detail.jpg", [1766, 1200, 900, 600], avif=True, q=82)
for i in range(1, 5): plain(f"plate-{i}.jpg", [770, 480], avif=True, q=84)
