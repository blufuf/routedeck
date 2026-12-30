// Clips data/maps/enriched/ferries.geojson to open water, dropping the parts
// of the game's port-pair links that run across land (and whole routes that
// are pure land, e.g. the modded "Calais – Karpinsk" train link).
//   node tools/build-ferries-sea.mjs [--in <geojson>] [--out <geojson>]
// Input: enriched/ferries.geojson (one two-point LineString per port pair).
// Water: vendor/basemap/water-fixed.geojson (same as style source "water").
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const MAPS = path.join(ROOT, 'data', 'maps');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const IN = path.resolve(opt('--in', path.join(MAPS, 'enriched', 'ferries.geojson')));
const OUT = path.resolve(opt('--out', IN));
const OUT_VENDOR = path.join(MAPS, 'vendor', 'basemap', 'ferries-sea.geojson');
const WATER = path.join(MAPS, 'vendor', 'basemap', 'water-fixed.geojson');
const STEP = 0.004; // degrees along the route (~450 m)
const MIN_RUN = 3;   // samples; shorter water bits are dropped

const wg = JSON.parse(fs.readFileSync(WATER, 'utf8'));
const polys = [];
for (const f of wg.features) {
  const g = f.geometry; if (!g) continue;
  const list = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  for (const p of list) {
    const bb = (ring) => { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const q of ring) { if (q[0] < b[0]) b[0] = q[0]; if (q[1] < b[1]) b[1] = q[1]; if (q[0] > b[2]) b[2] = q[0]; if (q[1] > b[3]) b[3] = q[1]; } return b; };
    polys.push({ rings: p, b: bb(p[0]), hb: p.slice(1).map(bb) });
  }
}
const pip = (x, y, ring) => { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]; if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins; } return ins; };
const inWater = (lng, lat) => {
  let wet = false;
  for (const { rings, b, hb } of polys) {
    if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
    if (!pip(lng, lat, rings[0])) continue;
    let hole = false;
    for (let k = 1; k < rings.length; k++) { const h = hb[k - 1]; if (lng < h[0] || lng > h[2] || lat < h[1] || lat > h[3]) continue; if (pip(lng, lat, rings[k])) { hole = true; break; } }
    if (!hole) wet = true;
  }
  return wet;
};
const isLand = (lng, lat) => !inWater(lng, lat);

const src = JSON.parse(fs.readFileSync(IN, 'utf8'));
// Douglas–Peucker: the sampled runs are collinear sub-segments of game port-pair
// links, so they collapse to start/end (keeps the GeoJSON small).
function simplify(pts, tol) {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]]; const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop(); const ax = pts[a][0], ay = pts[a][1], bx = pts[b][0], by = pts[b][1];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy; let idx = -1, maxD = tol2;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay; let d2;
      if (len2 === 0) d2 = px * px + py * py; else { let t = (px * dx + py * dy) / len2; t = Math.max(0, Math.min(1, t)); const qx = px - t * dx, qy = py - t * dy; d2 = qx * qx + qy * qy; }
      if (d2 > maxD) { maxD = d2; idx = i; }
    }
    if (idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const outFeats = []; let clipped = 0, dropped = 0;
for (const f of src.features) {
  if (!f.geometry) continue;
  const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
  for (const line of lines) {
    // resample each consecutive pair and split into water runs
    let run = [];
    const flush = () => { if (run.length >= MIN_RUN) outFeats.push({ type: 'Feature', properties: { kind: 'ferry' }, geometry: { type: 'LineString', coordinates: simplify(run, 0.0008) } }); run = []; };
    for (let s = 0; s + 1 < line.length; s++) {
      const [ax, ay] = line[s], [bx, by] = line[s + 1];
      const len = Math.hypot(bx - ax, by - ay); const n = Math.max(1, Math.ceil(len / STEP));
      for (let i = 0; i < n; i++) {
        const t = i / n; const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        if (inWater(x, y)) { if (run.length === 0 && s > 0) { /* start run inside water */ } run.push([+x.toFixed(5), +y.toFixed(5)]); }
        else if (run.length) { flush(); }
      }
    }
    // last point
    const last = line[line.length - 1];
    if (inWater(last[0], last[1])) run.push([+last[0].toFixed(5), +last[1].toFixed(5)]);
    if (run.length) flush();
  }
}
// count how many source features were partly/fully land
console.log(`ferries: ${src.features.length} source lines -> ${outFeats.length} sea-only runs, ${(fs.statSync(WATER).size / 1024).toFixed(0)}KB water`);
fs.writeFileSync(OUT, JSON.stringify({ type: 'FeatureCollection', name: 'ferries', properties: { note: 'game ferry port-pair links clipped to open water (build-ferries-sea.mjs)' }, features: outFeats }));
fs.mkdirSync(path.dirname(OUT_VENDOR), { recursive: true });
fs.writeFileSync(OUT_VENDOR, fs.readFileSync(OUT));
console.log(`wrote ${path.relative(ROOT, OUT)}: ${outFeats.length} features`);
console.log(`wrote ${path.relative(ROOT, OUT_VENDOR)} (static copy used by the style)`);
