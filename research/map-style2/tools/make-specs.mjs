// Writes experiment spec files (shots for tools/shoot.mjs) into specs/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const SPECS = path.join(ROOT, 'specs');
fs.mkdirSync(SPECS, { recursive: true });

// ---- experiments (dark theme only): compare road strategies ----
const expViews = [
  { id: 'belgium-z8', center: [4.2, 50.85], zoom: 8, probe: ['pm-road-freeway', 'detail-road-3'] },
  { id: 'belgium-z10', center: [4.2, 50.85], zoom: 10 },
  { id: 'germany-z8', center: [8.6, 51.0], zoom: 8 },
  { id: 'dijon-z8', center: [4.6, 47.36], zoom: 8 },
  { id: 'dijon-z10', center: [4.6, 47.36], zoom: 10 },
  { id: 'frankfurt-z12', center: [8.4, 50.26], zoom: 12 },
  { id: 'iceland-z7', center: [-14.8, 61.2], zoom: 7, probe: ['city-label'] },
];
const variants = ['baseline', 'vec', 'detail', 'mixed10', 'mixed11', 'mixed12'];
const expShots = [];
for (const v of variants) for (const view of expViews) {
  expShots.push({ ...view, id: view.id, theme: 'dark', style: `${v}-dark` });
}
fs.writeFileSync(path.join(SPECS, 'experiments.json'), JSON.stringify({ shots: expShots }, null, 1));
console.log(`experiments.json: ${expShots.length} shots`);
