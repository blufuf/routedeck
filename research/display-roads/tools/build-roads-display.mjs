// Builds the "display roads" PMTiles for RoadDeck: the road geometry the game's
// map draws, without the lane-parallel "stars" at prefabs.
//
//   node tools/build-roads-display.mjs [--out <file>] [--zooms 4,5,...,12] [--bbox minLon,minLat,maxLon,maxLat]
//
// Sources (vanilla ETS2 1.62):
//  * plain roads: work/vec/ets2.geojson, features with type=road and no `prefab`
//    (the generator's coalesced regular road network, 65 340 features).
//  * prefab roads: work/parser/europe-prefabDescriptions.json mapPoints (road
//    points + neighbors), transformed to the map with toMapPosition semantics
//    (anchor = prefab.nodeUids[0], rotation = node.rotation - desc.nodes[originNodeIndex].rotation)
//    for every prefab instance in europe-prefabs.json. NO parallelification / lane
//    offsets: each mapPoint edge is drawn once. This is the game's own prefab
//    "mapPoints" road graph and it also covers the prefabs the default GeoJSON
//    generator drops (V-junctions, truncated prefab strings), because it does not
//    depend on the GeoJSON prefab features at all.
//  * prefab polygons / map areas are NOT part of this layer: the style keeps
//    drawing them from `vec` (type=prefab, type=mapArea).
//
// Output: one MVT layer "roads" (extent 4096, gzip, PMTiles v3), z4-12.
// Feature properties: k = 0 plain road / 1 prefab road; rt = roadType code for
// plain roads (1 local, 2 freeway, 3 divided, 4 train), 0 for prefab.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ets2ToLngLat } from '../../../runtime/map-service/ets2-projection.mjs';
import { encodeMvtTile, clipPolyline, simplifyPolyline } from '../../map-render/tools-vanilla/lib/mvt.mjs';
import { writePmtilesArchive } from '../../map-render/tools-vanilla/lib/pmtiles-writer.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const PARSER = path.join(ROOT, 'research', 'map-vanilla', 'work', 'parser');
const GEOJSON = path.join(ROOT, 'research', 'map-vanilla', 'work', 'vec', 'ets2.geojson');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const outFile = path.resolve(opt('--out', path.join(ROOT, 'data', 'maps-vanilla', 'enriched', 'roads-display.pmtiles')));
const EXTENT = 4096, BUFFER = 96, TOL = 0.55;
const zoomList = opt('--zooms', '4,5,6,7,8,9,10,11,12').split(',').map(Number).sort((a, b) => a - b);
const bboxArg = opt('--bbox', '');
const bbox = bboxArg ? bboxArg.split(',').map(Number) : null;

const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

const merc = (lng, lat) => {
  const x = (lng + 180) / 360;
  const s = Math.sin(lat * Math.PI / 180);
  return [x, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
};

// ───────────── prefab descriptions -> local road chains ─────────────
log('reading prefab descriptions / instances / nodes...');
const descs = JSON.parse(fs.readFileSync(path.join(PARSER, 'europe-prefabDescriptions.json'), 'utf8'));
const prefabsRaw = JSON.parse(fs.readFileSync(path.join(PARSER, 'europe-prefabs.json'), 'utf8'));
const instances = Array.isArray(prefabsRaw) ? prefabsRaw : prefabsRaw.prefabs;
const nodesRaw = JSON.parse(fs.readFileSync(path.join(PARSER, 'europe-nodes.json'), 'utf8'));
const nodeList = Array.isArray(nodesRaw) ? nodesRaw : nodesRaw.nodes;
const nodeBy = new Map();
for (const n of nodeList) nodeBy.set(String(n.uid), n);
log(`descs=${descs.length} instances=${instances.length} nodes=${nodeList.length}`);

// Roundabout descriptions: keep only the main ring (the innermost one-way cycle,
// identified by radius around the obstacle centre) and one shortest centre path
// from every prefab node to the ring. The remaining lane-split arcs/Y arms are
// what renders as "petals" when every mapPoint edge is stroked; dropping them
// gives the game's clean ring without losing any approach road: every prefab
// node still connects to the ring. Non-roundabout prefabs keep all edges.
const isRoundaboutPath = (p) => String(p || '').split(/[\/_.\-\s]+/).some(w => /^round(about)?s?\d*$/i.test(w));

function buildLocalChains(desc) {
  const mps = desc.mapPoints || [];
  const roadIdx = [];
  for (let i = 0; i < mps.length; i++) if (mps[i].type === 'road') roadIdx.push(i);
  const edges = [];
  const deg = new Map();
  for (const i of roadIdx) {
    for (const nb of mps[i].neighbors || []) {
      if (nb <= i || !mps[nb] || mps[nb].type !== 'road') continue;
      edges.push([i, nb]);
      deg.set(i, (deg.get(i) || 0) + 1);
      deg.set(nb, (deg.get(nb) || 0) + 1);
    }
  }
  if (!edges.length) return { chains: [], origin: { x: 0, y: 0 } };
  const adj = new Map();
  edges.forEach(([a, b], e) => {
    if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push({ v: b, e }); adj.get(b).push({ v: a, e });
  });
  const used = new Uint8Array(edges.length);
  const chains = [];
  const walk = (start) => {
    let cur = start; const chain = [cur];
    for (;;) {
      let step = null;
      for (const s of adj.get(cur) || []) if (!used[s.e]) { step = s; break; }
      if (!step) break;
      used[step.e] = 1; cur = step.v; chain.push(cur);
    }
    return chain;
  };
  let keepEdges = null; // null = keep all
  if (isRoundaboutPath(desc.path)) {
    const nodes = desc.nodes || [];
    if (nodes.length) {
      let cx = 0, cy = 0;
      for (const n of nodes) { cx += n.x; cy += n.y; }
      cx /= nodes.length; cy /= nodes.length;
      const rOf = (i) => Math.hypot(mps[i].x - cx, mps[i].y - cy);
      const oneWay = roadIdx.filter(i => {
        const L = mps[i].lanesLeft, R = mps[i].lanesRight;
        const l = L === 'auto' ? 0 : Number(L) || 0, r = R === 'auto' ? 0 : Number(R) || 0;
        return l <= 0 && r > 0;
      });
      if (oneWay.length >= 3) {
        let minR = Infinity;
        for (const i of oneWay) minR = Math.min(minR, rOf(i));
        const ringBand = minR * 1.25;
        const ringV = oneWay.filter(i => rOf(i) <= ringBand);
        if (ringV.length >= 3) {
          const ringSet = new Set(ringV);
          // multi-source BFS from the ring, parents for shortest paths
          const dist = new Map(); const parentEdge = new Map();
          const q = [];
          for (const v of ringV) { dist.set(v, 0); q.push(v); }
          for (let qi = 0; qi < q.length; qi++) {
            const u = q[qi];
            for (const s of adj.get(u) || []) {
              if (dist.has(s.v)) continue;
              dist.set(s.v, dist.get(u) + 1); parentEdge.set(s.v, s.e); q.push(s.v);
            }
          }
          const keep = new Uint8Array(edges.length);
          const addPath = (v) => { let cur = v; while (!ringSet.has(cur)) { const e = parentEdge.get(cur); if (e == null) break; keep[e] = 1; const [a, b] = edges[e]; cur = a === cur ? b : a; } };
          for (const i of ringV) keep[edges.findIndex(() => false)] = 0; // no-op placeholder
          // ring edges
          edges.forEach(([a, b], e) => { if (ringSet.has(a) && ringSet.has(b)) keep[e] = 1; });
          // each prefab node (nearest road mapPoint) -> ring
          for (const n of nodes) {
            let best = -1, bestD = 4; // within 2 m (distance^2)
            for (const i of roadIdx) { const dx = mps[i].x - n.x, dy = mps[i].y - n.y; const d = dx * dx + dy * dy; if (d < bestD) { bestD = d; best = i; } }
            if (best >= 0 && dist.has(best)) addPath(best);
          }
          keepEdges = keep;
        }
      }
    }
  }
  // chain only kept edges
  if (keepEdges) for (let e = 0; e < edges.length; e++) if (!keepEdges[e]) used[e] = 1;
  const starts = roadIdx.filter(i => (deg.get(i) || 0) !== 2).concat(roadIdx);
  for (const s of starts) {
    for (const st of adj.get(s) || []) if (!used[st.e]) { const ch = walk(s); if (ch.length >= 2) chains.push(ch); }
  }
  for (const [i] of edges) if (adj.has(i)) for (const st of adj.get(i)) if (!used[st.e]) { const ch = walk(i); if (ch.length >= 2) chains.push(ch); }
  const origin = desc.nodes[desc.originNodeIndex ?? 0] || { x: 0, y: 0 };
  return { chains: chains.map(ch => ch.map(i => [mps[i].x, mps[i].y])), origin: { x: origin.x, y: origin.y, rotation: origin.rotation || 0 } };
}
const descCache = new Map();
let descChainsTotal = 0, descMissingRoad = 0;
for (const d of descs) {
  const loc = buildLocalChains(d);
  descCache.set(d.token, loc);
  descChainsTotal += loc.chains.length;
  if (!loc.chains.length) descMissingRoad++;
}
log(`local chains=${descChainsTotal} (descriptions without road points: ${descMissingRoad})`);

// ───────────── features: plain roads + prefab instances ─────────────
const features = []; // { kind, rt, parts: [[ [mx,my], ... ], ...], bbox:[minX,minY,maxX,maxY], color? }
let plainCount = 0, prefabCount = 0, prefabSkipped = 0, prefabNoAnchor = 0, prefabChains = 0;
const rtCode = { local: 1, freeway: 2, divided: 3, train: 4 };
const bboxOk = (mnx, mny, mxx, mxy) => {
  if (!bbox) return true;
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const [x0, y1] = merc(minLon, minLat); const [x1, y0] = merc(maxLon, maxLat);
  return mxx >= x0 && mnx <= x1 && mxy >= y0 && mny <= y1;
};
const addFeature = (kind, rt, parts) => {
  let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
  const out = [];
  for (const part of parts) {
    if (!part || part.length < 2) continue;
    const p = [];
    let lx = Infinity, ly = Infinity;
    for (const [x, y] of part) {
      if (Math.abs(x - lx) < 1e-12 && Math.abs(y - ly) < 1e-12) continue;
      lx = x; ly = y; p.push([x, y]);
      if (x < mnx) mnx = x; if (x > mxx) mxx = x; if (y < mny) mny = y; if (y > mxy) mxy = y;
    }
    if (p.length >= 2) out.push(p);
  }
  if (!out.length) return false;
  if (!bboxOk(mnx, mny, mxx, mxy)) return false;
  features.push({ kind, rt, parts: out, bbox: [mnx, mny, mxx, mxy] });
  return true;
};

// plain roads from GeoJSON
log('streaming plain roads from ets2.geojson...');
{
  const rl = readline.createInterface({ input: fs.createReadStream(GEOJSON, 'utf8'), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('"type":"road"')) continue;
    let f; try { f = JSON.parse(line.replace(/,\s*$/, '')); } catch { continue; }
    const p = f.properties;
    if (p.type !== 'road' || p.prefab != null) continue;
    const g = f.geometry;
    const rings = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
    const parts = rings.map(r => r.map(c => merc(c[0], c[1])));
    if (addFeature(0, rtCode[p.roadType] || 0, parts)) plainCount++;
  }
}
log(`plain features=${plainCount}`);

// prefab instances -> mapPoint chains
log('building prefab mapPoint geometry...');
const cos = Math.cos, sin = Math.sin;
for (const inst of instances) {
  const desc = descCache.get(inst.token);
  if (!desc || !desc.chains.length) { prefabSkipped++; continue; }
  if (!inst.nodeUids || !inst.nodeUids.length) { prefabNoAnchor++; continue; }
  const anchor = nodeBy.get(String(inst.nodeUids[0]));
  if (!anchor) { prefabNoAnchor++; continue; }
  const theta = (anchor.rotation || 0) - desc.origin.rotation;
  const c = cos(theta), s = sin(theta);
  const ax = anchor.x, az = anchor.y, ox = desc.origin.x, oz = desc.origin.y;
  const parts = [];
  for (const chain of desc.chains) {
    const part = [];
    for (const [px, py] of chain) {
      const vx = px - ox, vy = py - oz;
      const wx = c * vx - s * vy + ax;
      const wz = s * vx + c * vy + az;
      const ll = ets2ToLngLat(wx, wz);
      part.push(merc(ll[0], ll[1]));
    }
    if (part.length >= 2) parts.push(part);
  }
  if (addFeature(1, 0, parts)) { prefabCount++; prefabChains += parts.length; }
}
log(`prefab features=${prefabCount} (chains=${prefabChains}, skipped no-desc=${prefabSkipped}, no-anchor=${prefabNoAnchor}) total features=${features.length}`);

// geographic bounds
let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
for (const f of features) {
  const [mnx, mny, mxx, mxy] = f.bbox;
  const lon0 = mnx * 360 - 180, lon1 = mxx * 360 - 180;
  const latOf = (my) => (2 * Math.atan(Math.exp((0.5 - my) * 2 * Math.PI)) - Math.PI / 2) * 180 / Math.PI;
  const lat0 = latOf(mxy), lat1 = latOf(mny);
  if (lon0 < minLon) minLon = lon0; if (lon1 > maxLon) maxLon = lon1;
  if (lat0 < minLat) minLat = lat0; if (lat1 > maxLat) maxLat = lat1;
}

// ───────────── tile per zoom ─────────────
const tiles = [];
const stats = {};
for (const z of zoomList) {
  const tz = Date.now();
  const tilesBefore = tiles.length;
  const N = 1 << z;
  const index = new Map();
  let refs = 0;
  for (let fi = 0; fi < features.length; fi++) {
    const f = features[fi];
    const [mnx, mny, mxx, mxy] = f.bbox;
    if (mxx < 0 || mxy < 0 || mnx > 1 || mny > 1) continue;
    const tx0 = Math.max(0, Math.floor(mnx * N)), tx1 = Math.min(N - 1, Math.floor(mxx * N));
    const ty0 = Math.max(0, Math.floor(mny * N)), ty1 = Math.min(N - 1, Math.floor(mxy * N));
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 256) continue;
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      const key = tx * N + ty;
      let arr = index.get(key); if (!arr) { arr = []; index.set(key, arr); }
      arr.push(fi); refs++;
    }
  }
  let bytes = 0, feats = 0, pts = 0;
  const keys = [...index.keys()].sort((a, b) => a - b);
  for (const key of keys) {
    const tx = Math.floor(key / N), ty = key - tx * N;
    const list = index.get(key);
    const tFeatures = [];
    for (const fi of list) {
      const f = features[fi];
      const [mnx, mny, mxx, mxy] = f.bbox;
      if (mxx < tx / N || mnx > (tx + 1) / N || mxy < ty / N || mny > (ty + 1) / N) continue;
      const outParts = [];
      for (const part of f.parts) {
        const ptsIn = part.map(p => [(p[0] * N - tx) * EXTENT, (p[1] * N - ty) * EXTENT]);
        const clipped = clipPolyline(ptsIn, -BUFFER, -BUFFER, EXTENT + BUFFER, EXTENT + BUFFER);
        for (const piece of clipped) {
          const simp = simplifyPolyline(piece, TOL);
          const ints = []; let lx = Infinity, ly = Infinity;
          for (const p of simp) {
            const x = Math.round(p[0]), y = Math.round(p[1]);
            if (x === lx && y === ly) continue;
            ints.push([x, y]); lx = x; ly = y;
          }
          if (ints.length >= 2) outParts.push(ints);
        }
      }
      if (!outParts.length) continue;
      tFeatures.push({ id: fi, type: 2, properties: { k: f.kind, rt: f.rt }, parts: outParts });
      feats++; for (const p of outParts) pts += p.length;
    }
    if (!tFeatures.length) continue;
    const mvt = encodeMvtTile([{ name: 'roads', extent: EXTENT, features: tFeatures }]);
    const gz = zlib.gzipSync(mvt, { level: 5 });
    bytes += gz.length;
    tiles.push({ z, x: tx, y: ty, data: gz });
  }
  stats[z] = { tiles: tiles.length - tilesBefore, features: feats, points: pts, bytes, refs };
  log(`z${z}: tiles=${tiles.length - tilesBefore} features=${feats} points=${pts} bytes=${(bytes / 1048576).toFixed(2)}MB refs=${refs}`);
}

// ───────────── archive ─────────────
fs.mkdirSync(path.dirname(outFile), { recursive: true });
const meta = {
  name: 'roaddeck-display-roads', format: 'pbf', generator: 'roaddeck research/display-roads/tools/build-roads-display.mjs',
  description: 'Road map geometry for display: regular roads from the game-generated GeoJSON + prefab roads from prefabDescriptions mapPoints (unparallelified, one line per mapPoint edge, correct prefab transform). Covers V-junction prefabs dropped by the generator and truncated prefab strings. Layer roads; k=0 regular road, k=1 prefab road; rt plain roadType code.',
  vector_layers: [{ id: 'roads', minzoom: Math.min(...zoomList), maxzoom: Math.max(...zoomList), fields: { k: 'Number', rt: 'Number' } }],
};
const archive = writePmtilesArchive({
  tiles, tileCompression: 2, tileType: 1, metadata: meta,
  bounds: [minLon, minLat, maxLon, maxLat], center: [10.5, 50.5, 8],
  minZoom: Math.min(...zoomList), maxZoom: Math.max(...zoomList),
});
fs.writeFileSync(outFile, archive);
const metaOut = {
  generatedAt: new Date().toISOString(),
  sources: ['research/map-vanilla/work/vec/ets2.geojson (plain roads)', 'research/map-vanilla/work/parser/europe-prefabDescriptions.json + europe-prefabs.json + europe-nodes.json (prefab roads via mapPoints)'],
  plainFeatures: plainCount, prefabFeatures: prefabCount, prefabChains, prefabSkippedNoDesc: prefabSkipped, prefabNoAnchor,
  zooms: zoomList, extent: EXTENT, buffer: BUFFER, simplifyTolerance: TOL,
  bboxLonLat: [minLon, minLat, maxLon, maxLat], perZoom: stats,
  archiveBytes: archive.length, archiveFile: path.basename(outFile),
  sha256: (await import('node:crypto')).createHash('sha256').update(archive).digest('hex').toUpperCase(),
};
fs.writeFileSync(outFile.replace(/\.pmtiles$/, '.meta.json'), JSON.stringify(metaOut, null, 2));
log(`wrote ${outFile} (${(archive.length / 1048576).toFixed(2)} MB, ${tiles.length} tiles)`);
