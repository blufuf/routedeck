#!/usr/bin/env python
"""QA-only image checks: road-colour pixel counts and crops of screenshots."""
import sys
from collections import Counter
from PIL import Image


def road_stats(path):
    im = Image.open(path).convert("RGB")
    w, h = im.size
    px = im.load()
    # the map canvas starts below the 54 px title bar in this app
    y0 = 54 if h > 100 else 0
    near = 0
    exact = 0
    total = 0
    brightest = Counter()
    target = (243, 168, 59)   # #f3a83b (dark theme fill)
    for y in range(y0, h):
        for x in range(w):
            r, g, b = px[x, y]
            total += 1
            if abs(r - target[0]) <= 24 and abs(g - target[1]) <= 24 and abs(b - target[2]) <= 24:
                near += 1
            if (r, g, b) == target:
                exact += 1
            # road-ish: strongly orange, bright
            if r > 170 and 95 < g < 210 and b < 110 and r - b > 90:
                brightest[(r, g, b)] += 1
    top = brightest.most_common(5)
    print(f"{path.split('/')[-1].split(chr(92))[-1]}: {w}x{h} road-color px near #f3a83b={near} ({100.0*near/total:.2f}% of map area), exact={exact}; top road-ish RGB={top}")


def crop(path, out, x, y, w, h, scale):
    im = Image.open(path).convert("RGB")
    box = (max(0, x), max(0, y), min(im.width, x + w), min(im.height, y + h))
    c = im.crop(box)
    c = c.resize((c.width * scale, c.height * scale), Image.LANCZOS)
    c.save(out)
    print(f"crop {box} -> {out} ({c.width}x{c.height})")


if __name__ == "__main__":
    if sys.argv[1] == "stats":
        for p in sys.argv[2:]:
            road_stats(p)
    elif sys.argv[1] == "crop":
        _, _, path, out, x, y, w, h, scale = sys.argv
        crop(path, out, int(x), int(y), int(w), int(h), int(scale))
    else:
        raise SystemExit("usage: imgcheck.py stats FILES... | crop IN OUT X Y W H SCALE")
