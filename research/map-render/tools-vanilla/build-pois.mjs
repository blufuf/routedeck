// Builds data/maps/enriched/pois.geojson from data/maps/pois-local_ets2.json.
// One Point feature per company / facility / viewpoint / bus station, with
// properties consumed by the style (kind, icon, name, code, city, prio).
//
//   node tools/build-pois.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const DATA = path.join(ROOT, 'data', 'maps-vanilla');
const OUT_DIR = path.join(DATA, 'enriched');

const pois = JSON.parse(fs.readFileSync(path.join(DATA, 'pois-local_ets2.json'), 'utf8'));
const citiesRaw = JSON.parse(fs.readFileSync(path.join(DATA, 'local_ets2', 'Cities.json'), 'utf8'));
const cityByToken = new Map(citiesRaw.map(c => [c.Token, c]));
const cityName = (token) => {
  const c = cityByToken.get(token);
  if (c) return c.Native || c.Name;
  const fallback = pois.cities && pois.cities[token];
  if (fallback) return fallback;
  return String(token || '').split(/[_\-]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
};
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const features = [];
const push = (lng, lat, props) => features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [r5(lng), r5(lat)] } });

const FAC = {
  g: { icon: 'fuel', prio: 10 }, p: { icon: 'parking', prio: 90 }, d: { icon: 'dealer', prio: 40 },
  s: { icon: 'service', prio: 20 }, r: { icon: 'garage', prio: 30 }, w: { icon: 'weigh', prio: 70 },
  c: { icon: 'parking', prio: 90 }, a: { icon: 'viewpoint', prio: 60 }, b: { icon: 'bus', prio: 65 },
};
const stats = {};

for (const c of pois.companies || []) {
  const [x, z, code, name, cityToken] = c;
  const [lng, lat] = ets2ToLngLat(x, z);
  push(lng, lat, { kind: 'company', icon: 'company', name: name || code, code: code || '', city: cityName(cityToken), token: cityToken || '', prio: 50 });
  stats.company = (stats.company || 0) + 1;
}
for (const f of pois.facilities || []) {
  const [x, z, code] = f;
  const info = FAC[code] || { icon: 'poi', prio: 95 };
  const [lng, lat] = ets2ToLngLat(x, z);
  push(lng, lat, { kind: 'facility', icon: info.icon, code, prio: info.prio });
  stats['facility:' + code] = (stats['facility:' + code] || 0) + 1;
}
for (const [token, v] of Object.entries(pois.viewpoints || {})) {
  const [x, z, name] = v;
  const [lng, lat] = ets2ToLngLat(x, z);
  push(lng, lat, { kind: 'viewpoint', icon: 'viewpoint', name: name || cityName(token), token, prio: 60 });
  stats.viewpoint = (stats.viewpoint || 0) + 1;
}
for (const [token, v] of Object.entries(pois.busStations || {})) {
  const x = v[0], z = v[1];
  const [lng, lat] = ets2ToLngLat(x, z);
  push(lng, lat, { kind: 'busStation', icon: 'bus', name: cityName(token), token, prio: 65 });
  stats.busStation = (stats.busStation || 0) + 1;
}

const fc = {
  type: 'FeatureCollection',
  name: 'pois',
  properties: { note: 'RoadDeck POIs from TruckDash pois-local_ets2.json; kind=company|facility|viewpoint|busStation; icon=sprite icon id; prio=lower is more important' },
  features,
};
fs.mkdirSync(OUT_DIR, { recursive: true });
const outFile = path.join(OUT_DIR, 'pois.geojson');
fs.writeFileSync(outFile, JSON.stringify(fc));
console.log(`wrote ${outFile}: ${features.length} features, ${(fs.statSync(outFile).size / 1024).toFixed(0)} KB`);
console.log(stats);

// Ferry links (port pairs) for z<4, where the vendor PMTiles has no tiles.
const ferryFeatures = (pois.ferries || []).filter(f => Array.isArray(f) && f.length >= 4).map((f) => {
  const a = ets2ToLngLat(f[0], f[1]), b = ets2ToLngLat(f[2], f[3]);
  return { type: 'Feature', properties: { kind: 'ferry' }, geometry: { type: 'LineString', coordinates: [[r5(a[0]), r5(a[1])], [r5(b[0]), r5(b[1])]] } };
});
const ferryFile = path.join(OUT_DIR, 'ferries.geojson');
fs.writeFileSync(ferryFile, JSON.stringify({ type: 'FeatureCollection', name: 'ferries', features: ferryFeatures }));
console.log(`wrote ${ferryFile}: ${ferryFeatures.length} ferry links`);
