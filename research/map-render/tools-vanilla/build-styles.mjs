// Generates data/maps/style-light.json + style-dark.json for RoadDeck.
//
//   node tools/build-styles.mjs            # writes ../../data/maps/style-*.json
//
// Sources (all URLs are portable tokens resolved by web/app.js fetchStyle):
//   vec       vector   pmtiles://__PMTILES_URL__                  (vendor archive, z4-13, layer "ets2")
//   detail    vector   pmtiles://__MAPS__/enriched/roads.pmtiles  (route graph, z2-13, layer "roads")
//   water     geojson  __MAPS__/vendor/basemap/water.geojson      (Natural Earth)
//   borders   geojson  __MAPS__/vendor/basemap/countries.geojson  (Natural Earth)
//   pois      geojson  __MAPS__/enriched/pois.geojson             (companies/facilities/viewpoints)
//   cities    geojson  __MAPS__/enriched/cities.geojson           (all 931 cities, rank from PMTiles z4, all zooms)
//   countries geojson  __MAPS__/enriched/countries-lowzoom.geojson
//   ferries   geojson  __MAPS__/enriched/ferries.geojson          (z<4)
// sprite: __MAPS__/vendor/sprite ; glyphs: __MAPS__/vendor/glyphs-open-sans-omt2/{fontstack}/{range}.pbf
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const OUT_DIR = path.join(ROOT, 'data', 'maps-vanilla');

const FONT = ['Open Sans Regular'];
const PMTILES_URL = 'pmtiles://__PMTILES_URL__';
const GLYPHS = '__MAPS__/vendor/glyphs-open-sans-omt2/{fontstack}/{range}.pbf';
const SPRITE = '__MAPS__/vendor/sprite';
const zExpr = (stops) => ['interpolate', ['linear'], ['zoom'], ...stops];

// ───────────────────────────── palette ─────────────────────────────
const THEMES = {
  light: {
    file: 'style-light.json', key: 'light', name: 'RoadDeck Light',
    land: '#edf0f3', water: '#a6cfee', waterEdge: '#86b9e0', border: '#b0abcb', borderOpacity: 0.8,
    mapArea: ['#e4e7eb', '#eceef1', '#dce0e5', '#d3e6c2'], prefab: '#e1e5ea',
    ferry: '#3f86c9',
    pm: {
      casing: { freeway: '#c08421', divided: '#c7962f', local: '#b6c2d1' },
      fill: { freeway: '#ffb43a', divided: '#ffd257', local: '#fbfcfe' },
    },
    detail: {
      casing: { 3: '#c08421', 2: '#c7962f', 1: '#b6c2d1' },
      fill: { 3: '#ffb43a', 2: '#ffd257', 1: '#fbfcfe' },
    },
    cityDot: '#3c4756', cityStroke: '#ffffff',
    cityText: '#1e2733', cityHalo: '#ffffff',
    countryText: '#6f7685', countryHalo: '#ffffff',
    exitText: '#7a5a16',
    poiText: '#273142', poiHalo: '#ffffff',
  },
  dark: {
    file: 'style-dark.json', key: 'dark', name: 'RoadDeck Dark',
    land: '#1b222b', water: '#0d3a5c', waterEdge: '#1f5c89', border: '#4d5874', borderOpacity: 0.85,
    mapArea: ['#232b35', '#29323d', '#1f2731', '#1f3a2e'], prefab: '#2a333e',
    ferry: '#4b9be0',
    pm: {
      casing: { freeway: '#35260e', divided: '#2c2414', local: '#0b0f14' },
      fill: { freeway: '#e9a83e', divided: '#b89a58', local: '#46515f' },
    },
    detail: {
      casing: { 3: '#35260e', 2: '#2a2212', 1: '#0a0e13' },
      fill: { 3: '#e9a83e', 2: '#d6b05e', 1: '#46515f' },
    },
    cityDot: '#e9edf2', cityStroke: '#131920',
    cityText: '#f2f5f9', cityHalo: '#0d1218',
    countryText: '#9aa6ba', countryHalo: '#0d1218',
    exitText: '#f3c96a',
    poiText: '#e3e8ef', poiHalo: '#0b1016',
  },
};

// ───────────────────────────── width curves ─────────────────────────────
// Vendor PMTiles roads (z4–7; hidden from z8 where the graph layer takes over)
const PM_W = {
  freeway: [4, 0.52, 6, 0.85, 8, 1.3],
  divided: [4, 0.44, 6, 0.7, 8, 1.08],
  local: [4, 0.34, 6, 0.48, 8, 0.74],
};
const PM_CASING_EXTRA = [4, 0.36, 6, 0.56, 8, 0.78];

// Route-graph roads (z8–13, overzoomed to 15+)
const DT_W = {
  3: [8, 1.5, 10, 2.2, 12, 4.0, 13, 5.8, 15, 10.0, 18, 16.0],
  2: [8, 1.45, 10, 1.75, 12, 2.6, 13, 3.65, 15, 6.2, 18, 10.0],
  1: [8, 0.8, 10, 1.1, 12, 1.65, 13, 2.34, 15, 3.9, 18, 6.5],
};
const DT_CASING_EXTRA = [8, 0.4, 10, 0.55, 12, 1.05, 13, 1.35, 15, 1.9, 18, 2.8];
const CASING_MINZOOM = { 3: 8, 2: 8.5, 1: 9.5 }; // no casing on thin secondary/local lines at zoom 8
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

// ───────────────────────────── style builder ─────────────────────────────
function buildStyle(t) {
  const roadLayout = { 'line-cap': 'round', 'line-join': 'round' };
  const pmRoad = (types) => ['all', ['==', ['get', 'type'], 'road'], ['in', ['get', 'roadType'], ['literal', types]]];
  const PM_TYPES = {
    freeway: ['freeway', 'motorway'],
    divided: ['divided', 'expressway'],
    local: ['local', 'unknown', 'tram', 'side_road', 'slow_road'],
  };
  const mapAreaColor = ['match', ['get', 'color'], 0, t.mapArea[0], 1, t.mapArea[1], 2, t.mapArea[2], 3, t.mapArea[3], t.mapArea[0]];
  const iconSize = (stops) => zExpr(stops);
  const poiHalo = { 'text-color': t.poiText, 'text-halo-color': t.poiHalo, 'text-halo-width': 1.4 };
  const cityHalo = { 'text-color': t.cityText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.6, 'text-halo-blur': 0.3 };
  const countryHalo = { 'text-color': t.countryText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.3 };

  const layers = [];
  const add = (l) => { layers.push(l); };

  // ══ base ══════════════════════════════════════════════════════════════
  add({ id: 'background', type: 'background', paint: { 'background-color': t.land } });
  add({ id: 'water-fill', type: 'fill', source: 'water', paint: { 'fill-color': t.water, 'fill-opacity': 1 } });
  add({ id: 'water-outline', type: 'line', source: 'water', layout: { 'line-join': 'round' },
    paint: { 'line-color': t.waterEdge, 'line-opacity': zExpr([2, 0.5, 6, 0.75, 10, 0.9]), 'line-width': zExpr([2, 0.5, 6, 0.7, 10, 1.0, 14, 1.3]) } });
  add({ id: 'map-area', type: 'fill', source: 'vec', 'source-layer': 'ets2', filter: ['==', ['get', 'type'], 'mapArea'],
    paint: { 'fill-color': mapAreaColor, 'fill-opacity': zExpr([4, 0.55, 10, 0.9]) } });
  add({ id: 'prefab', type: 'fill', source: 'vec', 'source-layer': 'ets2', filter: ['==', ['get', 'type'], 'prefab'],
    paint: { 'fill-color': t.prefab, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0, 10, 0.85, 12, 0.95] } });

  // ferries: geojson for z<4, vendor PMTiles for z>=4
  add({ id: 'lowzoom-ferries', type: 'line', source: 'ferries', minzoom: 1, maxzoom: 4,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': t.ferry, 'line-opacity': 0.7, 'line-dasharray': [2, 2], 'line-width': zExpr([2, 0.7, 4, 1.1]) } });
  add({ id: 'ferry-line', type: 'line', source: 'vec', 'source-layer': 'ets2', minzoom: 4,
    filter: ['in', ['get', 'type'], ['literal', ['ferry', 'train']]],
    layout: roadLayout,
    paint: { 'line-color': t.ferry, 'line-opacity': 0.75, 'line-dasharray': [2, 2], 'line-width': zExpr([4, 0.9, 8, 1.1, 12, 1.5, 16, 2.2]) } });

  // country borders (Natural Earth; also outlines coasts mildly)
  add({ id: 'country-borders', type: 'line', source: 'borders', layout: { 'line-join': 'round' },
    paint: { 'line-color': t.border, 'line-opacity': zExpr([2, 0.38, 5, t.borderOpacity, 10, t.borderOpacity]), 'line-width': zExpr([2, 0.45, 5, 0.8, 9, 1.15, 14, 1.6]) } });

  // ══ vendor PMTiles roads, low/mid zooms (z4–7) ═══════════════════════
  for (const key of ['freeway', 'divided', 'local']) {
    add({ id: `pm-road-${key}-casing`, type: 'line', source: 'vec', 'source-layer': 'ets2', maxzoom: 8,
      filter: pmRoad(PM_TYPES[key]), layout: roadLayout,
      paint: { 'line-color': t.pm.casing[key], 'line-width': zExpr(widen(PM_W[key], PM_CASING_EXTRA)), 'line-opacity': 0.95 } });
  }
  for (const key of ['freeway', 'divided', 'local']) {
    add({ id: `pm-road-${key}`, type: 'line', source: 'vec', 'source-layer': 'ets2', maxzoom: 8,
      filter: pmRoad(PM_TYPES[key]), layout: roadLayout,
      paint: { 'line-color': t.pm.fill[key], 'line-width': zExpr(PM_W[key]) } });
  }

  // ══ route-graph roads (full network), z8–13+ ═════════════════════════
  for (const cls of [3, 2, 1]) {
    add({ id: `detail-road-casing-${cls}`, type: 'line', source: 'detail', 'source-layer': 'roads', minzoom: CASING_MINZOOM[cls],
      filter: ['==', ['get', 'c'], cls], layout: roadLayout,
      paint: { 'line-color': t.detail.casing[cls], 'line-width': zExpr(widen(DT_W[cls], DT_CASING_EXTRA)), 'line-opacity': 0.96 } });
  }
  for (const cls of [3, 2, 1]) {
    add({ id: `detail-road-${cls}`, type: 'line', source: 'detail', 'source-layer': 'roads', minzoom: 8,
      filter: ['==', ['get', 'c'], cls], layout: roadLayout,
      paint: { 'line-color': t.detail.fill[cls], 'line-width': zExpr(DT_W[cls]) } });
  }

  // ══ low-zoom labels (z<4) ════════════════════════════════════════════
  // NOTE: symbol placement gives priority to layers drawn later (topmost), so the
  // country labels come AFTER the city labels: otherwise the dense city labels
  // win every collision at low zoom and no country name is ever placed.
  add({ id: 'lowzoom-cities', type: 'symbol', source: 'cities', minzoom: 1.8, maxzoom: 4,
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([2, 9.5, 3, 11.5, 4, 13.5]),
      'text-max-width': 9, 'text-padding': 3, 'symbol-sort-key': ['get', 'rank'] },
    paint: cityHalo });
  add({ id: 'lowzoom-countries', type: 'symbol', source: 'countries', minzoom: 1.5, maxzoom: 4,
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([2, 9.5, 3, 11, 4, 13]),
      'text-transform': 'uppercase', 'text-letter-spacing': 0.16, 'text-padding': 5, 'text-max-width': 7 },
    paint: { ...countryHalo, 'text-opacity': zExpr([1.5, 0.4, 3, 0.72]) } });

  // ══ cities (vendor PMTiles) ══════════════════════════════════════════
  add({ id: 'city-dot', type: 'circle', source: 'cities', minzoom: 4,
    paint: { 'circle-radius': zExpr([4, 2.0, 8, 2.7, 12, 4.2, 15, 6.0]), 'circle-color': t.cityDot,
      'circle-stroke-color': t.cityStroke, 'circle-stroke-width': 1.2 } });
  // faint country "watermark" behind city labels at mid/high zoom (lower
  // placement priority than city-label on purpose: it is drawn before it)
  add({ id: 'country-label-low', type: 'symbol', source: 'countries', minzoom: 8, maxzoom: 15,
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([8, 15, 12, 20, 15, 26]),
      'text-transform': 'uppercase', 'text-letter-spacing': 0.22, 'text-padding': 6, 'text-max-width': 7 },
    paint: { 'text-color': t.countryText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.1,
      'text-opacity': zExpr([8, 0, 9, 0.3, 12, 0.22]) } });
  add({ id: 'exit-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 10,
    filter: ['==', ['get', 'type'], 'exit'],
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 10.5, 'text-padding': 2, 'text-max-width': 6 },
    paint: { 'text-color': t.exitText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.2 } });
  add({ id: 'city-label', type: 'symbol', source: 'cities', minzoom: 4,
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([4, 10.5, 8, 12.5, 12, 15, 15, 18.5]),
      'text-offset': [0, 0.72], 'text-anchor': 'top', 'text-max-width': 9, 'text-padding': 3,
      'text-line-height': 1.1, 'symbol-sort-key': ['-', ['get', 'rank'], ['*', ['get', 'capital'], 0.5]] },
    paint: cityHalo });
  // after city-label on purpose: this layer must win collisions (see note above)
  add({ id: 'country-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 4, maxzoom: 8,
    filter: ['==', ['get', 'type'], 'country'],
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([4, 12, 7, 15]),
      'text-transform': 'uppercase', 'text-letter-spacing': 0.14, 'text-padding': 4, 'text-max-width': 7 },
    paint: { ...countryHalo, 'text-opacity': 0.88 } });

  // ══ POIs / POI labels ════════════════════════════════════════════════
  // vendor ferry/train terminals (not present in pois-local_ets2.json)
  add({ id: 'pm-transport-poi', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 9,
    filter: ['all', ['==', ['get', 'type'], 'poi'], ['in', ['get', 'poiType'], ['literal', ['ferry', 'train']]]],
    layout: { 'icon-image': ['match', ['get', 'poiType'], 'ferry', 'ferry', 'train'], 'icon-size': iconSize([9, 0.42, 12, 0.56, 15, 0.74]),
      'icon-allow-overlap': false, 'icon-padding': 2, 'icon-ignore-placement': false },
    paint: { 'icon-opacity': 0.95 } });
  add({ id: 'pm-transport-poi-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 11,
    filter: ['all', ['==', ['get', 'type'], 'poi'], ['in', ['get', 'poiType'], ['literal', ['ferry', 'train']]]],
    layout: { 'text-field': ['get', 'poiName'], 'text-font': FONT, 'text-size': zExpr([11, 10.5, 14, 12]),
      'text-offset': [0, 1.15], 'text-anchor': 'top', 'text-max-width': 8, 'text-padding': 2, 'text-optional': true },
    paint: poiHalo });

  // facilities: parking/rest, weigh — lower priority (drawn first)
  add({ id: 'poi-parking', type: 'symbol', source: 'pois', minzoom: 11,
    filter: ['all', ['==', ['get', 'icon'], 'parking']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([11, 0.34, 14, 0.48, 15, 0.6]),
      'icon-allow-overlap': false, 'icon-padding': 1.5, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.92 } });
  add({ id: 'poi-weigh', type: 'symbol', source: 'pois', minzoom: 11,
    filter: ['all', ['==', ['get', 'icon'], 'weigh']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([11, 0.4, 14, 0.54, 15, 0.66]),
      'icon-allow-overlap': false, 'icon-padding': 1.5, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.92 } });
  add({ id: 'poi-viewpoint', type: 'symbol', source: 'pois', minzoom: 9,
    filter: ['all', ['==', ['get', 'icon'], 'viewpoint']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([9, 0.42, 12, 0.56, 15, 0.74]),
      'icon-allow-overlap': false, 'icon-padding': 2, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.95 } });
  add({ id: 'poi-bus', type: 'symbol', source: 'pois', minzoom: 10,
    filter: ['all', ['==', ['get', 'icon'], 'bus']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([10, 0.38, 13, 0.52, 15, 0.66]),
      'icon-allow-overlap': false, 'icon-padding': 2, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.92 } });
  add({ id: 'poi-service', type: 'symbol', source: 'pois', minzoom: 10,
    filter: ['all', ['in', ['get', 'icon'], ['literal', ['service', 'garage', 'dealer']]]],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([10, 0.42, 13, 0.56, 15, 0.72]),
      'icon-allow-overlap': false, 'icon-padding': 2, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.96 } });
  add({ id: 'poi-fuel', type: 'symbol', source: 'pois', minzoom: 9,
    filter: ['all', ['==', ['get', 'icon'], 'fuel']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([9, 0.44, 12, 0.58, 15, 0.76]),
      'icon-allow-overlap': false, 'icon-padding': 2, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.97 } });
  add({ id: 'poi-company', type: 'symbol', source: 'pois', minzoom: 9,
    filter: ['all', ['==', ['get', 'kind'], 'company']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([9, 0.4, 12, 0.54, 15, 0.72]),
      'icon-allow-overlap': false, 'icon-padding': 2, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.97 } });
  add({ id: 'poi-label-viewpoint', type: 'symbol', source: 'pois', minzoom: 9.5,
    filter: ['all', ['==', ['get', 'kind'], 'viewpoint'], ['has', 'name']],
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([9.5, 10.5, 13, 12]),
      'text-offset': [0, 1.25], 'text-anchor': 'top', 'text-max-width': 9, 'text-padding': 2, 'text-optional': true,
      'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: poiHalo });
  add({ id: 'poi-label-company', type: 'symbol', source: 'pois', minzoom: 11,
    filter: ['all', ['==', ['get', 'kind'], 'company'], ['has', 'name']],
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([11, 10.5, 14, 12.5]),
      'text-offset': [0, 1.25], 'text-anchor': 'top', 'text-max-width': 10, 'text-padding': 2, 'text-optional': true,
      'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: poiHalo });

  return {
    version: 8,
    name: t.name,
    metadata: {
      'roaddeck:theme': t.key,
      'roaddeck:minzoom': 2,
      'roaddeck:pmtilesMinzoom': 4,
      'roaddeck:source-layer': 'ets2',
      'roaddeck:notes': 'Portable URL tokens: __PMTILES_URL__ (vendor PMTiles), __MAPS__/... (resolved to origin + /maps/), including pmtiles://__MAPS__/enriched/roads.pmtiles for the route-graph road source. Sources: vec (z4-13 game vector tiles), detail (route-graph roads z2-13), water/borders (Natural Earth), pois/cities/countries/ferries (GeoJSON). Sprite sheet at vendor/sprite.',
    },
    center: [10.5, 50.5], zoom: 4.2,
    glyphs: GLYPHS,
    sprite: SPRITE,
    sources: {
      vec: { type: 'vector', url: PMTILES_URL, attribution: 'TruckDash / TruckSim Maps (GPL-3.0-or-later), MapLibre GL JS, PMTiles' },
      detail: { type: 'vector', url: 'pmtiles://__MAPS__/enriched/roads.pmtiles', attribution: 'RoadDeck route graph (TruckDash / TruckSim Maps, GPL-3.0-or-later)' },
      water: { type: 'geojson', data: '__MAPS__/enriched/water.geojson' },
      borders: { type: 'geojson', data: '__MAPS__/vendor/basemap/countries.geojson' },
      pois: { type: 'geojson', data: '__MAPS__/enriched/pois.geojson' },
      cities: { type: 'geojson', data: '__MAPS__/enriched/cities.geojson' },
      countries: { type: 'geojson', data: '__MAPS__/enriched/countries-lowzoom.geojson' },
      ferries: { type: 'geojson', data: '__MAPS__/enriched/ferries.geojson' },
    },
    layers,
  };
}

for (const t of Object.values(THEMES)) {
  const style = buildStyle(t);
  fs.writeFileSync(path.join(OUT_DIR, t.file), JSON.stringify(style, null, 2) + '\n', 'utf8');
  console.log(`${t.file}: ${style.layers.length} layers, ${(JSON.stringify(style).length / 1024).toFixed(1)} KB`);
}
