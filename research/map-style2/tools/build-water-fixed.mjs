// Produces the fixed water basemap for RoadDeck:
//   data/maps/enriched/water.geojson             (style source "water")
//   data/maps/vendor/basemap/water-fixed.geojson (durable copy outside enriched/)
//
// What was wrong: Natural Earth's ocean polygon has the REAL Iceland as a hole,
// but the game map places Iceland ~2-3 degrees south-west and ~40% smaller
// (Reykjavik: game -14.79,61.18 vs real -21.90,64.15). The ocean therefore
// covered the whole game island. Fix: remove the real-Iceland hole and re-add
// the same (real, detailed) coastline warped onto the game's Iceland with a
// thin-plate spline fitted to 14 city correspondences, shifted ~10 km seaward
// so the game cities and their roads sit on land. Everything else (rivers/
// lakes/Caspian, latitude clipping at -80..84) is kept from the vendored data.
//
//   node tools/build-water-fixed.mjs [--outKm 10]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fitTPS, tpsError } from './lib/tps.mjs';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const DATA = path.join(ROOT, 'data', 'maps');
const IN = path.join(DATA, 'vendor', 'basemap', 'water.geojson');
const OUTS = [path.join(DATA, 'enriched', 'water.geojson'), path.join(DATA, 'vendor', 'basemap', 'water-fixed.geojson')];
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const OUT_KM = Number(opt('--outKm', '10'));
const LAT_MIN = -80, LAT_MAX = 84;

// real-world city coordinates (Wikipedia) -> game coordinates (Cities.json + ets2ToLngLat)
const PAIRS = [
  ['akureyri', -18.0878, 65.6835], ['blonduos', -20.2800, 65.6590], ['borgarnes', -21.9200, 64.5380],
  ['egilsstadir', -14.3948, 65.2653], ['hofn', -15.2082, 64.2539], ['holmavik', -21.3770, 65.7040],
  ['husavik', -17.3380, 66.0449], ['isafjordur', -23.1350, 66.0740], ['keflavik', -22.5620, 63.9980],
  ['olafsvik', -23.7090, 64.8940], ['patreksfjord', -23.9650, 65.5980], ['reykjavik', -21.8954, 64.1466],
  ['selfoss', -21.0000, 63.9330], ['thorshofn', -15.9000, 66.2000],
];
const cities = JSON.parse(fs.readFileSync(path.join(DATA, 'local_ets2', 'Cities.json'), 'utf8'));
const gameByToken = new Map(cities.map(c => [String(c.Token).toLowerCase(), ets2ToLngLat(c.X, c.Y)]));
const src = [], tgt = [];
for (const [token, lon, lat] of PAIRS) {
  const g = gameByToken.get(token);
  if (!g) { console.warn('missing game city', token); continue; }
  src.push([lon, lat]); tgt.push(g);
}
const cLon = tgt.reduce((a, p) => a + p[0], 0) / tgt.length, cLat = tgt.reduce((a, p) => a + p[1], 0) / tgt.length;
const kmPerLat = 111.32, kmPerLon = 111.32 * Math.cos(cLat * Math.PI / 180);
const shifted = tgt.map(([lon, lat]) => {
  const dx = (lon - cLon) * kmPerLon, dy = (lat - cLat) * kmPerLat; const d = Math.hypot(dx, dy) || 1;
  return [lon + (dx / d) * OUT_KM / kmPerLon, lat + (dy / d) * OUT_KM / kmPerLat];
});
const warp = fitTPS(src, shifted);
console.log('TPS city misplacement (deg):', tpsError(warp, src, shifted).max.toFixed(4), '(spline passes through the 10 km seaward-shifted game cities)');

// ---- geometry helpers ----
function clipRing(ring, ax, bound, keepGreater) {
  const out = [];
  const inside = (p) => (keepGreater ? p[ax] >= bound : p[ax] <= bound);
  const cross = (a, b) => { const t = (bound - a[ax]) / (b[ax] - a[ax]); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i], b = ring[i + 1]; const ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) out.push(cross(a, b));
  }
  return out;
}
const area = (ring) => { let s = 0; for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
const bboxOf = (ring) => { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of ring) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); } return b; };
const pip = (x, y, ring) => { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]; if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins; } return ins; };

const gj = JSON.parse(fs.readFileSync(IN, 'utf8'));
const ocean = gj.features[0].geometry.coordinates[0]; // [outerRing, hole1, hole2, ...]
// find the real-Iceland hole by point-in-ring on real Reykjavik
const REAL_REYK = [-21.8954, 64.1466];
let iceIdx = -1;
for (let k = 1; k < ocean.length; k++) {
  const b = bboxOf(ocean[k]);
  if (b[0] < REAL_REYK[0] && b[2] > REAL_REYK[0] && b[1] < REAL_REYK[1] && b[3] > REAL_REYK[1] && pip(REAL_REYK[0], REAL_REYK[1], ocean[k])) { iceIdx = k; break; }
}
if (iceIdx < 0) { console.error('Iceland hole not found in ' + IN); process.exit(2); }
const realRing = ocean[iceIdx];
console.log(`real Iceland hole #${iceIdx}: ${realRing.length} pts, bbox ${bboxOf(realRing).map(v => v.toFixed(2)).join(', ')}`);
// transform: warp (real -> game), drop the closing point, close again, clip latitudes, round
let warped = realRing.slice(0, -1).map(([x, y]) => warp(x, y));
warped.push([warped[0][0], warped[0][1]]);
warped = clipRing(warped, 1, LAT_MIN, true);
if (warped.length >= 2) { warped.push([warped[0][0], warped[0][1]]); warped = clipRing(warped, 1, LAT_MAX, false); }
if (Math.abs(warped[0][0] - warped[warped.length - 1][0]) > 1e-9 || Math.abs(warped[0][1] - warped[warped.length - 1][1]) > 1e-9) warped.push([warped[0][0], warped[0][1]]);
warped = warped.map(p => [+p[0].toFixed(4), +p[1].toFixed(4)]);
console.log(`game Iceland hole: ${warped.length} pts, bbox ${bboxOf(warped).map(v => v.toFixed(2)).join(', ')}`);
// sanity: the warped coastline must stay in the North Atlantic, not overlap Greenland/Europe
if (!(bboxOf(warped)[0] > -22 && bboxOf(warped)[2] < -7 && bboxOf(warped)[1] > 59 && bboxOf(warped)[3] < 65)) { console.error('warped Iceland bbox out of expected range', bboxOf(warped)); process.exit(3); }

// replace the hole, keep everything else identical
const newOcean = ocean.slice();
newOcean[iceIdx] = warped; // replace in place
const allPolys = gj.features[0].geometry.coordinates.slice();
allPolys[0] = newOcean;

// ---- rebuild every polygon with the same latitude clipping as build-water.mjs ----
const outPolys = [];
for (const poly of allPolys) {
  const rings = [];
  for (const ring of poly) {
    let r = ring.map(p => [p[0], p[1]]);
    r.push([r[0][0], r[0][1]]);
    r = clipRing(r, 1, LAT_MIN, true);
    if (r.length >= 2) { r.push([r[0][0], r[0][1]]); r = clipRing(r, 1, LAT_MAX, false); }
    if (r.length >= 2) { const f = r[0], l = r[r.length - 1]; if (Math.abs(f[0] - l[0]) > 1e-9 || Math.abs(f[1] - l[1]) > 1e-9) r.push([f[0], f[1]]); }
    if (r.length >= 4 && area(r.slice(0, -1)) > 1e-9) rings.push(r.map(p => [+p[0].toFixed(4), +p[1].toFixed(4)]));
  }
  if (rings.length) outPolys.push(rings);
}
const outGj = {
  type: 'FeatureCollection', name: 'water',
  features: [{ type: 'Feature', properties: { clipped: 'lat -80..84', iceland: 'NE 10m coastline warped to game position (14-city TPS, +10 km seaward)' }, geometry: { type: 'MultiPolygon', coordinates: outPolys } }],
};

// ---- verification: no game city should be at sea in the North Atlantic ----
const oceanOut = outPolys[0];
const inWater = (lng, lat) => {
  if (!pip(lng, lat, oceanOut[0])) { /* not in the ocean outer ring: check other polygons below */ }
  else { let hole = false; for (let k = 1; k < oceanOut.length; k++) { const b = bboxOf(oceanOut[k]); if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue; if (pip(lng, lat, oceanOut[k])) { hole = true; break; } } if (!hole) return true; }
  for (let i = 1; i < outPolys.length; i++) if (pip(lng, lat, outPolys[i][0])) return true;
  return false;
};
const wet = cities.filter(c => { const [lng, lat] = ets2ToLngLat(c.X, c.Y); return inWater(lng, lat); });
const iceWet = wet.filter(c => ['akureyri', 'blonduos', 'borgarnes', 'egilsstadir', 'hofn', 'holmavik', 'husavik', 'isafjordur', 'keflavik', 'olafsvik', 'patreksfjord', 'reykjavik', 'selfoss', 'thorshofn'].includes(String(c.Token).toLowerCase()));
console.log(`cities in water: ${wet.length} (was 68); Iceland cities in water: ${iceWet.length} ${iceWet.map(c => c.Token).join(',')}`);

for (const out of OUTS) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(outGj));
  console.log(`wrote ${path.relative(ROOT, out)}: ${outPolys.length} polygons, ${outPolys[0].length - 1} holes in ocean, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
}
