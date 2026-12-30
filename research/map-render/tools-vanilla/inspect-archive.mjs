// Inspect a PMTiles archive with the vendored pmtiles 4.5.0 reader.
//   node tools/inspect-archive.mjs <archive.pmtiles> [z/x/y ...]
// Prints the header plus, for each requested tile, compressed/uncompressed
// sizes, the MVT layer names and feature counts.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const vendor = path.join(ROOT, 'research', 'map', 'vendor', 'pmtiles-4.5.0.js');
vm.runInThisContext(fs.readFileSync(vendor, 'utf8'), { filename: 'pmtiles-4.5.0.js' });
const pmtiles = globalThis.pmtiles;

const file = process.argv[2];
const tiles = process.argv.slice(3).map(s => s.split('/').map(Number));
if (!file) { console.error('usage: node tools/inspect-archive.mjs <archive.pmtiles> [z/x/y ...]'); process.exit(2); }
const fd = fs.openSync(file, 'r');
const src = {
  getKey: () => 'archive',
  async getBytes(offset, length) {
    const ab = new ArrayBuffer(length); const u = new Uint8Array(ab);
    const n = fs.readSync(fd, u, 0, length, offset);
    return { data: ab.slice(0, n) };
  },
};
const p = new pmtiles.PMTiles(src);
const header = await p.getHeader();
const meta = await p.getMetadata();
console.log(JSON.stringify({
  file, bytes: fs.fstatSync(fd).size, specVersion: header.specVersion, minZoom: header.minZoom, maxZoom: header.maxZoom,
  tileType: header.tileType, tileCompression: header.tileCompression, internalCompression: header.internalCompression,
  bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
  numAddressedTiles: header.numAddressedTiles, numTileEntries: header.numTileEntries, numTileContents: header.numTileContents,
  rootDirectoryLength: header.rootDirectoryLength, leafDirectoryLength: header.leafDirectoryLength,
  metadataName: meta.name, vectorLayers: meta.vector_layers && meta.vector_layers.map(l => ({ id: l.id, minzoom: l.minzoom, maxzoom: l.maxzoom, fields: l.fields })),
}, null, 1));

function varint(b, pos) { let v = 0, m = 1; for (;;) { const c = b[pos++]; v += (c & 0x7f) * m; if (!(c & 0x80)) return [v, pos]; m *= 128; } }
function skip(b, pos, wire) {
  if (wire === 0) return varint(b, pos)[1];
  if (wire === 1) return pos + 8;
  if (wire === 2) { const [len, q] = varint(b, pos); return q + len; }
  if (wire === 5) return pos + 4;
  throw new Error('wire ' + wire);
}
function parseMvt(raw) {
  const b = Buffer.from(raw); let pos = 0; const layers = [];
  while (pos < b.length) {
    const [key, q] = varint(b, pos); pos = q; const field = key >>> 3, wire = key & 7;
    if (wire === 2) {
      const [len, r] = varint(b, pos); const end = r + len; pos = end;
      if (field === 3) {
        let lp = r, name = '', extent = 4096, feats = 0, versions = 0, keys = 0, values = 0;
        while (lp < end) {
          const [k, qq] = varint(b, lp); lp = qq; const f = k >>> 3, w = k & 7;
          if (w === 2) {
            const [l, rr] = varint(b, lp); const e2 = rr + l; lp = e2;
            if (f === 1) name = b.subarray(rr, e2).toString('utf8');
            else if (f === 2) feats++;
            else if (f === 3) keys++;
            else if (f === 4) values++;
            else if (f === 15) versions++;
          } else if (w === 0) { const [v, rp] = varint(b, lp); lp = rp; if (f === 5) extent = v; }
          else lp = skip(b, lp, w);
        }
        layers.push({ name, extent, features: feats, keys, values });
      }
    } else pos = skip(b, pos, wire);
  }
  return layers;
}

for (const [z, x, y] of tiles) {
  const t = await p.getZxy(z, x, y);
  if (!t || !t.data || !t.data.byteLength) { console.log(`tile ${z}/${x}/${y}: MISSING`); continue; }
  const gz = Buffer.from(t.data);
  let raw = gz;
  try { raw = zlib.gunzipSync(gz); } catch { /* stored uncompressed */ }
  console.log(`tile ${z}/${x}/${y}: gz=${gz.length} mvt=${raw.length} layers=${JSON.stringify(parseMvt(raw))}`);
}
fs.closeSync(fd);
