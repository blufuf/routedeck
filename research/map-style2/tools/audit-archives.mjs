// Audit the vec (game PMTiles) and detail (route graph) archives: per-zoom tile
// presence and feature counts around sample points, with feature-type breakdown.
//   node tools/audit-archives.mjs [--cities a,b] [--zooms 4,6,8,9,10,11,12,13]
import fs from 'node:fs';
import path from 'node:path';
import { openArchive, parseTile, MAPS } from './lib/mvt-decode.mjs';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const wanted = opt('--cities', 'brussel,dijon,frankfurt,berlin,koln,amsterdam,paris,zurich,reykjavik,akureyri,kaliningrad,gdansk').split(',').filter(Boolean);
const zooms = opt('--zooms', '4,5,6,7,8,9,10,11,12,13').split(',').map(Number);
const radius = Number(opt('--radius', '1'));
const cities = JSON.parse(fs.readFileSync(path.join(MAPS, 'local_ets2', 'Cities.json'), 'utf8'));
const byToken = new Map(cities.map(c => [String(c.Token).toLowerCase(), c]));

async function audit(label, file, layerName, summarize) {
  if (!fs.existsSync(file)) { console.log(`\n##### ${label}: MISSING ${file}`); return; }
  const { archive, close } = openArchive(file);
  const header = await archive.getHeader();
  let meta = {}; try { meta = await archive.getMetadata(); } catch {}
  console.log(`\n##### ${label}: ${path.relative(MAPS, file)}`);
  console.log(`header: z${header.minZoom}-${header.maxZoom} type=${header.tileType} compression=${header.tileCompression} tiles=${header.numAddressedTiles} addressed=${header.numTileEntries} clusters=${header.clustered} size=${(fs.statSync(file).size / 1048576).toFixed(1)}MB`);
  console.log('metadata:', JSON.stringify(meta).slice(0, 500));
  for (const token of wanted) {
    const c = byToken.get(token);
    if (!c) { console.log(`\n${token}: not in Cities.json`); continue; }
    const xy = ets2ToLngLat(c.X, c.Y);
    console.log(`\n== ${token} (${c.Name}) @ ${xy[0].toFixed(3)},${xy[1].toFixed(3)}`);
    for (const z of zooms) {
      if (z < header.minZoom || z > header.maxZoom) continue;
      const n = 2 ** z;
      const cx = Math.floor((xy[0] + 180) / 360 * n), cy = Math.floor((1 - Math.asinh(Math.tan(xy[1] * Math.PI / 180)) / Math.PI) / 2 * n);
      let tiles = 0, bytes = 0; const stats = {};
      const add = (k, nt = 1) => { stats[k] = (stats[k] || 0) + nt; };
      for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) {
        let t = null; try { t = await archive.getZxy(z, cx + dx, cy + dy); } catch { t = null; }
        if (!t || !t.data || !t.data.byteLength) continue;
        tiles++; bytes += t.data.byteLength;
        for (const layer of parseTile(t.data)) {
          if (layerName && layer.name !== layerName) { add('layer:' + layer.name); continue; }
          for (const f of layer.feats) summarize(f, add);
        }
      }
      console.log(`  z${String(z).padStart(2)}: tiles ${tiles}/${(radius * 2 + 1) ** 2} ${String(Math.round(bytes / 1024)).padStart(5)}KB  ${Object.entries(stats).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + '=' + v).join(' ')}`);
    }
  }
  close();
}

const deep = (obj, add) => { // counts nested fields for unknown layers (helps find roadType attr names)
  for (const [k, v] of Object.entries(obj)) if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') add(k + ':' + v);
};
await audit('VEC', path.join(MAPS, 'vector', 'local_ets2.pmtiles'), 'ets2', (f, add) => {
  const p = f.props;
  if (p.type === 'road') add('road/' + (p.roadType ?? '?'));
  else if (p.type === 'ferry') { add('ferry'); if (f.parts.length) { const pts = f.parts[0]; add('ferry_pts_' + (pts.length >= 10 ? '10+' : pts.length)); } }
  else if (p.type === 'train') add('train');
  else add('type/' + (p.type ?? '?'));
});
await audit('DETAIL', path.join(MAPS, 'enriched', 'roads.pmtiles'), 'roads', (f, add) => { add('c' + (f.props.c ?? '?')); });
