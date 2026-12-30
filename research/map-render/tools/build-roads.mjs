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
import { RouteGraph } from '../../map/src/route-graph.mjs';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';
import { encodeMvtTile, clipPolyline, simplifyPolyline } from './lib/mvt.mjs';
import { writePmtilesArchive } from './lib/pmtiles-writer.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const DATA = path.join(ROOT, 'data', 'maps');
const GRAPH_DIR = path.join(DATA, 'local_ets2');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const EXTENT = 4096;
const BUFFER = 96;
const TOL = 0.55; // simplification tolerance in tile units (at z13 ~0.4 m)
const ZOOM_RULES = {
  // No length filters for the classes that are drawn at a zoom: dropping
  // "short" edges punched holes into continuous routes (short links between
  // junctions are normal in the graph). Only the local class is hidden at z8.
  2: (e) => e.c === 3,
  3: (e) => e.c === 3,
  8: (e) => e.c >= 2,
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

// ---- select edges: one per undirected node pair, without ferries/trains
const groupKey = (a, b) => (a < b ? a * 4000003 + b : b * 4000003 + a);
const groups = new Map();
let ferries = 0;
for (let e = 0; e < graph.ne; e++) {
  if (graph.edgeF[e] & 1) { ferries++; continue; }
  const a = graph.edgeA[e], b = graph.edgeB[e];
  if (a === b) continue;
  const key = groupKey(a, b);
  const prev = groups.get(key);
  if (prev === undefined) { groups.set(key, e); continue; }
  const nMidOf = (i) => graph.midOff[i + 1] - graph.midOff[i];
  if (nMidOf(e) > nMidOf(prev) || (nMidOf(e) === nMidOf(prev) && graph.edgeM[e] > graph.edgeM[prev])) groups.set(key, e);
}
const sel = [...groups.values()].sort((a, b) => a - b);
console.log(`edges: selected ${sel.length} of ${graph.ne - ferries} non-ferry (paired one-way carriageways collapsed), ferries skipped ${ferries}`);

// ---- flatten polylines into web-mercator (0..1) arrays
const merc = (lng, lat) => {
  const x = (lng + 180) / 360;
  const s = Math.sin(lat * Math.PI / 180);
  const y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  return [x, y];
};
const M = merc(0, 0); // warm up
const pathStart = new Uint32Array(sel.length + 1);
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
  const xsA = graph.nodes[2 * a], zsA = graph.nodes[2 * a + 1], xsB = graph.nodes[2 * b], zsB = graph.nodes[2 * b + 1];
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
  edges.push({ s, e, a, b, len: m, kmh, c, minX, maxX, minY, maxY, n: cnt, oneWay: (graph.edgeF[e] & 2) ? 1 : 0 });
  if (cnt < 2) continue;
  // geographic bounds from normalized mercator
  const lon0 = minX * 360 - 180, lon1 = maxX * 360 - 180;
  const latOf = (my) => (2 * Math.atan(Math.exp((0.5 - my) * 2 * Math.PI)) - Math.PI / 2) * 180 / Math.PI;
  const lat1 = latOf(maxY), lat0 = latOf(minY);
  if (lon0 < minLon) minLon = lon0; if (lon1 > maxLon) maxLon = lon1;
  if (lat0 < minLat) minLat = lat0; if (lat1 > maxLat) maxLat = lat1;
}
pathX = Float64Array.from(pathX); pathY = Float64Array.from(pathY);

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
      features.push({ id: ed.s, type: 2, properties: { c: ed.c }, parts: outParts });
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
  description: 'Dense road network from the TruckDash route graph (one line per carriageway pair). c=3 speed>=80 km/h, c=2 >=55, c=1 local. z2-3: c=3 only; z8-9: c>=2; z10+: all.',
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
  pointsInGraph: pathX.length, classes: { local: clsCount[1], primary: clsCount[2], trunk: clsCount[3] }, shortEdgesUpgraded: upgraded, anchorMinLen: ANCHOR_MIN_LEN,
  zooms, zoomRules: { 2: 'c=3', 3: 'c=3', 8: 'c>=2', 9: 'all', 10: 'all', 11: 'all', 12: 'all', 13: 'all' },
  extent: EXTENT, buffer: BUFFER, simplifyTolerance: TOL,
  bboxLonLat: [minLon, minLat, maxLon, maxLat], perZoom: stats, archiveBytes: archive.length, archiveFile: path.basename(outFile),
};
fs.writeFileSync(outFile.replace(/\.pmtiles$/, '.meta.json'), JSON.stringify(metaOut, null, 2));
console.log(`wrote ${outFile} (${(archive.length / 1048576).toFixed(2)} MB, ${tiles.length} tiles) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
