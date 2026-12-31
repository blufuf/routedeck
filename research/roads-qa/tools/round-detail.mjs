// Read-only QA: detail of prefab components near three city roundabouts.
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
for (let e = 0; e < graph.ne; e++) { const pc = prefabColor[e]; if (!pc) continue; const ka = `${pc}:${graph.edgeA[e]}`, kb = `${pc}:${graph.edgeB[e]}`; if (!ufParent.has(ka)) ufParent.set(ka, ka); if (!ufParent.has(kb)) ufParent.set(kb, kb); ufUnion(ka, kb); }
const comps = new Map();
for (let e = 0; e < graph.ne; e++) {
  const pc = prefabColor[e]; if (!pc) continue;
  const root = ufFind(`${pc}:${graph.edgeA[e]}`);
  let c = comps.get(root); if (!c) { c = { nodes: new Set(), edges: [], round: false }; comps.set(root, c); }
  c.nodes.add(graph.edgeA[e]); c.nodes.add(graph.edgeB[e]); c.edges.push(e); if (roundMark[e]) c.round = true;
}
// replicate the selected-edge ordering -> archive feature id (s)
const groupKey = (a, b) => (a < b ? a * 4000003 + b : b * 4000003 + a);
const groups = new Map();
for (let e = 0; e < graph.ne; e++) {
  if (graph.edgeF[e] & 1) continue;
  const a = graph.edgeA[e], b = graph.edgeB[e];
  if (a === b || prefabColor[e]) continue;
  if (prefabColor[e]) continue;
  const key = groupKey(a, b), prev = groups.get(key);
  if (prev === undefined) { groups.set(key, e); continue; }
  const nm = (i) => graph.midOff[i + 1] - graph.midOff[i];
  if (nm(e) > nm(prev) || (nm(e) === nm(prev) && graph.edgeM[e] > graph.edgeM[prev])) groups.set(key, e);
}
const sel = [...groups.values()];
for (let e = 0; e < graph.ne; e++) {
  const pc = prefabColor[e]; if (!pc || (graph.edgeF[e] & 1)) continue;
  if (graph.edgeA[e] === graph.edgeB[e]) continue;
  const root = ufFind(`${pc}:${graph.edgeA[e]}`);
  if (comps.get(root).round && graph.midOff[e + 1] - graph.midOff[e] > 0) sel.push(e);
}
sel.sort((a, b) => a - b);
const archiveId = new Map(); sel.forEach((e, s) => archiveId.set(e, s));
console.log(`replicated selected=${sel.length}`);
for (const [name, clng, clat] of [['Oslo', 10.6609, 60.0885], ['Stockholm', 17.6837, 59.1728], ['Amsterdam', 4.6435, 52.3657], ['Antwerpen', 3.8191, 51.2708]]) {
  // nearest round component centroid
  let best = null;
  for (const [root, c] of comps) {
    if (!c.round) continue;
    let cx = 0, cz = 0; for (const n of c.nodes) { cx += graph.nodes[2 * n]; cz += graph.nodes[2 * n + 1]; }
    cx /= c.nodes.size; cz /= c.nodes.size;
    const [lo, la] = ets2ToLngLat(cx, cz);
    const d = Math.hypot((lo - clng) * Math.cos(clat * Math.PI / 180), la - clat);
    if (!best || d < best.d) best = { root, c, d, lo, la, cx, cz };
  }
  const { c, d, lo, la } = best;
  const roundEdges = c.edges.filter(e => roundMark[e]);
  const midCount = (e) => graph.midOff[e + 1] - graph.midOff[e];
  const kept = c.edges.filter(e => midCount(e) > 0);
  const roundKept = roundEdges.filter(e => midCount(e) > 0);
  console.log(`\n${name}: nearest round component centroid=(${lo.toFixed(4)},${la.toFixed(4)}) d=${d.toFixed(3)} nodes=${c.nodes.size} edges=${c.edges.length} roundMarked=${roundEdges.length} edgesWithMidpoints=${kept.length} roundMarkedWithMidpoints=${roundKept.length}`);
  console.log('  per round edge: id, midpoints, length(m), A->B lng/lat');
  for (const e of roundEdges.slice(0, 14)) {
    const a = graph.edgeA[e], b = graph.edgeB[e];
    const pa = ets2ToLngLat(graph.nodes[2 * a], graph.nodes[2 * a + 1]);
    const pb = ets2ToLngLat(graph.nodes[2 * b], graph.nodes[2 * b + 1]);
    console.log(`   e=${e} archiveId=${archiveId.get(e)} mid=${midCount(e)} len=${graph.edgeM[e]} ${pa.map(v => v.toFixed(5))} -> ${pb.map(v => v.toFixed(5))}`);
  }
  const publicArms = [];
  for (let e = 0; e < graph.ne; e++) {
    if (prefabColor[e] || (graph.edgeF[e] & 1)) continue;
    if (c.nodes.has(graph.edgeA[e]) || c.nodes.has(graph.edgeB[e])) publicArms.push(e);
  }
  console.log(`  non-prefab edges touching component nodes: ${publicArms.length}`);
}
