// Diagnostics: load the real route graph and inspect route steps / geometry turns.
// Usage: node research/nav-fix/inspect-route.mjs [from] [to]
//   from/to may be city names, or "lng,lat" pairs (then a nearby place is resolved via nearestCity).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const dataDir = path.join(root, 'data', 'maps');
const map = new RoadDeckMap({ dataDir });

function placeArg(arg) {
  const p = map.city(arg);
  if (p) return p;
  const s = map.search(arg, { limit: 1 })[0];
  if (s) return s;
  throw new Error('unknown place: ' + arg);
}

const fromArg = process.argv[2] || 'Гданьск';
const toArg = process.argv[3] || 'Берлин';
let from, to;
if (/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(fromArg)) {
  const [x, z] = fromArg.split(',').map(Number); from = { x, z, name: fromArg };
} else from = placeArg(fromArg);
if (/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(toArg)) {
  const [x, z] = toArg.split(',').map(Number); to = { x, z, name: toArg };
} else to = placeArg(toArg);
console.log('from', from.name, from.x, from.z, 'to', to.name, to.x, to.z);

const r = map.route(from.x, from.z, to.x, to.z, { profile: 'fastest' });
if (!r) { console.log('no route'); process.exit(1); }
console.log('points', r.points.length, 'edges', r.edges.length, 'distanceMeters', r.distanceMeters, 'geometryMeters', r.geometryMeters, 'gameDistanceMeters', r.gameDistanceMeters, 'gameKm', r.gameKm, 'timeSeconds', r.timeSeconds);
console.log('steps', r.steps.length);
for (const s of r.steps) console.log(JSON.stringify({ i: s.index, type: s.type, dir: s.direction, ang: s.angleDeg, node: s.node, cumW: Math.round(s.cumDistanceMeters), legW: Math.round(s.distanceMeters) }));
