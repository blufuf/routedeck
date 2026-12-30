import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const MAPS = path.resolve(here, '..', '..', '..', 'data', 'maps');
const gj = JSON.parse(fs.readFileSync(path.join(MAPS, 'vendor', 'basemap', 'water.geojson'), 'utf8'));
const poly = gj.features[0].geometry.coordinates;
console.log('polygons:', poly.length);
const bb = (r) => { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of r) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); } return b; };
const outer = poly[0];
console.log('outer rings:', poly[0].length, 'holes:', poly[0].length - 1, 'outer bbox', bb(outer));
// holes overlapping Iceland region
const ice = [-25, 62.8, -13, 66.6];
const nearIce = [];
for (let k = 1; k < poly[0].length; k++) {
  const b = bb(poly[0][k]);
  if (b[2] >= ice[0] && b[0] <= ice[2] && b[3] >= ice[1] && b[1] <= ice[3]) nearIce.push({ k, pts: poly[0][k].length, b: b.map(v => +v.toFixed(2)) });
}
console.log('holes overlapping Iceland window:', nearIce.length, JSON.stringify(nearIce));
// hole stats: which known islands have holes (hole bbox contains point)
const pts = { iceland: [-18.9, 64.9], ireland: [-8, 53.2], greatBritain: [-1.5, 52.5], sicily: [14.2, 37.5], sardinia: [9, 40], corsica: [9.1, 42.15], crete: [24.9, 35.2], cyprus: [33, 35], mallorca: [2.95, 39.6], honshu: [138, 36.5], sriLanka: [80.7, 7.7], tasmania: [146.6, -42], greenland: [-42, 72] };
for (const [name, [x, y]] of Object.entries(pts)) {
  let inOuter = false, inHole = -1;
  // cheap PIP
  const pip = (ring) => { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]; if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins; } return ins; };
  if (pip(outer)) inOuter = true;
  for (let k = 1; k < poly[0].length; k++) { const b = bb(poly[0][k]); if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue; if (pip(poly[0][k])) { inHole = k; break; } }
  console.log(`${name.padEnd(14)} ${x},${y}: inOuter=${inOuter} inHole=${inHole >= 0 ? '#' + inHole + ' pts=' + poly[0][inHole].length + ' bbox=' + bb(poly[0][inHole]).map(v => v.toFixed(1)) : 'none'}`);
}
// Also check the other polygons (lakes/caspian/black sea etc.) bboxes
console.log('other polygon bboxes:');
for (let i = 1; i < poly.length; i++) { const b = bb(poly[i][0]); console.log(`  #${i}: rings=${poly[i].length} pts=${poly[i][0].length} bbox=[${b.map(v => v.toFixed(1))}]`); }
