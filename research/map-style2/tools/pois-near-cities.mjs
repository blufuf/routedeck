// Count POIs by icon within a radius (deg) of given city coordinates.
import fs from 'node:fs';
import path from 'node:path';
const MAPS = path.resolve(import.meta.dirname, '..', '..', '..', 'data', 'maps');
const pois = JSON.parse(fs.readFileSync(path.join(MAPS, 'enriched', 'pois.geojson'), 'utf8')).features;
const cities = [['brussel', 3.62, 50.81], ['amsterdam', 4.52, 52.29], ['dijon', 4.6, 47.36], ['frankfurt', 8.4, 50.26], ['koln', 6.39, 51.05], ['reykjavik', -14.79, 61.18]];
for (const [name, lng, lat] of cities) {
  for (const r of [0.25, 0.6]) {
    const c = {}; let n = 0;
    for (const f of pois) { const [x, y] = f.geometry.coordinates; if (Math.abs(x - lng) <= r && Math.abs(y - lat) <= r) { n++; c[f.properties.icon] = (c[f.properties.icon] || 0) + 1; } }
    console.log(`${name} r=${r}: ${n}`, JSON.stringify(c));
  }
}
