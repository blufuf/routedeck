// Probe PMTiles: header, metadata, MVT layer names and attribute schema.
// Usage: node probe-pmtiles.mjs [pmtilesPath] [lng,lat ...]
import fs from 'node:fs';
import vm from 'node:vm';

const VENDOR = process.env.TRUCKDASH_VENDOR || 'C:/Users/Blufuf/AppData/Local/TruckDash/webcache/app/vendor';
const PMT = process.argv[2] || process.env.PMTILES || 'C:/Users/Blufuf/AppData/Local/TruckDash/maps/ets2-d781b9adc913/vector/local_ets2.pmtiles';
for (const file of ['proj4-2.15.0.js', 'pmtiles-4.5.0.js']) vm.runInThisContext(fs.readFileSync(`${VENDOR}/${file}`, 'utf8'), { filename: file });
const pmtiles = globalThis.pmtiles, proj4 = globalThis.proj4;

// ---- file source (sync fs wrapped as async, avoiding fetch(file://)) ----
const fd = fs.openSync(PMT, 'r');
const size = fs.fstatSync(fd).size;
const source = {
  getKey: () => 'local',
  async getBytes(offset, length) {
    const buf = Buffer.alloc(length);
    const n = fs.readSync(fd, buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + n) };
  },
};
const p = new pmtiles.PMTiles(source);
const header = await p.getHeader();
console.log('=== header ===');
console.log(JSON.stringify(header, (k, v) => (typeof v === 'bigint' ? Number(v) : v), 2));
const metadata = await p.getMetadata();
console.log('=== metadata ===');
console.log(JSON.stringify(metadata, (k, v) => (typeof v === 'bigint' ? Number(v) : v), 2));

// ---- MVT minimal protobuf reader ----
function varint(b, pos) { let v = 0, m = 1; for (;;) { const c = b[pos++]; v += (c & 0x7f) * m; if (!(c & 0x80)) return [v, pos]; m *= 128; } }
function skipField(b, pos, wire) {
  if (wire === 0) return varint(b, pos)[1];
  if (wire === 1) return pos + 8;
  if (wire === 2) { const [len, q] = varint(b, pos); return q + len; }
  if (wire === 5) return pos + 4;
  throw new Error('wire ' + wire);
}
function parseValue(b) {
  let pos = 0, out = null;
  while (pos < b.length) {
    const [key, q] = varint(b, pos); pos = q; const field = key >>> 3, wire = key & 7;
    if (field === 1 && wire === 2) { const [len, r] = varint(b, pos); out = b.slice(r, r + len).toString('utf8'); pos = r + len; }
    else if (field === 7 && wire === 0) { const [v, r] = varint(b, pos); out = !!v; pos = r; }
    else pos = skipField(b, pos, wire);
  }
  return out;
}
function parseLayer(b) {
  let pos = 0, name = '', keys = [], values = [], features = [], extent = 4096, version = 1;
  while (pos < b.length) {
    const [key, q] = varint(b, pos); pos = q; const field = key >>> 3, wire = key & 7;
    if (wire === 2) {
      const [len, r] = varint(b, pos); const end = r + len; pos = end;
      if (field === 1) name = b.slice(r, end).toString('utf8');
      else if (field === 3) keys.push(b.slice(r, end).toString('utf8'));
      else if (field === 4) values.push(parseValue(b.slice(r, end)));
      else if (field === 2) features.push(b.slice(r, end));
    } else if (field === 5 && wire === 0) { [extent, pos] = varint(b, pos); }
    else if (field === 15 && wire === 0) { [version, pos] = varint(b, pos); }
    else pos = skipField(b, pos, wire);
  }
  const attr = new Map(); const types = [0, 0, 0];
  for (const f of features) {
    let pos = 0; let tags = null, type = 1;
    while (pos < f.length) {
      const [key, q] = varint(f, pos); pos = q; const field = key >>> 3, wire = key & 7;
      if (field === 2 && wire === 2) { const [len, r] = varint(f, pos); tags = []; let t = r; const end = r + len; while (t < end) { let v1; [v1, t] = varint(f, t); let v2; [v2, t] = varint(f, t); tags.push(v1, v2); } pos = end; }
      else if (field === 3 && wire === 0) { [type, pos] = varint(f, pos); }
      else pos = skipField(f, pos, wire);
    }
    types[Math.min(2, Math.max(0, type - 1))]++;
    if (tags) for (let i = 0; i < tags.length; i += 2) {
      const k = keys[tags[i]], v = values[tags[i + 1]];
      let a = attr.get(k); if (!a) { a = { count: 0, samples: [] }; attr.set(k, a); }
      a.count++; if (v != null && a.samples.length < 6 && !a.samples.includes(v)) a.samples.push(v);
    }
  }
  return { name, extent, version, keys, valuesCount: values.length, features: features.length, types, attr };
}
function parseTile(raw) {
  const b = Buffer.from(raw); let pos = 0; const layers = [];
  while (pos < b.length) {
    const [key, q] = varint(b, pos); pos = q; const field = key >>> 3, wire = key & 7;
    if (wire === 2) { const [len, r] = varint(b, pos); if (field === 3) layers.push(parseLayer(b.subarray(r, r + len))); pos = r + len; }
    else pos = skipField(b, pos, wire);
  }
  return layers;
}
function tileXY(lng, lat, z) { const n = 2 ** z; const x = Math.floor((lng + 180) / 360 * n); const y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n); return [x, y]; }

const points = process.argv.slice(3).map(s => {
  if (s.startsWith('xyz:')) { const [z, x, y] = s.slice(4).split('/').map(Number); return { lng: null, lat: null, z, x, y }; }
  const [lng, lat, z = 12] = s.split(',').map(Number); return { lng, lat, z };
});
for (const pt of points) {
  const { lng, lat, z } = pt;
  const [x, y] = pt.x != null ? [pt.x, pt.y] : tileXY(lng, lat, z);
  console.log(`\n=== tile z${z} x${x} y${y} at ${lng},${lat} ===`);
  try {
    const t = await p.getZxy(z, x, y);
    if (!t) { console.log('no tile'); continue; }
    const layers = parseTile(t.data);
    if (!layers.length) console.log('(empty tile)');
    for (const l of layers) {
      console.log(`layer "${l.name}" extent=${l.extent} version=${l.version} features=${l.features} keys=${l.keys.length} values=${l.valuesCount}`);
      for (const [k, a] of l.attr) console.log(`   ${k}: n=${a.count} samples=${JSON.stringify(a.samples)}`);
    }
  } catch (e) { console.log('error', e.message); }
}
