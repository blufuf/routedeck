# Builds before/after comparison montages for REPORT.md.
#   python tools/make-montages.py
from PIL import Image, ImageDraw, ImageFont
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)  # research/map-style2
SHOTS = os.path.join(ROOT, 'shots')
OUT = os.path.join(SHOTS, 'compare')
os.makedirs(OUT, exist_ok=True)
FONT = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 22)
FONT_SMALL = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 16)


def panel(path, label, w=640, h=360):
    im = Image.open(path).convert('RGB').resize((w, h), Image.LANCZOS)
    d = ImageDraw.Draw(im)
    bar_h = 30
    d.rectangle([0, 0, w, bar_h], fill=(10, 14, 20))
    d.text((10, 4), label, font=FONT_SMALL, fill=(240, 244, 248))
    return im


def montage(rows, out_name, cols):
    w, h = 640, 360
    gap = 8
    W = cols * w + (cols - 1) * gap
    H = len(rows) * h + (len(rows) - 1) * gap
    out = Image.new('RGB', (W, H), (30, 34, 40))
    for r, row in enumerate(rows):
        for c, (path, label) in enumerate(row):
            out.paste(panel(path, label), (c * (w + gap), r * (h + gap)))
    out.save(os.path.join(OUT, out_name))
    print(out_name, out.size)


E = os.path.join(SHOTS, 'experiments')
C = os.path.join(E, 'compare')
S = SHOTS
def pick(name):
    for d in (E, C):
        p = os.path.join(d, name)
        if os.path.exists(p):
            return p
    raise FileNotFoundError(name)

montage([
    [(os.path.join(E, 'belgium-z8-dark-baseline-dark.png'), 'BEFORE: current style (detail only at z8)'),
     (os.path.join(E, 'belgium-z8-dark-vec-dark.png'), 'A: vec PMTiles roads only (roadType is lost here: all local)'),
     (os.path.join(S, 'belgium-z8-dark.png'), 'FINAL: vec base + detail overlay (gaps filled, hierarchy kept)')],
], 'belgium-z8-before-A-final.png', 3)

montage([
    [(pick('belgium-z10-dark-baseline-dark.png'), 'BEFORE (detail only)'),
     (pick('belgium-z10-dark-vec-dark.png'), 'A: vec only'),
     (os.path.join(S, 'belgium-z10-dark.png'), 'FINAL: vec + detail')],
], 'belgium-z10-before-A-final.png', 3)

montage([
    [(pick('dijon-z8-dark-baseline-dark.png'), 'BEFORE (detail only at z8: torn trunk roads)'),
     (pick('dijon-z8-dark-vec-dark.png'), 'A: vec only (complete, classified in France)'),
     (os.path.join(S, 'dijon-z8-dark.png'), 'FINAL: vec + detail')],
], 'dijon-z8-before-A-final.png', 3)

montage([
    [(pick('frankfurt-z11-dark-baseline-dark.png'), 'BEFORE (detail only)'),
     (pick('frankfurt-z11-dark-vec-dark.png'), 'A: vec only (two carriageways, no classes lost here)'),
     (os.path.join(S, 'frankfurt-z11-dark.png'), 'FINAL: vec + detail (z11 = recommended max zoom)')],
], 'frankfurt-z11-before-A-final.png', 3)

montage([
    [(pick('dijon-z10-dark-baseline-dark.png'), 'BEFORE (detail only)'),
     (pick('dijon-z10-dark-vec-dark.png'), 'A: vec only'),
     (os.path.join(S, 'dijon-z10-dark.png'), 'FINAL: vec + detail')],
], 'dijon-z10-before-A-final.png', 3)

montage([
    [(pick('europe-z4-dark-baseline-dark.png'), 'BEFORE: z4 (ferry/train noise, old palette)'),
     (os.path.join(S, 'europe-z4-dark.png'), 'FINAL: z4 (sea-clipped ferries, new palette)')],
], 'europe-z4-before-final.png', 2)

montage([
    [(pick('iceland-z7-dark-baseline-dark.png'), 'BEFORE: Iceland is water (real-world NE outline vs game position)'),
     (os.path.join(S, 'iceland-z7-dark.png'), 'FINAL: Iceland = land, roads, cities, country label')],
], 'iceland-z7-before-final.png', 2)

montage([
    [(os.path.join(S, 'iceland-z6-dark.png'), 'FINAL z6 (dark)'),
     (os.path.join(S, 'iceland-z7-light.png'), 'FINAL z7 (light)')],
], 'iceland-z6-z7-final.png', 2)
