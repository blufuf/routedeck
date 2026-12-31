// Diagnostic around the Firenze junction node 163324 (route idx39) on the 685.3,39517 route.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const map = new RoadDeckMap({ dataDir: path.join(root, 'data', 'maps') });
const g = map.graph;
const target = Number(process.argv[2] || 163324);
const tx = g.nodes[2 * target], tz = g.nodes[2 * target + 1];
console.log('target', target, 'deg', g.degree[target], 'pos', tx.toFixed(1), tz.toFixed(1));
console.log('--- arcs');
for (let k = g.csr[target]; k < g.csr[target + 1]; k++) {
  const e = g.adjEdge[k], nb = g.adjTo[k], rev = g.adjRev[k];
  const m0 = g.midOff[e], m1 = g.midOff[e + 1];
  console.log(`  arc${k} e=${e} -> ${nb} deg=${g.degree[nb]} rev=${rev} len=${g.edgeM[e].toFixed(1)} mids=${m1 - m0}`);
  for (let m = m0; m < m1; m++) console.log(`     mid ${m}: ${g.midXY[2 * m].toFixed(1)},${g.midXY[2 * m + 1].toFixed(1)} dist=${Math.hypot(g.midXY[2 * m] - tx, g.midXY[2 * m + 1] - tz).toFixed(0)}`);
  const nx = g.nodes[2 * nb], nz = g.nodes[2 * nb + 1];
  console.log(`     node ${nb}: ${nx.toFixed(1)},${nz.toFixed(1)} dist=${Math.hypot(nx - tx, nz - tz).toFixed(0)}`);
}
console.log('--- nodes within 150m');
const near = [];
for (let v = 0; v < g.n; v++) {
  const d = Math.hypot(g.nodes[2 * v] - tx, g.nodes[2 * v + 1] - tz);
  if (d < 150) near.push([d, v, g.degree[v]]);
}
near.sort((a, b) => a[0] - b[0]);
for (const [d, v, deg] of near.slice(0, 80)) console.log(`  v=${v} deg=${deg} d=${d.toFixed(0)} pos=${g.nodes[2 * v].toFixed(0)},${g.nodes[2 * v + 1].toFixed(0)}`);
