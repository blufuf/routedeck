// Diagnostics for water / borders / ferries / cities GeoJSON files.
//   node tools/inspect-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const MAPS = path.join(ROOT, 'data', 'maps');

function ringArea(ring) { let s = 0; for (let i = 0; i < ring.length - 1; i++) s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return s / 2; }
function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function bboxOfRing(r) { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of r) { if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[0] > b[2]) b[2] = p[0]; if (p[1] > b[3]) b[3] = p[1]; } return b; }

function inspectWater(file, label) {
  const gj = JSON.parse(fs.readFileSync(file, 'utf8'));
  let polys = 0, holes = 0, maxArea = 0, maxAreaIdx = -1;
  const entries = [];
  gj.features.forEach((f, fi) => {
    const g = f.geometry; if (!g) return;
    const list = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of list) {
      polys++;
      holes += Math.max(0, poly.length - 1);
      const outer = poly[0];
      const a = Math.abs(ringArea(outer));
      entries.push({ fi, poly, a });
      if (a > maxArea) { maxArea = a; maxAreaIdx = entries.length - 1; }
    }
  });
  entries.sort((x, y) => y.a - x.a);
  console.log(`\n=== ${label}: ${gj.features.length} features, ${polys} polygons, ${holes} holes, size ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
  console.log('  top polygons by bbox area:');
  for (const e of entries.slice(0, 8)) {
    const b = bboxOfRing(e.poly[0]);
    console.log(`    feat ${e.fi}: rings=${e.poly.length} outerPts=${e.poly[0].length} ringArea=${e.a.toFixed(1)} bbox=[${b.map(v => v.toFixed(1)).join(', ')}]`);
  }
  // test points: Iceland (Reykjavik game coords, geographic), plus known land/sea
  const cities = JSON.parse(fs.readFileSync(path.join(MAPS, 'local_ets2', 'Cities.json'), 'utf8'));
  const testTokens = ['rekjavi', 'reykjavik', 'akureyri', 'brussel', 'dijon', 'frankfurt', 'koln', 'amsterdam', 'paris', 'london', 'dover', 'calais', 'bergen', 'oslo', 'helsinki', 'stockholm'];
  const byToken = new Map(cities.map(c => [String(c.Token).toLowerCase(), c]));
  const tests = [];
  for (const t of testTokens) { const c = byToken.get(t); if (c) tests.push([t, ...ets2ToLngLat(c.X, c.Y)]); }
  // grab Iceland-ish from city names
  for (const c of cities) if (/reyk|akurey|iceland|isafj|seydis|höfn|hofn/i.test(String(c.Name) + ' ' + c.Token)) tests.push([`${c.Token}(${c.Name})`, ...ets2ToLngLat(c.X, c.Y)]);
  console.log('  point-in-water tests:');
  for (const [name, lng, lat] of tests) {
    let hit = null, depth = 0;
    for (const e of entries) {
      const b = bboxOfRing(e.poly[0]);
      if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
      if (!pointInRing(lng, lat, e.poly[0])) continue;
      let insideHole = false;
      for (let k = 1; k < e.poly.length; k++) if (pointInRing(lng, lat, e.poly[k])) insideHole = true;
      if (!insideHole) { hit = e; depth++; }
    }
    console.log(`    ${name.padEnd(28)} ${lng.toFixed(2)},${lat.toFixed(2)} -> ${hit ? `WATER (poly outerPts=${hit.poly[0].length}, holes=${hit.poly.length - 1}, ringArea=${hit.a.toFixed(0)})` : 'land'}`);
  }
  // dump biggest western-Europe-reaching ocean polygons (bbox overlapping Iceland)
  const ice = tests.find(t => /rekj/i.test(t[0]));
  if (ice) {
    const [, ilng, ilat] = ice;
    console.log(`  Iceland reference point ${ilng.toFixed(2)},${ilat.toFixed(2)}; polygons whose bbox covers it (first 10 by area):`);
    for (const e of entries) {
      const b = bboxOfRing(e.poly[0]);
      if (ilng >= b[0] && ilng <= b[2] && ilat >= b[1] && ilat <= b[3]) {
        console.log(`    feat ${e.fi} rings=${e.poly.length} outerPts=${e.poly[0].length} area=${e.a.toFixed(1)} coversOuter=${pointInRing(ilng, ilat, e.poly[0])} bbox=[${b.map(v => v.toFixed(1)).join(', ')}]`);
      }
    }
  }
}

inspectWater(path.join(MAPS, 'vendor', 'basemap', 'water.geojson'), 'vendor/basemap/water.geojson');
inspectWater(path.join(MAPS, 'enriched', 'water.geojson'), 'enriched/water.geojson');

for (const [name, file] of [['countries vendor', 'vendor/basemap/countries.geojson'], ['countries-lowzoom', 'enriched/countries-lowzoom.geojson'], ['ferries', 'enriched/ferries.geojson'], ['cities', 'enriched/cities.geojson'], ['pois', 'enriched/pois.geojson']]) {
  const p = path.join(MAPS, file);
  const gj = JSON.parse(fs.readFileSync(p, 'utf8'));
  const feats = gj.features || [];
  const types = {};
  for (const f of feats) { const k = (f.properties || {}).type || '?'; types[k] = (types[k] || 0) + 1; }
  console.log(`\n=== ${name}: ${feats.length} features, size ${(fs.statSync(p).size / 1024).toFixed(0)} KB`);
  console.log('  sample props:', JSON.stringify(feats[0]?.properties).slice(0, 300));
  console.log('  geometry types:', JSON.stringify(feats.reduce((a, f) => { a[f.geometry?.type] = (a[f.geometry?.type] || 0) + 1; return a; }, {})));
  if (name === 'ferries') for (const f of feats.slice(0, 50)) { const c = f.geometry?.coordinates; console.log('   ferry:', JSON.stringify(f.properties), (Array.isArray(c) ? `pts=${c.length} from ${JSON.stringify(c[0])} to ${JSON.stringify(c[c.length - 1])}` : '').slice(0, 220)); }
  if (name === 'countries-lowzoom') console.log('  props:', JSON.stringify(feats.map(f => f.properties)).slice(0, 600));
  if (name === 'countries vendor') console.log('  props sample:', JSON.stringify(feats.slice(0, 5).map(f => f.properties)));
  if (name === 'cities') console.log('  rank distribution:', JSON.stringify(Object.fromEntries([...new Set(feats.map(f => typeof f.properties.rank + ':' + (f.properties.rank ?? 'none')))].slice(0, 12).map(k => [k, 0]))));
  if (name === 'cities') console.log('  sample cities:', JSON.stringify(feats.slice(0, 3).map(f => f.properties)));
  if (name === 'cities') { const ice = feats.filter(f => /reyk|akurey|iceland/i.test(JSON.stringify(f.properties))); console.log('  iceland cities:', ice.length, JSON.stringify(ice.slice(0, 3).map(f => ({ p: f.properties, c: f.geometry.coordinates })))); }
}
