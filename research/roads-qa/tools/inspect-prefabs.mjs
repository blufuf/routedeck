// Read-only QA inspection of how build-roads.mjs groups prefab edges.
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
let roundMark = null;
{
  const dv = new DataView(ab);
  const off = 16 + ((graph.ne + 3) & ~3);
  if (ab.byteLength >= off + 8 && dv.getUint32(off, false) === 0x54445242) {
    const n = dv.getUint32(off + 4, true);
    if (n === graph.ne) roundMark = new Uint8Array(ab, off + 8, n);
  }
}
console.log(`graph: n=${graph.n} ne=${graph.ne} nMid=${graph.nMid} prefabsBuf=${ab.byteLength} prefabColors=${prefabColor ? 'ok' : 'null'} roundMark=${roundMark ? 'ok' : 'null'}`);
let withColor = 0;
const colorHist = new Map();
for (let e = 0; e < graph.ne; e++) {
  const pc = prefabColor[e];
  if (!pc) continue;
  withColor++;
  colorHist.set(pc, (colorHist.get(pc) || 0) + 1);
}
console.log(`prefab edges=${withColor}; distinct colours=${colorHist.size}`);
console.log('top colours by edge count:', [...colorHist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12));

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
console.log(`components=${prefabNodes.size}; with roundabout mark=${prefabRound.size}`);
const comps = [];
for (const [root, nodes] of prefabNodes) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, cx = 0, cz = 0;
  for (const n of nodes) {
    const x = graph.nodes[2 * n], z = graph.nodes[2 * n + 1];
    cx += x; cz += z;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  cx /= nodes.size; cz /= nodes.size;
  const [clng, clat] = ets2ToLngLat(cx, cz);
  const [l0, b0] = ets2ToLngLat(minX, maxZ), [l1, b1] = ets2ToLngLat(maxX, minZ);
  comps.push({ root, nodes: nodes.size, round: prefabRound.get(root) === true, clng, clat, spanLon: Math.abs(l1 - l0), spanLat: Math.abs(b1 - b0) });
}
const nonRound = comps.filter(c => !c.round);
nonRound.sort((a, b) => b.nodes - a.nodes);
console.log('largest 15 non-round components (nodes, centroid lng/lat, bbox span deg):');
for (const c of nonRound.slice(0, 15)) console.log(`  nodes=${c.nodes} centroid=(${c.clng.toFixed(2)},${c.clat.toFixed(2)}) span=(${c.spanLon.toFixed(2)}x${c.spanLat.toFixed(2)})`);
const far = nonRound.filter(c => c.spanLon > 1 || c.spanLat > 1);
console.log(`non-round components with bbox span > 1 deg: ${far.length} (nodes total ${far.reduce((a, c) => a + c.nodes, 0)})`);
const hist = { 1: 0, 2: 0, 3: 0, '4-10': 0, '11-50': 0, '51+': 0 };
for (const c of nonRound) {
  if (c.nodes === 1) hist[1]++; else if (c.nodes === 2) hist[2]++; else if (c.nodes === 3) hist[3]++;
  else if (c.nodes <= 10) hist['4-10']++; else if (c.nodes <= 50) hist['11-50']++; else hist['51+']++;
}
console.log('non-round component size histogram:', hist);

// Nodes near a known offshore spoke cluster (lon -2.70, lat 63.11)
function near(lon, lat, radiusDeg) {
  const out = [];
  for (let i = 0; i < graph.n; i++) {
    const [lo, la] = ets2ToLngLat(graph.nodes[2 * i], graph.nodes[2 * i + 1]);
    if (Math.abs(lo - lon) <= radiusDeg && Math.abs(la - lat) <= radiusDeg) {
      out.push({ id: i, lon: +lo.toFixed(3), lat: +la.toFixed(3), key: `${prefabColor ? '' : ''}` });
    }
  }
  return out;
}
for (const [lon, lat] of [[-2.70, 63.11], [-1.93, 65.96], [-2.735, 63.283]]) {
  const ns = near(lon, lat, 0.04);
  console.log(`nodes near (${lon},${lat}) +-0.04: ${ns.length}`, ns.slice(0, 8));
  const nodeIds = new Set(ns.map(n => n.id));
  // which prefab components own these nodes?
  const roots = new Map();
  for (const n of nodeIds) {
    for (let e = 0; e < graph.ne; e++) {
      const pc = prefabColor[e];
      if (!pc) continue;
      if (graph.edgeA[e] === n || graph.edgeB[e] === n) {
        const root = ufFind(`${pc}:${graph.edgeA[e]}`);
        roots.set(root, { pc, nodes: prefabNodes.get(root).size, round: prefabRound.get(root) === true });
      }
    }
  }
  console.log('  owning components:', [...roots.entries()].slice(0, 10).map(([r, v]) => ({ root: r, color: v.pc, nodes: v.nodes, round: v.round, centroid: comps.find(c => c.root === r) ? [comps.find(c => c.root === r).clng.toFixed(2), comps.find(c => c.root === r).clat.toFixed(2)] : null })));
}

// Count components whose centroid lies in a known sea box (Norwegian Sea).
const seaComps = nonRound.filter(c => c.clng >= -6 && c.clng <= 8 && c.clat >= 62 && c.clat <= 67);
console.log(`non-round components with centroid in lon[-6,8] lat[62,67]: ${seaComps.length}, nodes=${seaComps.reduce((a, c) => a + c.nodes, 0)}`);
console.log('samples:', seaComps.slice(0, 6).map(c => ({ nodes: c.nodes, centroid: [+c.clng.toFixed(2), +c.clat.toFixed(2)], span: [+c.spanLon.toFixed(2), +c.spanLat.toFixed(2)] })));
