// RoadDeck style generator (map-style2 revision).
// Writes data/maps/style-dark.json + data/maps/style-light.json.
//
//   node tools/build-styles.mjs
//
// Road strategy ("mixed"):
//   z4–11  vec (game PMTiles, layer "ets2") is the complete base network. It is
//          the only source that has the full geometry at these zooms, but its
//          roadType is unreliable above z6 in several regions (Benelux: every
//          road is "local" from z7 on) and it thins out at z11–12.
//   z8–11  detail (route-graph roads.pmtiles, layer "roads") is drawn ON TOP as a
//          hierarchy overlay: c3/c2 (fast roads) give the yellow trunk network,
//          c1 (local) merges into the base local colour. It also fills in the
//          roads the vec archive lacks at z11–12. Where detail has gaps (c1
//          connectors missing from its z8 tiles), the vec base underneath keeps
//          the network continuous — no more torn motorways.
//   z12    vec is still drawn (overzoomed) together with detail, so a view is
//          never empty where either archive has roads; z13+ only detail.
//   z2–3   detail c3 (major roads only) — the only road data below z4.
//   The RECOMMENDED map maxZoom is 11 (metadata roaddeck:maxzoom): the game
//   tiles are sparse at z12 in some city areas (e.g. Brussels z12 has no roads
//   in the archives at all), so do not let the user zoom past 11.
//
// Other sources: water (fixed Natural Earth + game-positioned Iceland),
// icelandLand (land patch over the game's Iceland roads), borders, pois, cities,
// countries (low-zoom country label points), ferries (sea-clipped links).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const OUT_DIR = path.join(ROOT, 'data', 'maps');

const FONT = ['Open Sans Regular'];
const PMTILES_URL = 'pmtiles://__PMTILES_URL__';
const GLYPHS = '__MAPS__/vendor/glyphs-open-sans-omt2/{fontstack}/{range}.pbf';
const SPRITE = '__MAPS__/vendor/sprite';
const zExpr = (stops) => ['interpolate', ['linear'], ['zoom'], ...stops];
// One palette and one thickness for every road, on every zoom. Class "c" in
// the route-graph tiles is metadata only now: no grey/brown local roads.
const ROAD_W = [2, 1.0, 3, 1.15, 4, 1.3, 5, 1.5, 6, 1.75, 7, 2.0, 8, 2.35, 9, 2.7, 10, 3.05, 11, 3.4, 12, 3.8, 13, 4.2];
const ROAD_CASING_EXTRA = [2, 0.55, 4, 0.65, 6, 0.8, 8, 0.95, 10, 1.1, 11, 1.2, 12, 1.3, 13, 1.4];

// ───────────────────────────── palette ─────────────────────────────
const THEMES = {
  light: {
    file: 'style-light.json', key: 'light', name: 'RoadDeck Light',
    land: '#eef0f2', water: '#a6cfee', waterEdge: '#7db3dc',
    mapArea: ['#e7eaed', '#eef1f2', '#dfe3e7', '#d8e9c8'], prefab: '#e3e7eb',
    border: '#b6b4cc', borderOpacity: 0.75,
    ferry: '#4a8fca',
    road: {
      casing: { freeway: '#c07f1b', divided: '#c07f1b', local: '#c07f1b' },
      fill: { freeway: '#ffad2c', divided: '#ffad2c', local: '#ffad2c' },
    },
    bridge: '#f6f8fa',
    cityDot: '#3a4553', cityStroke: '#ffffff',
    cityText: '#1c2530', cityHalo: '#ffffff',
    countryText: '#6d7484', countryHalo: '#ffffff',
    exitText: '#7a5a16',
    poiText: '#26303f', poiHalo: '#ffffff',
    poiOpacity: 0.96,
  },
  dark: {
    file: 'style-dark.json', key: 'dark', name: 'RoadDeck Dark',
    land: '#1a212a', water: '#0f3f64', waterEdge: '#2b6c9b',
    mapArea: ['#202a33', '#27323c', '#1d2933', '#1f3a2d'], prefab: '#2c3641',
    border: '#3f4a5c', borderOpacity: 0.75,
    ferry: '#5aa3dd',
    road: {
      casing: { freeway: '#2e1f0c', divided: '#2e1f0c', local: '#2e1f0c' },
      fill: { freeway: '#f3a83b', divided: '#f3a83b', local: '#f3a83b' },
    },
    bridge: '#3a4552',
    cityDot: '#f0f3f6', cityStroke: '#10161d',
    cityText: '#f3f6fa', cityHalo: '#0c1117',
    countryText: '#a7b2c3', countryHalo: '#0c1117',
    exitText: '#f6cf72',
    poiText: '#e8edf3', poiHalo: '#0a0f15',
    poiOpacity: 0.97,
  },
};

// ───────────────────────────── road geometry ─────────────────────────────
// vec base (all zooms up to 12)
const PM_W = {
  freeway: [4, 0.55, 5, 0.72, 6, 0.92, 7, 1.12, 8, 1.36, 9, 1.68, 10, 2.0, 11, 2.38, 12, 2.8],
  divided: [4, 0.46, 5, 0.58, 6, 0.74, 7, 0.92, 8, 1.12, 9, 1.4, 10, 1.68, 11, 1.98, 12, 2.32],
  local: [4, 0.28, 5, 0.34, 6, 0.42, 7, 0.52, 8, 0.64, 9, 0.76, 10, 0.9, 11, 1.04, 12, 1.2, 15, 1.8],
};
const PM_CASING_EXTRA = [4, 0.4, 6, 0.55, 8, 0.72, 10, 0.9, 11, 1.0, 12, 1.1, 15, 1.4];
const PM_LOCAL_CASING_EXTRA = [4, 0.24, 6, 0.34, 8, 0.46, 10, 0.56, 11, 0.62, 12, 0.7, 15, 0.9];
const PM_LOCAL_CASING_MINZOOM = 6;

// detail overlay (route graph): c3 = trunk/motorway, c2 = primary, c1 = local
const DT_W = {
  3: [2, 0.3, 3, 0.42, 4, 0.58, 5, 0.75, 6, 0.95, 7, 1.2, 8, 1.5, 9, 1.82, 10, 2.2, 11, 2.65, 12, 3.3, 13, 4.4, 15, 7.5],
  2: [8, 1.36, 9, 1.58, 10, 1.86, 11, 2.16, 12, 2.7, 13, 3.4, 15, 5.2],
  1: [9, 0.72, 10, 0.95, 11, 1.15, 12, 1.55, 13, 2.0, 15, 3.0],
};
const DT_CASING_EXTRA = {
  3: [2, 0.28, 4, 0.38, 6, 0.46, 8, 0.55, 10, 0.68, 11, 0.8, 12, 1.0, 13, 1.25, 15, 1.8],
  2: [8, 0.42, 10, 0.56, 11, 0.66, 12, 0.82, 13, 1.0, 15, 1.4],
  1: [9, 0.3, 10, 0.4, 11, 0.46, 12, 0.56, 13, 0.66, 15, 0.9],
};
const DT_MINZOOM = { 3: 8, 2: 8, 1: 9 };
const DT_CASING_MINZOOM = { 3: 8, 2: 8, 1: 9.5 };
// z2–3: the only road data below the vec floor (detail c3 major roads). It is a
// separate pair of layers with maxzoom 4 so that z4–7 (where the detail archive
// has no tiles at all) does not request missing tiles.
const LOW_W3 = [2, 0.3, 3, 0.42, 4, 0.58];
const LOW_CASING_EXTRA3 = [2, 0.28, 3, 0.34, 4, 0.38];
// z4–7: overzoom the detail archive's z3 tiles (source "detailLow", source
// maxzoom 3) for the fast-road (c3) overlay. Needed because the vec archive
// loses roadType in Benelux from z7 (everything becomes "local"): without this
// the motorways there would drop from yellow to grey at z7.
const OZ_W3 = [4, 0.58, 5, 0.76, 6, 0.96, 7, 1.22, 8, 1.5];
const OZ_CASING_EXTRA3 = [4, 0.4, 5, 0.45, 6, 0.5, 7, 0.55, 8, 0.6];
const VEC_ROAD_MAXZOOM = 13; // vec base is active through z12 (overzoom); at z>=13 only detail is drawn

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
const stopsFrom = (stops, from) => {
  const out = [];
  for (let i = 0; i < stops.length; i += 2) if (stops[i] >= from) out.push(stops[i], stops[i + 1]);
  return out;
};

// ───────────────────────────── style builder ─────────────────────────────
function buildStyle(t) {
  const roadLayout = { 'line-cap': 'round', 'line-join': 'round' };
  const road = (types) => ['all', ['==', ['get', 'type'], 'road'], ['in', ['get', 'roadType'], ['literal', types]]];
  const PM_TYPES = {
    freeway: ['freeway', 'motorway'],
    divided: ['divided', 'expressway'],
    local: ['local', 'unknown', 'tram', 'side_road', 'slow_road'],
  };
  const mapAreaColor = ['match', ['get', 'color'], 0, t.mapArea[0], 1, t.mapArea[1], 2, t.mapArea[2], 3, t.mapArea[3], t.mapArea[0]];
  const iconSize = (stops) => zExpr(stops);
  const poiHalo = { 'text-color': t.poiText, 'text-halo-color': t.poiHalo, 'text-halo-width': 1.35 };
  const cityHalo = { 'text-color': t.cityText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.5, 'text-halo-blur': 0.25 };
  const countryHalo = { 'text-color': t.countryText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.2 };

  const layers = [];
  const add = (l) => { layers.push(l); };

  // ══ base fills ════════════════════════════════════════════════════════
  add({ id: 'background', type: 'background', paint: { 'background-color': t.land } });
  add({ id: 'water-fill', type: 'fill', source: 'water', paint: { 'fill-color': t.water, 'fill-opacity': 1 } });
  // Iceland: land patch over the game's road network (hidden water under the island).
  // Keeps Iceland on land even if the water file is replaced by a stock Natural Earth one.
  add({ id: 'iceland-land', type: 'fill', source: 'icelandLand', paint: { 'fill-color': t.land, 'fill-opacity': 1 } });
  add({ id: 'water-outline', type: 'line', source: 'water', layout: { 'line-join': 'round' },
    paint: { 'line-color': t.waterEdge, 'line-opacity': zExpr([2, 0.35, 6, 0.6, 10, 0.75]), 'line-width': zExpr([2, 0.4, 6, 0.6, 10, 0.9, 14, 1.2]) } });
  add({ id: 'map-area', type: 'fill', source: 'vec', 'source-layer': 'ets2', filter: ['==', ['get', 'type'], 'mapArea'],
    paint: { 'fill-color': mapAreaColor, 'fill-opacity': zExpr([4, 0.35, 10, 0.75]) } });
  add({ id: 'prefab', type: 'fill', source: 'vec', 'source-layer': 'ets2', filter: ['==', ['get', 'type'], 'prefab'],
    paint: { 'fill-color': t.prefab, 'fill-opacity': zExpr([8, 0, 10, 0.8, 12, 0.9]) } });

  // ══ ferries (sea-clipped GeoJSON; never across land) ═══════════════════
  // Shown only up to z7: at city zooms ferry lines are visual noise. The game's
  // "train" lines (Euro-tunnel-like links) are deliberately not drawn at all.
  add({ id: 'ferry-line', type: 'line', source: 'ferries', minzoom: 1.5, maxzoom: 7,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': t.ferry, 'line-opacity': zExpr([2, 0.4, 5, 0.55, 7, 0.45]), 'line-dasharray': [2.2, 2.6],
      'line-width': zExpr([2, 0.5, 4, 0.8, 7, 1.15]) } });

  // ══ country borders (neutral, thin) ════════════════════════════════════
  add({ id: 'country-borders', type: 'line', source: 'borders', layout: { 'line-join': 'round' },
    paint: { 'line-color': t.border, 'line-opacity': zExpr([2, 0.3, 5, t.borderOpacity, 10, t.borderOpacity]), 'line-width': zExpr([2, 0.35, 5, 0.6, 9, 0.85, 14, 1.15]) } });

  // ══ roads: one graph network, one colour, one thickness ═══════════════
  // The graph tiles contain the complete public road network on every zoom:
  // all roads (no class filtering), one line per carriageway pair, simple
  // centre junctions, and real circular arcs only for roundabouts. `vec` is
  // still used for labels/POIs but no longer draws roads: its roadType is
  // missing/grey in whole countries and its geometry thins out at high zoom.
  const roadFill = t.road.fill.freeway;
  const roadCasing = t.road.casing.freeway;
  add({ id: 'detail-z23-casing', type: 'line', source: 'detail', 'source-layer': 'roads', minzoom: 2, maxzoom: 4,
    layout: roadLayout,
    paint: { 'line-color': roadCasing, 'line-opacity': 0.95, 'line-width': zExpr(widen(ROAD_W, ROAD_CASING_EXTRA)) } });
  add({ id: 'detail-z23', type: 'line', source: 'detail', 'source-layer': 'roads', minzoom: 2, maxzoom: 4,
    layout: roadLayout, paint: { 'line-color': roadFill, 'line-width': zExpr(ROAD_W) } });
  add({ id: 'detail-low-casing', type: 'line', source: 'detailLow', 'source-layer': 'roads', minzoom: 4, maxzoom: 8,
    layout: roadLayout,
    paint: { 'line-color': roadCasing, 'line-opacity': 0.95, 'line-width': zExpr(widen(ROAD_W, ROAD_CASING_EXTRA)) } });
  add({ id: 'detail-low', type: 'line', source: 'detailLow', 'source-layer': 'roads', minzoom: 4, maxzoom: 8,
    layout: roadLayout, paint: { 'line-color': roadFill, 'line-width': zExpr(ROAD_W) } });
  add({ id: 'detail-road-casing', type: 'line', source: 'detail', 'source-layer': 'roads', minzoom: 8, maxzoom: 13,
    layout: roadLayout,
    paint: { 'line-color': roadCasing, 'line-opacity': 0.95, 'line-width': zExpr(widen(ROAD_W, ROAD_CASING_EXTRA)) } });
  add({ id: 'detail-road', type: 'line', source: 'detail', 'source-layer': 'roads', minzoom: 8, maxzoom: 13,
    layout: roadLayout, paint: { 'line-color': roadFill, 'line-width': zExpr(ROAD_W) } });

  // ══ low-zoom labels (z<4) ═════════════════════════════════════════════
  // NOTE: symbol placement gives priority to layers drawn later (topmost), so the
  // country labels come AFTER the city labels at low zoom.
  add({ id: 'lowzoom-cities', type: 'symbol', source: 'cities', minzoom: 1.8, maxzoom: 4,
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([2, 9.5, 3, 11.5, 4, 13.5]),
      'text-max-width': 9, 'text-padding': 3, 'symbol-sort-key': ['get', 'rank'] },
    paint: cityHalo });
  add({ id: 'lowzoom-countries', type: 'symbol', source: 'countries', minzoom: 1.5, maxzoom: 4,
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([2, 9.5, 3, 11, 4, 13]),
      'text-transform': 'uppercase', 'text-letter-spacing': 0.16, 'text-padding': 5, 'text-max-width': 7 },
    paint: { ...countryHalo, 'text-opacity': zExpr([1.5, 0.4, 3, 0.72]) } });

  // ══ cities ════════════════════════════════════════════════════════════
  add({ id: 'city-dot', type: 'circle', source: 'cities', minzoom: 4,
    paint: { 'circle-radius': zExpr([4, 1.9, 8, 2.6, 12, 4.1, 15, 6.0]), 'circle-color': t.cityDot,
      'circle-stroke-color': t.cityStroke, 'circle-stroke-width': 1.2 } });
  // faint country "watermark" behind city labels at mid/high zoom
  add({ id: 'country-label-low', type: 'symbol', source: 'countries', minzoom: 8, maxzoom: 15,
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([8, 15, 12, 20, 15, 26]),
      'text-transform': 'uppercase', 'text-letter-spacing': 0.22, 'text-padding': 6, 'text-max-width': 7 },
    paint: { 'text-color': t.countryText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.1,
      'text-opacity': zExpr([8, 0, 9, 0.26, 12, 0.2]) } });
  add({ id: 'exit-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 11,
    filter: ['==', ['get', 'type'], 'exit'],
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 10.5, 'text-padding': 2, 'text-max-width': 6 },
    paint: { 'text-color': t.exitText, 'text-halo-color': t.cityHalo, 'text-halo-width': 1.2 } });
  add({ id: 'city-label', type: 'symbol', source: 'cities', minzoom: 4,
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([4, 10.5, 8, 12.5, 12, 15, 15, 18.5]),
      'text-offset': [0, 0.72], 'text-anchor': 'top', 'text-max-width': 9, 'text-padding': 3,
      'text-line-height': 1.1, 'symbol-sort-key': ['-', ['get', 'rank'], ['*', ['get', 'capital'], 0.5]] },
    paint: cityHalo });
  // after city-label on purpose: this layer must win collisions
  add({ id: 'country-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 4, maxzoom: 8,
    filter: ['==', ['get', 'type'], 'country'],
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([4, 12, 7, 15]),
      'text-transform': 'uppercase', 'text-letter-spacing': 0.14, 'text-padding': 4, 'text-max-width': 7 },
    paint: { ...countryHalo, 'text-opacity': 0.88 } });

  // ══ POIs (icons + labels) ═════════════════════════════════════════════
  // Symbol placement gives priority to layers drawn LATER. Text labels are
  // therefore drawn BEFORE the icon layers: otherwise the company label box
  // (which sits right next to the icon) wins the collision and the icon is
  // never shown (verified with queryRenderedFeatures: 0 icons with labels on
  // top, 2 icons + 1 label with this order and a 2-em offset).
  add({ id: 'pm-transport-poi-label', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 11,
    filter: ['all', ['==', ['get', 'type'], 'poi'], ['in', ['get', 'poiType'], ['literal', ['ferry', 'train']]]],
    layout: { 'text-field': ['get', 'poiName'], 'text-font': FONT, 'text-size': zExpr([11.5, 10.5, 14, 12]),
      'text-offset': [0, 1.9], 'text-anchor': 'top', 'text-max-width': 8, 'text-padding': 1.5, 'text-optional': true },
    paint: poiHalo });
  add({ id: 'poi-label-viewpoint', type: 'symbol', source: 'pois', minzoom: 11,
    filter: ['all', ['==', ['get', 'kind'], 'viewpoint'], ['has', 'name']],
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([11, 10.5, 13, 12]),
      'text-offset': [0, 2.0], 'text-anchor': 'top', 'text-max-width': 9, 'text-padding': 1.5, 'text-optional': true,
      'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: poiHalo });
  add({ id: 'poi-label-company', type: 'symbol', source: 'pois', minzoom: 11,
    filter: ['all', ['==', ['get', 'kind'], 'company'], ['has', 'name']],
    layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': zExpr([11.5, 10.5, 14, 12.5]),
      'text-offset': [0, 2.0], 'text-anchor': 'top', 'text-max-width': 10, 'text-padding': 1.5, 'text-optional': true,
      'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: poiHalo });

  // icons (drawn after labels = higher placement priority; within the icon
  // block the important ones are drawn last: fuel, company, service)
  add({ id: 'poi-parking', type: 'symbol', source: 'pois', minzoom: 11,
    filter: ['all', ['==', ['get', 'icon'], 'parking']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([12, 0.36, 14, 0.46, 15, 0.56]),
      'icon-allow-overlap': false, 'icon-padding': 2, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.9 } });
  add({ id: 'poi-weigh', type: 'symbol', source: 'pois', minzoom: 11,
    filter: ['all', ['==', ['get', 'icon'], 'weigh']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([12, 0.4, 14, 0.5, 15, 0.62]),
      'icon-allow-overlap': false, 'icon-padding': 2, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.92 } });
  add({ id: 'poi-viewpoint', type: 'symbol', source: 'pois', minzoom: 10.5,
    filter: ['all', ['==', ['get', 'icon'], 'viewpoint']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([10.5, 0.4, 12, 0.5, 15, 0.68]),
      'icon-allow-overlap': false, 'icon-padding': 2.5, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.94 } });
  add({ id: 'poi-bus', type: 'symbol', source: 'pois', minzoom: 11,
    filter: ['all', ['==', ['get', 'icon'], 'bus']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([11.5, 0.38, 13, 0.48, 15, 0.62]),
      'icon-allow-overlap': false, 'icon-padding': 2.5, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.9 } });
  add({ id: 'poi-service', type: 'symbol', source: 'pois', minzoom: 11,
    filter: ['all', ['in', ['get', 'icon'], ['literal', ['service', 'garage', 'dealer']]]],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([11, 0.4, 13, 0.5, 15, 0.66]),
      'icon-allow-overlap': false, 'icon-padding': 2.5, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': 0.95 } });
  add({ id: 'poi-fuel', type: 'symbol', source: 'pois', minzoom: 10,
    filter: ['all', ['==', ['get', 'icon'], 'fuel']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([10, 0.4, 12, 0.5, 15, 0.68]),
      'icon-allow-overlap': false, 'icon-padding': 3, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': t.poiOpacity } });
  add({ id: 'poi-company', type: 'symbol', source: 'pois', minzoom: 10.5,
    filter: ['all', ['==', ['get', 'kind'], 'company']],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': iconSize([10.5, 0.38, 12, 0.48, 15, 0.66]),
      'icon-allow-overlap': false, 'icon-padding': 3, 'symbol-sort-key': ['to-number', ['get', 'prio'], 99] },
    paint: { 'icon-opacity': t.poiOpacity } });
  add({ id: 'pm-transport-poi', type: 'symbol', source: 'vec', 'source-layer': 'ets2', minzoom: 10,
    filter: ['all', ['==', ['get', 'type'], 'poi'], ['in', ['get', 'poiType'], ['literal', ['ferry', 'train']]]],
    layout: { 'icon-image': ['match', ['get', 'poiType'], 'ferry', 'ferry', 'train'], 'icon-size': iconSize([10, 0.4, 12, 0.52, 15, 0.7]),
      'icon-allow-overlap': false, 'icon-padding': 2, 'icon-ignore-placement': false },
    paint: { 'icon-opacity': 0.95 } });

  return {
    version: 8,
    name: t.name,
    metadata: {
      'roaddeck:theme': t.key,
      'roaddeck:minzoom': 2,
      'roaddeck:maxzoom': 11,
      'roaddeck:maxzoomStyle': 13,
      'roaddeck:pmtilesMinzoom': 4,
      'roaddeck:source-layer': 'ets2',
      'roaddeck:roadSource': 'mixed',
      'roaddeck:roadBase': 'vec',
      'roaddeck:roadBaseZoom': '4-12',
      'roaddeck:detailOverlayMinzoom': 8,
      'roaddeck:detailSoloFromZoom': 13,
      'roaddeck:detailC3OverzoomZoom': '2-3 native, 4-7 overzoomed from z3, 8+ native',
      'roaddeck:enrichedDetail': true,
      'roaddeck:notes': 'Roads: vec (PMTiles layer ets2) is the complete base network on z4-12; detail (enriched/roads.pmtiles layer roads, classes c=3/2/1) is a hierarchy overlay from z8 and the only road layer from z13; below z8 the c3 (fast road) class is drawn from z2-3 tiles (native z2-3, overzoomed z4-7 via source detailLow maxzoom 3). Vec roadType is unreliable from z7 in some regions (all local), so do not hide detail. Recommended map maxZoom = 11 (metadata roaddeck:maxzoom): z12+ can be empty in sparse areas because the game tiles themselves have no roads there. Ferries: vendor/basemap/ferries-sea.geojson (game links clipped to open water; z<7 only; vec train/ferry lines are not drawn). Water: vendor/basemap/water-fixed.geojson (NE 10m, real-Iceland hole warped to the game position) plus icelandLand patch (vendor/basemap/iceland-land.geojson). URL tokens: __PMTILES_URL__, __MAPS__/..., vendor/... .',
    },
    center: [10.5, 50.5], zoom: 4.2,
    glyphs: GLYPHS,
    sprite: SPRITE,
    sources: {
      vec: { type: 'vector', url: PMTILES_URL, attribution: 'TruckDash / TruckSim Maps (GPL-3.0-or-later), MapLibre GL JS, PMTiles' },
      detail: { type: 'vector', url: 'pmtiles://__MAPS__/enriched/roads.pmtiles', attribution: 'RoadDeck route graph (TruckDash / TruckSim Maps, GPL-3.0-or-later)' },
      detailLow: { type: 'vector', url: 'pmtiles://__MAPS__/enriched/roads.pmtiles', maxzoom: 3, attribution: 'RoadDeck route graph (TruckDash / TruckSim Maps, GPL-3.0-or-later)' },
      water: { type: 'geojson', data: '__MAPS__/vendor/basemap/water-fixed.geojson' },
      icelandLand: { type: 'geojson', data: '__MAPS__/vendor/basemap/iceland-land.geojson' },
      borders: { type: 'geojson', data: '__MAPS__/vendor/basemap/countries.geojson' },
      pois: { type: 'geojson', data: '__MAPS__/enriched/pois.geojson' },
      cities: { type: 'geojson', data: '__MAPS__/enriched/cities.geojson' },
      countries: { type: 'geojson', data: '__MAPS__/enriched/countries-lowzoom.geojson' },
      ferries: { type: 'geojson', data: '__MAPS__/vendor/basemap/ferries-sea.geojson' },
    },
    layers,
  };
}

for (const t of Object.values(THEMES)) {
  const style = buildStyle(t);
  fs.writeFileSync(path.join(OUT_DIR, t.file), JSON.stringify(style, null, 2) + '\n', 'utf8');
  console.log(`${t.file}: ${style.layers.length} layers, ${(JSON.stringify(style).length / 1024).toFixed(1)} KB`);
}
