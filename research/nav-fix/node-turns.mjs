// Diagnostic: inspect graph junctions along a route and how the route leaves them.
// Usage: node research/nav-fix/node-turns.mjs fromX,fromZ toX,toZ [startIndex] [endIndex]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const map = new RoadDeckMap({ dataDir: path.join(root, 'data', 'maps') });
const g = map.graph;
const [fx, fz] = process.argv[2].split(',').map(Number);
const [tx, tz] = process.argv[3].split(',').map(Number);
const r = map.route(fx, fz, tx, tz, { profile: 'fastest' });
if (!r) { console.log('no route'); process.exit(1); }
const pts = r.points, n = pts.length;
const norm = d => ((d + 540) % 360) - 180;
const ber = (a, b) => Math.atan2(b.x - a.x, -(b.z - a.z)) * 180 / Math.PI;
const cum = new Float64Array(n);
for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
const at = (s) => {
  if (s <= 0) return pts[0];
  if (s >= cum[n - 1]) return pts[n - 1];
  let lo = 0, hi = n - 1;
  while (lo + 1 < hi) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const f = (s - cum[lo]) / Math.max(1e-9, cum[lo + 1] - cum[lo]);
  return { x: pts[lo].x + (pts[lo + 1].x - pts[lo].x) * f, z: pts[lo].z + (pts[lo + 1].z - pts[lo].z) * f };
};
const headingAhead = (i, d) => { const p = at(Math.min(cum[n - 1], cum[i] + d)); return ber(pts[i], p); };
const headingBack = (i, d) => { const p = at(Math.max(0, cum[i] - d)); return ber(p, pts[i]); };
function arcHeading(node, k, dist = 12) {
  const e = g.adjEdge[k], rev = g.adjRev[k] === 1;
  const m0 = g.midOff[e], m1 = g.midOff[e + 1];
  const arr = [{ x: g.nodes[2 * node], z: g.nodes[2 * node + 1] }];
  if (!rev) for (let m = m0; m < m1; m++) arr.push({ x: g.midXY[2 * m], z: g.midXY[2 * m + 1] });
  else for (let m = m1 - 1; m >= m0; m--) arr.push({ x: g.midXY[2 * m], z: g.midXY[2 * m + 1] });
  const nb = g.adjTo[k];
  arr.push({ x: g.nodes[2 * nb], z: g.nodes[2 * nb + 1] });
  // point at `dist` metres along this arc
  let acc = 0;
  for (let j = 1; j < arr.length; j++) {
    const len = Math.hypot(arr[j].x - arr[j - 1].x, arr[j].z - arr[j - 1].z);
    if (acc + len >= dist && len > 0) {
      const f = (dist - acc) / len;
      return ber(arr[0], { x: arr[j - 1].x + (arr[j].x - arr[j - 1].x) * f, z: arr[j - 1].z + (arr[j].z - arr[j - 1].z) * f });
    }
    acc += len;
  }
  return ber(arr[0], arr[arr.length - 1]);
}
function curlFrom(i, maxDist = 200) {
  // cumulative absolute heading change along the route for maxDist metres after vertex i
  let prev = headingAhead(i, 10);
  let abs = 0, s = 10;
  while (s <= maxDist && cum[i] + s < cum[n - 1]) {
    const h = headingAhead(i, s + 10);
    abs += Math.abs(norm(h - prev)); prev = h; s += 10;
  }
  return abs;
}
const start = Number(process.argv[4] || 0), end = Number(process.argv[5] || n - 1);
console.log('points', n, 'game', Math.round(r.gameDistanceMeters), 'world', r.distanceMeters.toFixed(0));
for (let i = start; i <= end && i < n; i++) {
  const p = pts[i];
  if (p.node == null) continue;
  const deg = g.degree[p.node];
  if (deg < 3) continue;
  const inEdge = p.edge;
  // next point's edge is the outgoing edge id (node points carry the edge used to reach them)
  let j = i + 1; while (j < n && pts[j].node == null && pts[j].edge === inEdge) j++;
  const outEdge = j < n ? pts[j].edge : null;
  let prevNodeIdx = i - 1; while (prevNodeIdx >= 0 && pts[prevNodeIdx].node == null) prevNodeIdx--;
  let nextNodeIdx = i + 1; while (nextNodeIdx < n && pts[nextNodeIdx].node == null) nextNodeIdx++;
  const prevNode = prevNodeIdx >= 0 ? pts[prevNodeIdx].node : -1;
  const nextNode = nextNodeIdx < n ? pts[nextNodeIdx].node : -1;
  const hin = headingBack(i, 10), hout = headingAhead(i, 10);
  const delta = norm(hout - hin);
  const alts = [];
  for (let k = g.csr[p.node]; k < g.csr[p.node + 1]; k++) {
    const e = g.adjEdge[k], nb = g.adjTo[k];
    const isBack = e === inEdge && nb === prevNode;
    const isChosen = e === outEdge && nb === nextNode;
    if (isBack || isChosen) continue;
    const ah = arcHeading(p.node, k, 12);
    alts.push({ e, nb, deg: Math.abs(norm(ah - hin)), raw: Math.round(norm(ah - hin)), dir: norm(ah - hin) > 0 ? 'R' : 'L' });
  }
  alts.sort((a, b) => a.deg - b.deg);
  console.log(
    String(i).padStart(4), ('w=' + cum[i].toFixed(0)).padStart(8), ('node=' + p.node + '/deg' + deg).padEnd(20),
    ('in=' + inEdge).padEnd(11), ('out=' + outEdge).padEnd(11),
    ('delta=' + (delta >= 0 ? '+' : '') + delta.toFixed(1)).padEnd(13),
    'curl200=' + curlFrom(i, 200).toFixed(0).padStart(4),
    'alts=' + alts.map(a => `${a.e}:${a.raw}(${a.dir})`).join(' '),
  );
}
