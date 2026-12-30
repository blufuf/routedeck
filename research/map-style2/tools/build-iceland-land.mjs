// Builds data/maps/vendor/basemap/iceland-land.geojson: a land-coloured patch
// covering every Iceland road vertex and city from the game data, with a
// ~9 km margin. It sits on top of the water fill (style layer "iceland-land")
// and hides the remaining Natural-Earth/game coastline mismatch (the Westfjords
// in particular). Shape = union of disks around all road vertices (z8+z10 vec
// tiles) and city markers, rasterised at 0.01 deg and traced to polygons.
//
//   node tools/build-iceland-land.mjs [--outKm 9]
import fs from 'node:fs';
import path from 'node:path';
import { openArchive, parseTile, tilePointToLngLat, MAPS, ROOT } from './lib/mvt-decode.mjs';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const OUT_KM = Number(opt('--outKm', '9'));
const OUT = path.join(MAPS, 'vendor', 'basemap', 'iceland-land.geojson');
const BBOX = [-18.8, 59.9, -8.7, 64.0]; // lon/lat window around game Iceland
const CELL = 0.01;
const x0 = BBOX[0], y0 = BBOX[1], W = Math.round((BBOX[2] - x0) / CELL) + 1, H = Math.round((BBOX[3] - y0) / CELL) + 1;
const grid = new Uint8Array(W * H);

// ---- collect points: road vertices from vec z8 + z10, and Iceland cities ----
const { archive, close } = openArchive(path.join(MAPS, 'vector', 'local_ets2.pmtiles'));
const pts = [];
for (const z of [8, 10]) {
  const n = 2 ** z;
  const tx0 = Math.floor((BBOX[0] + 180) / 360 * n), tx1 = Math.floor((BBOX[2] + 180) / 360 * n);
  const tyOf = (lat) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
  const ty0 = tyOf(BBOX[3]), ty1 = tyOf(BBOX[1]);
  for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
    let t = null; try { t = await archive.getZxy(z, tx, ty); } catch {}
    if (!t || !t.data) continue;
    for (const layer of parseTile(t.data)) {
      if (layer.name !== 'ets2') continue;
      for (const f of layer.feats) {
        if (f.props.type !== 'road') continue;
        for (const part of f.parts) for (const [px, py] of part) {
          const [lng, lat] = tilePointToLngLat(z, tx, ty, layer.extent, px, py);
          if (lng >= BBOX[0] && lng <= BBOX[2] && lat >= BBOX[1] && lat <= BBOX[3]) pts.push([lng, lat]);
        }
      }
    }
  }
}
close();
const cities = JSON.parse(fs.readFileSync(path.join(MAPS, 'local_ets2', 'Cities.json'), 'utf8'));
const ICE_TOKENS = ['akureyri', 'blonduos', 'borgarnes', 'egilsstadir', 'hofn', 'holmavik', 'husavik', 'isafjordur', 'keflavik', 'olafsvik', 'patreksfjord', 'reykjavik', 'selfoss', 'thorshofn'];
const cityPts = [];
for (const c of cities) if (ICE_TOKENS.includes(String(c.Token).toLowerCase())) { const ll = ets2ToLngLat(c.X, c.Y); pts.push(ll); cityPts.push(ll); }
console.log(`points: ${pts.length} (roads z8+z10 + ${cityPts.length} cities)`);

// ---- rasterise disks (radius OUT_KM, adjusted for latitude) ----
const latMid = (BBOX[1] + BBOX[3]) / 2;
const KM_LAT = 110.574, KM_LON = 111.320 * Math.cos(latMid * Math.PI / 180);
const rx = Math.ceil(OUT_KM / (KM_LON * CELL)), ry = Math.ceil(OUT_KM / (KM_LAT * CELL));
const r2 = OUT_KM * OUT_KM;
let marks = 0;
for (const [lng, lat] of pts) {
  const ci = Math.round((lng - x0) / CELL), cj = Math.round((lat - y0) / CELL);
  for (let j = Math.max(0, cj - ry); j <= Math.min(H - 1, cj + ry); j++) {
    const dyKm = (y0 + j * CELL - lat) * KM_LAT;
    for (let i = Math.max(0, ci - rx); i <= Math.min(W - 1, ci + rx); i++) {
      const dxKm = (x0 + i * CELL - lng) * KM_LON;
      if (dxKm * dxKm + dyKm * dyKm <= r2) { const idx = j * W + i; if (!grid[idx]) { grid[idx] = 1; marks++; } }
    }
  }
}
console.log(`grid ${W}x${H} cell=${CELL} deg; inside cells=${marks}, radius=${OUT_KM} km (rx=${rx}, ry=${ry})`);

// ---- keep the largest connected component (drop stray specks) ----
const seen = new Uint8Array(W * H); let best = []; const comps = [];
for (let s = 0; s < W * H; s++) {
  if (!grid[s] || seen[s]) continue;
  const stack = [s]; seen[s] = 1; const cells = [];
  while (stack.length) {
    const c = stack.pop(); cells.push(c);
    const i = c % W, j = (c - i) / W;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const nc = nj * W + ni; if (grid[nc] && !seen[nc]) { seen[nc] = 1; stack.push(nc); }
    }
  }
  comps.push(cells); if (cells.length > best.length) best = cells;
}
console.log(`components: ${comps.length} (sizes ${comps.map(c => c.length).sort((a, b) => b - a).slice(0, 5).join(', ')}...)`);
const keep = new Uint8Array(W * H); for (const c of best) keep[c] = 1;

// ---- boundary edges around inside cells, chained into closed loops ----
const edges = new Map(); // start key "x,y" -> [{x,y,nx,ny}, ...] (usually one)
const K = (i, j) => i + ',' + j;
const has = (i, j) => i >= 0 && j >= 0 && i < W && j < H && keep[j * W + i];
const addEdge = (x, y, nx, ny) => { const k = K(x, y); let a = edges.get(k); if (!a) { a = []; edges.set(k, a); } a.push({ x, y, nx, ny }); };
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  if (!has(i, j)) continue;
  // counter-clockwise around the inside cell: bottom, right, top, left
  if (!has(i, j - 1)) addEdge(i, j, i + 1, j);
  if (!has(i + 1, j)) addEdge(i + 1, j, i + 1, j + 1);
  if (!has(i, j + 1)) addEdge(i + 1, j + 1, i, j + 1);
  if (!has(i - 1, j)) addEdge(i, j + 1, i, j);
}
const used = new Set(); const loops = [];
for (const list of edges.values()) for (const e0 of list) {
  if (e0.used) continue;
  const loop = []; let cur = e0;
  for (;;) {
    cur.used = true;
    loop.push([x0 + cur.x * CELL, y0 + cur.y * CELL]);
    const nextList = edges.get(K(cur.nx, cur.ny)) || [];
    const ne = nextList.find(e => !e.used);
    if (!ne) break;
    cur = ne;
  }
  if (loop.length > 3) loops.push(loop);
}
// Douglas-Peucker
function simplify(pts, tol) {
  if (pts.length <= 4) return pts;
  const keepIdx = new Uint8Array(pts.length); keepIdx[0] = 1; keepIdx[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]]; const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop(); const ax = pts[a][0], ay = pts[a][1], bx = pts[b][0], by = pts[b][1];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy; let idx = -1, maxD = tol2;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay; let d2;
      if (len2 === 0) d2 = px * px + py * py; else { let t = (px * dx + py * dy) / len2; t = Math.max(0, Math.min(1, t)); const qx = px - t * dx, qy = py - t * dy; d2 = qx * qx + qy * qy; }
      if (d2 > maxD) { maxD = d2; idx = i; }
    }
    if (idx > 0) { keepIdx[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keepIdx[i]);
}
const area = (ring) => { let s = 0; for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
// Chaikin corner cutting for a closed ring (rounds the raster stair-steps).
function chaikin(ring, iterations) {
  let r = ring;
  for (let it = 0; it < iterations; it++) {
    const out = [];
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      out.push([p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25], [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]);
    }
    r = out;
  }
  return r;
}
const polys = [];
for (const loop of loops) {
  // loop is open (last point connects to first); simplify as a closed ring by
  // cutting at the point farthest from the start so both halves are handled.
  const closed = [...loop, loop[0]];
  let simp = simplify(closed, 0.012).slice(0, -1);
  simp = chaikin(simp, 3);
  simp = [...simp, simp[0]];
  simp = simp.map(p => [+p[0].toFixed(4), +p[1].toFixed(4)]);
  if (Math.abs(area(simp)) < 0.05) continue; // skip tiny islets
  polys.push([simp]);
}
const bad = polys.filter(p => Math.abs(area(p[0])) < 0.05).length;
const gj = { type: 'FeatureCollection', name: 'iceland-land', features: [{ type: 'Feature', properties: { kind: 'land-patch', note: 'game Iceland roads/cities + 9 km margin' }, geometry: { type: 'MultiPolygon', coordinates: polys } }] };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(gj));
let bbox = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of polys) for (const q of p[0]) { bbox[0] = Math.min(bbox[0], q[0]); bbox[1] = Math.min(bbox[1], q[1]); bbox[2] = Math.max(bbox[2], q[0]); bbox[3] = Math.max(bbox[3], q[1]); }
console.log(`loops=${loops.length} polygons kept=${polys.length} (tiny skipped=${polys.filter(Boolean).length - polys.length}); vertices=${polys.reduce((a, p) => a + p[0].length, 0)}; bbox=${bbox.map(v => v.toFixed(2)).join(', ')}; ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB -> ${path.relative(ROOT, OUT)}`);

