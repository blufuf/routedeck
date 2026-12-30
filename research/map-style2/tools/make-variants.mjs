// Builds experiment style variants (road strategy A/B/C) from the current
// data/maps/style-*.json into research/map-style2/styles/*.json.
//   node tools/make-variants.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const MAPS = path.join(ROOT, 'data', 'maps');
const OUT = path.resolve(here, '..', 'styles');
fs.mkdirSync(OUT, { recursive: true });

const zExpr = (stops) => ['interpolate', ['linear'], ['zoom'], ...stops];
const PM_W = {
  freeway: [4, 0.55, 6, 0.9, 8, 1.4, 10, 2.1, 11, 2.5, 12, 3.0, 13, 3.5, 15, 4.6],
  divided: [4, 0.45, 6, 0.72, 8, 1.12, 10, 1.7, 11, 2.05, 12, 2.45, 13, 2.9, 15, 3.8],
  local: [4, 0.32, 6, 0.45, 8, 0.62, 10, 0.82, 11, 0.95, 12, 1.15, 13, 1.4, 15, 1.8],
};
const PM_CASING_EXTRA = [4, 0.36, 6, 0.55, 8, 0.78, 10, 0.9, 11, 1.0, 12, 1.1, 13, 1.2, 15, 1.4];
const DT_W = {
  3: [8, 1.5, 10, 2.2, 12, 4.0, 13, 5.8, 15, 10.0, 18, 16.0],
  2: [8, 1.45, 10, 1.75, 12, 2.6, 13, 3.65, 15, 6.2, 18, 10.0],
  1: [8, 0.8, 10, 1.1, 12, 1.65, 13, 2.34, 15, 3.9, 18, 6.5],
};
const DT_CASING_EXTRA = [8, 0.4, 10, 0.55, 12, 1.05, 13, 1.35, 15, 1.9, 18, 2.8];
function widen(stops, extra) {
  const out = [];
  for (let i = 0; i < stops.length; i += 2) {
    const z = stops[i];
    let add = extra[extra.length - 1];
    if (z <= extra[0]) add = extra[1];
    else if (z >= extra[extra.length - 2]) add = extra[extra.length - 1];
    else for (let j = 0; j + 2 < extra.length; j += 2) {
      const ez = extra[j], ev = extra[j + 1], nz = extra[j + 2], nv = extra[j + 3];
      if (z >= ez && z <= nz) { add = ev + (nv - ev) * (z - ez) / (nz - ez); break; }
    }
    out.push(z, +(stops[i + 1] + add).toFixed(2));
  }
  return out;
}

for (const theme of ['dark', 'light']) {
  const base = JSON.parse(fs.readFileSync(path.join(MAPS, `style-${theme}.json`), 'utf8'));
  const copy = () => JSON.parse(JSON.stringify(base));
  fs.writeFileSync(path.join(OUT, `baseline-${theme}.json`), JSON.stringify(base, null, 1));

  const pmNames = new Set(['pm-road-freeway-casing', 'pm-road-divided-casing', 'pm-road-local-casing', 'pm-road-freeway', 'pm-road-divided', 'pm-road-local']);
  const dtNames = new Set(['detail-road-casing-3', 'detail-road-casing-2', 'detail-road-casing-1', 'detail-road-3', 'detail-road-2', 'detail-road-1']);

  const extendPm = (s) => {
    for (const l of s.layers) {
      if (!pmNames.has(l.id)) continue;
      delete l.maxzoom;
      const key = ['freeway', 'divided', 'local'].find(k => l.id.includes(k));
      const isCasing = l.id.endsWith('-casing');
      l.paint['line-width'] = zExpr(isCasing ? widen(PM_W[key], PM_CASING_EXTRA) : PM_W[key]);
    }
  };

  // A) vec only: PMTiles roads at every zoom (overzoom beyond z13).
  {
    const s = copy();
    extendPm(s);
    s.layers = s.layers.filter(l => !dtNames.has(l.id));
    delete s.sources.detail;
    s.metadata['roaddeck:roadSource'] = 'pmtiles';
    s.metadata['roaddeck:experiment'] = 'vec-only: vec roads all zooms, no detail';
    fs.writeFileSync(path.join(OUT, `vec-${theme}.json`), JSON.stringify(s, null, 1));
  }
  // B) detail only: what the current style uses at z8+ (PM layers removed).
  {
    const s = copy();
    s.layers = s.layers.filter(l => !pmNames.has(l.id));
    s.metadata['roaddeck:experiment'] = 'detail-only: route-graph roads z8+';
    fs.writeFileSync(path.join(OUT, `detail-${theme}.json`), JSON.stringify(s, null, 1));
  }
  // C) mixed: vec always, detail fills above a threshold zoom.
  for (const dz of [8, 9, 10, 11, 12]) {
    const s = copy();
    extendPm(s);
    for (const l of s.layers) {
      if (!dtNames.has(l.id)) continue;
      const cls = l.id.endsWith('-3') ? 3 : l.id.endsWith('-2') ? 2 : 1;
      // fill minzoom = dz; casing minzoom = dz + (old casing offset relative to fill)
      const oldFill = cls === 1 ? 8 : 8; // all fills were 8
      const oldMin = l.minzoom ?? 0;
      l.minzoom = dz + (oldMin - oldFill);
      if (l.minzoom < 0) delete l.minzoom;
    }
    s.metadata['roaddeck:roadSource'] = 'mixed';
    s.metadata['roaddeck:experiment'] = `mixed: vec all zooms + detail from z${dz}`;
    fs.writeFileSync(path.join(OUT, `mixed${dz}-${theme}.json`), JSON.stringify(s, null, 1));
  }
  console.log(`variants written for ${theme}`);
}

