// Audit the vendor PMTiles road coverage around sample cities at zoom 8..13.
//   node tools/audit-pmtiles.mjs [--maps <data/maps dir>] [--radius 1]
// For every city and zoom prints: how many tiles (of a 3x3 block) exist, how
// many road features they contain by roadType, and other feature types.
// Used to decide which zooms can be drawn from the vendor archive and where the
// route-graph archive has to supplement it.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const MAPS = path.resolve(opt('--maps', path.join(ROOT, 'data', 'maps-vanilla')));
const RADIUS = Number(opt('--radius', '1'));

// pmtiles reader (vendored browser bundle, run in Node)
const vendor = path.join(ROOT, 'research', 'map', 'vendor', 'pmtiles-4.5.0.js');
vm.runInThisContext(fs.readFileSync(vendor, 'utf8'), { filename: 'pmtiles-4.5.0.js' });
const pmtiles = globalThis.pmtiles;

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
function layerFeatures(b) {
  let p = 0, name = '', keys = [], values = [];
  const rawFeatures = [];
  while (p < b.length) {
    const [k, q] = varint(b, p); p = q; const f = k >>> 3, w = k & 7;
    if (w === 2) {
      const [l, r] = varint(b, p); const end = r + l; p = end;
      if (f === 1) name = b.subarray(r, end).toString('utf8');
      else if (f === 2) rawFeatures.push(b.subarray(r, end));
      else if (f === 3) keys.push(b.subarray(r, end).toString('utf8'));
      else if (f === 4) values.push(parseValue(b.subarray(r, end)));
    } else p = skip(b, p, w);
  }
  // keys/values come after the features in the layer message -> decode in a 2nd pass
  const feats = [];
  for (const fb of rawFeatures) {
    let fp = 0, tags = null;
    while (fp < fb.length) {
      const [kk, qq] = varint(fb, fp); fp = qq; const ff = kk >>> 3, ww = kk & 7;
      if (ff === 2 && ww === 2) {
        const [ll, rr] = varint(fb, fp); tags = []; let t = rr; const e3 = rr + ll;
        while (t < e3) { let a, c; [a, t] = varint(fb, t); [c, t] = varint(fb, t); tags.push(a, c); }
        fp = e3;
      } else fp = skip(fb, fp, ww);
    }
    const props = {};
    if (tags) for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
    feats.push(props);
  }
  return { name, feats };
}
function parseTile(raw) {
  const b = Buffer.from(raw); let p = 0; const layers = [];
  while (p < b.length) {
    const [k, q] = varint(b, p); p = q; const f = k >>> 3, w = k & 7;
    if (w === 2) { const [l, r] = varint(b, p); const end = r + l; if (f === 3) layers.push(layerFeatures(b.subarray(r, end))); p = end; }
    else p = skip(b, p, w);
  }
  return layers;
}

const archivePath = path.join(MAPS, 'vector', 'local_ets2.pmtiles');
if (!fs.existsSync(archivePath)) { console.error('not found: ' + archivePath); process.exit(2); }
const fd = fs.openSync(archivePath, 'r');
const source = { getKey: () => 'ets2', async getBytes(offset, length) { const ab = new ArrayBuffer(length); const u = new Uint8Array(ab); const n = fs.readSync(fd, u, 0, length, offset); return { data: ab.slice(0, n) }; } };
const p = new pmtiles.PMTiles(source);
const header = await p.getHeader();
const cities = JSON.parse(fs.readFileSync(path.join(MAPS, 'local_ets2', 'Cities.json'), 'utf8'));
const byToken = new Map(cities.map(c => [c.Token, c]));
const wanted = (opt('--cities', 'brussel,dijon,frankfurt,berlin,koln,dortmund,amsterdam,paris,zurich,wien,praha,gdansk,reykjavik') || '').split(',').filter(Boolean);
const meta = await p.getMetadata();
console.log(`archive: ${archivePath}\nheader: z${header.minZoom}-${header.maxZoom}, tileType=${header.tileType}, tileCompression=${header.tileCompression}, tiles=${header.numAddressedTiles}`);
const zooms = [4, 6, 8, 9, 10, 11, 12, 13];
const lat2y = (lat, n) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
for (const token of wanted) {
  const c = byToken.get(token);
  if (!c) { console.log(`\n${token}: NOT in Cities.json`); continue; }
  const [lng, lat] = ets2ToLngLat(c.X, c.Y);
  console.log(`\n=== ${token} (${c.Name}) @ ${lng.toFixed(3)},${lat.toFixed(3)} (game) ===`);
  for (const z of zooms) {
    const n = 1 << z;
    const cx = Math.floor((lng + 180) / 360 * n), cy = lat2y(lat, n);
    let tiles = 0, road = { local: 0, divided: 0, freeway: 0, other: 0 }, other = {}, bytes = 0;
    for (let dx = -RADIUS; dx <= RADIUS; dx++) for (let dy = -RADIUS; dy <= RADIUS; dy++) {
      const tx = cx + dx, ty = cy + dy;
      let t = null; try { t = await p.getZxy(z, tx, ty); } catch { t = null; }
      if (!t || !t.data || !t.data.byteLength) continue;
      tiles++; bytes += t.data.byteLength;
      for (const layer of parseTile(t.data)) for (const f of layer.feats) {
        if (f.type === 'road') { const rt = f.roadType; road[rt === 'local' || rt === 'divided' || rt === 'freeway' ? rt : 'other']++; }
        else other[f.type] = (other[f.type] || 0) + 1;
      }
    }
    console.log(`z${String(z).padStart(2)}: tiles ${tiles}/${(RADIUS * 2 + 1) ** 2}  roads local=${road.local} divided=${road.divided} freeway=${road.freeway} other=${road.other}  | ${Object.entries(other).map(([k, v]) => k + '=' + v).join(' ') || '—'} | ${(bytes / 1024).toFixed(0)}KB`);
  }
}
fs.closeSync(fd);
