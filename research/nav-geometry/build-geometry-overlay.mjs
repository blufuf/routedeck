// Builds a per-edge geometry overlay for the route graph.
//
// The route graph only stores graph nodes and a few sampled points between them.
// The map is drawn from the full ETS2 vector road set (`vec`), which keeps the
// start/end node UIDs of every road and prefab road string. This script matches
// a graph edge to the full vec polyline(s) with the same two node UIDs, picks the
// candidate that best fits the edge endpoints, and stores its interior points.
// At runtime the overlay replaces the coarse graph midpoints, so the route line
// follows the same curves as the road lines on the map.
//
// Usage: node build-geometry-overlay.mjs [projectRoot]
// Output: data/maps/local_ets2/route-graph-local_ets2-geometry.bin
//         research/nav-geometry/report.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ets2FromLngLat } from '../../runtime/map-service/ets2-projection.mjs';
import { buildPrefabPaths } from './prefab-map-paths.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] || path.join(here, '..', '..'));
const parserDir = path.join(root, 'research', 'map-vanilla', 'work', 'parser');
const graphDir = path.join(root, 'research', 'map-vanilla', 'work', 'local_ets2');
// Use the non-coalesced generator output: every road keeps its own start/end
// node UIDs, so graph edges can be matched even where the display tiles merge
// several roads into one feature. The geometry is the same road spline.
const vecFile = path.join(root, 'research', 'map-audit', 'tmp', 'vec-skip', 'ets2.geojson');
const outDir = path.join(root, 'data', 'maps', 'local_ets2');
const outFile = path.join(outDir, 'route-graph-local_ets2-geometry.bin');

const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

log('loading graph json');
const graph = JSON.parse(fs.readFileSync(path.join(graphDir, 'route-graph-local_ets2.json'), 'utf8'));
log('loading parser nodes');
const parserNodes = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-nodes.json'), 'utf8'));
const nodeKey = (x, y) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
const uidByXY = new Map();
for (const n of parserNodes) uidByXY.set(nodeKey(n.x, n.y), n.uid);
const nodeUids = graph.nodes.map(([x, y]) => uidByXY.get(nodeKey(x, y)) || null);
log(`graph nodes ${graph.nodes.length}, matched to parser UIDs ${nodeUids.filter(Boolean).length}`);

log('loading vec geojson');
const vec = JSON.parse(fs.readFileSync(vecFile, 'utf8'));
// endpoint pair -> candidate full geometries (already converted to game x/z)
const byPair = new Map();
let features = 0;
for (const f of vec.features) {
  if (!f.properties || f.properties.type !== 'road' || !f.geometry || f.geometry.type !== 'LineString') continue;
  const a = f.properties.startNodeUid, b = f.properties.endNodeUid;
  if (!a || !b || a === b) continue;
  const coords = f.geometry.coordinates;
  if (!coords || coords.length < 2) continue;
  let len = 0;
  for (let i = 1; i < coords.length; i++) len += Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
  if (!(len > 0)) continue;
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  let arr = byPair.get(key);
  if (!arr) { arr = []; byPair.set(key, arr); }
  arr.push({ f, len });
  features++;
}
log(`vec road features ${features}, endpoint pairs ${byPair.size}`);

const MAX_ENDPOINT_ERROR = 20; // game metres: a candidate must start/end near the graph nodes
let records = [];
let points = [];
let stats = { total: graph.edges.length, records: 0, points: 0, endpointRejected: 0, skippedNoUid: 0, noCandidate: 0, averagedDualCarriageways: 0, rightHandOneWay: 0, byKind: { road: 0, prefab: 0 } };

// Resample a polyline at n equally spaced arc-length positions and return the
// average of two polylines. For dual carriageways this yields the road axis
// between the two directional carriageways (what the display road band looks like).
function averagePolylines(a, b) {
  function cumulative(coords) {
    const cum = [0];
    for (let i = 1; i < coords.length; i++)
      cum.push(cum[i - 1] + Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]));
    return cum;
  }
  function sample(coords, cum, total, n) {
    const out = []; let seg = 1;
    for (let k = 0; k < n; k++) {
      const target = total * k / (n - 1);
      while (seg < coords.length - 1 && cum[seg] < target) seg++;
      const d = cum[seg] - cum[seg - 1];
      const t = d > 1e-9 ? Math.min(1, Math.max(0, (target - cum[seg - 1]) / d)) : 0;
      out.push([coords[seg - 1][0] + (coords[seg][0] - coords[seg - 1][0]) * t,
                coords[seg - 1][1] + (coords[seg][1] - coords[seg - 1][1]) * t]);
    }
    return out;
  }
  const ca = cumulative(a), cb = cumulative(b);
  const ta = ca[ca.length - 1], tb = cb[cb.length - 1];
  if (!(ta > 0) || !(tb > 0)) return a;
  const n = Math.max(2, Math.max(a.length, b.length));
  const sa = sample(a, ca, ta, n), sb = sample(b, cb, tb, n);
  return sa.map((p, i) => [(p[0] + sb[i][0]) / 2, (p[1] + sb[i][1]) / 2]);
}

for (let e = 0; e < graph.edges.length; e++) {
  const [ia, ib, edgeLen] = graph.edges[e];
  const ua = nodeUids[ia], ub = nodeUids[ib];
  if (!ua || !ub) { stats.skippedNoUid++; continue; }
  const key = ua < ub ? `${ua}|${ub}` : `${ub}|${ua}`;
  const cands = byPair.get(key);
  if (!cands || !cands.length) { stats.noCandidate++; continue; }
  const ax = graph.nodes[ia][0], az = graph.nodes[ia][1];
  const bx = graph.nodes[ib][0], bz = graph.nodes[ib][1];
  const isOneWay = (Number(graph.edges[e][3]) & 2) !== 0;
  const candidates = [];
  for (const c of cands) {
    const { f, len } = c;
    const coords = f.geometry.coordinates.map(([lng, lat]) => ets2FromLngLat(lng, lat));
    // orient so the geometry starts near A and ends near B
    const d0 = Math.hypot(coords[0][0] - ax, coords[0][1] - az) + Math.hypot(coords[coords.length - 1][0] - bx, coords[coords.length - 1][1] - bz);
    const d1 = Math.hypot(coords[coords.length - 1][0] - ax, coords[coords.length - 1][1] - az) + Math.hypot(coords[0][0] - bx, coords[0][1] - bz);
    const forward = !(d1 < d0);
    if (!forward) coords.reverse();
    const e0 = Math.hypot(coords[0][0] - ax, coords[0][1] - az);
    const e1 = Math.hypot(coords[coords.length - 1][0] - bx, coords[coords.length - 1][1] - bz);
    const maxEnd = Math.max(e0, e1);
    if (maxEnd > MAX_ENDPOINT_ERROR) continue;
    let glen = 0;
    for (let i = 1; i < coords.length; i++) glen += Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
    const offset = Number(f.properties.offset) || 0;
    const left = Number(f.properties.leftLanes) || 0;
    const right = Number(f.properties.rightLanes) || 0;
    // Right/left carriageway relative to the actual travel direction ia -> ib.
    // If the feature was reversed, its left/right sides swap with the direction.
    const rightHand = forward ? (left === 0 && right > 0) : (left > 0 && right === 0);
    const leftHand = forward ? (left > 0 && right === 0) : (left === 0 && right > 0);
    const center = left > 0 && right > 0;
    const score = (e0 + e1) * 10 + Math.abs(glen - edgeLen) * 0.05 + (offset ? 2 : 0);
    candidates.push({ score, coords, maxEnd, offset, prefab: !!f.properties.prefab, glen, len, left, right, rightHand, leftHand, center });
  }
  let best = null;
  if (candidates.length) {
    const byScore = (a, b) => a.score - b.score;
    if (isOneWay) {
      // One-way carriageway: choose the right-hand side for the travel direction.
      const right = candidates.filter(c => c.rightHand).sort(byScore);
      const center = candidates.filter(c => c.center).sort(byScore);
      const any = candidates.slice().sort(byScore);
      best = right[0] || center[0] || any[0];
      if (right[0]) stats.rightHandOneWay++;
    } else {
      // Two-way edge. If both directional carriageways are present (L0Rn + LnR0),
      // the graph collapses them into one undirected edge but the route can be
      // travelled either way. Draw the route on the road axis between them so it
      // never sits on the oncoming carriageway.
      const center = candidates.filter(c => c.center).sort(byScore);
      const right = candidates.filter(c => c.rightHand).sort(byScore);
      const left = candidates.filter(c => c.leftHand).sort(byScore);
      if (center.length) {
        best = center[0];
      } else if (right.length && left.length && right.length + left.length === candidates.length) {
        const rc = right[0], lc = left[0];
        if (Math.abs((rc.left + rc.right) - (lc.left + lc.right)) <= 1) {
          best = { ...rc, coords: averagePolylines(rc.coords, lc.coords), averaged: true };
          stats.averagedDualCarriageways++;
        } else {
          best = rc;
        }
      } else {
        best = candidates.slice().sort(byScore)[0];
      }
    }
  }
  if (!best) { stats.endpointRejected++; continue; }
  const interior = best.coords.slice(1, -1);
  // Ignore degenerate candidate points that duplicate the endpoints.
  const clean = [];
  for (const p of interior) {
    if (clean.length && Math.hypot(p[0] - clean[clean.length - 1][0], p[1] - clean[clean.length - 1][1]) < 0.05) continue;
    clean.push(p);
  }
  records.push({ e, off: points.length / 2, count: clean.length });
  for (const p of clean) points.push(p[0], p[1]);
  stats.records++;
  stats.points += clean.length;
  if (best.prefab) stats.byKind.prefab++; else stats.byKind.road++;
  if (stats.records % 20000 === 0) log(`edges ${e}, records ${stats.records}, points ${stats.points}`);
}
log(`matched records ${stats.records}, points ${stats.points}`);

// Prefab edges without a direct UID match: follow the actual drawn prefab road
// strings through feature endpoints (A -> centre -> B) instead of a smoothed
// game navCurve or a straight fallback.
const parserPrefabs = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-prefabs.json'), 'utf8'));
const matchedEdges = new Set(records.map(r => r.e));
const prefabPaths = buildPrefabPaths({
  skip: vec, graph, nodeUids, parserNodes, parserPrefabs,
  hasOverlay: (e) => matchedEdges.has(e),
  ets2FromLngLat: (lng, lat) => ets2FromLngLat(lng, lat),
});
let fallbackRecords = 0, fallbackPoints = 0;
for (const [e, interior] of prefabPaths) {
  records.push({ e, off: points.length / 2, count: interior.length });
  for (const p of interior) points.push(p[0], p[1]);
  fallbackRecords++;
  fallbackPoints += interior.length;
}
stats.fallback = { records: fallbackRecords, points: fallbackPoints };
log(`prefab fallback records ${fallbackRecords}, points ${fallbackPoints}`);

// Sort records by edge and rebuild the point array in the same order (the
// binary decoder requires ascending edges and monotonic offsets).
for (const r of records) r.oldOff = r.off;
records.sort((a, b) => a.e - b.e);
{
  const oldPoints = points;
  const newPoints = [];
  for (const r of records) {
    r.off = newPoints.length / 2;
    const start = r.oldOff * 2;
    for (let i = 0; i < r.count; i++) {
      newPoints.push(oldPoints[start + 2 * i], oldPoints[start + 2 * i + 1]);
    }
  }
  points = newPoints;
}

// Binary layout:
//   magic 'TDVG' (4 bytes), u32 version=1, u32 nEdges, u32 nRecords, u32 nPoints
//   u32 edgeIndex[nRecords]                 (ascending)
//   u32 pointOffset[nRecords + 1]           (indices into points, not components)
//   i32 x10[nPoints], i32 y10[nPoints]      (game metres * 10)
// All values little-endian, records sorted by edge index.
const headerSize = 20;
const recSize = 4;
const offSize = 4;
const byteLength = headerSize + records.length * recSize + (records.length + 1) * offSize + (points.length / 2) * 4 * 2;
const buf = Buffer.alloc(byteLength);
buf.write('TDVG', 0, 'ascii');
let o = 4;
buf.writeUInt32LE(1, o); o += 4;
buf.writeUInt32LE(graph.edges.length, o); o += 4;
buf.writeUInt32LE(records.length, o); o += 4;
buf.writeUInt32LE(points.length / 2, o); o += 4;
for (const r of records) { buf.writeUInt32LE(r.e, o); o += 4; }
for (const r of records) { buf.writeUInt32LE(r.off, o); o += 4; }
buf.writeUInt32LE(points.length / 2, o); o += 4;
for (let i = 0; i < points.length; i += 2) {
  buf.writeInt32LE(Math.round(points[i] * 10), o); o += 4;
  buf.writeInt32LE(Math.round(points[i + 1] * 10), o); o += 4;
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, buf);
const report = {
  generatedAt: new Date().toISOString(),
  sourceVec: 'research/map-audit/tmp/vec-skip/ets2.geojson',
  sourceGraph: 'research/map-vanilla/work/local_ets2/route-graph-local_ets2.json',
  overlayFile: 'data/maps/local_ets2/route-graph-local_ets2-geometry.bin',
  bytes: byteLength,
  stats,
  candidateRule: {
    endpoints: 'both graph nodes mapped to parser UIDs; vec feature must have both same UIDs',
    maxEndpointErrorGameMetres: MAX_ENDPOINT_ERROR,
    preference: 'endpoint fit, then geometry length close to graph edge length, then offset 0; right-hand split carriageway (leftLanes 0) preferred',
  },
};
fs.writeFileSync(path.join(here, 'report.json'), JSON.stringify(report, null, 2));
log(`wrote ${outFile} (${(byteLength / 1048576).toFixed(2)} MB)`);
log(JSON.stringify(stats));
