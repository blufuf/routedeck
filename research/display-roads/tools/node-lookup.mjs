import fs from 'node:fs';
const [parserDir, ...uids] = process.argv.slice(2);
const nodes = JSON.parse(fs.readFileSync(parserDir + '/europe-nodes.json', 'utf8'));
const list = Array.isArray(nodes) ? nodes : (nodes.nodes || Object.values(nodes));
for (const uid of uids) {
  const n = list.find(x => String(x.uid) === uid);
  console.log(uid, n ? JSON.stringify({ x: n.x, y: n.y, rotation: n.rotation }) : 'NOT FOUND');
}
