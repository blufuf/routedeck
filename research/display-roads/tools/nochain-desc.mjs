import fs from 'node:fs';
const descs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let shown = 0, total = 0; const sampleTypes = {};
for (const d of descs) {
  const mps = d.mapPoints || [];
  let road = 0, rrEdges = 0;
  for (let i = 0; i < mps.length; i++) {
    if (mps[i].type !== 'road') continue;
    road++;
    for (const nb of mps[i].neighbors || []) {
      if (nb > i && mps[nb] && mps[nb].type === 'road') rrEdges++;
      if (!mps[nb] || mps[nb].type !== 'road') { const t = mps[nb] ? mps[nb].type : 'MISSING'; sampleTypes[t] = (sampleTypes[t] || 0) + 1; }
    }
  }
  if (road > 0 && rrEdges === 0) {
    total++;
    if (shown < 3) { shown++; console.log('DESC', d.token, d.path, 'road', road, 'nbrNonRoad', JSON.stringify(sampleTypes)); console.log(' sample', JSON.stringify(mps.slice(0, 4))); }
  }
}
console.log('descs with road points but no road-road edges:', total);
