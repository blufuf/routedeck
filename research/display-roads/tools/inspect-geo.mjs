// Inspect ets2.geojson road features around a point.
//   node inspect-geo.mjs <geojson> <lng> <lat> <radiusDeg> [limit]
import fs from 'node:fs';
import readline from 'node:readline';

const [file, lngS, latS, radS, limS] = process.argv.slice(2);
const lng = +lngS, lat = +latS, rad = +radS, lim = +(limS || 25);
const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
let roadTotal = 0, roadPlain = 0, roadPrefab = 0, hits = [];
const prefabPaths = new Map();
const propKeys = new Map();
for await (const line of rl) {
  if (!line.includes('"type":"Feature"')) continue;
  let f;
  try { f = JSON.parse(line.replace(/,\s*$/, '')); } catch { continue; }
  const p = f.properties || {};
  if (p.type !== 'road') continue;
  roadTotal++;
  if (p.prefab != null) { roadPrefab++; prefabPaths.set(p.prefabPath || String(p.prefab), (prefabPaths.get(p.prefabPath || String(p.prefab)) || 0) + 1); }
  else roadPlain++;
  for (const k of Object.keys(p)) propKeys.set(k, (propKeys.get(k) || 0) + 1);
  const g = f.geometry || {};
  if (g.type !== 'LineString' && g.type !== 'MultiLineString') continue;
  const rings = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
  let near = false;
  for (const ring of rings) for (const pt of ring) if (Math.abs(pt[0] - lng) < rad && Math.abs(pt[1] - lat) < rad) { near = true; break; }
  if (!near) continue;
  const flat = rings.flat();
  const bbox = [Math.min(...flat.map(c => c[0])), Math.min(...flat.map(c => c[1])), Math.max(...flat.map(c => c[0])), Math.max(...flat.map(c => c[1]))];
  hits.push({ id: f.id, p, n: flat.length, parts: rings.length, bbox: bbox.map(v => +v.toFixed(5)), head: flat.slice(0, 2).map(c => c.map(v => +v.toFixed(5))) });
}
console.log(JSON.stringify({ roadTotal, roadPlain, roadPrefab, propKeys: Object.fromEntries(propKeys) }, null, 1));
console.log('hits', hits.length);
const shown = hits.slice(0, lim);
for (const h of shown) console.log(JSON.stringify(h));
console.log('--- top prefabPaths nearby ---');
const nearPaths = new Map();
for (const h of hits) if (h.p.prefab != null) nearPaths.set(h.p.prefabPath || String(h.p.prefab), (nearPaths.get(h.p.prefabPath || String(h.p.prefab)) || 0) + 1);
for (const [k, v] of [...nearPaths.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(v, k);
