#!/usr/bin/env node
// RoadDeck map CLI (Node ESM, no dependencies).
//   node src/cli.mjs search "Berlin" [--limit 10] [--json]
//   node src/cli.mjs route "Berlin" "Paris" [--profile fastest|shortest] [--json] [--out route.json]
//   node src/cli.mjs route --from 8897.6,-11127.3 --to 87335.7,-41794.0
//   node src/cli.mjs info
// Data dir: --data <dir> or env ROADDECK_MAP_DATA (default: %LOCALAPPDATA%/TruckDash/maps/ets2-d781b9adc913).
import fs from 'node:fs';
import { RoadDeckMap, DEFAULT_MAP_DIR } from './roaddeck-map.mjs';

function parseArgs(argv) {
  const pos = []; const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key === 'json') opt.json = true;
      else if (i + 1 < argv.length) opt[key] = argv[++i];
      else opt[key] = true;
    } else pos.push(a);
  }
  return { pos, opt };
}
function parsePoint(s) {
  const m = String(s).match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

const { pos, opt } = parseArgs(process.argv.slice(2));
const cmd = pos[0];
if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log('Usage: node src/cli.mjs search <query> [--limit N] [--json] [--data DIR]');
  console.log('       node src/cli.mjs route <from place|x,z> <to place|x,z> [--profile fastest|shortest] [--json] [--out FILE] [--data DIR]');
  console.log('       node src/cli.mjs info [--json] [--data DIR]');
  process.exit(0);
}
const t0 = performance.now();
const map = new RoadDeckMap({ dataDir: opt.data || DEFAULT_MAP_DIR });
const loadMs = performance.now() - t0;
const out = (obj) => { const s = JSON.stringify(obj, null, opt.json ? 0 : 2); if (opt.out) fs.writeFileSync(opt.out, s); else console.log(s); };

if (cmd === 'info') {
  const g = map.graph;
  const info = {
    dataDir: map.dataDir, variant: map.variant, graphSource: g.source, loadMs: Math.round(loadMs),
    nodes: g.n, edges: g.ne, midPoints: g.nMid, directedArcs: g.nDir,
    components: g.componentSize.length, giantComponentNodes: g.componentSize[g.giantComponent],
    edgeStats: g.edgeStats, hasTimes: !!g.edgeT, hasPrefabs: !!g.prefabs, hasLanes: !!g.lanes, hasDlcGuards: !!g.edgeG,
    cities: map.cities.length, citiesInPois: Object.keys(map.pois?.cities || {}).length,
    companies: (map.pois?.companies || []).length, facilities: (map.pois?.facilities || []).length,
    viewpoints: Object.keys(map.pois?.viewpoints || {}).length, cityAreas: map.areas.length,
  };
  if (opt.json) out(info);
  else for (const [k, v] of Object.entries(info)) console.log(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  process.exit(0);
}

if (cmd === 'search') {
  const query = pos.slice(1).join(' ');
  const results = map.search(query, { limit: Number(opt.limit) || 20 });
  if (opt.json) { out(results); process.exit(0); }
  if (!results.length) { console.log('Nothing found for: ' + query); process.exit(0); }
  for (const r of results) {
    console.log(`${r.kind.padEnd(10)} ${String(r.name).padEnd(32)} ${String(r.city || '').padEnd(18)} x=${r.x.toFixed(1)} z=${r.z.toFixed(1)} lng=${r.lng.toFixed(5)} lat=${r.lat.toFixed(5)}  id=${r.id}`);
  }
  process.exit(0);
}

if (cmd === 'route') {
  let a = pos[1], b = pos[2];
  if (opt.from) a = opt.from; if (opt.to) b = opt.to;
  if (a == null || b == null) { console.error('route needs from and to (place name or x,z)'); process.exit(2); }
  const resolve = (s) => {
    const p = parsePoint(s);
    if (p) return { x: p[0], z: p[1], name: `${p[0]},${p[1]}` };
    const c = map.city(s);
    if (!c) { console.error(`Unknown city/place: ${s}. Use "search" or pass x,z.`); process.exit(2); }
    return { x: c.x, z: c.z, name: c.name };
  };
  const A = resolve(a), B = resolve(b);
  const t = performance.now();
  const r = map.route(A.x, A.z, B.x, B.z, { profile: opt.profile === 'shortest' ? 'shortest' : 'fastest' });
  const ms = performance.now() - t;
  if (!r) { console.error('No route found'); process.exit(1); }
  if (opt.json) {
    const json = { from: A.name, to: B.name, ...r };
    out(json);
    process.exit(0);
  }
  console.log(`Route ${A.name} -> ${B.name} (${r.profile}): ${r.points.length} points, ${r.edges.length} edges, ${ms.toFixed(0)} ms (load ${loadMs.toFixed(0)} ms)`);
  console.log(`  world distance: ${(r.distanceMeters / 1000).toFixed(1)} km (geometry ${(r.geometryMeters / 1000).toFixed(1)} km)`);
  console.log(`  game distance:  ${r.gameKm} km  (ferry ${(r.ferryGameMeters / 1000).toFixed(1)} km; land ${(r.gameLandMeters / 1000).toFixed(1)} km)`);
  console.log(`  graph time:     ${r.timeSeconds.toFixed(0)} s (${r.timeHours} h) — model time, NOT real ETA`);
  console.log(`  ETA estimate:   ${(r.etaSeconds / 3600).toFixed(2)} h at ${r.avgSpeedKmh} km/h (land only, heuristic)`);
  console.log(`  snap: start node #${r.snappedStart.node} ${r.snappedStart.distanceMeters.toFixed(0)} m from requested point; end node #${r.snappedEnd.node} ${r.snappedEnd.distanceMeters.toFixed(0)} m${r.snappedToStartComponent ? ' (end re-snapped into start component)' : ''}`);
  console.log(`  steps: ${r.steps.length} (depart + turns + arrive, no road names)`);
  for (const s of r.steps.slice(0, 12)) console.log(`    ${s.type}${s.direction ? '/' + s.direction : ''} ${s.angleDeg}° at ${(s.cumDistanceMeters / 1000).toFixed(2)} km world (step ${(s.distanceMeters / 1000).toFixed(2)} km) x=${s.x.toFixed(0)} z=${s.z.toFixed(0)}`);
  if (r.steps.length > 12) console.log(`    ... ${r.steps.length - 13} more ...`);
  if (r.steps.length > 12) { const s = r.steps[r.steps.length - 1]; console.log(`    ${s.type} at ${(s.cumDistanceMeters / 1000).toFixed(2)} km`); }
  console.log(`  first polyline points (lng,lat): ${r.polyline.slice(0, 3).map(p => p.map(v => v.toFixed(5)).join(',')).join(' | ')}`);
  console.log(`  last  polyline point: ${r.polyline[r.polyline.length - 1].map(v => v.toFixed(5)).join(',')}`);
  process.exit(0);
}

console.error('Unknown command: ' + cmd);
process.exit(2);
