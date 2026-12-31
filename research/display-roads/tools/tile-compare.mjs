// Compare features of the vec archive and the display archive in one tile.
import { openArchive, parseTile, tilePointToLngLat } from '../../map-style2/tools/lib/mvt-decode.mjs';
const [fileA, fileB, zs, lngs, lats] = process.argv.slice(2);
const z = +zs, lng = +lngs, lat = +lats;
const n = 2 ** z, tx = Math.floor((lng + 180) / 360 * n), ty = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
console.log('tile', z, tx, ty);
for (const [label, file, layerName] of [['vec', fileA, 'ets2'], ['display', fileB, 'roads']]) {
  const { archive, close } = openArchive(file);
  const t = await archive.getZxy(z, tx, ty);
  if (!t) { console.log(label, 'NO TILE'); close(); continue; }
  const layers = parseTile(t.data);
  for (const layer of layers) {
    if (layer.name !== layerName) continue;
    const roads = layer.feats.filter(f => label === 'display' || f.props.type === 'road');
    let near = 0, plain = 0, pf = 0;
    for (const f of roads) {
      const pts = f.parts.flat().map(p => tilePointToLngLat(z, tx, ty, layer.extent, p[0], p[1]));
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      if (Math.min(...xs) < 11.21 && Math.max(...xs) > 11.19 && Math.min(...ys) < 43.86 && Math.max(...ys) > 43.83) near++;
      if (label === 'vec') { if (f.props.prefab != null) pf++; else plain++; }
    }
    console.log(label, 'layer', layer.name, 'feats', layer.feats.length, 'roads', roads.length, 'near', near, label === 'vec' ? { plain, pf } : '', label === 'vec' ? '' : 'k=' + JSON.stringify(roads.reduce((a, f) => { a[f.props.k] = (a[f.props.k] || 0) + 1; return a; }, {})));
  }
  close();
}
