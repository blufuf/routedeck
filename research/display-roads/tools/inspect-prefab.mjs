// Inspect a prefab description + its instance + nodes.
//   node inspect-prefab.mjs <parserDir> <prefabToken|prefabPathSubstr> [instanceLimit]
import fs from 'node:fs';
import path from 'node:path';

const parserDir = process.argv[2];
const needle = process.argv[3];
const limit = +(process.argv[4] || 3);
const descs = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-prefabDescriptions.json'), 'utf8'));
console.log('descriptions', descs.length, 'keys of desc[0]:', Object.keys(descs[0]));
const d = descs.find(x => x.path === needle) || descs.find(x => String(x.path || '').includes(needle)) || descs.find(x => x.token === needle);
if (!d) { console.log('desc not found'); process.exit(1); }
console.log('DESC token', d.token, 'path', d.path, 'keys', Object.keys(d));
console.log('nodes', JSON.stringify(d.nodes));
console.log('mapPoints count', d.mapPoints?.length);
const typeCount = {};
for (const p of d.mapPoints || []) typeCount[p.type] = (typeCount[p.type] || 0) + 1;
console.log('mapPoint types', typeCount);
for (const [i, p] of (d.mapPoints || []).entries()) {
  if (p.type === 'road') console.log('road mp', i, JSON.stringify(p));
}
for (const [i, p] of (d.mapPoints || []).entries()) {
  if (p.type !== 'road') { console.log('other mp', i, JSON.stringify(p)); break; }
}
console.log('-- all non-road mapPoints --');
for (const [i, p] of (d.mapPoints || []).entries()) if (p.type !== 'road') console.log(i, JSON.stringify(p).slice(0, 400));

const prefabs = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-prefabs.json'), 'utf8'));
console.log('prefab instances', Array.isArray(prefabs) ? prefabs.length : Object.keys(prefabs));
const list = Array.isArray(prefabs) ? prefabs : (prefabs.prefabs || Object.values(prefabs));
const inst = list.filter(p => (p.prefabPath === d.path) || (p.token === d.token));
console.log('instances for desc:', inst.length);
for (const p of inst.slice(0, limit)) console.log('INST', JSON.stringify(p));
if (inst[0]) {
  const nodes = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-nodes.json'), 'utf8'));
  const nlist = Array.isArray(nodes) ? nodes : (nodes.nodes || Object.values(nodes));
  console.log('nodes total', nlist.length, 'sample', JSON.stringify(nlist[0]));
  const uids = new Set((inst[0].nodeUids || []).map(String));
  console.log('anchor node:', JSON.stringify(nlist.find(n => String(n.uid) === String(inst[0].nodeUids?.[0]))));
}
