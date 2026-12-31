// List prefab instances near a lng/lat point, with road-edge counts of their descriptions.
import fs from 'node:fs';
import { ets2ToLngLat } from '../../../runtime/map-service/ets2-projection.mjs';
const root = process.argv[2];
const lng = +process.argv[3], lat = +process.argv[4], rad = +process.argv[5];
const P = root + '/research/map-vanilla/work/parser';
const prefabs = JSON.parse(fs.readFileSync(P + '/europe-prefabs.json', 'utf8'));
const inst = Array.isArray(prefabs) ? prefabs : prefabs.prefabs;
const descs = JSON.parse(fs.readFileSync(P + '/europe-prefabDescriptions.json', 'utf8'));
const descBy = new Map(descs.map(d => [d.token, d]));
for (const p of inst) {
  if (Math.abs(p.x) > 20000 || Math.abs(p.y) > 60000) continue; // Florence region only
  const ll = ets2ToLngLat(p.x, p.y);
  if (Math.abs(ll[0] - lng) > rad || Math.abs(ll[1] - lat) > rad) continue;
  const d = descBy.get(p.token);
  const mps = (d && d.mapPoints) || [];
  let road = 0, edges = 0, poly = 0;
  for (let i = 0; i < mps.length; i++) {
    if (mps[i].type === 'road') { road++; for (const nb of mps[i].neighbors || []) if (nb > i && mps[nb] && mps[nb].type === 'road') edges++; }
    else poly++;
  }
  console.log(JSON.stringify({ uid: p.uid, token: p.token, hidden: p.hidden || false, x: +p.x.toFixed(0), y: +p.y.toFixed(0), ll: ll.map(v => +v.toFixed(3)), path: d && d.path, mapPoints: mps.length, road, edges, poly, nodeUids: (p.nodeUids || []).length }));
}
