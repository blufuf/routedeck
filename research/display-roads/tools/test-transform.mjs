// Test prefab transform on one instance: print bbox of transformed mapPoints in lng/lat.
import fs from 'node:fs';
import { ets2ToLngLat } from '../../../runtime/map-service/ets2-projection.mjs';

const parserDir = process.argv[2];
const uid = process.argv[3];
const prefabs = JSON.parse(fs.readFileSync(parserDir + '/europe-prefabs.json', 'utf8'));
const descs = JSON.parse(fs.readFileSync(parserDir + '/europe-prefabDescriptions.json', 'utf8'));
const nodes = JSON.parse(fs.readFileSync(parserDir + '/europe-nodes.json', 'utf8'));
const nodeBy = new Map((Array.isArray(nodes) ? nodes : nodes.nodes).map(n => [String(n.uid), n]));
const descByToken = new Map(descs.map(d => [d.token, d]));
const p = (Array.isArray(prefabs) ? prefabs : prefabs.prefabs).find(x => String(x.uid) === uid);
console.log('instance', JSON.stringify(p));
const desc = descByToken.get(p.token);
const anchor = nodeBy.get(String(p.nodeUids[0]));
const origin = desc.nodes[p.originNodeIndex || 0];
const theta = anchor.rotation - (origin.rotation || 0);
console.log('token', p.token, 'path', desc.path, 'anchor', anchor.uid, [anchor.x, anchor.y, anchor.rotation], 'origin', [origin.x, origin.y, origin.rotation], 'theta', theta);
const cos = Math.cos(theta), sin = Math.sin(theta);
function tx(px, py) {
  const vx = px - origin.x, vy = py - origin.y;
  return [cos * vx - sin * vy + anchor.x, sin * vx + cos * vy + anchor.y];
}
let minLng = 1e9, minLat = 1e9, maxLng = -1e9, maxLat = -1e9;
const pts = [];
for (const mp of desc.mapPoints || []) {
  if (mp.type !== 'road') continue;
  const [x, z] = tx(mp.x, mp.y);
  const [lng, lat] = ets2ToLngLat(x, z);
  pts.push({ x, z, lng, lat, mp });
  minLng = Math.min(minLng, lng); maxLng = Math.max(maxLng, lng);
  minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
}
console.log('bbox lng/lat', minLng.toFixed(5), minLat.toFixed(5), maxLng.toFixed(5), maxLat.toFixed(5));
console.log('first 3 pts', pts.slice(0, 3).map(q => ({ world: [q.x.toFixed(1), q.z.toFixed(1)], ll: [q.lng.toFixed(5), q.lat.toFixed(5)], lb: q.mp.lanesLeft, rb: q.mp.lanesRight, off: q.mp.offset })));
