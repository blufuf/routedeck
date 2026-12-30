// Minimal Mapbox Vector Tile (MVT 2.1) encoder — no dependencies.
// Supports Point / LineString features with scalar properties. Geometry is
// passed already converted to integer tile coordinates (y grows downwards).
//
// Usage:
//   const tile = encodeMvtTile([{ name: 'roads', extent: 4096, features: [
//     { type: 2, id: 1, properties: { c: 3 }, parts: [[[x, y], ...], ...] },
//   ] }]);
// (parts = one or more line parts for a LineString feature; for points each
//  part is a single [x, y].)

const CMD_MOVE_TO = 1;
const CMD_LINE_TO = 2;
const CMD_CLOSE_PATH = 7;
const zigzag = (n) => (n << 1) ^ (n >> 31);

class Writer {
  constructor() { this.parts = []; this.len = 0; }
  bytes(b) { this.parts.push(b); this.len += b.length; }
  varint(v) {
    // unsigned 32-bit / safe integer varints
    const out = [];
    v = v >>> 0;
    while (v > 0x7f) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
    out.push(v);
    this.bytes(Buffer.from(out));
  }
  varint64(v) {
    v = BigInt(v);
    const out = [];
    while (v > 0x7fn) { out.push(Number(v & 0x7fn) | 0x80); v >>= 7n; }
    out.push(Number(v));
    this.bytes(Buffer.from(out));
  }
  tag(field, wire) { this.varint((field << 3) | wire); }
  fieldVarint(field, v) { this.tag(field, 0); this.varint(v); }
  fieldVarintBig(field, v) { this.tag(field, 0); this.varint64(v); }
  fieldBytes(field, b) { this.tag(field, 2); this.varint(b.length); this.bytes(b); }
  fieldString(field, s) { this.fieldBytes(field, Buffer.from(String(s), 'utf8')); }
  fieldFixed32(field, v) { this.tag(field, 5); const b = Buffer.alloc(4); b.writeFloatLE(v, 0); this.bytes(b); }
  fieldDouble(field, v) { this.tag(field, 1); const b = Buffer.alloc(8); b.writeDoubleLE(v, 0); this.bytes(b); }
  finish() { return Buffer.concat(this.parts, this.len); }
}

function writePackedVarints(w, items) {
  const inner = new Writer();
  for (const v of items) inner.varint(v >>> 0);
  w.fieldBytes(0, inner.finish());
}
function packedField(w, field, items) {
  const inner = new Writer();
  for (const v of items) inner.varint(v >>> 0);
  w.tag(field, 2); w.varint(inner.len); w.bytes(inner.finish());
}

function writeValue(v) {
  const w = new Writer();
  if (typeof v === 'string') w.fieldString(1, v);
  else if (typeof v === 'boolean') w.fieldVarint(7, v ? 1 : 0);
  else if (typeof v === 'number' && Number.isInteger(v)) {
    if (v >= 0) w.fieldVarintBig(5, v); else w.fieldDouble(3, v);
  } else if (typeof v === 'number') w.fieldDouble(3, v);
  else if (v != null) w.fieldString(1, JSON.stringify(v));
  return w.finish();
}

function encodeGeometry(type, parts) {
  // MVT geometry: command integers + zigzag deltas; the cursor is shared by
  // all parts of one feature and starts at (0, 0).
  const out = [];
  let cx = 0, cy = 0;
  const pushPoint = (x, y) => { out.push(zigzag(x - cx), zigzag(y - cy)); cx = x; cy = y; };
  if (type === 1) {
    for (const p of parts) { out.push((1 << 3) | CMD_MOVE_TO); pushPoint(p[0], p[1]); }
  } else {
    for (const part of parts) {
      if (!part || part.length < 2) continue;
      out.push((1 << 3) | CMD_MOVE_TO); pushPoint(part[0][0], part[0][1]);
      out.push(((part.length - 1) << 3) | CMD_LINE_TO);
      for (let i = 1; i < part.length; i++) pushPoint(part[i][0], part[i][1]);
    }
  }
  // Deduplicate consecutive identical command points are removed by the caller.
  return out;
}

/** Encode a whole tile (uncompressed protobuf). */
export function encodeMvtTile(layers) {
  const tileW = new Writer();
  for (const layer of layers) {
    if (!layer.features || !layer.features.length) continue;
    const keys = [], keyIdx = new Map(), values = [], valIdx = new Map();
    const layerW = new Writer();
    layerW.fieldVarint(15, 2); // version 2
    layerW.fieldString(1, layer.name || 'layer');
    layerW.fieldVarint(5, layer.extent || 4096);
    for (const f of layer.features) {
      const tags = [];
      const props = f.properties || {};
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (v == null) continue;
        let ki = keyIdx.get(k); if (ki === undefined) { ki = keys.length; keys.push(k); keyIdx.set(k, ki); }
        const vk = typeof v + ':' + String(v);
        let vi = valIdx.get(vk); if (vi === undefined) { vi = values.length; values.push(v); valIdx.set(vk, vi); }
        tags.push(ki, vi);
      }
      const geom = encodeGeometry(f.type || 2, f.parts || []);
      const fw = new Writer();
      if (f.id != null) fw.fieldVarint(1, f.id);
      if (tags.length) packedField(fw, 2, tags);
      fw.fieldVarint(3, f.type || 2);
      packedField(fw, 4, geom);
      layerW.fieldBytes(2, fw.finish());
    }
    for (const k of keys) layerW.fieldString(3, k);
    for (const v of values) layerW.fieldBytes(4, writeValue(v));
    tileW.fieldBytes(3, layerW.finish());
  }
  return tileW.finish();
}

/** Clip one polyline (float points [[x,y],...]) to an axis-aligned box.
 *  Returns an array of parts [[ [x,y], ... ], ...] (may be empty). */
export function clipPolyline(pts, minX, minY, maxX, maxY) {
  const parts = [];
  let cur = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const x0 = pts[i][0], y0 = pts[i][1], x1 = pts[i + 1][0], y1 = pts[i + 1][1];
    const dx = x1 - x0, dy = y1 - y0;
    let t0 = 0, t1 = 1, ok = true;
    const checks = [[-dx, x0 - minX], [dx, maxX - x0], [-dy, y0 - minY], [dy, maxY - y0]];
    for (const [p, q] of checks) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok || t0 > t1) { cur = null; continue; }
    const ax = x0 + dx * t0, ay = y0 + dy * t0, bx = x0 + dx * t1, by = y0 + dy * t1;
    if (cur && Math.abs(cur.last[0] - ax) < 1e-6 && Math.abs(cur.last[1] - ay) < 1e-6) {
      cur.pts.push([bx, by]); cur.last = [bx, by];
    } else {
      const part = { pts: [[ax, ay], [bx, by]], last: [bx, by] };
      parts.push(part); cur = part;
    }
    if (t1 < 1) cur = null; // segment leaves the box; next segment starts a new part unless it starts inside
  }
  return parts.map(p => p.pts);
}

/** Douglas–Peucker on a float polyline. Returns a new array. */
export function simplifyPolyline(pts, tol) {
  if (pts.length <= 2 || tol <= 0) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    let idx = -1, maxD = tol2;
    const ax = pts[a][0], ay = pts[a][1], bx = pts[b][0], by = pts[b][1];
    const dx = bx - ax, dy = by - ay; const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      let d2;
      if (len2 === 0) d2 = px * px + py * py;
      else {
        let t = (px * dx + py * dy) / len2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - t * dx, qy = py - t * dy; d2 = qx * qx + qy * qy;
      }
      if (d2 > maxD) { maxD = d2; idx = i; }
    }
    if (idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = []; for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}
