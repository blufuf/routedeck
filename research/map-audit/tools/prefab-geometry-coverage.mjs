// QA: verify that every non-hidden prefab road feature in the un-coalesced generator output
// (--skipCoalescing) is geometrically present in the shipped default output (ets2.geojson),
// i.e. that coalescing only merges/renames features and does not lose prefab road geometry.
// Usage: node prefab-geometry-coverage.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const skipPath = path.join(ROOT, 'research', 'map-audit', 'tmp', 'vec-skip', 'ets2.geojson');
const defPath = path.join(ROOT, 'research', 'map-vanilla', 'work', 'vec', 'ets2.geojson');
const t0 = Date.now();
const skip = JSON.parse(fs.readFileSync(skipPath, 'utf8')).features;
const def = JSON.parse(fs.readFileSync(defPath, 'utf8')).features;
const out = (s) => process.stdout.write(s + '\n');
out(`loaded skip=${skip.length} default=${def.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

const skipRoads = skip.filter((f) => f.properties?.type === 'road');
const defRoads = def.filter((f) => f.properties?.type === 'road');
const skipPrefabRoads = skipRoads.filter((f) => f.properties?.prefab);
const skipNormalRoads = skipRoads.filter((f) => !f.properties?.prefab);
const defPrefabRoads = defRoads.filter((f) => f.properties?.prefab);
out(`roads: skip=${skipRoads.length} (prefab=${skipPrefabRoads.length}, normal=${skipNormalRoads.length}); default=${defRoads.length} (prefab-tagged=${defPrefabRoads.length}); merged away/renamed prefab-tagged=${skipPrefabRoads.length - defPrefabRoads.length}`);

// grid index of default road segments
const CELL = 0.002; // degrees (~150-220 m)
const grid = new Map();
const key = (cx, cy) => cx + ':' + cy;
let segCount = 0;
for (let fi = 0; fi < defRoads.length; fi++) {
  const c = defRoads[fi].geometry.coordinates;
  for (let i = 0; i + 1 < c.length; i++) {
    const a = c[i], b = c[i + 1];
    const minx = Math.min(a[0], b[0]), maxx = Math.max(a[0], b[0]);
    const miny = Math.min(a[1], b[1]), maxy = Math.max(a[1], b[1]);
    // put segment into every cell its bbox touches (usually 1-4)
    for (let cx = Math.floor(minx / CELL); cx <= Math.floor(maxx / CELL); cx++) {
      for (let cy = Math.floor(miny / CELL); cy <= Math.floor(maxy / CELL); cy++) {
        const k = key(cx, cy);
        let arr = grid.get(k); if (!arr) { arr = []; grid.set(k, arr); }
        arr.push(a[0], a[1], b[0], b[1]);
        segCount++;
      }
    }
  }
}
out(`default road segments indexed: ${segCount} cell entries, grid cells=${grid.size}`);

const TOL_M = 3.0; // metres; coalescing moves endpoints to a midpoint (<2.5 m apart), vertices otherwise unchanged
function segDistMeters(px, py, ax, ay, bx, by) {
  const cos = Math.cos(py * Math.PI / 180);
  const mx = 111320 * cos, my = 110540;
  const x0 = (px - ax) * mx, y0 = (py - ay) * my, x1 = (bx - ax) * mx, y1 = (by - ay) * my;
  const l2 = x1 * x1 + y1 * y1;
  let t = l2 ? (x0 * x1 + y0 * y1) / l2 : 0; t = Math.max(0, Math.min(1, t));
  const dx = x0 - t * x1, dy = y0 - t * y1;
  return Math.sqrt(dx * dx + dy * dy);
}
function nearestMeters(px, py) {
  const cx = Math.floor(px / CELL), cy = Math.floor(py / CELL);
  let best = Infinity;
  for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iy = cy - 1; iy <= cy + 1; iy++) {
    const arr = grid.get(key(ix, iy)); if (!arr) continue;
    for (let j = 0; j < arr.length; j += 4) {
      const d = segDistMeters(px, py, arr[j], arr[j + 1], arr[j + 2], arr[j + 3]);
      if (d < best) best = d;
    }
  }
  return best;
}

// bboxes for control cities (lng/lat), generous margins
const CITIES = {
  firenze: [10.95, 43.65, 11.45, 43.95],
  berlin: [12.9, 52.3, 13.8, 52.75],
  amsterdam: [4.6, 52.15, 5.1, 52.5],
  rotterdam: [4.1, 51.8, 4.7, 52.1],
  munich: [11.3, 48.05, 11.85, 48.4],
  frankfurt: [8.2, 49.95, 8.85, 50.35],
};
const inCity = (lng, lat, bb) => lng >= bb[0] && lng <= bb[2] && lat >= bb[1] && lat <= bb[3];
const cityStats = {}; for (const k of Object.keys(CITIES)) cityStats[k] = { prefabRoads: 0, fullyCovered: 0, partiallyCovered: 0, uncovered: 0, sampleUncovered: [], maxGapM: 0 };
let totalCovered = 0, totalPartial = 0, totalUncovered = 0; const uncoveredGlobal = [];
let worst = 0; const worstSamples = [];
let ptsChecked = 0;
for (const f of skipPrefabRoads) {
  const c = f.geometry.coordinates;
  // sample each vertex + segment midpoints
  const samples = [];
  for (let i = 0; i < c.length; i++) {
    samples.push(c[i]);
    if (i + 1 < c.length) samples.push([(c[i][0] + c[i + 1][0]) / 2, (c[i][1] + c[i + 1][1]) / 2]);
  }
  let covered = 0, worstGap = 0;
  for (const p of samples) { const d = nearestMeters(p[0], p[1]); ptsChecked++; if (d <= TOL_M) covered++; if (d > worstGap) worstGap = d; }
  const ratio = covered / samples.length;
  const lng = c[0][0], lat = c[0][1];
  const status = ratio >= 0.999 ? 'full' : ratio >= 0.5 ? 'partial' : 'none';
  if (status === 'full') totalCovered++; else if (status === 'partial') totalPartial++; else { totalUncovered++; if (uncoveredGlobal.length < 20) uncoveredGlobal.push({ id: f.id, prefab: f.properties.prefab, roadType: f.properties.roadType, pts: c.length, ratio: +ratio.toFixed(2), worstGap: +worstGap.toFixed(1), start: c[0].map((v) => +v.toFixed(5)) }); }
  if (worstGap > worst) worst = worstGap;
  if (worstGap > TOL_M && worstSamples.length < 20) worstSamples.push({ id: f.id, prefab: f.properties.prefab, roadType: f.properties.roadType, pts: c.length, worstGap: +worstGap.toFixed(1), start: c[0].map((v) => +v.toFixed(5)), end: c[c.length - 1].map((v) => +v.toFixed(5)) });
  for (const [name, bb] of Object.entries(CITIES)) {
    if (!inCity(lng, lat, bb)) continue;
    const s = cityStats[name]; s.prefabRoads++;
    if (status === 'full') s.fullyCovered++; else if (status === 'partial') s.partiallyCovered++; else s.uncovered++;
    if (worstGap > s.maxGapM) s.maxGapM = +worstGap.toFixed(1);
    if (status !== 'full' && s.sampleUncovered.length < 5) s.sampleUncovered.push({ id: f.id, prefab: f.properties.prefab, roadType: f.properties.roadType, ratio: +ratio.toFixed(2), worstGap: +worstGap.toFixed(1), start: c[0].map((v) => +v.toFixed(5)) });
  }
}
out(`coverage of un-coalesced prefab road features by default output (tolerance ${TOL_M} m): full=${totalCovered} partial=${totalPartial} none=${totalUncovered} of ${skipPrefabRoads.length}`);
out(`points checked=${ptsChecked}; worst gap=${worst.toFixed(1)} m`);
out('per-city: ' + JSON.stringify(cityStats, null, 1));
out('uncovered samples: ' + JSON.stringify(uncoveredGlobal, null, 1));
fs.writeFileSync(path.join(ROOT, 'research', 'map-audit', 'prefab-geometry-coverage.json'), JSON.stringify({ toleranceM: TOL_M, skipPrefabRoads: skipPrefabRoads.length, full: totalCovered, partial: totalPartial, none: totalUncovered, pointsChecked: ptsChecked, worstGapM: worst, cityStats, uncoveredGlobal, worstSamples }, null, 2));
out(`done ${((Date.now() - t0) / 1000).toFixed(1)}s`);
