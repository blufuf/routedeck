// Self-test for lib/mvt.mjs + lib/pmtiles-writer.mjs against the vendored
// pmtiles 4.5.0 reader. Run: node tools/selftest-libs.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { encodeMvtTile, clipPolyline, simplifyPolyline } from './lib/mvt.mjs';
import { writePmtilesArchive, zxyToTileId } from './lib/pmtiles-writer.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const vendor = path.resolve(here, '..', '..', 'map', 'vendor', 'pmtiles-4.5.0.js');
vm.runInThisContext(fs.readFileSync(vendor, 'utf8'), { filename: 'pmtiles-4.5.0.js' });
const pmtiles = globalThis.pmtiles;

let fails = 0;
const check = (name, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + name); if (!ok) fails++; };

// 1) Hilbert ids
let hilbertOk = true;
for (let z = 0; z <= 8 && hilbertOk; z++) for (let k = 0; k < 200; k++) {
  const x = Math.floor(Math.random() * (1 << z)), y = Math.floor(Math.random() * (1 << z));
  if (zxyToTileId(z, x, y) !== pmtiles.zxyToTileId(z, x, y)) { hilbertOk = false; console.log('  mismatch', z, x, y, zxyToTileId(z, x, y), pmtiles.zxyToTileId(z, x, y)); break; }
}
check('zxyToTileId matches pmtiles 4.5 for z0..8', hilbertOk);

// 2) clip + simplify sanity
const clipped = clipPolyline([[-100, 50], [50, 50], [500, 50], [50, 80]], 0, 0, 100, 100);
check('clipPolyline splits outside/inside/outside into parts', clipped.length === 2 && clipped[0][0][0] === 0 && clipped[0][clipped[0].length - 1][0] === 100 && Math.abs(clipped[1][clipped[1].length - 1][0] - 50) < 1e-9);
const simp = simplifyPolyline([[0, 0], [1, 0.1], [2, 0], [3, 0.1], [4, 0]], 0.5);
check('simplifyPolyline drops collinear-ish points', simp.length === 2);

// 3) MVT encode/decode through the vendored vector-tile-less path: write archive,
// read it back with pmtiles JS and decode the tile with a tiny protobuf reader.
const tiles = [];
const makeTile = (seed) => {
  const mvt = encodeMvtTile([{ name: 'roads', extent: 8192, features: [
    { id: seed + 1, type: 2, properties: { c: 3, name: 'x' }, parts: [[[10, 20], [300, 400], [500, 410]]] },
    { id: seed + 2, type: 2, properties: { c: 1 }, parts: [[[1, 1], [2, 2]], [[50, 50], [60, 60]]] },
  ] }]);
  return { mvt, gz: zlib.gzipSync(mvt) };
};
// spread over several zooms so the archive has > 1 zoom and needs a leaf directory
const raw = new Map();
const ZS = [2, 8, 12, 13];
for (const z of ZS) for (let i = 0; i < (z === 13 ? 6 : 2); i++) {
  const x = (1 << z) / 2 + i, y = (1 << z) / 3 + (i % 2);
  const t = makeTile(z * 100 + i);
  raw.set(`${z}/${x}/${y}`, t);
  tiles.push({ z, x, y, data: t.gz });
}
// duplicate one tile payload immediately after itself to exercise runLength
{
  const [k, t] = [...raw.entries()][0];
  const [z, x, y] = k.split('/').map(Number);
  raw.set(`${z}/${x + 1}/${y}`, t);
  tiles.push({ z, x: x + 1, y, data: t.gz });
}
const archive = writePmtilesArchive({
  tiles, tileCompression: 2, tileType: 1, metadata: { name: 'roads', vector_layers: [{ id: 'roads', minzoom: 2, maxzoom: 13, fields: { c: 'Number' } }] },
  bounds: [-25, 30, 60, 75], center: [10, 50, 8], minZoom: 2, maxZoom: 13,
});
fs.writeFileSync(path.join(here, '..', 'test-roads.pmtiles'), archive);
let fd = fs.openSync(path.join(here, '..', 'test-roads.pmtiles'), 'r');
const source = {
  getKey: () => 'test',
  async getBytes(offset, length) {
    const ab = new ArrayBuffer(length); const view = new Uint8Array(ab);
    const n = fs.readSync(fd, view, 0, length, offset);
    return { data: ab.slice(0, n) };
  },
};
const p = new pmtiles.PMTiles(source);
const header = await p.getHeader();
check('header version/minzoom/maxzoom', header.specVersion === 3 && header.minZoom === 2 && header.maxZoom === 13);
check('header tileType/compression', header.tileType === 1 && header.tileCompression === 2 && header.internalCompression === 2);
check('header counts', header.numAddressedTiles === tiles.length && header.numTileEntries <= header.numAddressedTiles);
let ok = true;
for (const [k, t] of raw) {
  const [z, x, y] = k.split('/').map(Number);
  const got = await p.getZxy(z, x, y);
  if (!got) { ok = false; console.log('  missing tile', k); break; }
  const data = Buffer.from(got.data);
  if (!data.equals(t.mvt)) { ok = false; console.log('  data mismatch', k, data.length, t.mvt.length); break; }
}
check('getZxy returns exact original MVT bytes for every tile', ok);
const miss = await p.getZxy(12, 0, 0);
check('missing tile returns undefined', miss === undefined);
const meta = await p.getMetadata();
check('metadata round-trip', meta.name === 'roads' && meta.vector_layers[0].id === 'roads');
fs.closeSync(fd);

// 4) leaf-directory path: > LEAF_SIZE entries are covered by build-roads itself;
// here we just assert that the archive with few entries has no leaf dirs.
check('small archive has no leaf dirs', header.leafDirectoryLength === 0);

console.log(fails ? `\n${fails} FAILED` : '\nall lib self-tests passed');
process.exit(fails ? 1 : 0);
