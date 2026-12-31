// Search city-pair routes for roundabout-like runs: consecutive graph junctions (degree >= 3)
// closer than ~120 m along the route. Diagnostic only.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const map = new RoadDeckMap({ dataDir: path.join(root, 'data', 'maps') });
const g = map.graph;
const norm = d => ((d + 540) % 360) - 180;
const ber = (a, b) => Math.atan2(b.x - a.x, -(b.z - a.z)) * 180 / Math.PI;
const cities = map.cities.filter(c => c.countryCode === 'germany' || c.countryCode === 'italy' || c.countryCode === 'poland' || c.countryCode === 'czech' || c.countryCode === 'austria');
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
let checked = 0;
const pairs = 120;
for (let t = 0; t < pairs; t++) {
  const a = cities[Math.floor(rnd() * cities.length)], b = cities[Math.floor(rnd() * cities.length)];
  if (a === b) continue;
  const straight = Math.hypot(a.x - b.x, a.z - b.z);
  if (straight < 5000 || straight > 90000) continue;
  const r = map.route(a.x, a.z, b.x, b.z, { profile: 'fastest' });
  if (!r) continue;
  checked++;
  const pts = r.points, n = pts.length;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  const jn = [];
  for (let i = 1; i < n - 1; i++) if (pts[i].node != null && g.degree[pts[i].node] >= 3) jn.push(i);
  // runs where consecutive junctions are < 120 m apart
  let run = [];
  const flush = () => {
    if (run.length >= 3) {
      const first = run[0], last = run[run.length - 1];
      const a0 = { x: pts[first - 1].x, z: pts[first - 1].z }, a1 = pts[first], b0 = pts[last], b1 = { x: pts[last + 1].x, z: pts[last + 1].z };
      const hIn = ber(a0, a1), hOut = ber(b0, b1);
      const net = norm(hOut - hIn);
      const w = cum[last] - cum[first];
      console.log(`ROUTE ${a.name} -> ${b.name} | run ${run.length} junctions idx=${run.join(',')} fromW=${cum[first].toFixed(0)} span=${w.toFixed(0)}m netHeading=${net.toFixed(1)} | nodes=${run.map(i => pts[i].node + ':d' + g.degree[pts[i].node]).join(' ')}`);
    }
    run = [];
  };
  for (const i of jn) {
    if (run.length && cum[i] - cum[run[run.length - 1]] > 120) flush();
    // do not start a run inside another close group: just append
    run.push(i);
  }
  flush();
}
console.log('checked routes', checked);
