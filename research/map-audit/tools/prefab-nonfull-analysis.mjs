// QA follow-up: classify un-coalesced prefab road features that are not fully covered by the
// default (coalesced) generator output. Are they the generator's V-junction prefabs?
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const skipPath = path.join(ROOT, 'research', 'map-audit', 'tmp', 'vec-skip', 'ets2.geojson');
const defPath = path.join(ROOT, 'research', 'map-vanilla', 'work', 'vec', 'ets2.geojson');
const parserDir = path.join(ROOT, 'research', 'map-vanilla', 'work', 'parser');
const descs = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-prefabDescriptions.json'), 'utf8'));
const prefabs = JSON.parse(fs.readFileSync(path.join(parserDir, 'europe-prefabs.json'), 'utf8'));
const prefabByUidHex = new Map(prefabs.map((p) => [Number(p.uid).toString(16), p]));
const descByToken = new Map(descs.map((d) => [d.token, d]));
const shapeOf = (token) => { const d = descByToken.get(token); if (!d) return 'nodesc'; const pts = d.mapPoints || []; const road = pts.filter((p) => p.type === 'road').length, poly = pts.filter((p) => p.type === 'polygon').length; return `road=${road},poly=${poly},nodes=${(d.nodes || []).length}`; };
const skip = JSON.parse(fs.readFileSync(skipPath, 'utf8')).features.filter((f) => f.properties?.type === 'road' && f.properties?.prefab);
const defRoads = JSON.parse(fs.readFileSync(defPath, 'utf8')).features.filter((f) => f.properties?.type === 'road');
const CELL = 0.002; const grid = new Map(); const key = (cx, cy) => cx + ':' + cy;
for (const f of defRoads) { const c = f.geometry.coordinates; for (let i = 0; i + 1 < c.length; i++) { const a = c[i], b = c[i + 1]; for (let cx = Math.floor(Math.min(a[0], b[0]) / CELL); cx <= Math.floor(Math.max(a[0], b[0]) / CELL); cx++) for (let cy = Math.floor(Math.min(a[1], b[1]) / CELL); cy <= Math.floor(Math.max(a[1], b[1]) / CELL); cy++) { const k = key(cx, cy); let arr = grid.get(k); if (!arr) { arr = []; grid.set(k, arr); } arr.push(a[0], a[1], b[0], b[1]); } } }
function segDistMeters(px, py, ax, ay, bx, by) { const cos = Math.cos(py * Math.PI / 180), mx = 111320 * cos, my = 110540; const x0 = (px - ax) * mx, y0 = (py - ay) * my, x1 = (bx - ax) * mx, y1 = (by - ay) * my; const l2 = x1 * x1 + y1 * y1; let t = l2 ? (x0 * x1 + y0 * y1) / l2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(x0 - t * x1, y0 - t * y1); }
function nearest(px, py) { const cx = Math.floor(px / CELL), cy = Math.floor(py / CELL); let best = Infinity; for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iy = cy - 1; iy <= cy + 1; iy++) { const arr = grid.get(key(ix, iy)); if (!arr) continue; for (let j = 0; j < arr.length; j += 4) { const d = segDistMeters(px, py, arr[j], arr[j + 1], arr[j + 2], arr[j + 3]); if (d < best) best = d; } } return best; }
const nonfull = []; const uidSet = new Set(); const byToken = {};
for (const f of skip) {
  const c = f.geometry.coordinates; let covered = 0, worst = 0; const samples = [];
  for (let i = 0; i < c.length; i++) { samples.push(c[i]); if (i + 1 < c.length) samples.push([(c[i][0] + c[i + 1][0]) / 2, (c[i][1] + c[i + 1][1]) / 2]); }
  for (const p of samples) { const d = nearest(p[0], p[1]); if (d <= 3) covered++; if (d > worst) worst = d; }
  const ratio = covered / samples.length;
  if (ratio >= 0.999) continue;
  const uid = String(f.id).replace(/road\d+$/, '');
  const p = prefabByUidHex.get(uid);
  const token = f.properties.prefab;
  const shape = shapeOf(token);
  uidSet.add(uid);
  const k = token + '|' + shape; byToken[k] = (byToken[k] || 0) + 1;
  nonfull.push({ id: f.id, uid, token, shape, roadType: f.properties.roadType, pts: c.length, ratio: +ratio.toFixed(2), worst: +worst.toFixed(1), start: c[0].map((v) => +v.toFixed(5)), hidden: p?.hidden });
}
console.log('non-full prefab road features:', nonfull.length, 'distinct prefab instances:', uidSet.size);
const shapes = {}; for (const x of nonfull) { const s = x.shape; shapes[s] = (shapes[s] || 0) + 1; }
console.log('non-full by description shape:', shapes);
console.log('non-full top tokens:', JSON.stringify(Object.entries(byToken).sort((a, b) => b[1] - a[1]).slice(0, 25)));
const nonV = nonfull.filter((x) => x.shape !== 'road=3,poly=0,nodes=3');
console.log('non-full that are NOT (road=3,poly=0,nodes=3):', nonV.length, 'distinct uids', new Set(nonV.map((x) => x.uid)).size);
console.log('non-V samples:', JSON.stringify(nonV.slice(0, 20)));
const vCount = nonfull.length - nonV.length;
console.log('non-full that match road=3/poly=0/nodes=3:', vCount, 'distinct uids', new Set(nonfull.filter((x) => x.shape === 'road=3,poly=0,nodes=3').map((x) => x.uid)).size);
fs.writeFileSync(path.join(ROOT, 'research', 'map-audit', 'prefab-nonfull.json'), JSON.stringify(nonfull));
