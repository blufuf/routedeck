// QA: inspect vec PMTiles at Firenze center for z11/z12/z13.
import { openArchive, parseTile, lngLatToTile, tilePointToLngLat } from '../../map-style2/tools/lib/mvt-decode.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const FILE = process.argv[2] || path.join(ROOT, 'data', 'maps', 'vector', 'local_ets2.pmtiles');
const lng = Number(process.argv[3] || 11.240373), lat = Number(process.argv[4] || 43.809204);
const { archive, close } = openArchive(FILE);
const header = await archive.getHeader();
console.log('header', JSON.stringify({ minZoom: header.minZoom, maxZoom: header.maxZoom, bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat], numTiles: header.numAddressedTiles, tileType: header.tileType }));
for (const z of [11, 12, 13]) {
  const [tx, ty] = lngLatToTile(lng, lat, z);
  const t = await archive.getZxy(z, tx, ty);
  if (!t) { console.log(`z${z} tile ${tx}/${ty}: MISSING`); continue; }
  const layers = parseTile(t.data);
  for (const layer of layers) {
    const roads = layer.feats.filter((f) => f.props.type === 'road');
    const types = {}; for (const f of roads) types[f.props.roadType] = (types[f.props.roadType] || 0) + 1;
    const allTypes = {}; for (const f of layer.feats) allTypes[f.props.type] = (allTypes[f.props.type] || 0) + 1;
    console.log(`z${z} tile ${tx}/${ty}: layer=${layer.name} feats=${layer.feats.length} roads=${roads.length} roadTypes=${JSON.stringify(types)} allTypes=${JSON.stringify(allTypes)}`);
    // features near the west roundabout [~11.214,43.808?] later; print top 5 by vertex count with bbox
    const enriched = roads.map((f) => {
      const pts = f.parts.flat().map((p) => tilePointToLngLat(z, tx, ty, layer.extent, p[0], p[1]));
      return { f, pts };
    });
    enriched.sort((a, b) => b.pts.length - a.pts.length);
    for (const e of enriched.slice(0, 6)) console.log('   pts=' + e.pts.length, 'props=' + JSON.stringify(e.f.props), 'first=' + JSON.stringify(e.pts[0].map((v) => +v.toFixed(6))));
    console.log('   props keys sample:', JSON.stringify(roads[0]?.props));
  }
}
close();
