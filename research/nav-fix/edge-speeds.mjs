// Diagnostic: print graph speed of incoming/outgoing edges for each route maneuver.
// Usage: node research/nav-fix/edge-speeds.mjs fromX,fromZ toX,toZ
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
const speed = (e) => {
  const sec = g.edgeS[e] + (g.edgeT ? g.edgeT[e] / 10 : 0);
  return sec > 0 ? (g.edgeM[e] / sec) * 3.6 : NaN;
};
const desc = (e) => e == null ? '-' : `e${e} len=${g.edgeM[e].toFixed(0)} s=${g.edgeS[e]} t=${g.edgeT ? g.edgeT[e] : '-'} v=${speed(e).toFixed(0)}kph f=${g.edgeF[e]}`;
console.log('points', r.points.length, 'game', Math.round(r.gameDistanceMeters), 'world', r.distanceMeters.toFixed(0));
for (const s of r.steps) {
  if (s.type === 'depart' || s.type === 'arrive') continue;
  const i = s.index;
  const inEdge = r.points[i].edge;
  const outEdge = r.points[i + 1] ? r.points[i + 1].edge : null;
  console.log(`${String(i).padStart(4)} ${s.type}/${s.direction || '-'} ang=${s.angleDeg} node=${s.node} deg=${g.degree[s.node] || '-'} | in ${desc(inEdge)} | out ${desc(outEdge)}`);
}
