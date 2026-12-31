// Exploratory: dump route geometry points with node degree / local turn angles.
// Usage: node research/nav-fix/analyze-geometry.mjs fromX,fromZ toX,toZ [startIndex] [endIndex]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const map = new RoadDeckMap({ dataDir: path.join(root, 'data', 'maps') });
const [fx, fz] = process.argv[2].split(',').map(Number);
const [tx, tz] = process.argv[3].split(',').map(Number);
const r = map.route(fx, fz, tx, tz, { profile: 'fastest' });
if (!r) { console.log('no route'); process.exit(1); }
const g = map.graph;
const pts = r.points;
const cum = [0];
for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
const norm = d => ((d + 540) % 360) - 180;
function bearing(a, b) { return Math.atan2(b.x - a.x, -(b.z - a.z)) * 180 / Math.PI; }
function headingAt(i, dist, dir) {
  // point at least `dist` metres away along the polyline from i in direction dir (-1 back, +1 fwd)
  let j = i;
  if (dir < 0) { while (j > 0 && cum[i] - cum[j] < dist) j--; if (j === i && i > 0) j = i - 1; }
  else { while (j < pts.length - 1 && cum[j] - cum[i] < dist) j++; if (j === i && i < pts.length - 1) j = i + 1; }
  return j;
}
const start = Number(process.argv[4] || 0), end = Number(process.argv[5] || pts.length - 1);
console.log('points', pts.length, 'game', Math.round(r.gameDistanceMeters), 'world', r.distanceMeters.toFixed(0));
for (let i = start; i <= end && i < pts.length; i++) {
  const p = pts[i];
  const a = headingAt(i, 12, -1), b = headingAt(i, 12, 1);
  const delta = (a === i || b === i) ? null : norm(bearing(p, pts[b]) - bearing(pts[a], p));
  const d12 = delta == null ? null : (delta >= 0 ? '+' : '') + delta.toFixed(1);
  console.log(
    String(i).padStart(4),
    ('w=' + cum[i].toFixed(1)).padStart(10),
    ('node=' + (p.node == null ? '-' : p.node + '/deg' + g.degree[p.node])).padEnd(20),
    ('edge=' + (p.edge == null ? '-' : p.edge)).padEnd(10),
    (p.ferry ? 'F' : ' '),
    ('d12=' + d12).padEnd(10),
    'x=' + p.x.toFixed(1), 'z=' + p.z.toFixed(1),
  );
}
