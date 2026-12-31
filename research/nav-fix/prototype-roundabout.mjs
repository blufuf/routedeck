// Prototype: find a directed cycle from a route entry node allowing degree-2 nodes in the ring.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const map = new RoadDeckMap({ dataDir: path.join(root, 'data', 'maps') });
const g = map.graph;
const [fx, fz] = (process.argv[2] || '685.3,39517').split(',').map(Number);
const [tx, tz] = (process.argv[3] || '899,41060').split(',').map(Number);
const r = map.route(fx, fz, tx, tz, { profile: 'fastest' });
const pts = r.points;
const idx = Number(process.argv[4] || 39);
const p = pts[idx];
console.log('route node idx', idx, 'node', p.node, 'deg', g.degree[p.node], 'in', p.edge, 'out', pts[idx + 1].edge);
let prevIdx = idx - 1; while (prevIdx >= 0 && pts[prevIdx].node == null) prevIdx--;
let nextIdx = idx + 1; while (nextIdx < pts.length && pts[nextIdx].node == null) nextIdx++;
const prevNode = pts[prevIdx].node, nextNode = pts[nextIdx].node, inEdge = p.edge, outEdge = pts[idx + 1].edge;
console.log('prevNode', prevNode, 'nextNode', nextNode, 'inEdge', inEdge, 'outEdge', outEdge);
let chosen = -1;
for (let k = g.csr[p.node]; k < g.csr[p.node + 1]; k++) if (g.adjEdge[k] === outEdge && g.adjTo[k] === nextNode) chosen = k;
console.log('chosen arc', chosen, 'edge', g.adjEdge[chosen], '->', g.adjTo[chosen]);
function ringGeo(nodes, edges) {
  const xs = [], zs = [];
  for (const v of nodes) { xs.push(g.nodes[2 * v]); zs.push(g.nodes[2 * v + 1]); }
  for (const e of edges) for (let m = g.midOff[e]; m < g.midOff[e + 1]; m++) { xs.push(g.midXY[2 * m]); zs.push(g.midXY[2 * m + 1]); }
  let cx = 0, cz = 0; for (let i = 0; i < xs.length; i++) { cx += xs[i]; cz += zs[i]; } cx /= xs.length; cz /= zs.length;
  let radius = 0; for (let i = 0; i < xs.length; i++) radius += Math.hypot(xs[i] - cx, zs[i] - cz); radius /= xs.length;
  let dev = 0; for (let i = 0; i < xs.length; i++) dev = Math.max(dev, Math.abs(Math.hypot(xs[i] - cx, zs[i] - cz) - radius));
  return { cx, cz, radius, maxDev: dev, devRel: dev / radius, samples: xs.length };
}
const start = p.node, firstNext = g.adjTo[chosen], firstEdge = g.adjEdge[chosen];
const nodes = [start, firstNext], edges = [firstEdge], visited = new Set(nodes);
let found = 0, states = 0;
const MAXN = Number(process.argv[5] || 40), MAXP = Number(process.argv[6] || 600);
function dfs(cur, len) {
  if (states++ > 200000 || found > 20) return;
  for (let k = g.csr[cur]; k < g.csr[cur + 1]; k++) {
    const e = g.adjEdge[k], nb = g.adjTo[k];
    if (nb === start) {
      if (nodes.length >= 3) {
        const geo = ringGeo(nodes, [...edges, e]);
        if (geo.radius >= 4 && geo.radius <= 150 && geo.devRel <= 0.45) {
          found++;
          console.log(`CYCLE #${found}: n=${nodes.length} perim=${(len + g.edgeM[e]).toFixed(1)} R=${geo.radius.toFixed(1)} dev=${(geo.devRel * 100).toFixed(1)}% center=${geo.cx.toFixed(0)},${geo.cz.toFixed(0)}`);
          console.log('  nodes: ' + nodes.map(v => `${v}(d${g.degree[v]})`).join(' '));
          console.log('  edges: ' + [...edges, e].join(' '));
        }
      }
      continue;
    }
    if (visited.has(nb)) continue;
    if (nodes.length >= MAXN) continue;
    if (len + g.edgeM[e] > MAXP) continue;
    if (g.degree[nb] < 2) continue;
    visited.add(nb); nodes.push(nb); edges.push(e);
    dfs(nb, len + g.edgeM[e]);
    edges.pop(); nodes.pop(); visited.delete(nb);
    if (found > 20 || states > 200000) return;
  }
}
dfs(firstNext, g.edgeM[firstEdge]);
console.log('states', states, 'found', found);
