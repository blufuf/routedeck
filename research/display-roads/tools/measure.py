import sys
import numpy as np
from PIL import Image
from collections import deque
src = sys.argv[1]
thr = int(sys.argv[2]) if len(sys.argv) > 2 else 40
im = np.array(Image.open(src).convert('RGB')).astype(int)
h, w, _ = im.shape
target = np.array([0xf3, 0xa8, 0x3b])
mask = np.abs(im - target).sum(axis=2) < thr
# dilate a little to connect anti-aliased lines
m = mask.copy()
for dy in (-1, 0, 1):
    for dx in (-1, 0, 1):
        m |= np.roll(np.roll(mask, dy, axis=0), dx, axis=1)
seen = np.zeros_like(m, dtype=bool)
comps = []
for y in range(h):
    row = m[y]
    for x in np.nonzero(row & ~seen[y])[0]:
        if seen[y, x]:
            continue
        q = deque([(y, x)]); seen[y, x] = True
        x0 = x1 = x; y0 = y1 = y; n = 0; sx = sy = 0
        while q:
            cy, cx = q.popleft(); n += 1; sx += cx; sy += cy
            if cx < x0: x0 = cx
            if cx > x1: x1 = cx
            if cy < y0: y0 = cy
            if cy > y1: y1 = cy
            for ny, nx in ((cy-1, cx), (cy+1, cx), (cy, cx-1), (cy, cx+1)):
                if 0 <= ny < h and 0 <= nx < w and m[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True; q.append((ny, nx))
        if n >= 150:
            comps.append((n, x0, y0, x1, y1, sx/n, sy/n))
comps.sort(reverse=True)
print('components >=150px:', len(comps))
for n, x0, y0, x1, y1, cx, cy in comps[:40]:
    print(f'n={n:6d} bbox=({x0},{y0})-({x1},{y1}) centroid=({cx:.0f},{cy:.0f})')
