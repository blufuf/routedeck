// Adds the V-junction prefab road strings (which the default coalescing
// generator drops) to the display road GeoJSON. Everything else stays exactly
// as the current map. Feed the result to the map-builder's tiles.mjs.
//
// Usage: node build-vec-with-v.mjs [projectRoot]
// Output: research/map-vanilla/work/vec/ets2-with-v.geojson

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] || path.join(here, '..', '..'));
const parserDir = path.join(root, 'research', 'map-vanilla', 'work', 'parser');
const displayFile = path.join(root, 'research', 'map-vanilla', 'work', 'vec', 'ets2.geojson');
const skipFile = path.join(root, 'research', 'map-audit', 'tmp', 'vec-skip', 'ets2.geojson');
const outFile = path.join(root, 'research', 'map-vanilla', 'work', 'vec', 'ets2-with-v.geojson');

const descs = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-prefabDescriptions.json'), 'utf8'));
const vTokens = new Set();
for (const d of descs) {
  const mp = d.mapPoints || [];
  const roads = mp.filter(p => p.type === 'road').length;
  const polys = mp.filter(p => p.type === 'polygon').length;
  const nodes = d.nodes?.length || 0;
  if (roads === 3 && polys === 0 && nodes === 3) vTokens.add(d.token);
}
console.log('V-junction description tokens:', vTokens.size);

const display = JSON.parse(fs.readFileSync(displayFile, 'utf8'));
console.log('display features:', display.features.length);
const present = new Set();
for (const f of display.features) {
  // Identify a display feature by its geometry hash + road type; V features are
  // not present as such in the coalesced set, so they are simply appended.
  present.add(JSON.stringify(f.geometry.coordinates));
}
const skip = JSON.parse(fs.readFileSync(skipFile, 'utf8'));
const added = [];
for (const f of skip.features) {
  const p = f.properties || {};
  if (p.type !== 'road' || !p.prefab || !vTokens.has(p.prefab)) continue;
  if (!f.geometry || f.geometry.type !== 'LineString') continue;
  const g = JSON.stringify(f.geometry.coordinates);
  if (present.has(g)) continue;
  added.push(f);
  present.add(g);
}
console.log('V road features appended:', added.length);
const out = { ...display, features: display.features.concat(added) };
fs.writeFileSync(outFile, JSON.stringify(out));
console.log('wrote', outFile, (fs.statSync(outFile).size / 1048576).toFixed(1) + ' MB');
