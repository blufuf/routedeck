// Dump road features from one tile of an archive with lon/lat bounds.
//   node tools/inspect-tile.mjs <vec|detail> <z> <lng> <lat> [type-filters...]
import path from 'node:path';
import { openArchive, parseTile, tilePointToLngLat, MAPS } from './lib/mvt-decode.mjs';

const [which, zs, lngs, lats, ...filters] = process.argv.slice(2);
const z = Number(zs), lng = Number(lngs), lat = Number(lats);
const file = which === 'detail' ? path.join(MAPS, 'enriched', 'roads.pmtiles') : path.join(MAPS, 'vector', 'local_ets2.pmtiles');
const { archive, close } = openArchive(file);
const n = 2 ** z;
const tx = Math.floor((lng + 180) / 360 * n), ty = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
const t = await archive.getZxy(z, tx, ty);
if (!t) { console.log('no tile', z, tx, ty); process.exit(0); }
const layers = parseTile(t.data);
for (const layer of layers) {
  const ext = layer.extent;
  const counts = {};
  for (const f of layer.feats) { const k = layer.name === 'roads' ? 'c' + f.props.c : (f.props.type || '?') + '/' + (f.props.roadType || ''); counts[k] = (counts[k] || 0) + 1; }
  console.log(`\nlayer ${layer.name} extent=${ext} features=${layer.feats.length}:`, JSON.stringify(counts));
  if (layer.name === 'roads') {
    for (const f of layer.feats.slice(0, 15)) {
      let pts = 0, len = 0; let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
      for (const part of f.parts) { pts += part.length; for (let i = 0; i < part.length; i++) { const [la, lo] = tilePointToLngLat(z, tx, ty, ext, part[i][0], part[i][1]); if (lo < minLat) minLat = lo; if (lo > maxLat) maxLat = lo; if (la < minLng) minLng = la; if (la > maxLng) maxLng = la; if (i) len += Math.hypot(part[i][0] - part[i - 1][0], part[i][1] - part[i - 1][1]); } }
      console.log(`  c=${f.props.c} parts=${f.parts.length} pts=${pts} tileLen=${len.toFixed(0)} bbox=[${minLng.toFixed(3)},${minLat.toFixed(3)} .. ${maxLng.toFixed(3)},${maxLat.toFixed(3)}]`);
    }
  } else {
    for (const f of layer.feats) {
      const p = f.props;
      if (filters.length && !filters.includes(p.type) && !filters.includes(p.type + '/' + p.roadType)) continue;
      let pts = 0, len = 0; let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
      for (const part of f.parts) { pts += part.length; for (let i = 0; i < part.length; i++) { const [la, lo] = tilePointToLngLat(z, tx, ty, ext, part[i][0], part[i][1]); if (lo < minLat) minLat = lo; if (lo > maxLat) maxLat = lo; if (la < minLng) minLng = la; if (la > maxLng) maxLng = la; if (i) len += Math.hypot(part[i][0] - part[i - 1][0], part[i][1] - part[i - 1][1]); } }
      console.log(`  type=${p.type} roadType=${p.roadType ?? ''} name=${p.name ?? ''} parts=${f.parts.length} pts=${pts} tileLen=${len.toFixed(0)} bbox=[${minLng.toFixed(3)},${minLat.toFixed(3)} .. ${maxLng.toFixed(3)},${maxLat.toFixed(3)}]`);
    }
  }
}
close();
