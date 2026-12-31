// Builds data/maps/enriched/roads.pmtiles — a dense, gap-free road network
// derived from the TruckDash route graph (all edges + midpoints), for high
// zooms where the vendor PMTiles is sparse, plus major roads for z2-3 where the
// vendor archive has no tiles at all.
//
//   node tools/build-roads.mjs [--maxzoom 13] [--only 8,12] [--out <file>]
//
// Design notes:
//  * One feature per undirected node pair: divided highways come as two
//    opposite one-way edges (one per carriageway) — drawing both yields the
//    "two parallel yellow lines" look and casing seams at junctions, so only
//    one carriageway edge is kept (the one with the richer polyline).
//  * Geometry = node A + midpoints + node B (full graph geometry, nothing culled).
//  * No road class exists in the graph; `c` is inferred from the graph's own
//    travel time: c=3 (speed >= 80 km/h, trunk/motorway), c=2 (>= 55), c=1 otherwise.
//    Speed on short edges is noisy (time is stored in whole seconds + deciseconds),
//    so short edges inherit the class of longer neighbouring "anchor" edges
//    (see the smoothing block below) — this removes class-coloured "gaps" in
//    continuous routes.
//  * z2-3: only c=3 (no vendor tiles exist below z4); z4-7: not built, the vendor
//    PMTiles draws roads there; z8: c>=2; z9+: all. No length filters: dropping
//    short links punched gaps into continuous routes.
//  * Tile layer "roads", MVT 2.1 extent 4096, gzip-compressed tiles, PMTiles v3.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { RouteGraph, decodePrefabsBin } from '../../map/src/route-graph.mjs';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';
import { encodeMvtTile, clipPolyline, simplifyPolyline } from './lib/mvt.mjs';
import { writePmtilesArchive } from './lib/pmtiles-writer.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const DATA = path.join(ROOT, 'data', 'maps-vanilla');
const GRAPH_DIR = path.join(DATA, 'local_ets2');
const args = process.argv.slice(2);
// Full geometry mode: render the same real navCurves that routing uses.
const KEEP_PREFAB_GEOMETRY = args.includes('--keep-prefab-geometry');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const EXTENT = 4096;
const BUFFER = 96;
const TOL = 0.55; // simplification tolerance in tile units (at z13 ~0.4 m)
const ZOOM_RULES = {
  // One colour, full network: every path is included at every zoom. Zoom
  // only changes line width.
  2: () => true,
  3: () => true,
  8: () => true,
  9: () => true,
  10: () => true, 11: () => true, 12: () => true, 13: () => true,
};
const allZooms = Object.keys(ZOOM_RULES).map(Number).sort((a, b) => a - b);
const maxZoom = Math.min(13, Number(opt('--maxzoom', '13')));
const onlyArg = opt('--only', '');
const zooms = onlyArg ? onlyArg.split(',').map(Number).filter(z => ZOOM_RULES[z]) : allZooms.filter(z => z <= maxZoom);
const outFile = path.resolve(opt('--out', path.join(DATA, 'enriched', 'roads.pmtiles')));

const t0 = Date.now();
const graph = RouteGraph.load(GRAPH_DIR, 'route-graph-local_ets2');
console.log(`graph: ${graph.n} nodes, ${graph.ne} edges, ${graph.nMid} midpoints (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

// ---- select edges: roads collapsed per undirected pair, prefabs kept whole
const groupKey = (a, b) => (a < b ? a * 4000003 + b : b * 4000003 + a);
const groups = new Map();
let ferries = 0;
let prefabKept = 0, prefabWithoutGeometry = 0, prefabSimpleSkipped = 0;
const prefabBuf = fs.readFileSync(path.join(GRAPH_DIR, 'route-graph-local_ets2-prefabs.bin'));
const prefabAb = prefabBuf.buffer.slice(prefabBuf.byteOffset, prefabBuf.byteOffset + prefabBuf.byteLength);
const prefabColor = decodePrefabsBin(prefabAb, graph.n, graph.ne);
if (!prefabColor) throw new Error('prefab colours not found; cannot distinguish prefab geometry');

// Optional TDRB section: which edges belong to a roundabout-named prefab.
let roundMark = null;
{
  const dv = new DataView(prefabAb);
  const off = 16 + ((graph.ne + 3) & ~3);
  if (prefabAb.byteLength >= off + 8 && dv.getUint32(off, false) === 0x54445242) {
    const n = dv.getUint32(off + 4, true);
    if (n === graph.ne) roundMark = new Uint8Array(prefabAb, off + 8, n);
  }
}

// Recover prefab instances: same colour + connected through their nodes. The
// binary stores only a colour per edge (a valid colouring), not a prefab id.
const ufParent = new Map();
const ufFind = (x) => {
  let r = x;
  while (ufParent.get(r) !== r) r = ufParent.get(r);
  while (ufParent.get(x) !== r) { const next = ufParent.get(x); ufParent.set(x, r); x = next; }
  return r;
};
const ufUnion = (a, b) => {
  const ra = ufFind(a), rb = ufFind(b);
  if (ra !== rb) ufParent.set(rb, ra);
};
for (let e = 0; e < graph.ne; e++) {
  const pc = prefabColor[e];
  if (!pc) continue;
  const ka = `${pc}:${graph.edgeA[e]}`, kb = `${pc}:${graph.edgeB[e]}`;
  if (!ufParent.has(ka)) ufParent.set(ka, ka);
  if (!ufParent.has(kb)) ufParent.set(kb, kb);
  ufUnion(ka, kb);
}
const prefabNodes = new Map();   // prefab root -> Set of graph node ids
const prefabRound = new Map();   // prefab root -> has a TDRB roundabout edge
const prefabHasGeom = new Map(); // prefab root -> at least one real navCurve edge
for (let e = 0; e < graph.ne; e++) {
  const pc = prefabColor[e];
  if (!pc) continue;
  const root = ufFind(`${pc}:${graph.edgeA[e]}`);
  let nodes = prefabNodes.get(root);
  if (!nodes) { nodes = new Set(); prefabNodes.set(root, nodes); }
  nodes.add(graph.edgeA[e]);
  nodes.add(graph.edgeB[e]);
  if (roundMark && roundMark[e]) prefabRound.set(root, true);
  if (graph.midOff[e + 1] > graph.midOff[e]) prefabHasGeom.set(root, true);
}
// A prefab's edges can be split into several disconnected fragments (for
// example when only some turns were emitted). Fragments of the SAME colour
// that are physically adjacent are one prefab: merge them so the junction
// centre does not leave a visible hole. Roundabouts are left untouched.
{
  const MERGE_M = 30, CELL = 35;
  const compParent = new Map();
  const cfind = (x) => {
    let r = x;
    while (compParent.get(r) !== r) r = compParent.get(r);
    while (compParent.get(x) !== r) { const next = compParent.get(x); compParent.set(x, r); x = next; }
    return r;
  };
  const cunion = (a, b) => { const ra = cfind(a), rb = cfind(b); if (ra !== rb) compParent.set(rb, ra); };
  for (const root of prefabNodes.keys()) compParent.set(root, root);
  const grid = new Map();
  for (const [root, nodes] of prefabNodes) {
    const color = root.split(':')[0];
    for (const n of nodes) {
      const x = graph.nodes[2 * n], z = graph.nodes[2 * n + 1];
      const key = `${color}|${Math.floor(x / CELL)}|${Math.floor(z / CELL)}`;
      let arr = grid.get(key); if (!arr) { arr = []; grid.set(key, arr); }
      arr.push({ n, root, x, z });
    }
  }
  for (const [key, arr] of grid) {
    const [color, cxs, czs] = key.split('|');
    const cx = Number(cxs), cz = Number(czs);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const other = grid.get(`${color}|${cx + dx}|${cz + dz}`); if (!other) continue;
      for (const a of arr) for (const b of other) {
        if (a.root === b.root) continue;
        if (prefabRound.get(a.root) || prefabRound.get(b.root)) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) <= MERGE_M) cunion(a.root, b.root);
      }
    }
  }
  // Different-coloured prefabs can share a node (adjacent junctions). If
  // their internal edges are not drawn, the two centres would be left
  // unconnected; merge such neighbours into one junction cluster.
  const nodeOwner = new Map();
  for (const [root, nodes] of prefabNodes) {
    for (const n of nodes) {
      const prev = nodeOwner.get(n);
      if (prev === undefined) nodeOwner.set(n, root);
      else if (prev !== root && !prefabRound.get(prev) && !prefabRound.get(root)) cunion(prev, root);
    }
  }
  let mergedFragments = 0;
  const mergedNodes = new Map();
  for (const [root, nodes] of prefabNodes) {
    const nr = cfind(root);
    if (nr !== root) mergedFragments++;
    let set = mergedNodes.get(nr); if (!set) { set = new Set(); mergedNodes.set(nr, set); }
    for (const n of nodes) set.add(n);
  }
  if (mergedFragments) {
    prefabNodes.clear();
    for (const [root, nodes] of mergedNodes) prefabNodes.set(root, nodes);
  }
  console.log(`prefab fragments merged: ${mergedFragments}`);
}
console.log(`prefabs: ${prefabNodes.size} instances, roundabouts: ${prefabRound.size}`);

// Node -> junction cluster. Non-roundabout prefabs collapse all their nodes to
// one centre. Roundabouts get a clean circle through their real port ring,
// with a tiny minimum radius so very small ones remain visible; road ports are projected
// radially onto that same circle, so every arm reaches the ring.
const MIN_RING_RADIUS = 10;
const roundaboutGeo = new Map();
for (const [root, nodes] of prefabNodes) {
  if (!prefabRound.get(root) || nodes.size < 3) continue;
  let cx = 0, cz = 0;
  for (const n of nodes) { cx += graph.nodes[2 * n]; cz += graph.nodes[2 * n + 1]; }
  cx /= nodes.size; cz /= nodes.size;
  const dists = [];
  for (const n of nodes) dists.push(Math.hypot(graph.nodes[2 * n] - cx, graph.nodes[2 * n + 1] - cz));
  dists.sort((a, b) => a - b);
  const actual = dists[Math.floor(dists.length / 2)] || 0;
  roundaboutGeo.set(root, { cx, cz, radius: Math.max(actual, MIN_RING_RADIUS), actual, nodes: nodes.size });
}
if (KEEP_PREFAB_GEOMETRY) roundaboutGeo.clear();
const nodeCluster = new Map();
const clusterCenter = new Map(); // 'p:root' -> [x,z] in game metres
for (const [root, nodes] of prefabNodes) {
  if (KEEP_PREFAB_GEOMETRY) continue;
  if (prefabRound.get(root)) {
    const geo = roundaboutGeo.get(root);
    if (!geo) continue;
    for (const n of nodes) {
      const x = graph.nodes[2 * n], z = graph.nodes[2 * n + 1];
      const ang = Math.atan2(z - geo.cz, x - geo.cx);
      const key = `r:${root}:${n}`;
      nodeCluster.set(n, key);
      clusterCenter.set(key, [geo.cx + Math.cos(ang) * geo.radius, geo.cz + Math.sin(ang) * geo.radius]);
    }
    continue;
  }
  let cx = 0, cz = 0, nc = 0;
  for (const n of nodes) { cx += graph.nodes[2 * n]; cz += graph.nodes[2 * n + 1]; nc++; }
  if (!nc) continue;
  const key = `p:${root}`;
  clusterCenter.set(key, [cx / nc, cz / nc]);
  for (const n of nodes) if (!nodeCluster.has(n)) nodeCluster.set(n, key);
}
const clusterOf = (n) => nodeCluster.get(n) || `n:${n}`;
const clusterXY = (key) => {
  const p = clusterCenter.get(key);
  if (p) return p;
  const n = Number(key.slice(2));
  return [graph.nodes[2 * n], graph.nodes[2 * n + 1]];
};

const sel = [];
let skippedSameCluster = 0;
let prefabRealKept = 0;
for (let e = 0; e < graph.ne; e++) {
  if (graph.edgeF[e] & 1) { ferries++; continue; }
  const a = graph.edgeA[e], b = graph.edgeB[e];
  if (a === b) continue;
  if (prefabColor[e]) {
    // Default: collapse every ordinary intersection to a centre and draw a
    // clean ring for roundabouts. Full mode: draw the real navCurve edges
    // (the same ones routing uses), never the straight fallback chords.
    if (KEEP_PREFAB_GEOMETRY && graph.midOff[e + 1] > graph.midOff[e]) {
      sel.push(e); prefabRealKept++;
    } else {
      prefabSimpleSkipped++;
    }
    continue;
  }
  const ca = clusterOf(a), cb = clusterOf(b);
  if (ca === cb) { skippedSameCluster++; continue; }
  // After snapping, opposite carriageways of a divided road share the same
  // junction pair. Keep one line: the richest geometry of the pair.
  const key = ca < cb ? `${ca}|${cb}` : `${cb}|${ca}`;
  const prev = groups.get(key);
  if (prev === undefined) { groups.set(key, e); continue; }
  const nMidOf = (i) => graph.midOff[i + 1] - graph.midOff[i];
  if (nMidOf(e) > nMidOf(prev) || (nMidOf(e) === nMidOf(prev) && graph.edgeM[e] > graph.edgeM[prev])) groups.set(key, e);
}
for (const e of groups.values()) sel.push(e);
sel.sort((a, b) => a - b);
console.log(`edges: selected ${sel.length} of ${graph.ne - ferries} non-ferry (road lines after junction snapping: ${groups.size}; same-junction loops dropped: ${skippedSameCluster}; prefab real curves kept: ${prefabRealKept}; prefab internals replaced/skipped: ${prefabSimpleSkipped}; keep-prefab=${KEEP_PREFAB_GEOMETRY}); ferries skipped ${ferries}`);

// ---- flatten polylines into web-mercator (0..1) arrays
const merc = (lng, lat) => {
  const x = (lng + 180) / 360;
  const s = Math.sin(lat * Math.PI / 180);
  const y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  return [x, y];
};
const M = merc(0, 0); // warm up
let pathStart = new Uint32Array(sel.length + 1);
let pathX = [], pathY = [];
const edges = []; // per selected edge meta
let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
const llCache = new Map();
const getLL = (xi, zi) => {
  const k = xi * 10000000 + zi; // xi, zi are integer decimetres (safe: |k| < 2^53)
  let v = llCache.get(k);
  if (!v) { v = merc(...ets2ToLngLat(xi, zi)); llCache.set(k, v); }
  return v;
};
for (let s = 0; s < sel.length; s++) {
  const e = sel[s];
  const a = graph.edgeA[e], b = graph.edgeB[e];
  const [xsA, zsA] = clusterXY(clusterOf(a));
  const [xsB, zsB] = clusterXY(clusterOf(b));
  const pts = [];
  pts.push([Math.round(xsA * 10), Math.round(zsA * 10)]);
  for (let m = graph.midOff[e]; m < graph.midOff[e + 1]; m++) pts.push([Math.round(graph.midXY[2 * m] * 10), Math.round(graph.midXY[2 * m + 1] * 10)]);
  pts.push([Math.round(xsB * 10), Math.round(zsB * 10)]);
  // drop consecutive duplicates (in world decimetres)
  let cnt = 0, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let prevKey = null;
  for (const p of pts) {
    const k = p[0] * 1000000 + p[1];
    if (k === prevKey) continue;
    prevKey = k;
    const [mx, my] = getLL(p[0] / 10, p[1] / 10);
    pathX.push(mx); pathY.push(my); cnt++;
    if (mx < minX) minX = mx; if (mx > maxX) maxX = mx; if (my < minY) minY = my; if (my > maxY) maxY = my;
    // track geographic bbox (cheap approximation using mercator x/y)
  }
  pathStart[s + 1] = pathX.length;
  const m = graph.edgeM[e];
  const tSec = graph.edgeS[e] + (graph.edgeT ? graph.edgeT[e] / 10 : 0);
  let kmh = m > 0 && tSec > 0 ? (m / tSec) * 3.6 : 0;
  if (kmh > 130) kmh = 130;
  const c = kmh >= 80 ? 3 : kmh >= 55 ? 2 : 1;
  let sdx = 0, sdy = 0, edx = 0, edy = 0;
  {
    const i0 = pathStart[s], i1 = pathStart[s + 1];
    if (i1 - i0 >= 2) {
      let dx = pathX[i0] - pathX[i0 + 1], dy = pathY[i0] - pathY[i0 + 1];
      let l = Math.hypot(dx, dy) || 1; sdx = dx / l; sdy = dy / l;
      dx = pathX[i1 - 1] - pathX[i1 - 2]; dy = pathY[i1 - 1] - pathY[i1 - 2];
      l = Math.hypot(dx, dy) || 1; edx = dx / l; edy = dy / l;
    }
  }
  edges.push({ s, e, a, b, len: m, kmh, c, minX, maxX, minY, maxY, n: cnt, gsx: xsA, gsz: zsA, gex: xsB, gez: zsB, sdx, sdy, edx, edy, oneWay: (graph.edgeF[e] & 2) ? 1 : 0 });
  if (cnt < 2) continue;
  // geographic bounds from normalized mercator
  const lon0 = minX * 360 - 180, lon1 = maxX * 360 - 180;
  const latOf = (my) => (2 * Math.atan(Math.exp((0.5 - my) * 2 * Math.PI)) - Math.PI / 2) * 180 / Math.PI;
  const lat1 = latOf(maxY), lat0 = latOf(minY);
  if (lon0 < minLon) minLon = lon0; if (lon1 > maxLon) maxLon = lon1;
  if (lat0 < minLat) minLat = lat0; if (lat1 > maxLat) maxLat = lat1;
}
// ---- smooth the class of SHORT-EDGE CHAINS --------------------------------
// The graph's travel time is stored in whole seconds + deciseconds (edgeS +
// edgeT/10), so the speed computed for short links is noisy and sometimes low
// (e.g. 40 km/h on 60 m connectors of a 90 km/h ring road). Such links were
// drawn as white/grey "gaps" between orange motorway pieces.
//
// Short edges (< 120 world-m) are grouped into connected components ("chains"
// that touch only through short edges). A chain takes the SECOND-highest class
// among the longer "anchor" edges (>= 120 m) adjacent to it (or the only class,
// when one anchor class is present): a motorway link between two 90 km/h
// anchors becomes c=3, while a chain that merely hangs off a motorway next to
// local anchors (a ramp, a city block) stays local — no orange flooding.
const ANCHOR_MIN_LEN = 120;
const nSel = edges.length;
const edgeToS = new Int32Array(graph.ne).fill(-1);
for (let s = 0; s < nSel; s++) edgeToS[edges[s].e] = s;
// Undirected node -> selected edges index (graph.csr is DIRECTED: it has only
// the tail node of one-way edges, which silently split chains at junctions).
const nodeDeg = new Int32Array(graph.n);
for (const ed of edges) { nodeDeg[ed.a]++; nodeDeg[ed.b]++; }
const nodeOff = new Int32Array(graph.n + 1);
for (let i = 0; i < graph.n; i++) nodeOff[i + 1] = nodeOff[i] + nodeDeg[i];
const nodeEdges = new Int32Array(nodeOff[graph.n]);
const nodeFill = nodeOff.slice(0, graph.n);
for (const ed of edges) { nodeEdges[nodeFill[ed.a]++] = ed.e; nodeEdges[nodeFill[ed.b]++] = ed.e; }
const comp = new Int32Array(nSel).fill(-1);
let upgraded = 0, chains = 0;
const stack = [];
for (let s0 = 0; s0 < nSel; s0++) {
  if (edges[s0].len >= ANCHOR_MIN_LEN || comp[s0] !== -1) continue;
  const cid = chains++;
  const anchors = [0, 0, 0, 0]; // how many anchor edges of each class touch this chain
  const members = [];
  let chainLen = 0;
  comp[s0] = cid; stack.push(s0);
  while (stack.length) {
    const s = stack.pop(); members.push(s);
    const ed = edges[s];
    chainLen += ed.len;
    for (const node of [ed.a, ed.b]) {
      for (let k = nodeOff[node]; k < nodeOff[node + 1]; k++) {
        const e2 = nodeEdges[k]; const s2 = edgeToS[e2];
        if (s2 < 0 || s2 === s) continue;
        if (edges[s2].len >= ANCHOR_MIN_LEN) { anchors[edges[s2].c]++; continue; }
        if (comp[s2] === -1) { comp[s2] = cid; stack.push(s2); }
      }
    }
  }
  // second-highest anchor class (or the only one when a single anchor is present)
  let first = 0, target = 0;
  for (let c = 3; c >= 1 && !target; c--) {
    for (let k = 0; k < anchors[c]; k++) {
      if (!first) first = c; else { target = c; break; }
    }
  }
  if (!target) target = first;
  if (!target) continue;
  // Only short connector chains are reclassified. A large component of short
  // edges is usually a city street network that happens to touch motorways —
  // recolouring it orange would be wrong ("flooding").
  if (chainLen > 600 || members.length > 16) continue;
  for (const s of members) if (target > edges[s].c) { edges[s].cPrev = edges[s].c; edges[s].c = target; upgraded++; }
}
// ---- one clean ring per roundabout ---------------------------------------
// Ordinary intersections are already collapsed to a centre through endpoint
// snapping. Roundabouts keep their arms at their real ports; draw one circle
// through the port ring so they read as a roundabout, never as a star.
pathStart = Array.from(pathStart);
let ringCount = 0;
const ringOut = [];
for (const [root, geo] of roundaboutGeo) {
  const { cx, cz, radius } = geo;
  const s = edges.length;
  const start = pathX.length;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const STEPS = 48;
  for (let i = 0; i <= STEPS; i++) {
    const ang = (i / STEPS) * Math.PI * 2;
    // game coordinates here are metres (ets2ToLngLat expects metres)
    const [mx, my] = merc(...ets2ToLngLat(cx + Math.cos(ang) * radius, cz + Math.sin(ang) * radius));
    pathX.push(mx); pathY.push(my);
    if (mx < minX) minX = mx; if (mx > maxX) maxX = mx; if (my < minY) minY = my; if (my > maxY) maxY = my;
  }
  pathStart.push(pathX.length);
  edges.push({ s, e: -1, a: -1, b: -1, len: 2 * Math.PI * radius, kmh: 55, c: 2,
    minX, maxX, minY, maxY, n: STEPS + 1, oneWay: 0 });
  ringCount++;
  if (ringOut.length < 30 || geo.nodes >= 5) {
    ringOut.push({ center: ets2ToLngLat(cx, cz), radius, actual: geo.actual, nodes: geo.nodes });
  }
}
fs.writeFileSync(outFile.replace(/\.pmtiles$/, '.rings.json'), JSON.stringify(ringOut, null, 1));
pathX = Float64Array.from(pathX); pathY = Float64Array.from(pathY);
console.log(`roundabout rings: ${ringCount}`);
const clsCount = [0, 0, 0, 0]; for (const e of edges) clsCount[e.c]++;
console.log(`paths: ${pathX.length} points, classes c1=${clsCount[1]} c2=${clsCount[2]} c3=${clsCount[3]} (short edges upgraded: ${upgraded}); bbox lon ${minLon.toFixed(2)}..${maxLon.toFixed(2)} lat ${minLat.toFixed(2)}..${maxLat.toFixed(2)} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

// ---- tiles per zoom
const tiles = [];
const stats = {};
let bigSpan = 0;
for (const z of zooms) {
  const tz = Date.now();
  const tilesBefore = tiles.length;
  const N = 1 << z;
  const rule = ZOOM_RULES[z];
  const index = new Map(); // tileKey -> edge indices
  let featureRefs = 0;
  for (const ed of edges) {
    if (!rule(ed)) continue;
    if (ed.n < 2 || ed.maxX < 0 || ed.maxY < 0 || ed.minX > 1 || ed.minY > 1) continue;
    const tx0 = Math.max(0, Math.floor(ed.minX * N)), tx1 = Math.min(N - 1, Math.floor(ed.maxX * N));
    const ty0 = Math.max(0, Math.floor(ed.minY * N)), ty1 = Math.min(N - 1, Math.floor(ed.maxY * N));
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 256) { bigSpan++; continue; }
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      const key = tx * N + ty;
      let arr = index.get(key); if (!arr) { arr = []; index.set(key, arr); }
      arr.push(ed);
      featureRefs++;
    }
  }
  let bytes = 0, feats = 0, pts = 0;
  const keys = [...index.keys()].sort((a, b) => a - b);
  for (const key of keys) {
    const tx = Math.floor(key / N), ty = key - tx * N;
    const list = index.get(key);
    const features = [];
    for (const ed of list) {
      const i0 = pathStart[ed.s], i1 = pathStart[ed.s + 1];
      // fast reject: mercator bbox vs tile bbox
      if (ed.maxX < tx / N || ed.minX > (tx + 1) / N || ed.maxY < ty / N || ed.minY > (ty + 1) / N) continue;
      const ptsIn = new Array(i1 - i0);
      for (let i = i0; i < i1; i++) ptsIn[i - i0] = [(pathX[i] * N - tx) * EXTENT, (pathY[i] * N - ty) * EXTENT];
      let parts = clipPolyline(ptsIn, -BUFFER, -BUFFER, EXTENT + BUFFER, EXTENT + BUFFER);
      if (!parts.length) continue;
      const outParts = [];
      for (const part of parts) {
        const simp = simplifyPolyline(part, TOL);
        const ints = [];
        let lastX = Infinity, lastY = Infinity;
        for (const p of simp) {
          const x = Math.round(p[0]), y = Math.round(p[1]);
          if (x === lastX && y === lastY) continue;
          ints.push([x, y]); lastX = x; lastY = y;
        }
        if (ints.length >= 2) outParts.push(ints);
      }
      if (!outParts.length) continue;
      features.push({ id: ed.s, type: 2, properties: { c: ed.c, r: ed.e === -1 ? 1 : 0 }, parts: outParts });
      feats++; for (const p of outParts) pts += p.length;
    }
    if (!features.length) continue;
    const mvt = encodeMvtTile([{ name: 'roads', extent: EXTENT, features }]);
    const gz = zlib.gzipSync(mvt, { level: 5 });
    bytes += gz.length;
    tiles.push({ z, x: tx, y: ty, data: gz });
  }
  stats[z] = { tiles: tiles.length - tilesBefore, features: feats, points: pts, bytes, featureRefs };
  console.log(`z${z}: tiles=${tiles.length - tilesBefore} features=${feats} points=${pts} bytes=${(bytes / 1048576).toFixed(2)}MB refs=${featureRefs} (${((Date.now() - tz) / 1000).toFixed(1)}s)`);
}
if (bigSpan) console.log(`warning: ${bigSpan} edge/zoom spans skipped (>256 tiles)`);

// ---- write archive
fs.mkdirSync(path.dirname(outFile), { recursive: true });
const meta = {
  name: 'roaddeck-roads', format: 'pbf', generator: 'roaddeck research/map-render build-roads.mjs',
  description: 'Dense road network from the TruckDash route graph, all real road and prefab navCurve geometry, full network at every zoom. c is speed class kept for metadata only; the style draws everything in one colour.',
  vector_layers: [{ id: 'roads', minzoom: Math.min(...zooms), maxzoom: Math.max(...zooms), fields: { c: 'Number' } }],
};
const archive = writePmtilesArchive({
  tiles, tileCompression: 2, tileType: 1, metadata: meta,
  bounds: [minLon, minLat, maxLon, maxLat], center: [10.5, 50.5, 8],
  minZoom: Math.min(...zooms), maxZoom: Math.max(...zooms),
});
fs.writeFileSync(outFile, archive);
const metaOut = {
  generatedAt: new Date().toISOString(), source: 'data/maps/local_ets2/route-graph-local_ets2-v3.bin (+ -times.bin)',
  nodes: graph.n, edgesTotal: graph.ne, edgesSelected: sel.length, ferriesSkipped: ferries,
  prefabRealGeometryEdges: prefabRealKept, prefabStraightSkipped: prefabSimpleSkipped,
  roundaboutRings: ringCount,
  pointsInGraph: pathX.length, classes: { local: clsCount[1], primary: clsCount[2], trunk: clsCount[3] }, shortEdgesUpgraded: upgraded, anchorMinLen: ANCHOR_MIN_LEN,
  zooms, zoomRules: { 2: 'all', 3: 'all', 8: 'all', 9: 'all', 10: 'all', 11: 'all', 12: 'all', 13: 'all' },
  extent: EXTENT, buffer: BUFFER, simplifyTolerance: TOL,
  bboxLonLat: [minLon, minLat, maxLon, maxLat], perZoom: stats, archiveBytes: archive.length, archiveFile: path.basename(outFile),
};
fs.writeFileSync(outFile.replace(/\.pmtiles$/, '.meta.json'), JSON.stringify(metaOut, null, 2));
console.log(`wrote ${outFile} (${(archive.length / 1048576).toFixed(2)} MB, ${tiles.length} tiles) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
