// Builds low-zoom label sources from the vendor PMTiles z4 tiles (the only
// place where the vendor archive has country/city names for the whole map):
//   data/maps/enriched/cities-lowzoom.geojson     (name, rank, capital)
//   data/maps/enriched/countries-lowzoom.geojson  (name)
// Used by style layers "lowzoom-cities" / "lowzoom-countries" (z<4), because
// the vendor PMTiles has no tiles below z4 and its vector city labels only
// appear from z4. No new names are invented: names/ranks come from PMTiles.
//
//   node tools/build-lowzoom.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const DATA = path.join(ROOT, 'data', 'maps-vanilla');
const EMPTY = path.join(DATA, 'enriched');
fs.mkdirSync(EMPTY, { recursive: true });

const vendorFile = path.resolve(ROOT, 'research', 'map', 'vendor', 'pmtiles-4.5.0.js');
vm.runInThisContext(fs.readFileSync(vendorFile, 'utf8'), { filename: 'pmtiles-4.5.0.js' });
const pmtiles = globalThis.pmtiles;

// ---- tiny MVT decoder (points only, scalar values)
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
function parseTile(raw) {
  const b = Buffer.from(raw); let p = 0; const layers = [];
  while (p < b.length) {
    const [k, q] = varint(b, p); p = q; const f = k >>> 3, w = k & 7;
    if (f === 3 && w === 2) { const [l, r] = varint(b, p); layers.push(parseLayer(b.subarray(r, r + l))); p = r + l; }
    else p = skip(b, p, w);
  }
  return layers;
}
function parseLayer(b) {
  let p = 0, name = '', extent = 4096; const keys = [], values = [], rawFeatures = [];
  while (p < b.length) {
    const [k, q] = varint(b, p); p = q; const f = k >>> 3, w = k & 7;
    if (w === 2) {
      const [l, r] = varint(b, p); const end = r + l; p = end;
      if (f === 1) name = b.subarray(r, end).toString('utf8');
      else if (f === 2) rawFeatures.push(b.subarray(r, end));
      else if (f === 3) keys.push(b.subarray(r, end).toString('utf8'));
      else if (f === 4) values.push(parseValue(b.subarray(r, end)));
    } else if (f === 5 && w === 0) { [extent, p] = varint(b, p); }
    else p = skip(b, p, w);
  }
  const features = [];
  for (const f of rawFeatures) {
    let pos = 0, tags = null, type = 0, geom = null;
    while (pos < f.length) {
      const [k, q] = varint(f, pos); pos = q; const fld = k >>> 3, w = k & 7;
      if (fld === 2 && w === 2) { const [l, r] = varint(f, pos); tags = []; let t = r; const end = r + l; while (t < end) { let a, c; [a, t] = varint(f, t); [c, t] = varint(f, t); tags.push(a, c); } pos = end; }
      else if (fld === 3 && w === 0) { [type, pos] = varint(f, pos); }
      else if (fld === 4 && w === 2) { const [l, r] = varint(f, pos); geom = f.subarray(r, r + l); pos = r + l; }
      else pos = skip(f, pos, w);
    }
    const props = {};
    if (tags) for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
    let points = [];
    if (type === 1 && geom) {
      let gp = 0, x = 0, y = 0; const ints = [];
      while (gp < geom.length) { let v; [v, gp] = varint(geom, gp); ints.push(v); }
      let i = 0;
      while (i < ints.length) {
        const cmd = ints[i] & 7, count = ints[i] >> 3; i++;
        if (cmd === 1) { for (let c = 0; c < count; c++) { const dx = (ints[i] >>> 1) ^ -(ints[i] & 1), dy = (ints[i + 1] >>> 1) ^ -(ints[i + 1] & 1); i += 2; x += dx; y += dy; points.push([x, y]); } }
        else if (cmd === 2) { for (let c = 0; c < count; c++) { const dx = (ints[i] >>> 1) ^ -(ints[i] & 1), dy = (ints[i + 1] >>> 1) ^ -(ints[i + 1] & 1); i += 2; x += dx; y += dy; } }
        else break;
      }
    }
    features.push({ type, props, points });
  }
  return { name, extent, keys, values, features };
}

// ---- read archive through a local file
const archivePath = path.join(DATA, 'vector', 'local_ets2.pmtiles');
const fd = fs.openSync(archivePath, 'r');
const source = {
  getKey: () => 'ets2',
  async getBytes(offset, length) { const ab = new ArrayBuffer(length); const u = new Uint8Array(ab); const n = fs.readSync(fd, u, 0, length, offset); return { data: ab.slice(0, n) }; },
};
const p = new pmtiles.PMTiles(source);
const header = await p.getHeader();
const Z = 4, N = 1 << Z;
// area of interest: the route graph bbox (from roads.meta.json), slightly padded
let bounds = [-16.61, 35.03, 160.64, 71.54];
try { bounds = JSON.parse(fs.readFileSync(path.join(EMPTY, 'roads.meta.json'), 'utf8')).bboxLonLat; } catch { /* default */ }
const lon2x = (lon) => Math.floor((lon + 180) / 360 * N);
const lat2y = (lat) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * N);
const x0 = Math.max(0, lon2x(bounds[0])), x1 = Math.min(N - 1, lon2x(bounds[2]));
const y0 = Math.max(0, lat2y(bounds[3])), y1 = Math.min(N - 1, lat2y(bounds[1]));
const latOf = (my) => Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180 / Math.PI;
const cityMap = new Map(), countryMap = new Map();
let tilesRead = 0, tilesMissing = 0;
for (let tx = x0; tx <= x1; tx++) for (let ty = y0; ty <= y1; ty++) {
  let t = null;
  try { t = await p.getZxy(Z, tx, ty); } catch { t = null; }
  if (!t || !t.data || !t.data.byteLength) { tilesMissing++; continue; }
  tilesRead++;
  for (const layer of parseTile(t.data)) {
    for (const f of layer.features) {
      const type = f.props.type;
      if (type !== 'city' && type !== 'country') continue;
      for (const [px, py] of f.points) {
        const lng = ((tx + px / layer.extent) / N) * 360 - 180;
        const lat = latOf((ty + py / layer.extent) / N);
        const name = String(f.props.name || '').trim();
        if (!name) continue;
        if (type === 'city') {
          const key = name + '|' + lng.toFixed(2) + '|' + lat.toFixed(2);
          if (!cityMap.has(key)) cityMap.set(key, { name, lng, lat, rank: Number(f.props.scaleRank ?? 99), capital: Number(f.props.capital ?? 0) });
        } else {
          const key = name;
          if (!countryMap.has(key)) countryMap.set(key, { name, lng, lat });
        }
      }
    }
  }
}
fs.closeSync(fd);
const cities = [...cityMap.values()].sort((a, b) => (a.rank + (a.capital ? 0 : 1)) - (b.rank + (b.capital ? 0 : 1)) || a.name.localeCompare(b.name));
const countries = [...countryMap.values()].sort((a, b) => a.name.localeCompare(b.name));
const r5 = (v) => Math.round(v * 1e5) / 1e5;
fs.writeFileSync(path.join(EMPTY, 'cities-lowzoom.geojson'), JSON.stringify({
  type: 'FeatureCollection', name: 'cities-lowzoom',
  properties: { note: 'z4 PMTiles city label points; rank lower = more important (from scaleRank/capital)' },
  features: cities.map(c => ({ type: 'Feature', properties: { name: c.name, rank: c.rank, capital: c.capital }, geometry: { type: 'Point', coordinates: [r5(c.lng), r5(c.lat)] } })),
}));
fs.writeFileSync(path.join(EMPTY, 'countries-lowzoom.geojson'), JSON.stringify({
  type: 'FeatureCollection', name: 'countries-lowzoom',
  features: countries.map(c => ({ type: 'Feature', properties: { name: c.name }, geometry: { type: 'Point', coordinates: [r5(c.lng), r5(c.lat)] } })),
}));

// ---- cities.geojson: every city from Cities.json (exact game coordinates,
// native display name) enriched with the rank/capital that the vendor archive
// carries in its z4 city labels. The style uses this single source for city
// labels at ALL zooms: the vendor PMTiles only ships a city feature at the
// zoom where that particular town becomes relevant (many towns are missing at
// z8/z9), which made mid-zoom views look empty.
const citiesRaw = JSON.parse(fs.readFileSync(path.join(DATA, 'local_ets2', 'Cities.json'), 'utf8'));
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const rankByName = new Map();
for (const c of cityMap.values()) {
  const k = norm(c.name);
  const prev = rankByName.get(k);
  if (!prev || c.rank < prev.rank || (c.rank === prev.rank && c.capital > prev.capital)) rankByName.set(k, c);
}
let matched = 0;
const cityFeatures = citiesRaw.map(c => {
  const info = rankByName.get(norm(c.Name)) || rankByName.get(norm(c.Native));
  if (info) matched++;
  const [lng, lat] = ets2ToLngLat(c.X, c.Y);
  return {
    type: 'Feature',
    properties: { name: c.Native || c.Name, ascii: c.Name, rank: info ? info.rank : 99, capital: info ? info.capital : 0, token: c.Token },
    geometry: { type: 'Point', coordinates: [r5(lng), r5(lat)] },
  };
}).sort((a, b) => (a.properties.rank - a.properties.capital * 0.5) - (b.properties.rank - b.properties.capital * 0.5) || a.properties.name.localeCompare(b.properties.name));
fs.writeFileSync(path.join(EMPTY, 'cities.geojson'), JSON.stringify({
  type: 'FeatureCollection', name: 'cities',
  properties: { note: 'All Cities.json entries at exact projected game coordinates; rank/capital joined by name from vendor PMTiles z4 labels; lower rank = more important' },
  features: cityFeatures,
}));
try { fs.unlinkSync(path.join(EMPTY, 'cities-lowzoom.geojson')); } catch { /* not present */ }
console.log(`z4 tiles read=${tilesRead} missing=${tilesMissing} (x ${x0}..${x1}, y ${y0}..${y1}); cities=${cities.length}, countries=${countries.length}`);
console.log(`cities.geojson: ${cityFeatures.length} cities, rank/capital matched for ${matched}; top: ${cityFeatures.slice(0, 8).map(f => `${f.properties.name}(r${f.properties.rank}${f.properties.capital ? ',cap' : ''})`).join(', ')}`);
console.log('cities sample:', cities.slice(0, 12).map(c => `${c.name}(r${c.rank}${c.capital ? ',cap' : ''})`).join(', '));
console.log('countries:', countries.map(c => c.name).join(', '));
