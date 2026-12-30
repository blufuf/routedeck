// TruckDash route-graph binary loader and standalone router (no dependencies).
//
// Formats (reverse-engineered from TruckDash webcache/app/app.js + pure.js):
//   route-graph-<variant>-v3.bin : "TDRG" v3 (magic 54 44 52 47, LE version=3)
//   route-graph-<variant>.bin    : "TDRG" v2 (same base layout, no shifts)
//   route-graph-<variant>-times.bin   : "TDTS" v1, Int8[nEdges] deciseconds
//   route-graph-<variant>-prefabs.bin : "TDPF" v1, Uint8[nEdges] prefab colours
//   route-graph-<variant>-lanes.bin   : "TDLN" v1 (lane arrows per directed edge)
//
// All coordinates are the game's world x/z in metres (decimetres / 10 in the
// file). Edge flags: bit0 = ferry/train, bit1 = one-way (only a -> b).
import fs from 'node:fs';
import path from 'node:path';
import { ets2ToLngLat } from './ets2-projection.mjs';

export const ROUTE_GRAPH_LEGACY_MAGIC = 0x54445247; // 'TDRG'
const MIN_REAL_COMPONENT_NODES = 300;
const MAX_SPEED_MS = 90 / 3.6;
const ROUTE_TIE_S_PER_M = 1e-3;
const ROUTE_SHORT_M_PER_S = 4;

const align4 = (v) => (v + 3) & ~3;

export function decodeRouteGraphBin(ab) {
  const dv = new DataView(ab);
  if (dv.getUint32(0, false) !== ROUTE_GRAPH_LEGACY_MAGIC) throw new Error('not a TDRG route graph');
  const version = dv.getUint32(4, true);
  if (version !== 2 && version !== 3) throw new Error(`unsupported TDRG version ${version}`);
  const n = dv.getUint32(8, true), ne = dv.getUint32(12, true), nMid = dv.getUint32(16, true), nComp = dv.getUint32(20, true);
  let off = 24;
  const take = (Ctor, count) => {
    const a = new Ctor(ab, off, count);
    off = align4(off + count * Ctor.BYTES_PER_ELEMENT);
    return a;
  };
  const nodesDm = take(Int32Array, n * 2);
  const edgeA = take(Uint32Array, ne);
  const edgeB = take(Uint32Array, ne);
  const edgeDm = take(Uint32Array, ne);
  const edgeS = take(Uint16Array, ne);
  const edgeF = take(Uint8Array, ne);
  const midOff = take(Uint32Array, ne + 1);
  const midDelta = take(Int32Array, nMid * 2);
  let shiftA = null, shiftB = null, edgeG = null;
  if (version === 3) {
    take(Uint8Array, n);          // degree (recomputed below)
    take(Int32Array, n);          // componentId (recomputed below)
    take(Uint32Array, nComp);     // componentSize (recomputed below)
    shiftA = take(Int8Array, ne); // half-metres, tip A
    shiftB = take(Int8Array, ne); // half-metres, tip B
    if (ab.byteLength - off >= ne) edgeG = take(Uint8Array, ne); // DLC guard per edge
  }
  const nodes = new Float64Array(n * 2);
  for (let i = 0; i < n * 2; i++) nodes[i] = nodesDm[i] / 10;
  const edgeM = new Float64Array(ne);
  for (let e = 0; e < ne; e++) edgeM[e] = edgeDm[e] / 10;
  const midXY = new Float64Array(nMid * 2);
  let px = 0, py = 0;
  for (let i = 0; i < nMid; i++) { px += midDelta[2 * i]; py += midDelta[2 * i + 1]; midXY[2 * i] = px / 10; midXY[2 * i + 1] = py / 10; }
  return { version, n, ne, nMid, nComp, nodes, edgeA, edgeB, edgeM, edgeS, edgeF, midOff, midXY, shiftA, shiftB, edgeG, bytesRead: off };
}

export function decodeTimesBin(ab, nNodes, nEdges) {
  if (!ab || ab.byteLength < 16 + nEdges) return null;
  const dv = new DataView(ab);
  if (dv.getUint32(0, false) !== 0x54445453 || dv.getUint32(4, true) !== 1) return null;
  if (dv.getUint32(8, true) !== nNodes || dv.getUint32(12, true) !== nEdges) return null;
  return new Int8Array(ab, 16, nEdges).slice();
}

export function decodePrefabsBin(ab, nNodes, nEdges) {
  if (!ab || ab.byteLength < 16 + nEdges) return null;
  const dv = new DataView(ab);
  if (dv.getUint32(0, false) !== 0x54445046 || dv.getUint32(4, true) !== 1) return null;
  if (dv.getUint32(8, true) !== nNodes || dv.getUint32(12, true) !== nEdges) return null;
  return new Uint8Array(ab, 16, nEdges).slice();
}

// "TDLN" v1: keys[n], lanes/mask/turn[n] (each padded to 4), arrows[8*n].
export function decodeLanesBin(ab, nNodes, nEdges) {
  if (!ab || ab.byteLength < 20) return null;
  const dv = new DataView(ab);
  if (dv.getUint32(0, false) !== 0x54444c4e || dv.getUint32(4, true) !== 1) return null;
  if (dv.getUint32(8, true) !== nNodes || dv.getUint32(12, true) !== nEdges) return null;
  const n = dv.getUint32(16, true);
  const pad = (k) => (k + 3) & ~3;
  let off = 20;
  if (ab.byteLength < off + 4 * n + 3 * pad(n) + 8 * n) return null;
  const keys = new Uint32Array(ab, off, n); off += 4 * n;
  const lanes = new Uint8Array(ab, off, n); off += pad(n);
  const mask = new Uint8Array(ab, off, n); off += pad(n);
  const turn = new Uint8Array(ab, off, n); off += pad(n);
  const arrows = new Uint8Array(ab, off, 8 * n);
  return { n, keys, lanes, mask, turn, arrows };
}

class MinHeap {
  constructor() { this.prio = []; this.val = []; }
  get size() { return this.val.length; }
  push(p, v) {
    const pr = this.prio, va = this.val; let i = va.length; pr.push(p); va.push(v);
    while (i > 0) { const par = (i - 1) >> 1; if (pr[par] <= pr[i]) break; [pr[par], pr[i]] = [pr[i], pr[par]]; [va[par], va[i]] = [va[i], va[par]]; i = par; }
  }
  pop() {
    const pr = this.prio, va = this.val; const top = va[0]; const lastP = pr.pop(), lastV = va.pop();
    if (va.length) {
      va[0] = lastV; pr[0] = lastP; let i = 0; const n = va.length;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let s = i;
        if (l < n && pr[l] < pr[s]) s = l;
        if (r < n && pr[r] < pr[s]) s = r;
        if (s === i) break;
        [pr[s], pr[i]] = [pr[i], pr[s]]; [va[s], va[i]] = [va[i], va[s]]; i = s;
      }
    }
    return top;
  }
}

const normAngle = (d) => ((d + 540) % 360) - 180;

function bearingOf(ax, az, bx, bz) {
  return (Math.atan2(bx - ax, -(bz - az)) * 180) / Math.PI;
}

/** In-memory directed road graph with A* routing. */
export class RouteGraph {
  constructor(decoded, opts = {}) {
    Object.assign(this, decoded);
    this.edgeT = opts.edgeT || null;
    this.prefabs = opts.prefabs || null;
    this.lanes = opts.lanes || null;
    this.source = opts.source || null;
    this._buildAdjacency();
  }

  static load(dataDir, prefix = 'route-graph-local_ets2') {
    const read = (suffix) => {
      const p = path.join(dataDir, suffix);
      return fs.existsSync(p) ? fs.readFileSync(p) : null;
    };
    const toAb = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const v3 = read(`${prefix}-v3.bin`);
    const legacy = read(`${prefix}.bin`);
    const primary = v3 && v3.length ? v3 : legacy;
    if (!primary) throw new Error(`route graph not found in ${dataDir} (${prefix}-v3.bin / ${prefix}.bin)`);
    const decoded = decodeRouteGraphBin(toAb(primary));
    let edgeT = null;
    const times = read(`${prefix}-times.bin`);
    if (times) edgeT = decodeTimesBin(toAb(times), decoded.n, decoded.ne);
    const prefabs = read(`${prefix}-prefabs.bin`);
    const lanes = read(`${prefix}-lanes.bin`);
    return new RouteGraph(decoded, {
      edgeT,
      prefabs: prefabs ? decodePrefabsBin(toAb(prefabs), decoded.n, decoded.ne) : null,
      lanes: lanes ? decodeLanesBin(toAb(lanes), decoded.n, decoded.ne) : null,
      source: v3 && v3.length ? `${prefix}-v3.bin` : `${prefix}.bin`,
    });
  }

  _buildAdjacency() {
    const { n, ne, edgeA, edgeB, edgeF } = this;
    const csr = new Uint32Array(n + 1);
    for (let e = 0; e < ne; e++) { csr[edgeA[e] + 1]++; if (!(edgeF[e] & 2)) csr[edgeB[e] + 1]++; }
    for (let i = 0; i < n; i++) csr[i + 1] += csr[i];
    const nDir = csr[n];
    const adjTo = new Uint32Array(nDir), adjEdge = new Uint32Array(nDir), adjRev = new Uint8Array(nDir);
    const fill = csr.slice(0, n);
    for (let e = 0; e < ne; e++) {
      const a = edgeA[e], b = edgeB[e];
      let k = fill[a]++; adjTo[k] = b; adjEdge[k] = e; adjRev[k] = 0;
      if (!(edgeF[e] & 2)) { k = fill[b]++; adjTo[k] = a; adjEdge[k] = e; adjRev[k] = 1; }
    }
    this.csr = csr; this.adjTo = adjTo; this.adjEdge = adjEdge; this.adjRev = adjRev; this.nDir = nDir;

    // Undirected neighbours (topological connectivity, ignores one-way).
    const ucsr = new Uint32Array(n + 1);
    for (let e = 0; e < ne; e++) { ucsr[edgeA[e] + 1]++; ucsr[edgeB[e] + 1]++; }
    for (let i = 0; i < n; i++) ucsr[i + 1] += ucsr[i];
    const uto = new Uint32Array(ucsr[n]);
    const ufill = ucsr.slice(0, n);
    for (let e = 0; e < ne; e++) { uto[ufill[edgeA[e]]++] = edgeB[e]; uto[ufill[edgeB[e]]++] = edgeA[e]; }

    // degree = number of distinct undirected neighbours (TruckDash: >= 3 => junction)
    const degree = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const start = ucsr[i], end = ucsr[i + 1]; let d = 0;
      for (let k = start; k < end; k++) {
        let seen = false;
        for (let j = start; j < k; j++) if (uto[j] === uto[k]) { seen = true; break; }
        if (!seen) d++;
      }
      degree[i] = Math.min(255, d);
    }
    // Connected components of the undirected graph.
    const componentId = new Int32Array(n).fill(-1);
    const sizes = [];
    const stack = new Uint32Array(n);
    for (let s = 0; s < n; s++) {
      if (componentId[s] !== -1) continue;
      const id = sizes.length; let size = 0, top = 0; stack[top++] = s; componentId[s] = id;
      while (top) {
        const cur = stack[--top]; size++;
        for (let k = ucsr[cur]; k < ucsr[cur + 1]; k++) { const nb = uto[k]; if (componentId[nb] === -1) { componentId[nb] = id; stack[top++] = nb; } }
      }
      sizes.push(size);
    }
    const componentSize = Uint32Array.from(sizes);
    let giantComponent = 0;
    for (let c = 1; c < componentSize.length; c++) if (componentSize[c] > componentSize[giantComponent]) giantComponent = c;
    this.degree = degree; this.componentId = componentId; this.componentSize = componentSize; this.giantComponent = giantComponent;

    // --edgeStats (diagnostics)
    let ferryEdges = 0, oneWay = 0, zeroM = 0;
    for (let e = 0; e < ne; e++) { if (edgeF[e] & 1) ferryEdges++; if (edgeF[e] & 2) oneWay++; if (!(this.edgeM[e] > 0)) zeroM++; }
    this.edgeStats = { ferryEdges, oneWay, zeroM };
  }

  /** Nearest node, optionally restricted. Returns {node, distance, x, z} or null. */
  nearestNode(x, z, { real = true, onlyComponent = -1 } = {}) {
    const { n, nodes, componentId, componentSize } = this;
    let best = -1, bestD2 = Infinity;
    for (let i = 0; i < n; i++) {
      const comp = componentId[i];
      if (onlyComponent !== -1) { if (comp !== onlyComponent) continue; }
      else if (real && componentSize[comp] < MIN_REAL_COMPONENT_NODES) continue;
      const dx = nodes[2 * i] - x, dz = nodes[2 * i + 1] - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    if (best < 0) return null;
    return { node: best, distance: Math.sqrt(bestD2), x: nodes[2 * best], z: nodes[2 * best + 1] };
  }

  /** True if node lies in a "real" component (>= 300 nodes). */
  isRealNode(node) {
    if (node < 0 || node >= this.n) return false;
    return this.componentSize[this.componentId[node]] >= MIN_REAL_COMPONENT_NODES;
  }

  /** A* route between two world points (x east, z south, metres). */
  route(fromX, fromZ, toX, toZ, opts = {}) {
    const profile = opts.profile === 'shortest' ? 'shortest' : 'fastest';
    const byTime = profile !== 'shortest';
    const { nodes, csr, adjTo, adjEdge, edgeM, edgeS, edgeT, edgeF, degree, componentId } = this;
    const startSnap = this.nearestNode(fromX, fromZ, { real: true });
    let endSnap = this.nearestNode(toX, toZ, { real: true });
    if (!startSnap) {
      // No real-sized component at all: fall back to any node.
      const s = this.nearestNode(fromX, fromZ, { real: false });
      const e = this.nearestNode(toX, toZ, { real: false });
      if (!s || !e) return null;
      return this._routeNodes(s, e, byTime, opts, [fromX, fromZ], [toX, toZ]);
    }
    if (!endSnap) return null;
    let snappedToStartComponent = false;
    if (componentId[startSnap.node] !== componentId[endSnap.node]) {
      const e2 = this.nearestNode(toX, toZ, { real: false, onlyComponent: componentId[startSnap.node] });
      if (!e2) return null;
      endSnap = e2; snappedToStartComponent = true;
    }
    const res = this._routeNodes(startSnap, endSnap, byTime, opts, [fromX, fromZ], [toX, toZ]);
    if (res) { res.snappedToStartComponent = snappedToStartComponent; res.originSnapDistance = startSnap.distance; }
    return res;
  }

  _routeNodes(startSnap, endSnap, byTime, opts, from = null, to = null) {
    const { nodes, csr, adjTo, adjEdge, adjRev, edgeM, edgeS, edgeT, edgeF, degree } = this;
    const n = this.n;
    const startIdx = startSnap.node, endIdx = endSnap.node;
    const secOf = (e) => edgeS[e] + (edgeT ? edgeT[e] / 10 : 0);
    const costOf = (e) => byTime ? secOf(e) + edgeM[e] * ROUTE_TIE_S_PER_M : edgeM[e] + secOf(e) * ROUTE_SHORT_M_PER_S;
    const maxSpeed = opts.maxSpeedKmh ? opts.maxSpeedKmh / 3.6 : MAX_SPEED_MS;
    const heuristic = (i) => {
      const d = Math.hypot(nodes[2 * i] - nodes[2 * endIdx], nodes[2 * i + 1] - nodes[2 * endIdx + 1]);
      return byTime ? d / maxSpeed : d * (1 + ROUTE_SHORT_M_PER_S / maxSpeed);
    };

    const gScore = new Float64Array(n).fill(Infinity);
    const cameNode = new Int32Array(n).fill(-1);
    const cameEdge = new Int32Array(n).fill(-1);
    const cameRev = new Uint8Array(n);
    const state = new Uint8Array(n); // 0 unseen, 1 open, 2 closed
    const open = new MinHeap();
    gScore[startIdx] = 0; open.push(heuristic(startIdx), startIdx); state[startIdx] = 1;
    let found = false;
    while (open.size > 0) {
      const current = open.pop();
      if (state[current] === 2) continue;
      state[current] = 2;
      if (current === endIdx) { found = true; break; }
      const g = gScore[current];
      for (let k = csr[current]; k < csr[current + 1]; k++) {
        const nb = adjTo[k];
        if (state[nb] === 2) continue;
        const e = adjEdge[k];
        const tentative = g + costOf(e);
        if (tentative < gScore[nb]) {
          gScore[nb] = tentative; cameNode[nb] = current; cameEdge[nb] = e; cameRev[nb] = adjRev[k];
          open.push(tentative + heuristic(nb), nb); state[nb] = 1;
        }
      }
    }
    if (!found) return null;

    // Reconstruct nodes path and edges.
    const pathNodes = [];
    for (let cur = endIdx; cur !== -1; cur = cameNode[cur]) pathNodes.push(cur);
    pathNodes.reverse();
    const edges = [];
    for (let i = 1; i < pathNodes.length; i++) edges.push(cameEdge[pathNodes[i]]);

    // Expand geometry: node, [midpoints], node, ...
    const points = [];
    const pushPoint = (x, z, node, edge) => points.push({ x, z, lng: 0, lat: 0, node, edge, ferry: edge != null && (edgeF[edge] & 1) === 1 });
    const startNode = pathNodes[0];
    pushPoint(nodes[2 * startNode], nodes[2 * startNode + 1], startNode, null);
    for (let i = 1; i < pathNodes.length; i++) {
      const prev = pathNodes[i - 1], cur = pathNodes[i];
      // find the directed arc that was actually used (cameEdge/cameRev stored on cur)
      const e = cameEdge[cur], rev = cameRev[cur] === 1;
      // Verify prev is the tail of this directed arc; if not, locate by scanning.
      let revUsed = rev, eUsed = e;
      if ((rev ? this.edgeB[e] : this.edgeA[e]) !== prev) {
        // Defensive: pick the arc prev -> cur (first match).
        let foundArc = -1;
        for (let k = csr[prev]; k < csr[prev + 1]; k++) if (adjTo[k] === cur) { foundArc = k; break; }
        if (foundArc >= 0) { eUsed = adjEdge[foundArc]; revUsed = adjRev[foundArc] === 1; }
      }
      const m0 = this.midOff[eUsed], m1 = this.midOff[eUsed + 1];
      if (!revUsed) for (let m = m0; m < m1; m++) pushPoint(this.midXY[2 * m], this.midXY[2 * m + 1], null, eUsed);
      else for (let m = m1 - 1; m >= m0; m--) pushPoint(this.midXY[2 * m], this.midXY[2 * m + 1], null, eUsed);
      pushPoint(nodes[2 * cur], nodes[2 * cur + 1], cur, eUsed);
    }
    for (const p of points) { const ll = ets2ToLngLat(p.x, p.z); p.lng = ll[0]; p.lat = ll[1]; }

    let distanceMeters = 0, timeSeconds = 0, ferryMeters = 0, geometryMeters = 0;
    for (const e of edges) { distanceMeters += edgeM[e]; timeSeconds += secOf(e); if (edgeF[e] & 1) ferryMeters += edgeM[e]; }
    for (let i = 1; i < points.length; i++) geometryMeters += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);

    const steps = buildSteps(points, degree, edgeF);
    const polyline = points.map(p => [p.lng, p.lat]);
    return {
      profile: byTime ? 'fastest' : 'shortest',
      points,
      polyline,
      edges,
      steps,
      distanceMeters,
      geometryMeters,
      ferryMeters,
      timeSeconds,
      roadTimeSeconds: timeSeconds, // graph model travel time
      start: { x: from ? from[0] : startSnap.x, z: from ? from[1] : startSnap.z, lng: ets2ToLngLat(from ? from[0] : startSnap.x, from ? from[1] : startSnap.z)[0], lat: ets2ToLngLat(from ? from[0] : startSnap.x, from ? from[1] : startSnap.z)[1] },
      end: { x: to ? to[0] : endSnap.x, z: to ? to[1] : endSnap.z, lng: ets2ToLngLat(to ? to[0] : endSnap.x, to ? to[1] : endSnap.z)[0], lat: ets2ToLngLat(to ? to[0] : endSnap.x, to ? to[1] : endSnap.z)[1] },
      snappedStart: { node: startSnap.node, x: startSnap.x, z: startSnap.z, distanceMeters: startSnap.distance },
      snappedEnd: { node: endSnap.node, x: endSnap.x, z: endSnap.z, distanceMeters: endSnap.distance },
      snappedToStartComponent: false,
      nodesUsed: pathNodes.length,
    };
  }
}

/** Basic maneuver list: depart, turns at junctions (degree >= 3), arrive. */
function buildSteps(points, degree, edgeF) {
  if (!points.length) return [];
  // cumulative geometric distance
  const cum = new Float64Array(points.length);
  for (let i = 1; i < points.length; i++) cum[i] = cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  const steps = [{ index: 0, type: 'depart', direction: null, angleDeg: 0, distanceMeters: 0, cumDistanceMeters: 0, x: points[0].x, z: points[0].z, lng: points[0].lng, lat: points[0].lat, node: points[0].node }];
  let lastStepIndex = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    if (p.node == null || degree[p.node] < 3) continue;
    if (p.ferry) continue; // no turn announcements on ferries
    // previous/next geometrically distinct point
    let a = i - 1; while (a > 0 && points[a].x === p.x && points[a].z === p.z) a--;
    let b = i + 1; while (b < points.length - 1 && points[b].x === p.x && points[b].z === p.z) b++;
    if (a === i || b === i) continue;
    if (points[a].ferry || points[b].ferry) continue;
    const hin = bearingOf(points[a].x, points[a].z, p.x, p.z);
    const hout = bearingOf(p.x, p.z, points[b].x, points[b].z);
    const delta = normAngle(hout - hin);
    const abs = Math.abs(delta);
    if (abs < 22) continue;
    const type = abs >= 160 ? 'uturn' : abs >= 110 ? 'sharp' : abs >= 45 ? 'turn' : 'slight';
    steps.push({ index: i, type, direction: delta > 0 ? 'right' : 'left', angleDeg: Math.round(delta * 10) / 10, distanceMeters: cum[i] - cum[lastStepIndex], cumDistanceMeters: cum[i], x: p.x, z: p.z, lng: p.lng, lat: p.lat, node: p.node });
    lastStepIndex = i;
  }
  const last = points[points.length - 1];
  steps.push({ index: points.length - 1, type: 'arrive', direction: null, angleDeg: 0, distanceMeters: cum[cum.length - 1] - cum[lastStepIndex], cumDistanceMeters: cum[cum.length - 1], x: last.x, z: last.z, lng: last.lng, lat: last.lat, node: last.node });
  return steps;
}
