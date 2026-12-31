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
  const pad = (k) => (k + 3) & ~3;
  const color = new Uint8Array(ab, 16, nEdges).slice();
  // Optional sections follow the colour array: "TDRB" (edges of prefabs whose
  // description is a roundabout), then "TDSG" (traffic lights / level crossings).
  let roundabout = null;
  const rb = 16 + pad(nEdges);
  if (ab.byteLength >= rb + 8 && dv.getUint32(rb, false) === 0x54445242) {
    const n = dv.getUint32(rb + 4, true);
    if (n === nEdges && ab.byteLength >= rb + 8 + n) roundabout = new Uint8Array(ab, rb + 8, n).slice();
  }
  return { color, roundabout };
}

/**
 * Full road geometry overlay ("TDVG" v1):
 *   u32 version, u32 nEdges, u32 nRecords, u32 nPoints;
 *   u32 edgeIndex[nRecords]; u32 pointOffset[nRecords + 1];
 *   i32 x10[nPoints], i32 y10[nPoints] (game metres * 10).
 * The overlay is generated from the same vec road lines the map draws, so a
 * route edge can follow the real curve instead of the coarse graph chord.
 */
export function decodeGeometryOverlay(ab, nEdges) {
  if (!ab || ab.byteLength < 20) return null;
  const dv = new DataView(ab);
  if (dv.getUint32(0, false) !== 0x54445647 || dv.getUint32(4, true) !== 1) return null;
  if (dv.getUint32(8, true) !== nEdges) return null;
  const nRecords = dv.getUint32(12, true), nPoints = dv.getUint32(16, true);
  const need = 20 + 4 * nRecords + 4 * (nRecords + 1) + 8 * nPoints;
  if (ab.byteLength < need) return null;
  let off = 20;
  const edgeIndex = new Uint32Array(ab, off, nRecords).slice(); off += 4 * nRecords;
  const pointOff = new Uint32Array(ab, off, nRecords + 1).slice(); off += 4 * (nRecords + 1);
  const points = new Float64Array(nPoints * 2);
  for (let i = 0; i < nPoints * 2; i++) points[i] = dv.getInt32(off + 4 * i, true) / 10;
  let prev = -1;
  for (let r = 0; r < nRecords; r++) {
    if (edgeIndex[r] <= prev || edgeIndex[r] >= nEdges) return null;
    if (pointOff[r + 1] < pointOff[r] || pointOff[r + 1] > nPoints) return null;
    prev = edgeIndex[r];
  }
  if (pointOff[0] !== 0 || pointOff[nRecords] !== nPoints) return null;
  return { nEdges, nRecords, nPoints, edgeIndex, pointOff, points };
}

/** Replace graph midpoints by the full vec geometry where an overlay record exists. */
export function applyGeometryOverlay(graph, ov) {
  if (!ov || ov.nEdges !== graph.ne) return false;
  const recOf = new Int32Array(graph.ne).fill(-1);
  for (let r = 0; r < ov.nRecords; r++) recOf[ov.edgeIndex[r]] = r;
  let total = 0;
  for (let e = 0; e < graph.ne; e++) {
    const r = recOf[e];
    total += r >= 0 ? ov.pointOff[r + 1] - ov.pointOff[r] : graph.midOff[e + 1] - graph.midOff[e];
  }
  const newOff = new Uint32Array(graph.ne + 1);
  const newXY = new Float64Array(total * 2);
  let p = 0;
  for (let e = 0; e < graph.ne; e++) {
    const r = recOf[e];
    if (r >= 0) {
      const a = ov.pointOff[r], b = ov.pointOff[r + 1];
      for (let i = a; i < b; i++, p++) {
        newXY[2 * p] = ov.points[2 * i];
        newXY[2 * p + 1] = ov.points[2 * i + 1];
      }
    } else {
      const a = graph.midOff[e], b = graph.midOff[e + 1];
      for (let i = a; i < b; i++, p++) {
        newXY[2 * p] = graph.midXY[2 * i];
        newXY[2 * p + 1] = graph.midXY[2 * i + 1];
      }
    }
    newOff[e + 1] = p;
  }
  graph.midOff = newOff;
  graph.midXY = newXY;
  graph.nMid = p;
  return true;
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
    // decodePrefabsBin returns { color, roundabout }; keep accepting a bare
    // colour array for callers that construct a graph manually (tests).
    const pd = opts.prefabs || null;
    this.prefabs = pd && pd.color ? pd.color : pd;
    this.prefabRoundabout = pd && pd.roundabout ? pd.roundabout : null;
    this.sharedPrefabNodes = opts.sharedPrefabNodes || null;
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
    const geometry = read(`${prefix}-geometry.bin`);
    if (geometry) {
      const ov = decodeGeometryOverlay(toAb(geometry), decoded.ne);
      if (ov) applyGeometryOverlay(decoded, ov);
    }
    let edgeT = null;
    const times = read(`${prefix}-times.bin`);
    if (times) edgeT = decodeTimesBin(toAb(times), decoded.n, decoded.ne);
    const prefabs = read(`${prefix}-prefabs.bin`);
    const lanes = read(`${prefix}-lanes.bin`);
    const sharedNodes = read(`${prefix}-shared-nodes.json`);
    let sharedPrefabNodes = null;
    if (sharedNodes) {
      try { sharedPrefabNodes = new Set(JSON.parse(sharedNodes.toString('utf8'))); } catch { sharedPrefabNodes = null; }
    }
    return new RouteGraph(decoded, {
      edgeT,
      prefabs: prefabs ? decodePrefabsBin(toAb(prefabs), decoded.n, decoded.ne) : null,
      lanes: lanes ? decodeLanesBin(toAb(lanes), decoded.n, decoded.ne) : null,
      sharedPrefabNodes,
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

    const steps = buildSteps(points, this);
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

// Graph-aware maneuver detection parameters (world metres / degrees).
const STEP_LOOK_M = 10;            // heading is measured this far along an edge from the junction
const STEP_EXIT_MAX_DEG = 70;       // at a real junction a gentle branch = keep/exit, a sharp one = turn
const STEP_EXIT_MERGE_M = 70;       // consecutive same-side exit steps closer than this are one junction
const STEP_MAINLINE_TOL_DEG = 2;    // another branch must be at least this much straighter than the chosen one
const STEP_LOOP_AHEAD_M = 160;      // look this far ahead for a loop ramp ...
const STEP_LOOP_MIN_TURN = 100;     // ... with at least this much cumulative heading change
const STEP_LOOP_CHORD_RATIO = 0.65; // ... and coming back close to the junction (chord / path length)
const STEP_FINAL_TURN_M = 150;      // an exit-like step this close to the route end is the entrance turn
const STEP_HIGHWAY_MIN_SPEED_KPH = 70; // incoming edge must be at least this fast to call the branch an exit
const STEP_URBAN_RADIUS_M = 500;    // dense junction network around a node means city / industrial zone
const STEP_URBAN_JUNCTIONS_MIN = 15;
const PREFAB_EXIT_RADIUS_M = 40;    // ring exit nodes this close to the prefab run polyline count as passed exits
const RING_MAX_PERIMETER = 380;     // largest roundabout ring accepted
const RING_MAX_NODES = 16; // ring chains may contain many degree-2 nodes (Firenze ring has 12 nodes)
const RING_RADIUS_MIN = 8, RING_RADIUS_MAX = 90, RING_DEV_MAX = 0.3;

/**
 * Build the maneuver list for a route.
 *
 * A maneuver only exists where the route makes a DECISION in the road graph:
 *  - at a junction (`degree >= 3`) the route changes to another edge and there is at least one
 *    other outgoing branch besides the way back and the chosen edge (a real fork / exit / turn);
 *  - the route reverses along the same edge (dead end / explicit U-turn);
 *  - the route enters and leaves a small circular cycle of junctions (roundabout).
 *
 * Plain curvature is NOT a maneuver: a road that simply bends (degree-2 nodes, prefab midpoints
 * with no outgoing alternative) never produces a step, however sharp the bend is. This is
 * intentional — the card must stay silent on a single road until the next real junction.
 *
 * At a real fork the kind is decided by comparing the chosen branch with the STRAIGHTEST
 * alternative (the continuation of the mainline):
 *  - route leaves the mainline onto a branch (an alternative is at least 2° straighter than the
 *    chosen arc) with |delta| ≤ 70° → `exit` right/left ("Держитесь правее/левее, съезд"), even
 *    when the branch initially goes almost straight (|delta| < 22°) or later loops;
 *  - route follows the straightest branch → mainline: no exit (gentle bends are not maneuvers);
 *  - a branch that loops back to the junction (cloverleaf / loop ramp) → `exit` even when its
 *    initial heading is almost collinear with the mainline; never `uturn`;
 *  - |delta| > 70° → `turn` / `sharp` / `uturn` (true reverse only).
 *
 * Roundabouts are detected from the graph (a short circular cycle of nodes, including degree-2
 * nodes of the ring chain; only entry/exit nodes may have degree 3+). The entry step
 * gets `type: 'roundabout'` and `exitNumber: N`, where N counts the exits passed along the
 * direction of travel, including the exit taken.
 *
 * Coordinates are ETS2 world x/z (east+, south+), the map is north-up. Bearing grows clockwise,
 * therefore a positive delta (hout - hin) is RIGHT and a negative one is LEFT.
 *
 * `graph` is the RouteGraph instance (adjacency, degrees, nodes, edge midpoints).
 * Exported for unit tests (research/nav-fix).
 */
export function buildSteps(points, graph) {
  if (!points.length) return [];
  const n = points.length;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  const total = cum[n - 1] || 0;
  const makeStep = (i, extra) => ({
    index: i, distanceMeters: 0, cumDistanceMeters: cum[i],
    x: points[i].x, z: points[i].z, lng: points[i].lng, lat: points[i].lat, node: points[i].node,
    ...extra,
  });
  const out = [makeStep(0, { type: 'depart', direction: null, angleDeg: 0 })];
  if (n === 1) return [...out, makeStep(0, { type: 'arrive', direction: null, angleDeg: 0 })];

  const hasGraph = graph && graph.csr && graph.adjTo && graph.adjEdge && graph.degree && graph.nodes;
  const moves = hasGraph && total > 0 ? detectJunctionManeuvers(points, cum, total, graph) : [];
  for (const m of moves) out.push(makeStep(m.index, {
    type: m.type, direction: m.direction, angleDeg: m.angleDeg,
    ...(m.exitNumber != null ? { exitNumber: m.exitNumber } : {}),
  }));
  const last = n - 1;
  if (last > 0) out.push(makeStep(last, { type: 'arrive', direction: null, angleDeg: 0 }));
  // Leg lengths in world metres from the previous maneuver (kept for diagnostics / old clients).
  for (let k = 1; k < out.length; k++) out[k].distanceMeters = out[k].cumDistanceMeters - out[k - 1].cumDistanceMeters;
  return out;
}

/** Heading of the first `dist` metres of a directed graph arc (node -> adjacent node). */
function arcHeading(graph, node, arcIndex, dist = STEP_LOOK_M) {
  const { adjEdge, adjTo, adjRev, midOff, midXY, nodes } = graph;
  const e = adjEdge[arcIndex], rev = adjRev[arcIndex] === 1;
  const nx = nodes[2 * node], nz = nodes[2 * node + 1];
  const xs = [], zs = [];
  if (!rev) for (let m = midOff[e]; m < midOff[e + 1]; m++) { xs.push(midXY[2 * m]); zs.push(midXY[2 * m + 1]); }
  else for (let m = midOff[e + 1] - 1; m >= midOff[e]; m--) { xs.push(midXY[2 * m]); zs.push(midXY[2 * m + 1]); }
  const nb = adjTo[arcIndex];
  xs.push(nodes[2 * nb]); zs.push(nodes[2 * nb + 1]);
  let acc = 0, px = nx, pz = nz;
  for (let j = 0; j < xs.length; j++) {
    const len = Math.hypot(xs[j] - px, zs[j] - pz);
    if (acc + len >= dist && len > 0) {
      const f = (dist - acc) / len;
      return bearingOf(nx, nz, px + (xs[j] - px) * f, pz + (zs[j] - pz) * f);
    }
    acc += len; px = xs[j]; pz = zs[j];
  }
  return bearingOf(nx, nz, xs[xs.length - 1], zs[zs.length - 1]);
}

/** Does a small closed cycle of junctions look like a circular ring (roundabout)? */
export function ringGeometry(graph, cycleNodes, cycleEdges) {
  const xs = [], zs = [];
  for (const v of cycleNodes) { xs.push(graph.nodes[2 * v]); zs.push(graph.nodes[2 * v + 1]); }
  for (const e of cycleEdges) for (let m = graph.midOff[e]; m < graph.midOff[e + 1]; m++) { xs.push(graph.midXY[2 * m]); zs.push(graph.midXY[2 * m + 1]); }
  if (xs.length < 3) return null;
  let cx = 0, cz = 0;
  for (let i = 0; i < xs.length; i++) { cx += xs[i]; cz += zs[i]; }
  cx /= xs.length; cz /= zs.length;
  let radius = 0;
  for (let i = 0; i < xs.length; i++) radius += Math.hypot(xs[i] - cx, zs[i] - cz);
  radius /= xs.length;
  if (!(radius >= RING_RADIUS_MIN && radius <= RING_RADIUS_MAX)) return null;
  let dev = 0;
  for (let i = 0; i < xs.length; i++) dev = Math.max(dev, Math.abs(Math.hypot(xs[i] - cx, zs[i] - cz) - radius));
  if (dev > radius * RING_DEV_MAX) return null;
  return { cx, cz, radius };
}

function hasOffRingArc(graph, node, nodeSet) {
  for (let k = graph.csr[node]; k < graph.csr[node + 1]; k++) if (!nodeSet.has(graph.adjTo[k])) return true;
  return false;
}

/** Speed modelled by the graph for an edge (edgeM / (edgeS + edgeT/10)), km/h; NaN if unknown. */
function graphEdgeSpeedKph(graph, edge) {
  if (edge == null || !graph.edgeS) return NaN;
  const sec = graph.edgeS[edge] + (graph.edgeT ? graph.edgeT[edge] / 10 : 0);
  return sec > 0 && graph.edgeM[edge] > 0 ? (graph.edgeM[edge] / sec) * 3.6 : NaN;
}

/**
 * Number of graph junctions (degree >= 3) within STEP_URBAN_RADIUS_M of a node. A dense street
 * network means a city / industrial area where branches are ordinary turns, not highway exits.
 * Cached per node on the graph (routes share it).
 */
function junctionDensity(graph, node) {
  const cache = graph._junctionDensityCache || (graph._junctionDensityCache = new Map());
  if (cache.has(node)) return cache.get(node);
  const x = graph.nodes[2 * node], z = graph.nodes[2 * node + 1];
  const r2 = STEP_URBAN_RADIUS_M * STEP_URBAN_RADIUS_M;
  let count = 0;
  for (let v = 0; v < graph.n; v++) {
    if (v === node || graph.degree[v] < 3) continue;
    const dx = graph.nodes[2 * v] - x, dz = graph.nodes[2 * v + 1] - z;
    if (dx * dx + dz * dz <= r2) count++;
  }
  cache.set(node, count);
  return count;
}

/**
 * Find the roundabout ring that starts with the chosen outgoing arc of `startNode`.
 * Returns { nodeSet, cx, cz, radius } or null. Ring nodes may have degree 2: real roundabouts
 * are often modelled as chains like 163315(d3)-163324(d3)-163343(d2)-163337(d2)-... where only
 * the entry/exit nodes have degree 3. The cycle may therefore contain ANY node with degree >= 2,
 * and the circle check uses all nodes and midpoints of the whole chain. After finding one
 * circular cycle the node set is expanded to neighbouring junction nodes (degree >= 3) that
 * lie on the same circle (bounded by 2.4 × radius and short edges).
 */
export function findRoundaboutRing(graph, startNode, firstArc) {
  const { csr, adjEdge, adjTo, edgeM, degree } = graph;
  const firstNext = adjTo[firstArc], firstEdge = adjEdge[firstArc];
  if (degree[firstNext] < 2) return null;
  const pathNodes = [startNode, firstNext], pathEdges = [firstEdge];
  const visited = new Set(pathNodes);
  let states = 0, ring = null;
  const dfs = (cur, length) => {
    if (ring || states++ > 12000) return;
    for (let k = csr[cur]; k < csr[cur + 1]; k++) {
      const e = adjEdge[k], nb = adjTo[k];
      if (nb === startNode) {
        if (pathNodes.length >= 3) {
          const perimeter = length + edgeM[e];
          const geo = ringGeometry(graph, pathNodes, [...pathEdges, e]);
          if (geo) {
            let junctions = 0;
            for (const v of pathNodes) if (degree[v] >= 3) junctions++;
            // A ring consisting only of junctions is the classic roundabout. A ring that also
            // contains degree-2 chain nodes must be a real multi-node circle with several
            // junctions; this rejects tiny triangular slip loops (2 junctions + 1 degree-2 node)
            // that otherwise look circular enough.
            const classic = junctions === pathNodes.length && perimeter >= 80 && geo.radius >= 12;
            const mixedChain = junctions >= 3 && pathNodes.length >= 5 && perimeter >= 80 && geo.radius >= 12;
            if (classic || mixedChain) { ring = { ...geo, cycleNodes: pathNodes.slice() }; return; }
          }
        }
        continue;
      }
      if (degree[nb] < 2 || visited.has(nb) || pathNodes.length >= RING_MAX_NODES) continue;
      if (length + edgeM[e] > RING_MAX_PERIMETER) continue;
      visited.add(nb); pathNodes.push(nb); pathEdges.push(e);
      dfs(nb, length + edgeM[e]);
      if (ring) return;
      pathEdges.pop(); pathNodes.pop(); visited.delete(nb);
    }
  };
  dfs(firstNext, edgeM[firstEdge]);
  if (!ring) return null;

  // A real roundabout is often modelled with inner and outer lane nodes: collect them all.
  const nodeSet = new Set(ring.cycleNodes);
  const queue = ring.cycleNodes.slice();
  const maxR = ring.radius * 2.4;
  while (queue.length) {
    const v = queue.pop();
    for (let k = csr[v]; k < csr[v + 1]; k++) {
      const e = adjEdge[k], nb = adjTo[k];
      if (nodeSet.has(nb) || degree[nb] < 3 || edgeM[e] > 90) continue;
      if (Math.hypot(graph.nodes[2 * nb] - ring.cx, graph.nodes[2 * nb + 1] - ring.cz) > maxR) continue;
      let onRing = true;
      for (let m = graph.midOff[e]; m < graph.midOff[e + 1]; m++) {
        if (Math.hypot(graph.midXY[2 * m] - ring.cx, graph.midXY[2 * m + 1] - ring.cz) > maxR) { onRing = false; break; }
      }
      if (!onRing) continue;
      nodeSet.add(nb); queue.push(nb);
    }
  }
  ring.nodeSet = nodeSet;
  return ring;
}

/**
 * Runs of route edges that belong to a prefab roundabout (TDRB mark, graph.prefabRoundabout[e] = 1).
 * A run starts at the route point whose outgoing edge is the first marked edge and ends at the
 * route point reached by the last marked edge (the exit node, where the next edge is unmarked).
 */
function prefabRoundaboutRuns(points, graph) {
  const marks = graph.prefabRoundabout;
  if (!marks) return [];
  const runs = [], n = points.length;
  let i = 0;
  while (i < n - 1) {
    const e = points[i + 1] ? points[i + 1].edge : null;
    if (e == null || marks[e] !== 1) { i++; continue; }
    const start = i;
    let j = i + 1;
    while (j < n && points[j].edge != null && marks[points[j].edge] === 1) j++;
    runs.push({ start, end: j - 1, color: graph.prefabs ? graph.prefabs[e] : null });
    i = j;
  }
  return runs;
}

/**
 * Number of exits passed while traversing a prefab roundabout run.
 * Physical nodes of the ring are graph nodes connected by edges of the same prefab colour; an
 * exit is a ring node with an edge of another colour (including 0). The route's entry node is
 * not counted; the exit node and intermediate exit nodes lying next to the driven run polyline
 * (≤ PREFAB_EXIT_RADIUS_M) are counted. Falls back to 1 when nothing can be counted.
 */
function prefabRoundaboutExitCount(graph, points, run) {
  const color = run.color;
  const entryNode = points[run.start] ? points[run.start].node : null;
  const exitNode = points[run.end] ? points[run.end].node : null;
  if (color == null || !graph.prefabs || (entryNode == null && exitNode == null)) return 1;
  const ring = new Set(), queue = [];
  for (const v of [exitNode, entryNode]) if (v != null && !ring.has(v)) { ring.add(v); queue.push(v); }
  while (queue.length && ring.size < 500) {
    const v = queue.pop();
    for (let k = graph.csr[v]; k < graph.csr[v + 1]; k++) {
      const e = graph.adjEdge[k], nb = graph.adjTo[k];
      if (ring.has(nb) || graph.prefabs[e] !== color) continue;
      if (color === 0 && !(graph.prefabRoundabout && graph.prefabRoundabout[e] === 1)) continue;
      ring.add(nb); queue.push(nb);
    }
  }
  const distToRun = (x, z) => {
    let best = Infinity;
    for (let i = run.start + 1; i <= run.end; i++) {
      const a = points[i - 1], b = points[i];
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)));
    }
    return best;
  };
  let count = 0;
  for (const v of ring) {
    if (v === entryNode) continue;
    let external = false;
    for (let k = graph.csr[v]; k < graph.csr[v + 1]; k++) {
      if (graph.prefabs[graph.adjEdge[k]] !== color) { external = true; break; }
    }
    // An exit arm can be an attached prefab whose own nodes are not present in
    // the graph; the ring node is then shared with that prefab instance.
    if (!external && graph.sharedPrefabNodes?.has(v)) external = true;
    if (!external) continue;
    if (distToRun(graph.nodes[2 * v], graph.nodes[2 * v + 1]) <= PREFAB_EXIT_RADIUS_M) count++;
  }
  return Math.max(1, count);
}

/** Graph junction detection: returns [{index, type, direction, angleDeg, exitNumber?}]. */
function detectJunctionManeuvers(points, cum, total, graph) {
  const n = points.length;
  const { csr, adjEdge, adjTo, degree } = graph;
  const pointAt = (s) => {
    if (s <= 0) return points[0];
    if (s >= total) return points[n - 1];
    let lo = 0, hi = n - 1;
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const p = points[lo], q = points[lo + 1], len = cum[lo + 1] - cum[lo];
    const f = len > 0 ? (s - cum[lo]) / len : 0;
    return { x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f };
  };
  const nextNodeIndex = (from) => { for (let j = from + 1; j < n; j++) if (points[j].node != null) return j; return -1; };
  const prevNodeIndex = (from) => { for (let j = from - 1; j >= 0; j--) if (points[j].node != null) return j; return -1; };
  const findArc = (node, edge, target) => {
    for (let k = csr[node]; k < csr[node + 1]; k++) if (adjEdge[k] === edge && adjTo[k] === target) return k;
    return -1;
  };
  const loopInfo = (i) => {
    const remain = total - cum[i];
    if (remain < 50) return { isLoop: false, abs: 0, net: 0 };
    const sx = points[i].x, sz = points[i].z;
    let prevH = null, abs = 0, net = 0, minRatio = Infinity;
    const maxS = Math.min(STEP_LOOP_AHEAD_M, remain);
    for (let s = 0; s + 10 <= maxS + 1e-6; s += 10) {
      const a = pointAt(cum[i] + s), b = pointAt(cum[i] + s + 10);
      const h = bearingOf(a.x, a.z, b.x, b.z);
      if (prevH !== null) { const d = normAngle(h - prevH); abs += Math.abs(d); net += d; }
      prevH = h;
      const d = s + 10;
      if (d >= 50) minRatio = Math.min(minRatio, Math.hypot(b.x - sx, b.z - sz) / d);
    }
    return { isLoop: abs >= STEP_LOOP_MIN_TURN && minRatio <= STEP_LOOP_CHORD_RATIO, abs, net };
  };
  // Wide geometric look at the actual displayed polyline. Short prefab edges can
  // make the 10 m graph heading jump around; five vertices (~a few hundred metres)
  // shows whether the route really bends away from the road it came on.
  const geometryTurn = (i, look = 5) => {
    const a = points[Math.max(0, i - look)], b = points[i], c = points[Math.min(n - 1, i + look)];
    if (!a || !b || !c || a === b || b === c) return 0;
    return normAngle(bearingOf(b.x, b.z, c.x, c.z) - bearingOf(a.x, a.z, b.x, b.z));
  };

  // Prefab roundabout runs (TDRB): the geometric cycle finder cannot see these (parallel edges
  // between prefab nodes), so they are handled explicitly before any geometry-based detection.
  const prefabRuns = prefabRoundaboutRuns(points, graph);
  const prefabRunByStart = new Map(prefabRuns.map(r => [r.start, r]));
  const results = [];
  let skipUntil = prefabRuns.length && prefabRuns[0].start === 0 ? prefabRuns[0].end : -1;
  let lastExit = null;
  for (let i = 1; i < n - 1; i++) {
    if (i <= skipUntil) continue;
    const prefabRun = prefabRunByStart.get(i);
    if (prefabRun) {
      // Route starts already inside the ring (run.start === 0): no duplicate step at depart,
      // just skip the ring internals. Otherwise announce the roundabout at the entry node.
      results.push({
        index: i, type: 'roundabout', direction: null, angleDeg: 0,
        exitNumber: prefabRoundaboutExitCount(graph, points, prefabRun),
      });
      skipUntil = prefabRun.end;
      lastExit = null;
      continue;
    }
    const p = points[i];
    if (p.node == null || p.ferry) continue;
    const node = p.node;
    const nextNodeIdx = nextNodeIndex(i), prevNodeIdx = prevNodeIndex(i);
    if (nextNodeIdx < 0) continue;
    const inEdge = p.edge, outEdge = points[i + 1] ? points[i + 1].edge : null;
    if (inEdge == null || outEdge == null) continue;
    const prevNode = prevNodeIdx >= 0 ? points[prevNodeIdx].node : -1;
    const nextNode = points[nextNodeIdx].node;

    // Genuine reverse along the same edge: dead end / explicit U-turn (NOT a loop ramp).
    if (inEdge === outEdge) {
      results.push({ index: i, type: 'uturn', direction: null, angleDeg: 180 });
      lastExit = null;
      continue;
    }
    const chosenArc = findArc(node, outEdge, nextNode);
    if (chosenArc < 0) continue;

    // Roundabout: the route enters a small circular cycle of junctions and leaves it later.
    if (degree[node] >= 3) {
      const ring = findRoundaboutRing(graph, node, chosenArc);
      if (ring && prevNode >= 0 && !ring.nodeSet.has(prevNode)) {
        let j = nextNodeIdx, lastRing = i, exitCount = 0;
        while (j >= 0) {
          const rn = points[j].node;
          if (!ring.nodeSet.has(rn)) break;
          if (hasOffRingArc(graph, rn, ring.nodeSet)) exitCount++;
          lastRing = j;
          j = nextNodeIndex(j);
        }
        if (lastRing > i && exitCount > 0) {
          results.push({ index: i, type: 'roundabout', direction: null, angleDeg: 0, exitNumber: exitCount });
          skipUntil = lastRing;
          lastExit = null;
          continue;
        }
      }
    }

    // Seam between two different prefab pieces: when every forward branch at this
    // node belongs to the SAME next prefab, the driver is still inside one
    // interchange/yard complex. Its internal lane geometry is not a turn/exit
    // instruction; the real road action is announced at the prefab boundary.
    const inPrefab = graph.prefabs ? (graph.prefabs[inEdge] ?? 0) : 0;
    const outPrefab = graph.prefabs ? (graph.prefabs[outEdge] ?? 0) : 0;
    const prefabSeam = inPrefab !== 0 && outPrefab !== 0 && inPrefab !== outPrefab;
    if (prefabSeam) {
      let allForwardSamePrefab = true;
      for (let k = csr[node]; k < csr[node + 1]; k++) {
        const e = adjEdge[k], nb = adjTo[k];
        if (k === chosenArc) continue;
        if (e === inEdge && nb === prevNode) continue;
        if ((graph.prefabs ? (graph.prefabs[e] ?? 0) : 0) !== outPrefab) {
          allForwardSamePrefab = false;
          break;
        }
      }
      // A seam whose chosen route is geometrically almost straight is just an
      // internal lane/connector change. If the displayed route really bends away
      // (a genuine exit ramp), keep it for the normal exit/turn classification.
      if (allForwardSamePrefab && Math.abs(geometryTurn(i)) < 10) continue;
    }

    // Real fork: there must be an alternative outgoing arc besides the way back and the chosen one.
    const pb = pointAt(Math.max(0, cum[i] - Math.min(STEP_LOOK_M, cum[i])));
    const hin = bearingOf(pb.x, pb.z, p.x, p.z);
    const alts = [];
    for (let k = csr[node]; k < csr[node + 1]; k++) {
      const e = adjEdge[k], nb = adjTo[k];
      if (k === chosenArc) continue;
      if (e === inEdge && nb === prevNode) continue; // the way we came
      const heading = arcHeading(graph, node, k);
      alts.push({ k, e, nb, heading, dev: Math.abs(normAngle(heading - hin)) });
    }
    if (!alts.length) continue;

    const hout = arcHeading(graph, node, chosenArc);
    const delta = normAngle(hout - hin);
    const abs = Math.abs(delta);
    const loop = loopInfo(i);
    // The straightest outgoing branch is the continuation of the road we came from (mainline).
    const mainAlt = alts.reduce((a, b) => (b.dev < a.dev ? b : a));
    // Exit = the route does NOT take the straightest branch. This catches exits that initially
    // continue almost straight (delta < 22°), loop ramps, and gentle forks. If the route follows
    // the straightest branch it is the mainline: no exit, however gently the road bends.
    const mainlineTolerance = prefabSeam ? 0.2 : STEP_MAINLINE_TOL_DEG;
    const leavesMainline = mainAlt.dev < abs - mainlineTolerance;
    // A loop ramp is a branch even when it starts collinear with the main road (the loop betrays
    // it); a plain mainline curve that does not loop is never an exit.
    const exitLike = (leavesMainline && abs <= STEP_EXIT_MAX_DEG) || (loop.isLoop && abs < 160);
    const turnLike = abs >= STEP_EXIT_MAX_DEG;
    if (!exitLike && !turnLike) continue;

    let type, direction;
    if (exitLike) {
      const speed = graphEdgeSpeedKph(graph, inEdge);
      // Prefab connector edges are short, so their length/time speed is not a
      // road-speed signal. A real seam exit must stay an exit, not become a turn.
      const slowEdge = !prefabSeam && Number.isFinite(speed) && speed < STEP_HIGHWAY_MIN_SPEED_KPH;
      const urban = junctionDensity(graph, node) >= STEP_URBAN_JUNCTIONS_MIN;
      if (slowEdge || urban) {
        // City / industrial zone or a local (slow) road: an ordinary turn, not a highway exit.
        type = abs >= 160 ? 'uturn' : abs >= 110 ? 'sharp' : 'turn';
        direction = delta > 0 ? 'right' : 'left';
      } else {
        // Side relative to the mainline branch (stable for near-straight exits). If the headings
        // coincide, fall back to the absolute turn direction and then to the loop winding.
        const rel = normAngle(hout - mainAlt.heading);
        const side = Math.abs(rel) >= 0.5 ? Math.sign(rel)
          : Math.abs(delta) >= 0.5 ? Math.sign(delta)
            : (loop.isLoop && Math.abs(loop.net) >= 1 ? Math.sign(loop.net) : 1);
        type = 'exit';
        direction = side > 0 ? 'right' : 'left';
      }
    } else {
      type = abs >= 160 ? 'uturn' : abs >= 110 ? 'sharp' : 'turn';
      direction = delta > 0 ? 'right' : 'left';
    }
    const candidate = { index: i, type, direction, angleDeg: Math.round(delta * 10) / 10, viaLoop: type === 'exit' && loop.isLoop };

    // Two nodes of one junction complex (short edge) with the same exit side = one step.
    if (type === 'exit' && lastExit && lastExit.type === 'exit' && lastExit.direction === direction
      && cum[i] - cum[lastExit.index] <= STEP_EXIT_MERGE_M) {
      lastExit.angleDeg = Math.round((lastExit.angleDeg + candidate.angleDeg) * 10) / 10;
      lastExit.viaLoop = lastExit.viaLoop || candidate.viaLoop;
      continue;
    }
    results.push(candidate);
    lastExit = type === 'exit' ? candidate : null;
  }
  // The last exit-like step immediately before the destination is normally the turn into a
  // company yard / dead-end premises, not a road exit: say "Поверните направо/налево" instead of
  // "Держитесь правее, съезд". Loop ramps keep their exit type (a loop is never a simple turn).
  const finalMove = results[results.length - 1];
  if (finalMove && finalMove.type === 'exit' && !finalMove.viaLoop
    && total - cum[finalMove.index] <= STEP_FINAL_TURN_M) {
    const abs = Math.abs(finalMove.angleDeg);
    finalMove.type = abs >= 160 ? 'uturn' : abs >= 110 ? 'sharp' : 'turn';
  }
  return results;
}
