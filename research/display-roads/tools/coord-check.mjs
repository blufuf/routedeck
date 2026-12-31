// Compare GeoJSON road endpoints with node coordinates.
import fs from 'node:fs';
import { ets2FromLngLat } from '../../../runtime/map-service/ets2-projection.mjs';

const root = process.argv[2];
const nodes = JSON.parse(fs.readFileSync(root + '/research/map-vanilla/work/parser/europe-nodes.json', 'utf8'));
const nlist = Array.isArray(nodes) ? nodes : (nodes.nodes || Object.values(nodes));
const nodeBy = new Map(nlist.map(n => [String(n.uid), n]));
const lines = fs.readFileSync(root + '/research/map-vanilla/work/vec/ets2.geojson', 'utf8').split('\n');
let checked = 0;
for (const line of lines) {
  if (!line.includes('"type":"road"')) continue;
  let f; try { f = JSON.parse(line.replace(/,\s*$/, '')); } catch { continue; }
  const p = f.properties;
  if (p.prefab != null) continue;
  const c = f.geometry.coordinates;
  if (!c || c.length < 2) continue;
  const s = nodeBy.get(String(p.startNodeUid)), e = nodeBy.get(String(p.endNodeUid));
  if (!s || !e) continue;
  const [lng, lat] = c[0], [lng2, lat2] = c[c.length - 1];
  if (lng < 11 || lng > 11.5 || lat < 43.6 || lat > 44) continue;
  const a = ets2FromLngLat(lng, lat), b = ets2FromLngLat(lng2, lat2);
  console.log('road', f.id, 'first', c[0].map(v => +v.toFixed(5)), '->', a.map(v => +v.toFixed(1)), 'node', p.startNodeUid, [s.x, s.y].map(v => +v.toFixed(1)), 'd', [a[0] - s.x, a[1] - s.y].map(v => +v.toFixed(1)));
  console.log('      last ', c[c.length - 1].map(v => +v.toFixed(5)), '->', b.map(v => +v.toFixed(1)), 'node', p.endNodeUid, [e.x, e.y].map(v => +v.toFixed(1)), 'd', [b[0] - e.x, b[1] - e.y].map(v => +v.toFixed(1)));
  if (++checked >= 6) break;
}
