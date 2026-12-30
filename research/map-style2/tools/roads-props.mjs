// Distribution of road properties (roadType, zIndex, height, hidden, etc.) per tile.
//   node tools/roads-props.mjs <z> <lng> <lat> [more lng,lat...]
import path from 'node:path';
import { openArchive, parseTile, MAPS } from './lib/mvt-decode.mjs';
const [zs, ...pts] = process.argv.slice(2);
const z = Number(zs);
const file = path.join(MAPS, 'vector', 'local_ets2.pmtiles');
const { archive, close } = openArchive(file);
const n = 2 ** z;
for (const pt of pts) {
  const [lng, lat] = pt.split(',').map(Number);
  const tx = Math.floor((lng + 180) / 360 * n), ty = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
  const t = await archive.getZxy(z, tx, ty);
  if (!t) { console.log(pt, 'no tile'); continue; }
  const dist = {};
  for (const layer of parseTile(t.data)) for (const f of layer.feats) {
    if (f.props.type !== 'road') continue;
    const key = `${f.props.roadType}|zIndex=${f.props.zIndex}|h=${f.props.height}|hid=${f.props.hidden}|sec=${f.props.secret}`;
    dist[key] = (dist[key] || 0) + 1;
  }
  console.log(`\n${pt} @z${z} tile ${tx}/${ty}:`);
  for (const [k, v] of Object.entries(dist).sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  ${v.toString().padStart(4)}  ${k}`);
}
close();
