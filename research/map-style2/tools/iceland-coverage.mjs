// Check that the game's Iceland road vertices fall on land in the fixed water file.
//   node tools/iceland-coverage.mjs [--water <geojson>] [--z 8]
import fs from 'node:fs';
import path from 'node:path';
import { openArchive, parseTile, tilePointToLngLat, MAPS } from './lib/mvt-decode.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const waterFile = opt('--water', path.join(MAPS, 'vendor', 'basemap', 'water-fixed.geojson'));
const z = Number(opt('--z', '8'));
const gj = JSON.parse(fs.readFileSync(waterFile, 'utf8'));
const polys = [];
for (const f of gj.features) { const g = f.geometry; const list = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; for (const p of list) { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const q of p[0]) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); } polys.push({ p, b }); } }
const pip = (x, y, ring) => { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]; if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins; } return ins; };
const inWater = (lng, lat) => {
  for (const { p, b } of polys) {
    if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
    if (!pip(lng, lat, p[0])) continue;
    let hole = false; for (let k = 1; k < p.length; k++) { const hb = p[k]; /* bbox not precomputed per hole: quick reject by first pass expensive; just pip */ if (pip(lng, lat, hb)) { hole = true; break; } }
    if (!hole) return true;
  }
  return false;
};
const { archive, close } = openArchive(path.join(MAPS, 'vector', 'local_ets2.pmtiles'));
const n = 2 ** z;
const bbox = [-18.6, 60.0, -9.0, 63.9];
const tx0 = Math.floor((bbox[0] + 180) / 360 * n), tx1 = Math.floor((bbox[2] + 180) / 360 * n);
const tyOf = (lat) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
const ty0 = tyOf(bbox[3]), ty1 = tyOf(bbox[1]);
let total = 0, wet = 0, tiles = 0; const wetPts = [];
for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
  let t = null; try { t = await archive.getZxy(z, tx, ty); } catch {}
  if (!t || !t.data) continue; tiles++;
  for (const layer of parseTile(t.data)) {
    if (layer.name !== 'ets2') continue;
    for (const f of layer.feats) {
      if (f.props.type !== 'road') continue;
      for (const part of f.parts) for (const [x, y] of part) {
        const [lng, lat] = tilePointToLngLat(z, tx, ty, layer.extent, x, y);
        if (lng < bbox[0] || lng > bbox[2] || lat < bbox[1] || lat > bbox[3]) continue;
        total++; if (inWater(lng, lat)) { wet++; if (wetPts.length < 12) wetPts.push([+lng.toFixed(3), +lat.toFixed(3)]); }
      }
    }
  }
}
close();
console.log(`z${z}: tiles=${tiles} road vertices=${total} inWater=${wet} (${(100 * wet / Math.max(1, total)).toFixed(2)}%)`);
if (wetPts.length) console.log(' sample wet vertices:', JSON.stringify(wetPts));
