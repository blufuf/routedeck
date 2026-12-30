// Minimal MVT decoder (props + tile-space geometry) and PMTiles loader for Node.
// Uses the vendored pmtiles browser bundle via vm.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..', '..', '..', '..');
export const MAPS = path.join(ROOT, 'data', 'maps');

let pmtilesLoaded = false;
export function loadPmtiles() {
  if (!pmtilesLoaded) {
    const vendor = path.join(ROOT, 'research', 'map', 'vendor', 'pmtiles-4.5.0.js');
    vm.runInThisContext(fs.readFileSync(vendor, 'utf8'), { filename: 'pmtiles-4.5.0.js' });
    pmtilesLoaded = true;
  }
  return globalThis.pmtiles;
}
/** Open a PMTiles archive for random reads. */
export function openArchive(file) {
  const pm = loadPmtiles();
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  const source = {
    getKey: () => 'ets2',
    async getBytes(offset, length) {
      const n = Math.max(0, Math.min(length, size - offset));
      const ab = new ArrayBuffer(n);
      if (n > 0) { const u = new Uint8Array(ab); fs.readSync(fd, u, 0, n, offset); }
      return { data: ab };
    },
  };
  const archive = new pm.PMTiles(source);
  return { archive, close: () => fs.closeSync(fd) };
}

// ---- protobuf primitives ----
function varint(b, p) { let v = 0, m = 1; for (;;) { const c = b[p++]; v += (c & 0x7f) * m; if (!(c & 0x80)) return [v, p]; m *= 128; } }
function skip(b, p, w) { if (w === 0) return varint(b, p)[1]; if (w === 1) return p + 8; if (w === 2) { const [l, q] = varint(b, p); return q + l; } if (w === 5) return p + 4; throw new Error('wire ' + w); }
function parseValue(b) {
  let p = 0, out = null;
  while (p < b.length) {
    const [k, q] = varint(b, p); p = q; const f = k >>> 3, w = k & 7;
    if (f === 1 && w === 2) { const [l, r] = varint(b, p); out = b.subarray(r, r + l).toString('utf8'); p = r + l; }
    else if (f === 2 && w === 5) { out = b.readFloatLE(p); p += 4; }
    else if (f === 3 && w === 1) { out = b.readDoubleLE(p); p += 8; }
    else if (f === 4 && w === 0) { const [v, r] = varint(b, p); out = v; p = r; }
    else if (f === 5 && w === 0) { const [v, r] = varint(b, p); out = v; p = r; }
    else if (f === 6 && w === 0) { const [v, r] = varint(b, p); out = (v >>> 1) ^ -(v & 1); p = r; }
    else if (f === 7 && w === 0) { const [v, r] = varint(b, p); out = !!v; p = r; }
    else p = skip(b, p, w);
  }
  return out;
}
function zigzag(n) { return (n >>> 1) ^ -(n & 1); }
function decodeGeometry(cmds, type) {
  let i = 0, x = 0, y = 0; const parts = []; let cur = null;
  while (i < cmds.length) {
    const cmd = cmds[i] & 7, cnt = cmds[i] >>> 3; i++;
    if (cmd === 1) { for (let k = 0; k < cnt; k++) { x += zigzag(cmds[i++]); y += zigzag(cmds[i++]); if (type === 1) { parts.push([[x, y]]); } else { cur = [[x, y]]; parts.push(cur); } } }
    else if (cmd === 2) { for (let k = 0; k < cnt; k++) { x += zigzag(cmds[i++]); y += zigzag(cmds[i++]); if (cur) cur.push([x, y]); } }
    else if (cmd === 7) { /* close */ }
    else break;
  }
  return parts;
}
function parseLayer(b) {
  let p = 0, name = '', extent = 4096, keys = [], values = []; const raw = [];
  while (p < b.length) {
    const [k, q] = varint(b, p); p = q; const f = k >>> 3, w = k & 7;
    if (w === 2) {
      const [l, r] = varint(b, p); const end = r + l; p = end;
      if (f === 1) name = b.subarray(r, end).toString('utf8');
      else if (f === 2) raw.push(b.subarray(r, end));
      else if (f === 3) keys.push(b.subarray(r, end).toString('utf8'));
      else if (f === 4) values.push(parseValue(b.subarray(r, end)));
    } else if (w === 0) {
      const [v, r] = varint(b, p); p = r;
      if (f === 5) extent = v;
    } else p = skip(b, p, w);
  }
  const feats = [];
  for (const fb of raw) {
    let fp = 0, tags = null, type = 0, id = 0, geom = null;
    while (fp < fb.length) {
      const [kk, qq] = varint(fb, fp); fp = qq; const ff = kk >>> 3, ww = kk & 7;
      if (ww === 2) {
        const [ll, rr] = varint(fb, fp); const end = rr + ll;
        if (ff === 2) { tags = []; let t = rr; while (t < end) { let a, c; [a, t] = varint(fb, t); [c, t] = varint(fb, t); tags.push(a, c); } }
        else if (ff === 4) { geom = []; let t = rr; while (t < end) { let v; [v, t] = varint(fb, t); geom.push(v); } }
        fp = end;
      } else if (ww === 0) {
        const [v, r] = varint(fb, fp); fp = r;
        if (ff === 1) id = v; else if (ff === 3) type = v;
      } else fp = skip(fb, fp, ww);
    }
    const props = {};
    if (tags) for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
    feats.push({ id, type, props, parts: geom ? decodeGeometry(geom, type) : [] });
  }
  return { name, extent, feats };
}
export function parseTile(raw) {
  const b = Buffer.from(raw); let p = 0; const layers = [];
  while (p < b.length) {
    const [k, q] = varint(b, p); p = q; const f = k >>> 3, w = k & 7;
    if (w === 2) { const [l, r] = varint(b, p); const end = r + l; if (f === 3) layers.push(parseLayer(b.subarray(r, end))); p = end; }
    else p = skip(b, p, w);
  }
  return layers;
}
/** Convert tile-space [x,y] to lng/lat for a tile. */
export function tilePointToLngLat(z, tx, ty, extent, x, y) {
  const n = 2 ** z;
  return [((tx + x / extent) / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty + y / extent) / n))) * 180) / Math.PI];
}
export function lngLatToTile(lng, lat, z) {
  const n = 2 ** z;
  const x = ((lng + 180) / 360) * n;
  const y = ((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2) * n;
  return [Math.floor(x), Math.floor(y)];
}
