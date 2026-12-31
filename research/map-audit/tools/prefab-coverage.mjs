// QA: compare parser prefab instances (europe-prefabs.json + europe-prefabDescriptions.json)
// with generated ets2.geojson (work/vec, input of local_ets2.pmtiles).
// Usage: node prefab-coverage.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const P = path.join(ROOT, 'research', 'map-vanilla', 'work', 'parser');
const G = path.join(ROOT, 'research', 'map-vanilla', 'work', 'vec', 'ets2.geojson');
const out = (s) => process.stdout.write(s + '\n');
const t0 = Date.now();
const descs = JSON.parse(fs.readFileSync(path.join(P, 'europe-prefabDescriptions.json'), 'utf8'));
const prefabs = JSON.parse(fs.readFileSync(path.join(P, 'europe-prefabs.json'), 'utf8'));
out(`parser: prefabs=${prefabs.length} descriptions=${descs.length} (${Date.now() - t0}ms)`);

// desc stats
const descByToken = new Map();
let descRoadPts = 0, descPolyPts = 0, descRoadSegs = 0, descWithRoads = 0, descWithPolys = 0, descVShape = 0;
for (const d of descs) {
  const pts = d.mapPoints || [];
  const road = pts.filter((p) => p.type === 'road');
  const poly = pts.filter((p) => p.type === 'polygon');
  let segs = 0;
  for (let i = 0; i < pts.length; i++) if (pts[i].type === 'road') for (const n of pts[i].neighbors || []) if (n > i && pts[n] && pts[n].type === 'road') segs++;
  const key = d.token;
  descByToken.set(key, { token: key, path: d.path, road: road.length, poly: poly.length, segs, nodes: (d.nodes || []).length, mapPoints: pts.length });
  descRoadPts += road.length; descPolyPts += poly.length; descRoadSegs += segs;
  if (road.length) descWithRoads++;
  if (poly.length) descWithPolys++;
  if (poly.length === 0 && road.length === 3 && (d.nodes || []).length === 3) descVShape++;
}
out(`descriptions: roadMapPoints=${descRoadPts} polygonMapPoints=${descPolyPts} roadSegments=${descRoadSegs} descWithRoads=${descWithRoads} descWithPolys=${descWithPolys} vShapeTriplets=${descVShape}`);

// prefab instance stats
let instWithRoads = 0, instWithPolys = 0, instNoDesc = 0, instRoadSegs = 0, instHidden = 0, instSecret = 0, instVShape = 0;
const tokenUse = new Map(); const instByUid = new Map();
for (const p of prefabs) {
  const d = descByToken.get(p.token);
  if (!d) { instNoDesc++; continue; }
  if (d.road > 0) instWithRoads++;
  if (d.poly > 0) instWithPolys++;
  instRoadSegs += d.segs;
  if (p.hidden) instHidden++;
  if (p.secret) instSecret++;
  if (d.poly === 0 && d.road === 3 && d.nodes === 3) instVShape++;
  tokenUse.set(p.token, (tokenUse.get(p.token) || 0) + 1);
  instByUid.set(String(p.uid), p);
}
out(`instances: withRoadMapPoints=${instWithRoads} withPolygonMapPoints=${instWithPolys} noDesc=${instNoDesc} sumRoadSegments(instances)=${instRoadSegs} hidden=${instHidden} secret=${instSecret} vShapeTriplets=${instVShape}`);

// generated geojson
const gj = JSON.parse(fs.readFileSync(G, 'utf8'));
const feats = gj.features;
let road = 0, prefabRoads = 0, prefabPolys = 0, mapAreas = 0, hiddenRoads = 0, unknownType = 0;
const perUid = new Map(); const ids = {};
for (const f of feats) {
  const pr = f.properties || {};
  if (pr.type === 'road') {
    road++;
    if (pr.hidden) hiddenRoads++;
    if (pr.prefab) {
      prefabRoads++;
      const id = String(f.id || '');
      const m = /^([0-9a-f]+)road(\d+)$/.exec(id);
      if (m) { const uid = m[1]; if (!perUid.has(uid)) perUid.set(uid, []); perUid.get(uid).push({ i: +m[2], pts: f.geometry.coordinates.length, roadType: pr.roadType, prefab: pr.prefab }); }
      if (!m) ids.odd = (ids.odd || 0) + 1;
      if (!pr.roadType || pr.roadType === 'unknown') unknownType++;
    }
  } else if (pr.type === 'prefab') prefabPolys++;
  else if (pr.type === 'mapArea') mapAreas++;
}
out(`ets2.geojson: features=${feats.length} roads=${road} prefabRoads=${prefabRoads} prefabPolygons=${prefabPolys} mapAreas=${mapAreas} hiddenRoads=${hiddenRoads} unknownRoadType=${unknownType} prefabUidsWithFeatures=${perUid.size} oddIds=${ids.odd || 0}`);

// coverage by prefab instance
let genInst = 0, missingWithRoads = 0, generatedWithNoDescRoad = 0, instWithRoadsButNoFeature = 0;
const missing = []; const countsHist = {};
const instancesWithFeatures = [...perUid.keys()];
for (const uid of instancesWithFeatures) { const p = instByUid.get(uid); const d = p ? descByToken.get(p.token) : null; if (d && d.road > 0) genInst++; }
for (const p of prefabs) {
  const d = descByToken.get(p.token); if (!d || d.road === 0) continue;
  const has = perUid.has(String(p.uid));
  if (has) { const n = perUid.get(String(p.uid)).length; countsHist[n] = (countsHist[n] || 0) + 1; }
  else { instWithRoadsButNoFeature++; missing.push({ uid: p.uid, token: p.token, x: p.x, y: p.y, type: p.type, road: d.road, poly: d.poly, segs: d.segs, nodes: d.nodes, isV: d.poly === 0 && d.road === 3 && d.nodes === 3 }); }
}
out(`coverage: prefab instances with roads that have >=1 generated road feature: ${genInst}/${instWithRoads}; without feature: ${instWithRoadsButNoFeature} (of which vShapeTriplets: ${missing.filter((m) => m.isV).length}, non-V: ${missing.filter((m) => !m.isV).length})`);
const byTokenMissing = {};
for (const m of missing) { const k = m.token + '|' + (m.isV ? 'V' : 'nonV'); byTokenMissing[k] = (byTokenMissing[k] || 0) + 1; }
out('missing by token: ' + JSON.stringify(Object.entries(byTokenMissing).sort((a, b) => b[1] - a[1]).slice(0, 25)));
out('missing feature counts per instance histogram (generated): ' + JSON.stringify(countsHist));
// compare generated road-feature count vs original road segments per instance
let lessThanSegs = 0, moreThanSegs = 0, eqSegs = 0; const ratioHist = {};
for (const [uid, arr] of perUid) {
  const p = instByUid.get(uid); if (!p) continue; const d = descByToken.get(p.token); if (!d) continue;
  if (arr.length < d.segs) lessThanSegs++; else if (arr.length > d.segs) moreThanSegs++; else eqSegs++;
}
out(`per-instance generated road feature count vs raw road segments: less=${lessThanSegs} equal=${eqSegs} more=${moreThanSegs}`);

// sample missing non-V positions (convert game coords to lnglat is done by generator already; raw x/y are ETS2 units ~ meters/19?)
out('sample missing non-V (first 15): ' + JSON.stringify(missing.filter((m) => !m.isV).slice(0, 15)));
// coverage of polygons
let polyMissing = 0, polyMissingTokens = {};
for (const p of prefabs) {
  const d = descByToken.get(p.token); if (!d || d.poly === 0) continue;
  const has = feats.some((f) => f.properties && f.properties.type === 'prefab' && String(f.id || '').startsWith(String(p.uid) + 'poly'));
  if (!has) { polyMissing++; polyMissingTokens[p.token] = (polyMissingTokens[p.token] || 0) + 1; }
}
out(`polygon coverage: prefab instances with polygon mapPoints but no prefab polygon feature: ${polyMissing}; top tokens ${JSON.stringify(Object.entries(polyMissingTokens).sort((a, b) => b[1] - a[1]).slice(0, 15))}`);

// unique prefab tokens used vs unused descriptions and their road mapPoints (unused = no instance -> not expected in map)
let unusedRoadDescs = 0, unusedRoadPts = 0;
for (const d of descs) if (!tokenUse.has(d.token)) { unusedRoadDescs++; unusedRoadPts += d.road; }
out(`descriptions not referenced by any prefab instance: ${unusedRoadDescs} (their road mapPoints: ${unusedRoadPts})`);

// dump missing (non-V) to a json under research/map-audit for the report
const auditDir = path.join(ROOT, 'research', 'map-audit');
const missingDetails = missing.map((m) => { const p = instByUid.get(m.uid); const d = descByToken.get(m.token); return { ...m, pos: [p.x, p.y], originNodeIndex: p.originNodeIndex, nodeUids: p.nodeUids }; });
fs.writeFileSync(path.join(auditDir, 'prefab-missing.json'), JSON.stringify(missingDetails));
out(`wrote prefab-missing.json (${missingDetails.length} entries); total ${Date.now() - t0}ms`);
