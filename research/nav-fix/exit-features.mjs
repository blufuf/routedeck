// Diagnostic: for every route maneuver print incoming/outgoing edge speeds and the alternative
// branches with their deviation from the approach heading and speed.
// Usage: node research/nav-fix/exit-features.mjs fromX,fromZ toX,toZ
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
const pts = r.points, n = pts.length;
const norm = d => ((d + 540) % 360) - 180;
const ber = (a, b) => Math.atan2(b.x - a.x, -(b.z - a.z)) * 180 / Math.PI;
const cum = new Float64Array(n);
for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
const pointAt = (s) => {
  if (s <= 0) return pts[0]; if (s >= cum[n - 1]) return pts[n - 1];
  let lo = 0, hi = n - 1; while (lo + 1 < hi) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const f = (s - cum[lo]) / Math.max(1e-9, cum[lo + 1] - cum[lo]);
  return { x: pts[lo].x + (pts[lo + 1].x - pts[lo].x) * f, z: pts[lo].z + (pts[lo + 1].z - pts[lo].z) * f };
};
function arcHeading(node, k, dist = 10) {
  const e = g.adjEdge[k], rev = g.adjRev[k] === 1, m0 = g.midOff[e], m1 = g.midOff[e + 1];
  const xs = [], zs = [];
  if (!rev) for (let m = m0; m < m1; m++) { xs.push(g.midXY[2 * m]); zs.push(g.midXY[2 * m + 1]); }
  else for (let m = m1 - 1; m >= m0; m--) { xs.push(g.midXY[2 * m]); zs.push(g.midXY[2 * m + 1]); }
  const nb = g.adjTo[k]; xs.push(g.nodes[2 * nb]); zs.push(g.nodes[2 * nb + 1]);
  let acc = 0, px = g.nodes[2 * node], pz = g.nodes[2 * node + 1];
  for (let j = 0; j < xs.length; j++) {
    const len = Math.hypot(xs[j] - px, zs[j] - pz);
    if (acc + len >= dist && len > 0) { const f = (dist - acc) / len; return ber({ x: g.nodes[2 * node], z: g.nodes[2 * node + 1] }, { x: px + (xs[j] - px) * f, z: pz + (zs[j] - pz) * f }); }
    acc += len; px = xs[j]; pz = zs[j];
  }
  return ber({ x: g.nodes[2 * node], z: g.nodes[2 * node + 1] }, { x: xs[xs.length - 1], z: zs[xs.length - 1] });
}
const speed = (e) => { const sec = g.edgeS[e] + (g.edgeT ? g.edgeT[e] / 10 : 0); return sec > 0 ? (g.edgeM[e] / sec) * 3.6 : NaN; };
function nextNode(i) { for (let j = i + 1; j < n; j++) if (pts[j].node != null) return j; return -1; }
function prevNode(i) { for (let j = i - 1; j >= 0; j--) if (pts[j].node != null) return j; return -1; }
console.log('points', n, 'game', Math.round(r.gameDistanceMeters));
for (const s of r.steps) {
  if (s.type === 'depart' || s.type === 'arrive') continue;
  const i = s.index, p = pts[i];
  if (p.node == null) continue;
  const ni = nextNode(i), pi = prevNode(i);
  const next = pts[ni].node, prev = pi >= 0 ? pts[pi].node : -1;
  const inEdge = p.edge, outEdge = pts[i + 1].edge;
  const pb = pointAt(Math.max(0, cum[i] - Math.min(10, cum[i])));
  const hin = ber(pb, p);
  let chosen = -1;
  for (let k = g.csr[p.node]; k < g.csr[p.node + 1]; k++) if (g.adjEdge[k] === outEdge && g.adjTo[k] === next) chosen = k;
  const alts = [];
  for (let k = g.csr[p.node]; k < g.csr[p.node + 1]; k++) {
    const e = g.adjEdge[k], nb = g.adjTo[k];
    if (k === chosen) continue;
    if (e === inEdge && nb === prev) continue;
    const h = arcHeading(p.node, k);
    alts.push(`e${e}:v${speed(e).toFixed(0)} dev${norm(h - hin).toFixed(0)} len${g.edgeM[e].toFixed(0)} f${g.edgeF[e]} p${g.prefabs ? g.prefabs[e] : '-'}`);
  }
  const hout = chosen >= 0 ? arcHeading(p.node, chosen) : NaN;
  console.log(`${String(i).padStart(4)} ${s.type}/${s.direction || '-'} ang=${s.angleDeg} | in v${speed(inEdge).toFixed(0)} f${g.edgeF[inEdge]} p${g.prefabs ? g.prefabs[inEdge] : '-'} | out v${speed(outEdge).toFixed(0)} f${g.edgeF[outEdge]} p${g.prefabs ? g.prefabs[outEdge] : '-'} | alts ${alts.join(' ; ') || '-'}`);
}
