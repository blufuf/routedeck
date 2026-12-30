// Exploratory check: load graph, print stats, route a few city pairs.
import { RoadDeckMap } from '../src/roaddeck-map.mjs';

const t0 = performance.now();
const map = new RoadDeckMap();
const t1 = performance.now();
const g = map.graph;
console.log(`loaded in ${(t1 - t0).toFixed(0)} ms; nodes=${g.n} edges=${g.ne} mid=${g.nMid} comps=${g.componentSize.length} giant=${g.componentSize[g.giantComponent]} dirArcs=${g.nDir}`);
console.log('edgeStats', g.edgeStats, 'times?', !!g.edgeT, 'lanes?', !!g.lanes, 'prefabs?', !!g.prefabs, 'edgeG?', !!g.edgeG, 'version', g.version, 'source', g.source, 'bytesRead', g.bytesRead);
// time model diagnostics
let sumS = 0, sumM = 0, n = 0, neg = 0, withT = 0;
for (let e = 0; e < g.ne; e++) { sumS += g.edgeS[e]; sumM += g.edgeM[e]; n++; if (g.edgeT && g.edgeT[e] < 0) neg++; if (g.edgeT && g.edgeT[e] !== 0) withT++; }
console.log(`avg edgeM=${(sumM / n).toFixed(1)} avg edgeS=${(sumS / n).toFixed(1)} => graph speed ${(sumM / sumS * 3.6).toFixed(1)} km/h(world) | edgeT nonzero=${withT} negative=${neg}`);
let tsum = 0; const speeds = [];
for (let e = 0; e < g.ne; e++) { const s = g.edgeS[e] + (g.edgeT ? g.edgeT[e] / 10 : 0); if (s > 0 && g.edgeM[e] > 50) speeds.push(g.edgeM[e] / s * 3.6); }
speeds.sort((a, b) => a - b);
console.log('per-edge world speed km/h (m>50): p10', speeds[Math.floor(speeds.length * 0.1)].toFixed(1), 'median', speeds[Math.floor(speeds.length / 2)].toFixed(1), 'p90', speeds[Math.floor(speeds.length * 0.9)].toFixed(1));
console.log('search Berlin:', map.search('Berlin', { limit: 5 }).map(r => `${r.kind}:${r.name} [${r.city}] @${r.x.toFixed(0)},${r.z.toFixed(0)}`));
console.log('search Москва:', map.search('Москва', { limit: 5 }).map(r => `${r.kind}:${r.name} [${r.city}] @${r.x.toFixed(0)},${r.z.toFixed(0)}`));
console.log('search IKEA:', map.search('IKEA', { limit: 4 }).map(r => `${r.kind}:${r.name} [${r.city}] @${r.x.toFixed(0)},${r.z.toFixed(0)}`));

const pairs = [['Berlin', 'Paris'], ['Moscow', 'Saint Petersburg'], ['London', 'Aberdeen'], ['Madrid', 'Istanbul'], ['Helsinki', 'Riga']];
for (const [a, b] of pairs) {
  const ca = map.city(a), cb = map.city(b);
  if (!ca || !cb) { console.log('MISSING', a, b, !!ca, !!cb); continue; }
  const t = performance.now();
  const r = map.routeBetween(ca, cb);
  const ms = performance.now() - t;
  if (!r) { console.log(`ROUTE ${a}->${b}: null`); continue; }
  console.log(`\nROUTE ${a} -> ${b}: ${r.points.length} pts, ${r.edges.length} edges, ${r.nodesUsed} nodes, ${ms.toFixed(0)} ms`);
  console.log(`  world km=${(r.distanceMeters / 1000).toFixed(1)} geom km=${(r.geometryMeters / 1000).toFixed(1)} game km=${r.gameKm} (ferry ${(r.ferryGameMeters / 1000).toFixed(1)} game km) time=${(r.timeSeconds / 3600).toFixed(2)} h`);
  console.log(`  snapStart=${r.snappedStart.distanceMeters.toFixed(0)}m snapEnd=${r.snappedEnd.distanceMeters.toFixed(0)}m snapsame=${r.snappedToStartComponent} steps=${r.steps.length}`);
  console.log('  first pts', r.polyline.slice(0, 3).map(p => p.map(v => v.toFixed(4)).join(',')).join(' | '));
  console.log('  first steps', r.steps.slice(0, 4).map(s => `${s.type}${s.direction ? '/' + s.direction : ''}@${s.cumDistanceMeters.toFixed(0)}m(${s.angleDeg}deg)`).join(' '));
}
