// Graph nodes shared by more than one prefab instance. At a large roundabout
// an exit arm may belong to an attached T/minim prefab whose own nodes were
// removed from the route graph, so the ring node has no direct external edge
// there; the shared-node flag lets exit counting see that arm.
//
// Output: data/maps/local_ets2/route-graph-local_ets2-shared-nodes.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] || path.join(here, '..', '..'));
const parserDir = path.join(root, 'research', 'map-vanilla', 'work', 'parser');
const graphFile = path.join(root, 'research', 'map-vanilla', 'work', 'local_ets2', 'route-graph-local_ets2.json');
const outFile = path.join(root, 'data', 'maps', 'local_ets2', 'route-graph-local_ets2-shared-nodes.json');

const graph = JSON.parse(fs.readFileSync(graphFile, 'utf8'));
const nodes = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-nodes.json'), 'utf8'));
const key = (x, y) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
const uidByXY = new Map();
for (const n of nodes) uidByXY.set(key(n.x, n.y), n.uid);
const idxByUid = new Map();
for (let i = 0; i < graph.nodes.length; i++) {
  const [x, y] = graph.nodes[i];
  const uid = uidByXY.get(key(x, y));
  if (uid) idxByUid.set(uid, i);
}
const prefabs = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-prefabs.json'), 'utf8'));
const count = new Map();
for (const p of prefabs) {
  for (const uid of new Set(p.nodeUids || [])) count.set(uid, (count.get(uid) || 0) + 1);
}
const shared = [];
for (const [uid, n] of count) {
  if (n < 2) continue;
  const idx = idxByUid.get(uid);
  if (idx != null) shared.push(idx);
}
shared.sort((a, b) => a - b);
fs.writeFileSync(outFile, JSON.stringify(shared));
console.log('shared prefab nodes in graph:', shared.length, 'sample', shared.slice(0, 20), 'contains 165661:', shared.includes(165661));
