// QA: check the shipped vec PMTiles (layer ets2) contains the ets2.geojson road geometry
// in the viewports used for the audit, and that the z12 tile grid covering those viewports exists.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openArchive, parseTile, lngLatToTile, tilePointToLngLat } from '../../map-style2/tools/lib/mvt-decode.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const ARCHIVE = path.join(ROOT, 'data', 'maps', 'vector', 'local_ets2.pmtiles');
const GEOJSON = path.join(ROOT, 'research', 'map-vanilla', 'work', 'vec', 'ets2.geojson');
const { archive, close } = openArchive(ARCHIVE);
const roads = JSON.parse(fs.readFileSync(GEOJSON, 'utf8')).features.filter((f) => f.properties?.type === 'road');

// MapLibre: world px = 512 * 2^zoom; viewport 1920x1080 at DPR 1
function viewportBBox(lng, lat, zoom, W = 1920, H = 1080) {
  const world = 512 * 2 ** zoom;
  const mercY = (l) => Math.log(Math.tan(Math.PI / 4 + (l * Math.PI / 180) / 2));
  const latFromMerc = (m) => (2 * Math.atan(Math.exp(m)) - Math.PI / 2) * 180 / Math.PI;
  const x0 = (lng + 180) / 360 * world - W / 2, x1 = x0 + W;
  const ym = (1 - mercY(lat) / Math.PI) / 2 * world;
  const y0 = ym - H / 2, y1 = ym + H / 2;
  return {
    west: x0 / world * 360 - 180, east: x1 / world * 360 - 180,
    north: latFromMerc(Math.PI * (1 - 2 * (y0 / world))), south: latFromMerc(Math.PI * (1 - 2 * (y1 / world))),
  };
}
function tileRoads(z, tx0, tx1, ty0, ty1) {
  const out = []; let missing = 0, tiles = 0, present = 0; const types = {};
  return (async () => {
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      tiles++;
      const t = await archive.getZxy(z, tx, ty);
      if (!t) { missing++; continue; }
      present++;
      for (const layer of parseTile(t.data)) {
        for (const f of layer.feats) {
          if (f.props.type !== 'road') continue;
          types[f.props.roadType] = (types[f.props.roadType] || 0) + 1;
          for (const part of f.parts) {
            const pts = part.map((p) => tilePointToLngLat(z, tx, ty, layer.extent, p[0], p[1]));
            for (let i = 0; i + 1 < pts.length; i++) out.push(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
          }
        }
      }
    }
    return { out, missing, tiles, present, types };
  })();
}
const CELL = 0.002, key = (cx, cy) => cx + ':' + cy;
function segDistMeters(px, py, ax, ay, bx, by) { const cos = Math.cos(py * Math.PI / 180), mx = 111320 * cos, my = 110540; const x0 = (px - ax) * mx, y0 = (py - ay) * my, x1 = (bx - ax) * mx, y1 = (by - ay) * my; const l2 = x1 * x1 + y1 * y1; let t = l2 ? (x0 * x1 + y0 * y1) / l2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(x0 - t * x1, y0 - t * y1); }
const TESTS = [
  { name: 'firenze', lng: 11.240373, lat: 43.809204 },
  { name: 'berlin', lng: 12.71731, lat: 52.68033 },
  { name: 'amsterdam', lng: 4.52128, lat: 52.2855 },
  { name: 'rotterdam', lng: 4.41241, lat: 52.0463 },
  { name: 'munich', lng: 11.20333, lat: 48.29924 },
  { name: 'frankfurt', lng: 8.39976, lat: 50.26069 },
];
const report = { archive: ARCHIVE, sourceMaxZoomInStyle: 12, tests: [] };
for (const t of TESTS) {
  for (const zoom of [10, 11, 12, 13]) {
    const bb = viewportBBox(t.lng, t.lat, zoom);
    const srcZ = Math.min(12, Math.floor(zoom)); // style source maxzoom 12 => z13 overzooms z12
    // tiles covering bbox at srcZ (pad 1 tile for buffer)
    const [txa, tya] = lngLatToTile(bb.west, bb.north, srcZ), [txb, tyb] = lngLatToTile(bb.east, bb.south, srcZ);
    const tileData = await tileRoads(srcZ, txa - 1, txb + 1, tya - 1, tyb + 1);
    const grid = new Map();
    for (let i = 0; i < tileData.out.length; i += 4) {
      const ax = tileData.out[i], ay = tileData.out[i + 1], bx = tileData.out[i + 2], by = tileData.out[i + 3];
      for (let cx = Math.floor(Math.min(ax, bx) / CELL); cx <= Math.floor(Math.max(ax, bx) / CELL); cx++) for (let cy = Math.floor(Math.min(ay, by) / CELL); cy <= Math.floor(Math.max(ay, by) / CELL); cy++) { const k = key(cx, cy); let arr = grid.get(k); if (!arr) { arr = []; grid.set(k, arr); } arr.push(ax, ay, bx, by); }
    }
    const nearest = (px, py) => { const cx = Math.floor(px / CELL), cy = Math.floor(py / CELL); let best = Infinity; for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iy = cy - 1; iy <= cy + 1; iy++) { const arr = grid.get(key(ix, iy)); if (!arr) continue; for (let j = 0; j < arr.length; j += 4) { const d = segDistMeters(px, py, arr[j], arr[j + 1], arr[j + 2], arr[j + 3]); if (d < best) best = d; } } return best; };
    // ets2.geojson road sample points inside viewport
    let checked = 0, covered = 0, worst = 0; const bad = [];
    for (const f of roads) {
      const c = f.geometry.coordinates;
      for (let i = 0; i < c.length; i++) {
        const p = c[i];
        if (p[0] < bb.west || p[0] > bb.east || p[1] < bb.south || p[1] > bb.north) continue;
        const pts = [p]; if (i + 1 < c.length) { const q = c[i + 1]; pts.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]); }
        for (const s of pts) {
          if (s[0] < bb.west || s[0] > bb.east || s[1] < bb.south || s[1] > bb.north) continue;
          checked++; const d = nearest(s[0], s[1]); if (d <= 6) covered++; if (d > worst) worst = d;
          if (d > 6 && bad.length < 3) bad.push({ id: f.id, prefab: f.properties.prefab, roadType: f.properties.roadType, at: s.map((v) => +v.toFixed(5)), gapM: +d.toFixed(1) });
        }
      }
    }
    const rec = { city: t.name, zoom, bbox: Object.fromEntries(Object.entries(bb).map(([k, v]) => [k, +v.toFixed(5)])), srcTileZoom: srcZ, tileRange: [txa - 1, txb + 1, tya - 1, tyb + 1], tiles: tileData.tiles, present: tileData.present, missing: tileData.missing, tileRoadTypes: tileData.types, ets2PointsChecked: checked, coveredWithin6m: covered, coveragePct: checked ? +(covered / checked * 100).toFixed(2) : null, worstGapM: +worst.toFixed(1), badSamples: bad };
    report.tests.push(rec);
    console.log(`${t.name} z${zoom} (src z${srcZ}): tiles ${tileData.present}/${tileData.tiles} missing=${tileData.missing}; tile roads=${JSON.stringify(tileData.types)}; ets2 points=${checked} covered<=6m=${checked ? (covered / checked * 100).toFixed(1) : '-'}% worst=${worst.toFixed(1)}m`);
  }
}
fs.writeFileSync(path.join(ROOT, 'research', 'map-audit', 'tile-coverage.json'), JSON.stringify(report, null, 2));
close();
