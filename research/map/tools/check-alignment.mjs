// Alignment stats: Cities.json (X,Y) vs route graph nodes; PMTiles bbox check.
import fs from 'node:fs';
import vm from 'node:vm';
import { RoadDeckMap } from '../src/roaddeck-map.mjs';
import { ets2ToLngLat } from '../src/ets2-projection.mjs';
import { DEFAULT_MAP_DIR } from '../src/roaddeck-map.mjs';

const map = new RoadDeckMap();
const dists = [];
for (const c of map.cities) {
  const s = map.graph.nearestNode(c.x, c.z, { real: true });
  dists.push(s.distance);
}
dists.sort((a, b) => a - b);
const q = (p) => dists[Math.min(dists.length - 1, Math.floor(dists.length * p))];
console.log(`cities=${dists.length} snap-to-node distance (m): min=${dists[0].toFixed(0)} p50=${q(0.5).toFixed(0)} p75=${q(0.75).toFixed(0)} p90=${q(0.9).toFixed(0)} p99=${q(0.99).toFixed(0)} max=${dists[dists.length - 1].toFixed(0)} >500m=${dists.filter(d => d > 500).length} >1500m=${dists.filter(d => d > 1500).length}`);
const far = map.cities.map(c => ({ n: c.name, x: c.x, z: c.z, d: map.graph.nearestNode(c.x, c.z, { real: true }).distance })).sort((a, b) => b.d - a.d).slice(0, 8);
console.log('worst:', far.map(f => `${f.n}@${f.x.toFixed(0)},${f.z.toFixed(0)}:${f.d.toFixed(0)}m`).join(' | '));

// PMTiles header bounds (read directly, no deps)
const path = `${DEFAULT_MAP_DIR}/vector/local_ets2.pmtiles`;
const fd = fs.openSync(path, 'r'); const h = Buffer.alloc(127); fs.readSync(fd, h, 0, 127, 0); fs.closeSync(fd);
const minLon = h.readInt32LE(102) / 1e7, minLat = h.readInt32LE(106) / 1e7, maxLon = h.readInt32LE(110) / 1e7, maxLat = h.readInt32LE(114) / 1e7;
console.log(`pmtiles bounds lon ${minLon}..${maxLon}, lat ${minLat}..${maxLat}; zoom ${h[100]}..${h[101]}; tileType=${h[99]} internalCompression=${h[97]} tileCompression=${h[98]}`);
let outside = 0;
for (const c of map.cities) { const [lng, lat] = ets2ToLngLat(c.x, c.z); if (lng < minLon || lng > maxLon || lat < minLat || lat > maxLat) { outside++; if (outside <= 5) console.log('outside bbox:', c.name, lng.toFixed(2), lat.toFixed(2)); } }
console.log(`cities outside pmtiles bbox: ${outside}`);

// spot-check: graph node coords near a city vs City X/Y
for (const name of ['Berlin', 'Moscow', 'Paris', 'London', 'Novosibirsk']) {
  const c = map.city(name); if (!c) { console.log('no city', name); continue; }
  const s = map.graph.nearestNode(c.x, c.z, { real: true });
  console.log(`${c.name}: city XY=(${c.x.toFixed(1)}, ${c.z.toFixed(1)}) nearestNode#${s.node} at (${s.x.toFixed(1)}, ${s.z.toFixed(1)}) d=${s.distance.toFixed(1)}m comp=${map.graph.componentSize[map.graph.componentId[s.node]]}`);
}
