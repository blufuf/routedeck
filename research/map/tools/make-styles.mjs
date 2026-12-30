// Generates style-light.json / style-dark.json for RoadDeck (Yandex-Maps-like
// palette) against the single PMTiles vector source-layer "ets2".
// Run: node tools/make-styles.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '..');

const FONT = ['Open Sans Regular'];
const PMTILES_PLACEHOLDER = 'pmtiles://__PMTILES_URL__';
const GLYPHS = 'vendor/glyphs-open-sans-omt2/{fontstack}/{range}.pbf';

// zoom-width stops [zoom, px, zoom, px, ...]
const ROAD_STOPS = {
  local:   [5, 0.30, 8, 0.55, 11, 1.5, 14, 3.4, 17, 9],
  divided: [5, 0.38, 8, 0.75, 11, 2.1, 14, 5.0, 17, 14],
  freeway: [5, 0.48, 8, 0.95, 11, 2.6, 14, 6.4, 17, 18],
};
const CASING_EXTRA = [5, 0.45, 8, 0.8, 11, 1.3, 14, 2.0, 17, 3.0];
function widen(stops, extra) {
  const out = [];
  for (let i = 0; i < stops.length; i += 2) {
    const z = stops[i];
    let add = 0;
    for (let j = 0; j < extra.length; j += 2) {
      const ez = extra[j], ev = extra[j + 1];
      if (z === ez) { add = ev; break; }
      if (j + 2 < extra.length && z > ez && z < extra[j + 2]) { add = ev + (extra[j + 3] - ev) * (z - ez) / (extra[j + 2] - ez); break; }
      if (z > ez) add = ev;
    }
    out.push(z, +(stops[i + 1] + add).toFixed(2));
  }
  return out;
}
const zoomExpr = (stops) => ['interpolate', ['linear'], ['zoom'], ...stops];

const THEMES = {
  light: {
    file: 'style-light.json', name: 'RoadDeck Light (Yandex-like)',
    land: '#f3efe6', water: '#a9d3ee', border: '#cfc7b8',
    mapArea: ['#e9e5db', '#f1eee6', '#dcd7cc', '#cfe0b8'],
    prefab: '#e2ddd2', ferry: '#3f86c9',
    casing: { local: '#d5cfc2', divided: '#d8bf86', freeway: '#c9993e' },
    fill: { local: '#ffffff', divided: '#f8e6b8', freeway: '#f4c552' },
    cityDot: '#4a4a4a', cityStroke: '#ffffff',
    cityText: '#2b2b2b', cityHalo: '#ffffff',
    countryText: '#7c7568', exitText: '#7a5a16',
    poiStroke: '#ffffff', poiText: '#3a3a3a', poiHalo: '#ffffff',
    poi: { company: '#d95f4b', facility: '#2e8b57', landmark: '#d98e2b', viewpoint: '#2f8fb5', ferry: '#3b7fc4', train: '#3b7fc4', road: '#8b8f96', default: '#6b7280' },
  },
  dark: {
    file: 'style-dark.json', name: 'RoadDeck Dark (Yandex-like)',
    land: '#1e2228', water: '#16344d', border: '#39404a',
    mapArea: ['#2b3038', '#343a43', '#22262c', '#2c4032'],
    prefab: '#323740', ferry: '#4a8cc4',
    casing: { local: '#101216', divided: '#2a2418', freeway: '#3a2c12' },
    fill: { local: '#3d434d', divided: '#6b6048', freeway: '#c8973f' },
    cityDot: '#e8eaed', cityStroke: '#1e2228',
    cityText: '#f0f2f5', cityHalo: '#111418',
    countryText: '#8b93a1', exitText: '#e0b45a',
    poiStroke: '#15181d', poiText: '#d7dbe2', poiHalo: '#111418',
    poi: { company: '#e5735f', facility: '#4fae78', landmark: '#e0a24a', viewpoint: '#58a8c9', ferry: '#5a9ad4', train: '#5a9ad4', road: '#8f96a3', default: '#9aa1ad' },
  },
};

function buildStyle(t) {
  const roadFilter = (types) => ['all', ['==', ['get', 'type'], 'road'], ['in', ['get', 'roadType'], ['literal', types]]];
  const poiColor = ['match', ['get', 'poiType'],
    'company', t.poi.company, 'facility', t.poi.facility, 'landmark', t.poi.landmark,
    'viewpoint', t.poi.viewpoint, 'ferry', t.poi.ferry, 'train', t.poi.train, 'road', t.poi.road, t.poi.default];
  const mapAreaColor = ['match', ['get', 'color'], 0, t.mapArea[0], 1, t.mapArea[1], 2, t.mapArea[2], 3, t.mapArea[3], t.mapArea[0]];
  const roadLayout = { 'line-cap': 'round', 'line-join': 'round' };

  const layers = [
    { id: 'background', type: 'background', paint: { 'background-color': t.land } },
    { id: 'water-fill', type: 'fill', source: 'water', paint: { 'fill-color': t.water, 'fill-opacity': 1 } },
    { id: 'country-borders', type: 'line', source: 'borders', paint: {
      'line-color': t.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.4, 8, 1.0], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.55, 8, 0.9] } },
    { id: 'map-area', type: 'fill', source: 'vec', 'source-layer': 'ets2', filter: ['==', ['get', 'type'], 'mapArea'],
      paint: { 'fill-color': mapAreaColor, 'fill-opacity': 1 } },
    { id: 'prefab', type: 'fill', source: 'vec', 'source-layer': 'ets2', filter: ['==', ['get', 'type'], 'prefab'],
      paint: { 'fill-color': t.prefab, 'fill-opacity': 0.95 } },
    { id: 'ferry-line', type: 'line', source: 'vec', 'source-layer': 'ets2', filter: ['in', ['get', 'type'], ['literal', ['ferry', 'train']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': t.ferry, 'line-opacity': 0.8, 'line-dasharray': [2, 2], 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 10, 1.6, 14, 2.4] } },
  ];
  // casings below fills
  for (const [key, types] of [['local', ['local', 'unknown']], ['divided', ['divided']], ['freeway', ['freeway']]]) {
    layers.push({
      id: `road-${key}-casing`, type: 'line', source: 'vec', 'source-layer': 'ets2', filter: roadFilter(types), layout: roadLayout,
      paint: { 'line-color': t.casing[key], 'line-width': zoomExpr(widen(ROAD_STOPS[key], CASING_EXTRA)), 'line-opacity': 0.95 },
    });
  }
  for (const [key, types] of [['local', ['local', 'unknown']], ['divided', ['divided']], ['freeway', ['freeway']]]) {
    layers.push({
      id: `road-${key}`, type: 'line', source: 'vec', 'source-layer': 'ets2', filter: roadFilter(types), layout: roadLayout,
      paint: { 'line-color': t.fill[key], 'line-width': zoomExpr(ROAD_STOPS[key]) },
    });
  }
  layers.push(
    { id: 'poi-dot', type: 'circle', source: 'vec', 'source-layer': 'ets2', minzoom: 10,
      filter: ['==', ['get', 'type'], 'poi'],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2.4, 13, 4.4, 17, 7], 'circle-color': poiColor,
        'circle-stroke-color': t.poiStroke, 'circle-stroke-width': 1.1, 'circle-opacity': 0.95 } },
    { id: 'poi-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 12,
      filter: ['all', ['==', ['get', 'type'], 'poi'], ['has', 'poiName']],
      layout: { 'text-field': ['get', 'poiName'], 'text-font': FONT, 'text-size': 11, 'text-offset': [0.7, 0], 'text-anchor': 'left',
        'text-max-width': 11, 'text-padding': 3 },
      paint: { 'text-color': poiColor, 'text-halo-color': t.poiHalo, 'text-halo-width': 1.1 } },
    { id: 'exit-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 10,
      filter: ['==', ['get', 'type'], 'exit'],
      layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 11, 'text-padding': 2 },
      paint: { 'text-color': t.exitText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.1 } },
    { id: 'city-dot', type: 'circle', source: 'vec', 'source-layer': 'ets2', minzoom: 4,
      filter: ['==', ['get', 'type'], 'city'],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 2.2, 9, 3.0, 13, 5.0], 'circle-color': t.cityDot,
        'circle-stroke-color': t.cityStroke, 'circle-stroke-width': 1.2 } },
    { id: 'country-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', maxzoom: 8,
      filter: ['==', ['get', 'type'], 'country'],
      layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 11, 8, 14],
        'text-transform': 'uppercase', 'text-letter-spacing': 0.12, 'text-padding': 4 },
      paint: { 'text-color': t.countryText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.0, 'text-opacity': 0.9 } },
    { id: 'city-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 4,
      filter: ['==', ['get', 'type'], 'city'],
      layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 9, 12, 12, 15],
        'text-offset': [0, 0.75], 'text-anchor': 'top', 'text-max-width': 9, 'text-padding': 3 },
      paint: { 'text-color': t.cityText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.35 } },
  );

  return {
    version: 8,
    name: t.name,
    metadata: {
      'roaddeck:theme': t.file.includes('dark') ? 'dark' : 'light',
      'roaddeck:source-layer': 'ets2',
      'roaddeck:notes': 'Replace __PMTILES_URL__ with the http(s) URL of local_ets2.pmtiles. Serve vendor/ next to the page (glyphs) and vendor/basemap/*.geojson (optional water/borders).',
    },
    center: [15, 50], zoom: 4.2,
    glyphs: GLYPHS,
    sources: {
      vec: { type: 'vector', url: PMTILES_PLACEHOLDER, attribution: 'TruckDash / TruckSim Maps (GPL-3.0-or-later), MapLibre GL JS, PMTiles' },
      water: { type: 'geojson', data: 'vendor/basemap/water.geojson' },
      borders: { type: 'geojson', data: 'vendor/basemap/countries.geojson' },
    },
    layers,
  };
}

for (const t of Object.values(THEMES)) {
  const style = buildStyle(t);
  fs.writeFileSync(path.join(outDir, t.file), JSON.stringify(style, null, 2) + '\n', 'utf8');
  console.log(`${t.file}: ${style.layers.length} layers, ${(JSON.stringify(style).length / 1024).toFixed(1)} KB`);
}
