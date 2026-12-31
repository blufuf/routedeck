import fs from 'node:fs';
import { ets2ToLngLat } from '../../../runtime/map-service/ets2-projection.mjs';
const root = process.argv[2];
const uid = process.argv[3];
const prefabs = JSON.parse(fs.readFileSync(root + '/research/map-vanilla/work/parser/europe-prefabs.json', 'utf8'));
const descs = JSON.parse(fs.readFileSync(root + '/research/map-vanilla/work/parser/europe-prefabDescriptions.json', 'utf8'));
const nodes = JSON.parse(fs.readFileSync(root + '/research/map-vanilla/work/parser/europe-nodes.json', 'utf8'));
const nodeBy = new Map((Array.isArray(nodes) ? nodes : nodes.nodes).map(n => [String(n.uid), n]));
const inst = (Array.isArray(prefabs) ? prefabs : prefabs.prefabs).find(p => String(p.uid) === uid);
const desc = descs.find(d => d.token === inst.token);
const anchor = nodeBy.get(String(inst.nodeUids[0]));
const origin = desc.nodes[inst.originNodeIndex || 0];
const th = anchor.rotation - origin.rotation; const c = Math.cos(th), s = Math.sin(th);
const tx = (px, py) => { const vx = px - origin.x, vy = py - origin.y; return [c * vx - s * vy + anchor.x, s * vx + c * vy + anchor.y]; };
const txLL = (px, py) => ets2ToLngLat(...tx(px, py));
console.log('desc', desc.path, 'origin', origin.x, origin.y, 'theta', th);
for (const [i, mp] of desc.mapPoints.entries()) {
  const [x, z] = tx(mp.x, mp.y); const [lng, lat] = ets2ToLngLat(x, z);
  if (i < 28) console.log(i, 'local', mp.x.toFixed(2), mp.y.toFixed(2), '-> world', x.toFixed(1), z.toFixed(1), 'lnglat', lng.toFixed(5), lat.toFixed(5), 'dist anchor', Math.hypot(x - anchor.x, z - anchor.y).toFixed(1), 'off', mp.offset, 'L', mp.lanesLeft, 'R', mp.lanesRight, 'nb', JSON.stringify(mp.neighbors));
}
