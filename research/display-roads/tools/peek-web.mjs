import fs from 'node:fs';
const file = process.argv[2];
const text = fs.readFileSync(file, 'utf8');
const lines = text.split(/\r?\n/);
console.log('lines', lines.length, 'chars', text.length);
let parsed = 0, bad = 0, withFeature = 0;
const types = {}; const keys = {}; let n = 0;
for (const l of lines) {
  if (!l.includes('Feature')) continue;
  withFeature++;
  const s = l.replace(/,\s*$/, '');
  let f; try { f = JSON.parse(s); } catch { bad++; continue; }
  if (f.type !== 'Feature') continue;
  parsed++;
  const p = f.properties || {};
  types[p.type] = (types[p.type] || 0) + 1;
  if (p.type === 'road') {
    if (n < 2) console.log(l.slice(0, 1400));
    n++;
    for (const k of Object.keys(p)) keys[k] = (keys[k] || 0) + 1;
  }
}
console.log({ withFeature, parsed, bad });
console.log('ROADS', n, JSON.stringify(keys));
console.log('TYPES', JSON.stringify(types));
