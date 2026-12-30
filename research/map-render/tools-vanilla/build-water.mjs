// Produces data/maps/enriched/water.geojson from the vendored Natural Earth
// water polygons (vendor/basemap/water.geojson), clipped in latitude so that
// no vertex sits at ±90° (Web Mercator cannot represent the poles: the global
// ocean ring reaches lat 90, which makes geojson-vt produce huge artefacts in
// low-zoom world views). Ring topology and holes are preserved.
//
//   node tools/build-water.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const DATA = path.join(ROOT, 'data', 'maps-vanilla');
const IN = path.join(DATA, 'vendor', 'basemap', 'water.geojson');
const OUT = path.join(DATA, 'enriched', 'water.geojson');
const LAT_MIN = -80, LAT_MAX = 84;

function clipRing(ring, ax, bound, keepGreater) {
  // Sutherland–Hodgman against one axis-aligned half-plane.
  const out = [];
  const inside = (p) => (keepGreater ? p[ax] >= bound : p[ax] <= bound);
  const cross = (a, b) => {
    const t = (bound - a[ax]) / (b[ax] - a[ax]);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i], b = ring[i + 1];
    const ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) out.push(cross(a, b));
  }
  return out;
}
const area = (ring) => { let s = 0; for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };

const src = JSON.parse(fs.readFileSync(IN, 'utf8'));
let keptPolys = 0, droppedPolys = 0, ptsIn = 0, ptsOut = 0;
const outFeatures = [];
for (const f of src.features || []) {
  const g = f.geometry; if (!g) continue;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const outPolys = [];
  for (const poly of polys) {
    const rings = [];
    for (const ring of poly) {
      ptsIn += ring.length;
      let r = ring.map(p => [p[0], p[1]]);
      r.push([r[0][0], r[0][1]]);
      r = clipRing(r, 1, LAT_MIN, true);
      if (r.length >= 2) { r.push([r[0][0], r[0][1]]); r = clipRing(r, 1, LAT_MAX, false); }
      // close the ring (GeoJSON linear ring: first == last)
      if (r.length >= 2) {
        const first = r[0], last = r[r.length - 1];
        if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) r.push([first[0], first[1]]);
      }
      if (r.length >= 4 && area(r.slice(0, -1)) > 1e-9) rings.push(r.map(p => [+p[0].toFixed(4), +p[1].toFixed(4)]));
      ptsOut += Math.max(0, r.length - 1);
    }
    if (rings.length) { outPolys.push(rings); keptPolys++; } else droppedPolys++;
  }
  if (outPolys.length) outFeatures.push({ type: 'Feature', properties: { ...(f.properties || {}), clipped: 'lat -80..84' }, geometry: { type: 'MultiPolygon', coordinates: outPolys } });
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ type: 'FeatureCollection', name: 'water', features: outFeatures }));
console.log(`water.geojson: ${src.features.length} features -> ${outFeatures.length}; polygons kept ${keptPolys}, dropped ${droppedPolys}; points ${ptsIn} -> ${ptsOut}; size ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB (in ${(fs.statSync(IN).size / 1024).toFixed(0)} KB)`);
