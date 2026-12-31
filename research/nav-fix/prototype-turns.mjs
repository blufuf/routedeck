// Prototype of geometry-based maneuver detection (no changes to runtime yet).
// Usage: node research/nav-fix/prototype-turns.mjs fromX,fromZ toX,toZ [LOOK] [T_CONT] [GAP] [MIN_TOTAL]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const map = new RoadDeckMap({ dataDir: path.join(root, 'data', 'maps') });
const [fx, fz] = process.argv[2].split(',').map(Number);
const [tx, tz] = process.argv[3].split(',').map(Number);
const LOOK = Number(process.argv[4] || 10);
const T_CONT = Number(process.argv[5] || 5);
const GAP = Number(process.argv[6] || 20);
const MIN_TOTAL = Number(process.argv[7] || 22);
const r = map.route(fx, fz, tx, tz, { profile: 'fastest' });
if (!r) { console.log('no route'); process.exit(1); }
const pts = r.points;
const n = pts.length;
const norm = d => ((d + 540) % 360) - 180;
const bearing = (a, b) => Math.atan2(b.x - a.x, -(b.z - a.z)) * 180 / Math.PI;
const cum = new Float64Array(n);
for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
const at = (s) => {
  if (s <= 0) return pts[0];
  if (s >= cum[n - 1]) return pts[n - 1];
  let lo = 0, hi = n - 1;
  while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
  const p = pts[lo], q = pts[lo + 1], len = cum[lo + 1] - cum[lo];
  const f = len > 0 ? (s - cum[lo]) / len : 0;
  return { x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f, ferry: p.ferry || q.ferry };
};
const delta = new Float64Array(n).fill(NaN);
for (let i = 1; i < n - 1; i++) {
  const w = cum[n - 1];
  if (cum[i] < LOOK || w - cum[i] < LOOK) continue;
  const pb = at(cum[i] - LOOK), pa = at(cum[i] + LOOK);
  if (pts[i].ferry || pb.ferry || pa.ferry) continue;
  delta[i] = norm(bearing(pts[i], pa) - bearing(pb, pts[i]));
}

// Clusters of consecutive vertices with |delta| >= T_CONT, merged across gaps <= GAP of same sign.
const clusters = [];
let cur = null;
for (let i = 1; i < n - 1; i++) {
  const d = delta[i];
  if (Number.isNaN(d) || Math.abs(d) < T_CONT) continue;
  const sign = d > 0 ? 1 : -1;
  if (cur && cur.sign === sign && (i === cur.end + 1 || cum[i] - cum[cur.end] <= GAP)) { cur.end = i; cur.sum += d; cur.nodes.push(i); }
  else { if (cur) clusters.push(cur); cur = { start: i, end: i, sign, sum: d, nodes: [i] }; }
}
if (cur) clusters.push(cur);
const turns = [];
for (const c of clusters) {
  const first = c.start, last = c.end;
  // Unwrap the heading change along the cluster so long loops keep their real direction
  // (a 187° left loop must not be reported as a 173° right turn).
  let prevH = bearing(at(cum[first] - LOOK), pts[first]);
  let total = 0;
  for (let i = first; i <= last; i++) {
    const h = bearing(pts[i], at(cum[i] + LOOK));
    total += norm(h - prevH);
    prevH = h;
  }
  total += norm(bearing(pts[last], at(cum[last] + LOOK)) - prevH);
  if (process.env.SHOW_DROPPED) console.log('  cluster', first + '-' + last, 'total', total.toFixed(1), 'sum', c.sum.toFixed(0), Math.abs(total) < MIN_TOTAL ? 'DROP' : 'keep');
  if (Math.abs(total) < MIN_TOTAL) continue;
  let apex = first, best = -1;
  for (const i of c.nodes) if (Math.abs(delta[i]) > best) { best = Math.abs(delta[i]); apex = i; }
  turns.push({ index: apex, angleDeg: Math.round(total * 10) / 10, cum: cum[apex], start: first, end: last, n: c.nodes.length });
}
// Merge/cancel maneuvers whose apexes are close along the route.
const CLOSE = Number(process.argv[8] || 70);
const SMALL = 45;
for (let changed = true; changed;) {
  changed = false;
  for (let i = 0; i + 1 < turns.length; i++) {
    const a = turns[i], b = turns[i + 1];
    if (Math.abs(b.cum - a.cum) > CLOSE) continue;
    const same = Math.sign(a.angleDeg) === Math.sign(b.angleDeg);
    if (same) {
      const strongest = Math.abs(b.angleDeg) > Math.abs(a.angleDeg) ? b : a;
      a.angleDeg = Math.round((a.angleDeg + b.angleDeg) * 10) / 10;
      a.index = strongest.index; a.cum = strongest.cum;
      turns.splice(i + 1, 1); changed = true; break;
    }
    if (Math.abs(a.angleDeg) < SMALL && Math.abs(b.angleDeg) < SMALL) {
      const net = Math.round((a.angleDeg + b.angleDeg) * 10) / 10;
      if (Math.abs(net) < MIN_TOTAL) { turns.splice(i, 2); changed = true; break; }
      const keep = Math.abs(a.angleDeg) >= Math.abs(b.angleDeg) ? a : b;
      keep.angleDeg = net;
      if (keep === a) turns.splice(i + 1, 1); else turns.splice(i, 1);
      changed = true; break;
    }
  }
}
for (const t of turns) {
  const abs = Math.abs(t.angleDeg);
  t.type = abs >= 160 ? 'uturn' : abs >= 110 ? 'sharp' : abs >= 45 ? 'turn' : 'slight';
  t.direction = t.angleDeg > 0 ? 'right' : 'left';
}
turns.forEach((t, k) => { t.start = 0; t.end = 0; t.n = k; t.sum = 0; });
console.log(`points=${n} world=${r.distanceMeters.toFixed(0)} game=${Math.round(r.gameDistanceMeters)} turns=${turns.length} (LOOK=${LOOK} T_CONT=${T_CONT} GAP=${GAP} MIN=${MIN_TOTAL})`);
for (const t of turns) console.log(t.index, `[${t.start}-${t.end}]`, t.type, t.direction, t.angleDeg + '°', 'sum=' + t.sum, 'n=' + t.n, 'w=' + t.cum);
