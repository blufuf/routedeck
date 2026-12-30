// Test variant: add an overzoomed detail-z3 source + c3 overlay for z4-7
// (restores yellow motorways at z7 where vec roadType is lost, e.g. Benelux).
import fs from 'node:fs';
import path from 'node:path';
const here = import.meta.dirname;
const STYLES = path.resolve(here, '..', 'styles');
const zExpr = (s) => ['interpolate', ['linear'], ['zoom'], ...s];
const W = [4, 0.58, 5, 0.76, 6, 0.96, 7, 1.22, 8, 1.5];
const E = [4, 0.4, 5, 0.45, 6, 0.5, 7, 0.55, 8, 0.6];
const widen = (stops, extra) => stops.map((v, i) => i % 2 ? +(v + extra[0]).toFixed(2) : v);
for (const theme of ['dark', 'light']) {
  const s = JSON.parse(fs.readFileSync(path.resolve(here, '..', '..', '..', 'data', 'maps', `style-${theme}.json`), 'utf8'));
  s.sources.detailLow = { type: 'vector', url: 'pmtiles://__MAPS__/enriched/roads.pmtiles', maxzoom: 3 };
  const casing = { id: 'dlow-casing-3', type: 'line', source: 'detailLow', 'source-layer': 'roads', minzoom: 4, maxzoom: 8,
    filter: ['==', ['get', 'c'], 3], layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': theme === 'dark' ? '#2e1f0c' : '#c07f1b', 'line-width': zExpr(widen(W, E)), 'line-opacity': 0.95 } };
  const fill = { id: 'dlow-3', type: 'line', source: 'detailLow', 'source-layer': 'roads', minzoom: 4, maxzoom: 8,
    filter: ['==', ['get', 'c'], 3], layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': theme === 'dark' ? '#f3a83b' : '#ffad2c', 'line-width': zExpr(W) } };
  // insert after the vec road fills (index of last pm-road layer) -> before detail overlays
  let idx = s.layers.findIndex(l => l.id.startsWith('detail-road-casing'));
  if (idx < 0) idx = s.layers.length;
  s.layers.splice(idx, 0, casing, fill);
  fs.writeFileSync(path.join(STYLES, `dlow-${theme}.json`), JSON.stringify(s));
  console.log(`dlow-${theme}: ${s.layers.length} layers, inserted at ${idx}`);
}
