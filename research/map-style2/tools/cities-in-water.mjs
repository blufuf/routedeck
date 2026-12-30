// Check every city marker against the water polygons (which game cities are "at sea").
//   node tools/cities-in-water.mjs [--water <geojson>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const MAPS = path.resolve(here, '..', '..', '..', 'data', 'maps');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const waterFile = opt('--water', path.join(MAPS, 'enriched', 'water.geojson'));
const gj = JSON.parse(fs.readFileSync(waterFile, 'utf8'));
const ringsets = [];
for (const f of gj.features) {
  const g = f.geometry; if (!g) continue;
  const list = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  for (const poly of list) {
    let b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of poly[0]) { if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[0] > b[2]) b[2] = p[0]; if (p[1] > b[3]) b[3] = p[1]; }
    ringsets.push({ poly, b });
  }
}
const pip = (x, y, ring) => { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]; if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins; } return ins; };
const inWater = (lng, lat) => {
  let water = false;
  for (const { poly, b } of ringsets) {
    if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
    if (!pip(lng, lat, poly[0])) continue;
    let hole = false;
    for (let k = 1; k < poly.length; k++) if (pip(lng, lat, poly[k])) { hole = true; break; }
    if (!hole) water = true;
  }
  return water;
};
const cities = JSON.parse(fs.readFileSync(path.join(MAPS, 'local_ets2', 'Cities.json'), 'utf8'));
const wet = [];
for (const c of cities) {
  const [lng, lat] = ets2ToLngLat(c.X, c.Y);
  if (inWater(lng, lat)) wet.push({ token: c.Token, name: c.Name, lng: +lng.toFixed(2), lat: +lat.toFixed(2) });
}
console.log(`water=${path.relative(MAPS, waterFile)} cities=${cities.length} inWater=${wet.length}`);
const byToken = wet.map(w => w.token + '(' + w.name + ')').join(', ');
console.log(byToken);
