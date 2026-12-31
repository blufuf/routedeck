// Read-only QA: decode the shipped dist roads.pmtiles around given points.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const PMT = path.join(ROOT, 'dist', 'app', 'data', 'maps', 'enriched', 'roads.pmtiles');
vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'research', 'map', 'vendor', 'pmtiles-4.5.0.js'), 'utf8'), { filename: 'pmtiles.js' });
const pmtiles = globalThis.pmtiles;
const fd = fs.openSync(PMT, 'r');
const size = fs.fstatSync(fd).size;
const source = {
  getKey: () => 'local',
  async getBytes(offset, length) {
    const buf = Buffer.alloc(length);
    const n = fs.readSync(fd, buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + n) };
  },
};
const p = new pmtiles.PMTiles(source);
const header = await p.getHeader();
console.log('header:', JSON.stringify(header, (k, v) => (typeof v === 'bigint' ? Number(v) : v)));

function varint(b, pos) { let v = 0, m = 1; for (;;) { const c = b[pos++]; v += (c & 0x7f) * m; if (!(c & 0x80)) return [v, pos]; m *= 128; } }
function skipField(b, pos, wire) { if (wire === 0) return varint(b, pos)[1]; if (wire === 1) return pos + 8; if (wire === 2) { const [len, q] = varint(b, pos); return q + len; } if (wire === 5) return pos + 4; throw new Error('wire ' + wire); }
const zz = (n) => (n >> 1) ^ (-(n & 1));
function decodeGeom(g, extent) {
  let i = 0, x = 0, y = 0, parts = [], cur = null;
  while (i < g.length) {
    let cmd, len; [cmd, i] = varint(g, i); const id = cmd & 7; len = cmd >> 3;
    if (id === 1) { for (let k = 0; k < len; k++) { let dx, dy; [dx, i] = varint(g, i); [dy, i] = varint(g, i); x += zz(dx); y += zz(dy); cur = [[x, y]]; parts.push(cur); } }
    else if (id === 2) { for (let k = 0; k < len; k++) { let dx, dy; [dx, i] = varint(g, i); [dy, i] = varint(g, i); x += zz(dx); y += zz(dy); if (cur) cur.push([x, y]); } }
    else if (id === 7) { /* close */ }
    else throw new Error('geom cmd ' + id);
  }
  return parts;
}
function parseTile(raw) {
  const b = Buffer.from(raw); let pos = 0; const layers = [];
  while (pos < b.length) {
    const [key, q] = varint(b, pos); pos = q; const field = key >>> 3, wire = key & 7;
    if (wire === 2) {
      const [len, r] = varint(b, pos); const end = r + len; pos = end;
      if (field !== 3) continue;
      const lb = b.subarray(r, end); let p2 = 0, name = '', extent = 4096, keys = [], values = [], feats = [];
      while (p2 < lb.length) {
        const [k2, q2] = varint(lb, p2); p2 = q2; const f2 = k2 >>> 3, w2 = k2 & 7;
        if (w2 === 2) {
          const [l2, r2] = varint(lb, p2); const e2 = r2 + l2;
          if (f2 === 1) name = lb.subarray(r2, e2).toString('utf8');
          else if (f2 === 2) feats.push(lb.subarray(r2, e2));
          else if (f2 === 3) keys.push(lb.subarray(r2, e2).toString('utf8'));
          else if (f2 === 4) { let vp = r2, val = null; while (vp < e2) { const [vk, vq] = varint(lb, vp); vp = vq; const vf = vk >>> 3, vw = vk & 7; if (vf === 1 && vw === 2) { const [vl, vr] = varint(lb, vp); val = lb.subarray(vr, vr + vl).toString('utf8'); vp = vr + vl; } else vp = skipField(lb, vp, vw); } values.push(val); }
          p2 = e2;
        } else if (f2 === 5 && w2 === 0) { [extent, p2] = varint(lb, p2); }
        else p2 = skipField(lb, p2, w2);
      }
      const parsed = [];
      for (const fb of feats) {
        let fp = 0, id = null, geom = null, type = 0, tags = [];
        while (fp < fb.length) {
          const [fk, fq] = varint(fb, fp); fp = fq; const ff = fk >>> 3, fw = fk & 7;
          if (ff === 1 && fw === 0) { [id, fp] = varint(fb, fp); }
          else if (ff === 2 && fw === 2) { const [fl, fr] = varint(fb, fp); let t = fr; const fe = fr + fl; while (t < fe) { let t1; [t1, t] = varint(fb, t); let t2; [t2, t] = varint(fb, t); tags.push(t1, t2); } fp = fe; }
          else if (ff === 3 && fw === 0) { [type, fp] = varint(fb, fp); }
          else if (ff === 4 && fw === 2) { const [gl, gr] = varint(fb, fp); geom = fb.subarray(gr, gr + gl); fp = gr + gl; }
          else fp = skipField(fb, fp, fw);
        }
        const props = {};
        for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
        parsed.push({ id, type, props, parts: geom ? decodeGeom(geom, extent) : [] });
      }
      layers.push({ name, extent, feats: parsed });
    } else pos = skipField(b, pos, wire);
  }
  return layers;
}
const tileXY = (lng, lat, z) => { const n = 2 ** z; return [Math.floor((lng + 180) / 360 * n), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n)]; };
const toLL = (x, y, px, py, extent, z) => { const n = 2 ** z; return [(x + px / extent) / n * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + py / extent) / n))) * 180 / Math.PI]; };

async function scan(label, lng, lat, z, radDeg) {
  const [x0, y0] = tileXY(lng - radDeg, lat + radDeg, z);
  const [x1, y1] = tileXY(lng + radDeg, lat - radDeg, z);
  const all = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const t = await p.getZxy(z, x, y); if (!t) continue;
    const layers = parseTile(t.data);
    for (const l of layers) for (const f of l.feats) {
      const parts = f.parts.map(part => part.map(([px, py]) => toLL(x, y, px, py, l.extent, z)));
      all.push({ id: f.id, c: f.props.c, parts });
    }
  }
  const center = [lng, lat];
  const deg = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos(b[1] * Math.PI / 180), a[1] - b[1]);
  const near = all.map(f => { let d = 1e9, n = 0; for (const part of f.parts) for (const q of part) { d = Math.min(d, deg(q, center)); n++; } return { id: f.id, c: f.c, pts: n, d: +d.toFixed(5) }; }).filter(f => f.d < radDeg).sort((a, b) => a.id - b.id);
  console.log(`\n${label} z${z} tiles x${x0}..${x1} y${y0}..${y1}: features=${all.length}; id range ${Math.min(...all.map(f => f.id))}..${Math.max(...all.map(f => f.id))}; within ${radDeg}deg of center: ${near.length}`);
  console.log('  ids near:', near.slice(0, 30).map(f => f.id).join(','));
  console.log('  >100000 near:', near.filter(f => f.id > 100000).map(f => `${f.id}(pts=${f.pts},d=${f.d})`).join(', ') || '(none)');
  const hist = {}; for (const f of all) { const b = f.id >= 129305 ? 'spokes>=129305' : f.id >= 100000 ? 'orig 100000-129304' : 'orig <100000'; hist[b] = (hist[b] || 0) + 1; }
  console.log('  id buckets in tiles:', hist);
  return all;
}
await scan('Oslo roundabout', 10.6609, 60.0885, 11, 0.02);
await scan('Stockholm roundabout', 17.6837, 59.1728, 11, 0.02);
await scan('Amsterdam roundabout', 4.6435, 52.3657, 11, 0.02);
await scan('Norwegian Sea ghost', -2.7026, 63.1097, 11, 0.02);
await scan('Norwegian Sea ghost', -2.7026, 63.1097, 8, 0.1);
await scan('Europe z4', 11, 61, 4, 2);
