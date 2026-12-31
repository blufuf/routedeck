// Search the route graph for roundabout cycles: 3..8 junctions (degree>=3) connected by short edges,
// with all nodes AND edge midpoints lying on one circle (convex ring). Diagnostic only.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const map = new RoadDeckMap({ dataDir: path.join(root, 'data', 'maps') });
const g = map.graph;
const n = g.n;
const J = [];
for (let v = 0; v < n; v++) if (g.degree[v] >= 3 && g.componentId[v] === g.giantComponent) J.push(v);
console.log('junction nodes', J.length);
// adjacency between junctions with short edges
const adj = new Map();
function add(a, b, e) { let l = adj.get(a); if (!l) adj.set(a, l = []); l.push({ b, e }); }
for (let e = 0; e < g.ne; e++) {
  const a = g.edgeA[e], b = g.edgeB[e];
  if (g.degree[a] >= 3 && g.degree[b] >= 3 && g.edgeM[e] <= 90) { add(a, b, e); add(b, a, e); }
}
console.log('short-J edges', [...adj.values()].reduce((s, l) => s + l.length, 0) / 2);
function ringOf(cycle) {
  // cycle: array of {node, edgeIn} (edgeIn = edge from previous node), last edge returns to first
  const pts = [];
  for (const c of cycle) pts.push([g.nodes[2 * c.node], g.nodes[2 * c.node + 1]]);
  for (const c of cycle) {
    const e = c.edgeIn; const m0 = g.midOff[e], m1 = g.midOff[e + 1];
    for (let m = m0; m < m1; m++) pts.push([g.midXY[2 * m], g.midXY[2 * m + 1]]);
  }
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const rs = pts.map(p => Math.hypot(p[0] - cx, p[1] - cz));
  const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
  const maxDev = Math.max(...rs.map(r => Math.abs(r - mean)));
  if (mean < 12 || mean > 80 || maxDev > mean * 0.28) return null;
  return { cx, cz, r: mean, dev: maxDev / mean };
}
let tested = 0, found = 0;
const seen = new Set();
const t0 = Date.now();
for (const start of J) {
  if (found >= 25 || Date.now() - t0 > 60000) break;
  const startAdj = adj.get(start);
  if (!startAdj || startAdj.length < 2) continue;
  // path-based DFS storing edges: pathNodes[0]=start, pathEdges[i] connects pathNodes[i] -> pathNodes[i+1]
  const visited = new Set([start]);
  let states = 0;
  const pathNodes = [start], pathEdges = [];
  function dfs2(cur, total) {
    if (states++ > 6000 || found >= 25 || Date.now() - t0 > 60000) return;
    for (const { b, e } of adj.get(cur) || []) {
      if (b === start) {
        if (pathNodes.length >= 3 && total + g.edgeM[e] <= 320) {
          // edgeIn for node k is the edge used to reach it (from previous node); for start it is the closing edge
          const better = pathNodes.map((node, k) => ({ node, edgeIn: k === 0 ? e : pathEdges[k - 1] }));
          const ring = ringOf(better);
          if (ring) {
            const key = [...better.map(c => c.node)].sort((a, b) => a - b).join(',');
            if (!seen.has(key)) {
              seen.add(key); found++;
              const names = better.map(c => `${c.node}(d${g.degree[c.node]})`).join('-');
              console.log(`RING #${found} nodes=${names} centroid=${ring.cx.toFixed(0)},${ring.cz.toFixed(0)} R=${ring.r.toFixed(0)} dev=${(ring.dev * 100).toFixed(0)}% perim=${total + g.edgeM[e]}`);
            }
          }
        }
        continue;
      }
      if (b < start || visited.has(b) || pathNodes.length >= 9) continue;
      if (total + g.edgeM[e] > 320) continue;
      visited.add(b); pathNodes.push(b); pathEdges.push(e);
      dfs2(b, total + g.edgeM[e]);
      pathEdges.pop(); pathNodes.pop(); visited.delete(b);
    }
  }
  const t1 = Date.now();
  dfs2(start, 0);
  tested++;
}
console.log('tested starts', tested, 'found', found, 'ms', Date.now() - t0);
