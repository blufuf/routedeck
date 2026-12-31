import fs from 'node:fs';
const root = process.argv[2];
const parser = root + '/research/map-vanilla/work/parser';

// --- GeoJSON stats (stream)
const { createReadStream } = fs;
const readline = (await import('node:readline')).default;
const rl = readline.createInterface({ input: createReadStream(root + '/research/map-vanilla/work/vec/ets2.geojson', 'utf8') });
let roads = 0, plain = 0, pf = 0, hiddenPlain = 0, hiddenPf = 0, secretPlain = 0, secretPf = 0, plainPts = 0, pfPts = 0, pfMulti = 0, plainMulti = 0;
const plainType = {};
for await (const line of rl) {
  if (!line.includes('"type":"road"')) continue;
  let f; try { f = JSON.parse(line.replace(/,\s*$/, '')); } catch { continue; }
  const p = f.properties;
  if (p.type !== 'road') continue;
  roads++;
  const g = f.geometry;
  const n = g.type === 'LineString' ? g.coordinates.length : g.coordinates.reduce((a, c) => a + c.length, 0);
  if (p.prefab != null) { pf++; pfPts += n; if (p.hidden) hiddenPf++; if (p.secret) secretPf++; if (g.type === 'MultiLineString') pfMulti++; }
  else { plain++; plainPts += n; if (p.hidden) hiddenPlain++; if (p.secret) secretPlain++; if (g.type === 'MultiLineString') plainMulti++; plainType[p.roadType] = (plainType[p.roadType] || 0) + 1; }
}
console.log('geojson', { roads, plain, pf, hiddenPlain, hiddenPf, secretPlain, secretPf, plainPts, pfPts, pfMulti, plainMulti, plainType });

// --- prefab data
const descs = JSON.parse(fs.readFileSync(parser + '/europe-prefabDescriptions.json', 'utf8'));
const prefabs = JSON.parse(fs.readFileSync(parser + '/europe-prefabs.json', 'utf8'));
const inst = Array.isArray(prefabs) ? prefabs : prefabs.prefabs;
const byToken = new Map();
for (const d of descs) { if (byToken.has(d.token)) console.log('dup token', d.token); byToken.set(d.token, d); }
console.log('descs', descs.length, 'instances', inst.length);
const descStats = { roadMapPoints: 0, polyMapPoints: 0, edges: 0, withRoad: 0, empty: 0, descWithoutToken: 0 };
for (const d of descs) {
  let r = 0, poly = 0, e = 0;
  for (const mp of d.mapPoints || []) {
    if (mp.type === 'road') { r++; for (const nb of mp.neighbors || []) if (nb > (d.mapPoints.indexOf(mp))) e++; }
    else poly++;
  }
  descStats.roadMapPoints += r; descStats.polyMapPoints += poly; descStats.edges += e;
  if (r) descStats.withRoad++; else descStats.empty++;
}
console.log('descStats', descStats);
let instHidden = 0, noDesc = 0, noUids = 0, totalEdges = 0, totalRoadPts = 0, pfWithRoads = 0, pfHiddenWithRoads = 0;
const usedDescs = new Set();
for (const p of inst) {
  if (p.hidden) instHidden++;
  const d = byToken.get(p.token);
  if (!d) { noDesc++; continue; }
  if (!p.nodeUids || !p.nodeUids.length) { noUids++; continue; }
  let e = 0, r = 0;
  for (const mp of d.mapPoints || []) if (mp.type === 'road') { r++; for (const nb of mp.neighbors || []) if (nb > (d.mapPoints.indexOf(mp))) e++; }
  totalEdges += e; totalRoadPts += r;
  if (r) { pfWithRoads++; if (p.hidden) pfHiddenWithRoads++; }
  usedDescs.add(p.token);
}
console.log('instStats', { instHidden, noDesc, noUids, totalEdges, totalRoadPts, pfWithRoads, pfHiddenWithRoads, usedDescs: usedDescs.size });
// how many GeoJSON prefab road strings per road count, per instance not possible
