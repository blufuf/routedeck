// Adds prefab road features that are completely absent from the display map.
// The display generator coalesces (and sometimes drops, for V/T-junction
// prefabs) road strings; those gaps make the route line look like it cuts over
// empty ground. We add back only per-road features whose geometry does not
// follow any existing display road.
//
// Usage: node build-vec-with-missing.mjs [projectRoot]
// Output: research/map-vanilla/work/vec/ets2-with-missing.geojson

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] || path.join(here, '..', '..'));
const displayFile = path.join(root, 'research', 'map-vanilla', 'work', 'vec', 'ets2.geojson');
const skipFile = path.join(root, 'research', 'map-audit', 'tmp', 'vec-skip', 'ets2.geojson');
const outFile = path.join(root, 'research', 'map-vanilla', 'work', 'vec', 'ets2-with-missing.geojson');
const CELL = 0.004;
const M_PER_DEG = 111320;

// Spatial grid of display road segments (lng/lat degrees).
const display = JSON.parse(fs.readFileSync(displayFile, 'utf8'));
const grid = new Map();
const gkey = (ix, iy) => ix + ',' + iy;
for (const f of display.features) {
  if (!f.properties || f.properties.type !== 'road' || !f.geometry || f.geometry.type !== 'LineString') continue;
  const c = f.geometry.coordinates;
  for (let i = 1; i < c.length; i++) {
    const a = c[i - 1], b = c[i];
    const x0 = Math.floor(Math.min(a[0], b[0]) / CELL), x1 = Math.floor(Math.max(a[0], b[0]) / CELL);
    const y0 = Math.floor(Math.min(a[1], b[1]) / CELL), y1 = Math.floor(Math.max(a[1], b[1]) / CELL);
    for (let ix = x0; ix <= x1; ix++) for (let iy = y0; iy <= y1; iy++) {
      const k = gkey(ix, iy);
      let arr = grid.get(k);
      if (!arr) { arr = []; grid.set(k, arr); }
      arr.push([a[0], a[1], b[0], b[1]]);
    }
  }
}
console.log('display features', display.features.length, 'grid cells', grid.size);

function nearestDisplayMeters(lng, lat) {
  const cos = Math.cos(lat * Math.PI / 180);
  const ix = Math.floor(lng / CELL), iy = Math.floor(lat / CELL);
  const px = lng * cos * M_PER_DEG, py = lat * M_PER_DEG;
  let best = Infinity;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const arr = grid.get(gkey(ix + dx, iy + dy));
    if (!arr) continue;
    for (const s of arr) {
      const ax = s[0] * cos * M_PER_DEG, ay = s[1] * M_PER_DEG;
      const bx = s[2] * cos * M_PER_DEG, by = s[3] * M_PER_DEG;
      const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy;
      let t = L > 0 ? ((px - ax) * vx + (py - ay) * vy) / L : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
      if (d < best) best = d;
    }
  }
  return best;
}

const skip = JSON.parse(fs.readFileSync(skipFile, 'utf8'));
const added = [];
const seen = new Set();
let prefabFeatures = 0;
for (const f of skip.features) {
  const p = f.properties || {};
  if (p.type !== 'road' || !f.geometry || f.geometry.type !== 'LineString') continue;
  if (!p.prefab) continue;
  prefabFeatures++;
  const c = f.geometry.coordinates;
  // A feature is missing if a significant point is far from every display road.
  let far = false;
  const step = Math.max(1, Math.floor(c.length / 12));
  for (let i = 0; i < c.length; i += step) {
    if (nearestDisplayMeters(c[i][0], c[i][1]) > 6) { far = true; break; }
  }
  if (!far) continue;
  const g = JSON.stringify(c);
  if (seen.has(g)) continue;
  seen.add(g);
  added.push(f);
}
console.log('prefab features in skip', prefabFeatures, 'missing added', added.length);
const out = { ...display, features: display.features.concat(added) };
fs.writeFileSync(outFile, JSON.stringify(out));
console.log('wrote', outFile, (fs.statSync(outFile).size / 1048576).toFixed(1) + ' MB');
