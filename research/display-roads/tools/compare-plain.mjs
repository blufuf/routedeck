// Compare plain road ids between default ets2.geojson and vec-skip ets2.geojson.
import fs from 'node:fs';
import readline from 'node:readline';
async function ids(file) {
  const out = new Map();
  const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8') });
  for await (const line of rl) {
    if (!line.includes('"type":"road"')) continue;
    let f; try { f = JSON.parse(line.replace(/,\s*$/, '')); } catch { continue; }
    const p = f.properties;
    if (p.type !== 'road') continue;
    if (p.prefab != null) continue;
    out.set(String(f.id), 1);
  }
  return out;
}
const root = process.argv[2];
const a = await ids(root + '/research/map-vanilla/work/vec/ets2.geojson');
console.log('default plain', a.size);
const b = await ids(root + '/research/map-audit/tmp/vec-skip/ets2.geojson');
console.log('vecskip plain', b.size);
let newInSkip = 0, missing = 0;
for (const id of b.keys()) if (!a.has(id)) newInSkip++;
for (const id of a.keys()) if (!b.has(id)) missing++;
console.log({ newInSkip, missing });
let n = 0;
for (const id of b.keys()) if (!a.has(id) && n++ < 5) console.log('new sample', id);
