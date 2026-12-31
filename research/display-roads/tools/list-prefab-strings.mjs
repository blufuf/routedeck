import fs from 'node:fs';
const [file, prefix] = process.argv.slice(2);
for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
  if (!line.includes('"type":"road"') || !line.includes(prefix)) continue;
  let f; try { f = JSON.parse(line.replace(/,\s*$/, '')); } catch { continue; }
  if (f.properties.type !== 'road') continue;
  if (!String(f.id).startsWith(prefix)) continue;
  const p = f.properties;
  const c = f.geometry.coordinates;
  console.log(f.id, JSON.stringify({ prefabPath: p.prefabPath, off: p.offset, L: p.leftLanes, R: p.rightLanes, roadType: p.roadType, hidden: p.hidden }), 'n=' + c.length, 'first', c[0].map(v => +v.toFixed(5)), 'last', c[c.length - 1].map(v => +v.toFixed(5)), 'all', JSON.stringify(c.map(q => q.map(v => +v.toFixed(5)))));
}
