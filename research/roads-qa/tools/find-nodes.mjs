// Read-only QA: list real roundabouts / multi-arm junctions near major cities.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RouteGraph, decodePrefabsBin } from '../../map/src/route-graph.mjs';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const GRAPH_DIR = path.join(ROOT, 'data', 'maps-vanilla', 'local_ets2');
const graph = RouteGraph.load(GRAPH_DIR, 'route-graph-local_ets2');
const buf = fs.readFileSync(path.join(GRAPH_DIR, 'route-graph-local_ets2-prefabs.bin'));
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const prefabColor = decodePrefabsBin(ab, graph.n, graph.ne);
const dv = new DataView(ab);
const off = 16 + ((graph.ne + 3) & ~3);
const roundMark = new Uint8Array(ab, off + 8, graph.ne);

const ufParent = new Map();
const ufFind = (x) => { let r = x; while (ufParent.get(r) !== r) r = ufParent.get(r); while (ufParent.get(x) !== r) { const nx = ufParent.get(x); ufParent.set(x, r); x = nx; } return r; };
const ufUnion = (a, b) => { const ra = ufFind(a), rb = ufFind(b); if (ra !== rb) ufParent.set(rb, ra); };
for (let e = 0; e < graph.ne; e++) {
  const pc = prefabColor[e]; if (!pc) continue;
  const ka = `${pc}:${graph.edgeA[e]}`, kb = `${pc}:${graph.edgeB[e]}`;
  if (!ufParent.has(ka)) ufParent.set(ka, ka); if (!ufParent.has(kb)) ufParent.set(kb, kb); ufUnion(ka, kb);
}
const prefabNodes = new Map(), prefabRound = new Map(), edgeCount = new Map(), roundEdges = new Map(), metLen = new Map();
for (let e = 0; e < graph.ne; e++) {
  const pc = prefabColor[e]; if (!pc) continue;
  const root = ufFind(`${pc}:${graph.edgeA[e]}`);
  let ns = prefabNodes.get(root); if (!ns) { ns = new Set(); prefabNodes.set(root, ns); }
  ns.add(graph.edgeA[e]); ns.add(graph.edgeB[e]);
  edgeCount.set(root, (edgeCount.get(root) || 0) + 1);
  metLen.set(root, (metLen.get(root) || 0) + graph.edgeM[e]);
  if (roundMark[e]) { prefabRound.set(root, true); roundEdges.set(root, (roundEdges.get(root) || 0) + 1); }
}
const groupKey = (a, b) => (a < b ? a * 4000003 + b : b * 4000003 + a);
const groups = new Map();
for (let e = 0; e < graph.ne; e++) {
  if (graph.edgeF[e] & 1) continue;
  const a = graph.edgeA[e], b = graph.edgeB[e]; if (a === b || prefabColor[e]) continue;
  const key = groupKey(a, b), prev = groups.get(key);
  if (prev === undefined) { groups.set(key, e); continue; }
  const nm = (i) => graph.midOff[i + 1] - graph.midOff[i];
  if (nm(e) > nm(prev) || (nm(e) === nm(prev) && graph.edgeM[e] > graph.edgeM[prev])) groups.set(key, e);
}
const roadNodeSet = new Set();
for (const e of groups.values()) { roadNodeSet.add(graph.edgeA[e]); roadNodeSet.add(graph.edgeB[e]); }
const comps = [];
for (const [root, nodes] of prefabNodes) {
  let cx = 0, cz = 0, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const n of nodes) { const x = graph.nodes[2 * n], z = graph.nodes[2 * n + 1]; cx += x; cz += z; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  cx /= nodes.size; cz /= nodes.size;
  const [lng, lat] = ets2ToLngLat(cx, cz);
  const ports = []; for (const n of nodes) if (roadNodeSet.has(n)) ports.push(n);
  comps.push({ root, lng, lat, nodes: nodes.size, edges: edgeCount.get(root) || 0, round: prefabRound.get(root) === true, roundEdges: roundEdges.get(root) || 0, ports: ports.length, spanM: Math.max(maxX - minX, maxZ - minZ), lenM: metLen.get(root) || 0 });
}
const cities = [['Amsterdam', 4.521, 52.285], ['Brussel', 3.624, 50.808], ['Frankfurt', 8.4, 50.261], ['Berlin', 12.717, 52.68], ['Oslo', 10.567, 60.129], ['Hamburg', 9.082, 53.669], ['Antwerpen', 3.858, 51.299], ['Rotterdam', 4.412, 52.046], ['Tallinn', 24.27, 59.537], ['Vilnius', 25.196, 54.936], ['Stockholm', 17.648, 59.246]];
for (const [name, clng, clat] of cities) {
  const near = comps.map(c => ({ ...c, d: Math.hypot((c.lng - clng) * Math.cos(clat * Math.PI / 180), c.lat - clat) })).filter(c => c.d < 0.12);
  const rounds = near.filter(c => c.round).sort((a, b) => (b.roundEdges - a.roundEdges) || (a.d - b.d)).slice(0, 4);
  const junctions = near.filter(c => !c.round && c.ports >= 3).sort((a, b) => (b.ports - a.ports) || (a.d - b.d)).slice(0, 4);
  console.log(`\n== ${name} (${clng},${clat}) ==`);
  console.log('  roundabouts:', rounds.map(r => ({ at: [+r.lng.toFixed(4), +r.lat.toFixed(4)], roundEdges: r.roundEdges, edges: r.edges, nodes: r.nodes, ports: r.ports, lenM: Math.round(r.lenM), spanM: Math.round(r.spanM), dDeg: +r.d.toFixed(3) })));
  console.log('  non-round 3+port junctions:', junctions.map(j => ({ at: [+j.lng.toFixed(4), +j.lat.toFixed(4)], ports: j.ports, nodes: j.nodes, edges: j.edges, spanM: Math.round(j.spanM), dDeg: +j.d.toFixed(3) })));
}
