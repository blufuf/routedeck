// Read-only QA: replicate the prefab-spoke generation counts and test the
// coordinate scaling used for spokes (metres vs decimetres).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RouteGraph, decodePrefabsBin } from '../../map/src/route-graph.mjs';
import { ets2FromLngLat, ets2ToLngLat } from '../../map/src/ets2-projection.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const GRAPH_DIR = path.join(ROOT, 'data', 'maps-vanilla', 'local_ets2');
const graph = RouteGraph.load(GRAPH_DIR, 'route-graph-local_ets2');
const buf = fs.readFileSync(path.join(GRAPH_DIR, 'route-graph-local_ets2-prefabs.bin'));
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const prefabColor = decodePrefabsBin(ab, graph.n, graph.ne);
const dv = new DataView(ab);
const off = 16 + ((graph.ne + 3) & ~3);
const roundMark = (ab.byteLength >= off + 8 && dv.getUint32(off, false) === 0x54445242 && dv.getUint32(off + 4, true) === graph.ne)
  ? new Uint8Array(ab, off + 8, graph.ne) : null;

// ---- replicate selection
const groupKey = (a, b) => (a < b ? a * 4000003 + b : b * 4000003 + a);
const groups = new Map();
const ufParent = new Map();
const ufFind = (x) => {
  let r = x;
  while (ufParent.get(r) !== r) r = ufParent.get(r);
  while (ufParent.get(x) !== r) { const next = ufParent.get(x); ufParent.set(x, r); x = next; }
  return r;
};
const ufUnion = (a, b) => { const ra = ufFind(a), rb = ufFind(b); if (ra !== rb) ufParent.set(rb, ra); };
for (let e = 0; e < graph.ne; e++) {
  const pc = prefabColor[e];
  if (!pc) continue;
  const ka = `${pc}:${graph.edgeA[e]}`, kb = `${pc}:${graph.edgeB[e]}`;
  if (!ufParent.has(ka)) ufParent.set(ka, ka);
  if (!ufParent.has(kb)) ufParent.set(kb, kb);
  ufUnion(ka, kb);
}
const prefabNodes = new Map();
const prefabRound = new Map();
for (let e = 0; e < graph.ne; e++) {
  const pc = prefabColor[e];
  if (!pc) continue;
  const root = ufFind(`${pc}:${graph.edgeA[e]}`);
  let nodes = prefabNodes.get(root);
  if (!nodes) { nodes = new Set(); prefabNodes.set(root, nodes); }
  nodes.add(graph.edgeA[e]); nodes.add(graph.edgeB[e]);
  if (roundMark && roundMark[e]) prefabRound.set(root, true);
}
let ferries = 0, prefabKept = 0, simpleSkipped = 0, roundStraightSkipped = 0;
for (let e = 0; e < graph.ne; e++) {
  if (graph.edgeF[e] & 1) { ferries++; continue; }
  const a = graph.edgeA[e], b = graph.edgeB[e];
  if (a === b) continue;
  if (prefabColor[e]) {
    const root = ufFind(`${prefabColor[e]}:${a}`);
    if (prefabRound.get(root)) {
      if (graph.midOff[e + 1] - graph.midOff[e] === 0) roundStraightSkipped++; else prefabKept++;
    } else simpleSkipped++;
    continue;
  }
  const key = groupKey(a, b);
  const prev = groups.get(key);
  if (prev === undefined) { groups.set(key, e); continue; }
  const nMidOf = (i) => graph.midOff[i + 1] - graph.midOff[i];
  if (nMidOf(e) > nMidOf(prev) || (nMidOf(e) === nMidOf(prev) && graph.edgeM[e] > graph.edgeM[prev])) groups.set(key, e);
}
const selLen = groups.size + prefabKept;
const roadNodeSet = new Set();
for (const e of groups.values()) { roadNodeSet.add(graph.edgeA[e]); roadNodeSet.add(graph.edgeB[e]); }
let centres = 0, spokes = 0, skippedNear = 0, spokeLenSum = 0, spokeLenMax = 0;
const huge = [];
for (const [root, nodes] of prefabNodes) {
  if (prefabRound.get(root)) continue;
  const ports = [];
  for (const n of nodes) if (roadNodeSet.has(n)) ports.push(n);
  if (ports.length < 2) continue;
  let cx = 0, cz = 0;
  for (const n of ports) { cx += graph.nodes[2 * n]; cz += graph.nodes[2 * n + 1]; }
  cx /= ports.length; cz /= ports.length;
  centres++;
  for (const n of ports) {
    const x = graph.nodes[2 * n], z = graph.nodes[2 * n + 1];
    const len = Math.hypot(x - cx, z - cz);
    if (len < 1.5) { skippedNear++; continue; }
    spokes++; spokeLenSum += len; if (len > spokeLenMax) spokeLenMax = len;
    if (len > 500) huge.push({ root, len: Math.round(len), c: [ets2ToLngLat(cx, cz), ets2ToLngLat(x, z)] });
  }
}
console.log(`selected edges (groups+roundabout real) = ${selLen} (dist meta says 129305: ${selLen === 129305})`);
console.log(`prefab: kept real roundabout edges=${prefabKept}, skipped straight roundabout chords=${roundStraightSkipped}, non-round internals skipped=${simpleSkipped}`);
console.log(`non-round prefab centres with >=2 road ports=${centres}; spokes(length>=1.5m)=${spokes}; skipped <1.5m=${skippedNear}`);
console.log(`spoke length (game metres): avg=${(spokeLenSum / Math.max(1, spokes)).toFixed(1)} max=${spokeLenMax.toFixed(1)}; >500m=${huge.length}`);
console.log(`total feature count = ${selLen + spokes}; spoke share of features = ${(100 * spokes / (selLen + spokes)).toFixed(1)}%`);
console.log('sample spokes > 500 game-m (true-perspective, not written):', huge.slice(0, 5).map(h => ({ len: h.len, c: h.c.map(p => p.map(v => +v.toFixed(2))) })));

// ---- coordinate-scaling test
console.log('\nCoordinate scaling test (feature -> ets2FromLngLat (metres) -> /10 -> true lng/lat):');
for (const [lng, lat] of [[-2.7026, 63.1097], [-1.9336, 65.9644], [4.5, 65.5], [11, 52]]) {
  const [x, z] = ets2FromLngLat(lng, lat);
  const truePos = ets2ToLngLat(x / 10, z / 10);
  const bugPos = ets2ToLngLat(x, z);
  console.log(`  rendered(${lng},${lat}) -> inverse metres (${x.toFixed(0)},${z.toFixed(0)}); if decimetres were passed: true=(${truePos[0].toFixed(2)},${truePos[1].toFixed(2)}), bug-pos with metres=(${bugPos[0].toFixed(2)},${bugPos[1].toFixed(2)})`);
}
// Example: a real prefab centroid from the graph and where the current code places it.
{
  // Berlin-ish real prefab: pick first non-round component around 13.4E,52.5N with >=3 ports.
  let best = null;
  for (const [root, nodes] of prefabNodes) {
    if (prefabRound.get(root)) continue;
    const ports = []; for (const n of nodes) if (roadNodeSet.has(n)) ports.push(n);
    if (ports.length < 3) continue;
    let cx = 0, cz = 0; for (const n of ports) { cx += graph.nodes[2 * n]; cz += graph.nodes[2 * n + 1]; }
    cx /= ports.length; cz /= ports.length;
    const [lo, la] = ets2ToLngLat(cx, cz);
    if (lo > 13.0 && lo < 14.0 && la > 52.3 && la < 52.8) { best = { n: ports.length, cx, cz, lo, la }; break; }
  }
  if (best) {
    const bug = ets2ToLngLat(best.cx * 10, best.cz * 10);
    console.log(`\nexample real 3+ port junction near Berlin: true (${best.lo.toFixed(3)},${best.la.toFixed(3)}), ports=${best.n}; code passes *10 decimetres -> drawn at (${bug[0].toFixed(2)},${bug[1].toFixed(2)})`);
  }
}
