import fs from 'node:fs';
const file = process.argv[2];
const g = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const f of g.features) {
  const p = f.properties || {};
  const name = String(p.name || p.label || '');
  if (/ikea|costruzion/i.test(name)) console.log(JSON.stringify({ name, kind: p.kind, icon: p.icon, coords: f.geometry.coordinates }));
}
