// Count road features by roadType per tile over a lon/lat region at a zoom.
//   node tools/scan-region.mjs <vec|detail> <z> <minLng> <minLat> <maxLng> <maxLat>
import path from 'node:path';
import { openArchive, parseTile, MAPS } from './lib/mvt-decode.mjs';
const [which, zs, minLngS, minLatS, maxLngS, maxLatS] = process.argv.slice(2);
const z = Number(zs), minLng = Number(minLngS), minLat = Number(minLatS), maxLng = Number(maxLngS), maxLat = Number(maxLatS);
const file = which === 'detail' ? path.join(MAPS, 'enriched', 'roads.pmtiles') : path.join(MAPS, 'vector', 'local_ets2.pmtiles');
const { archive, close } = openArchive(file);
const n = 2 ** z;
const tx0 = Math.floor((minLng + 180) / 360 * n), tx1 = Math.floor((maxLng + 180) / 360 * n);
const tyOf = (lat) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
const ty0 = tyOf(maxLat), ty1 = tyOf(minLat);
console.log(`z${z} tiles x ${tx0}..${tx1}, y ${ty0}..${ty1}`);
let total = {};
for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
  let t = null; try { t = await archive.getZxy(z, tx, ty); } catch {}
  if (!t) continue;
  const c = {};
  for (const layer of parseTile(t.data)) for (const f of layer.feats) {
    if (layer.name === 'roads') c['c' + f.props.c] = (c['c' + f.props.c] || 0) + 1;
    else if (f.props.type === 'road') c[f.props.roadType || '?'] = (c[f.props.roadType || '?'] || 0) + 1;
  }
  for (const [k, v] of Object.entries(c)) total[k] = (total[k] || 0) + v;
  const roadCount = Object.entries(c).filter(([k]) => k !== 'prefab' && k !== 'poi' && k !== 'train' && k !== 'ferry' && k !== 'city' && k !== 'country' && k !== 'mapArea' && k !== 'traffic' && k !== 'exit').reduce((a, [, v]) => a + v, 0);
  console.log(`  ${tx}/${ty}: ${Object.entries(c).map(([k, v]) => k + '=' + v).join(' ') || '—'}`);
}
console.log('TOTAL', JSON.stringify(total));
close();
