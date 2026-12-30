// Minimal PMTiles v3 archive writer — no dependencies (uses node:zlib gzip).
// Layout (v3 spec): header(127) | root dir | JSON metadata | leaf dirs | tile data.
// Internal compression: gzip for directories + metadata. Tile data is stored
// exactly as supplied; pass `tileCompression` describing it (2 = gzip).
//
// Usage:
//   const archive = writePmtilesArchive({
//     tiles: [{ z, x, y, data: gzipSync(mvt) }], tileCompression: 2, tileType: 1,
//     metadata: { name: 'roads', vector_layers: [...] },
//     bounds: [minLon, minLat, maxLon, maxLat], center: [lon, lat, zoom],
//     minZoom: 2, maxZoom: 13,
//   });
import zlib from 'node:zlib';

const HEADER_SIZE = 127;
const LEAF_SIZE = 3000; // max entries per leaf directory (keeps root small)

function rotate(s, x, y, f, h) {
  if (h === 0) {
    if (f !== 0) return [s - 1 - y, s - 1 - x];
    return [y, x];
  }
  return [x, y];
}

/** PMTiles tile id: baseId(z) + Hilbert index (identical to pmtiles JS zxyToTileId). */
export function zxyToTileId(z, x, y) {
  if (z > 26) throw new Error('zoom > 26');
  if (x >= (1 << z) || y >= (1 << z)) throw new Error('tile x/y outside zoom bounds');
  let n = ((1 << z) * (1 << z) - 1) / 3;
  let [a, o] = [x, y];
  let i = z - 1;
  for (let s = 1 << i; s > 0; s >>= 1, i--) {
    const f = a & s, h = o & s;
    n += (3 * f ^ h) * (1 << i);
    [a, o] = rotate(s, a, o, f, h);
  }
  return n;
}

function pushVarint(out, v) {
  v = v >>> 0;
  while (v > 0x7f) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
  out.push(v);
}

/** Serialize a PMTiles v3 directory (uncompressed). Entries sorted by tileId. */
function serializeDirectory(entries) {
  const out = [];
  pushVarint(out, entries.length);
  let last = 0;
  for (const e of entries) { pushVarint(out, e.tileId - last); last = e.tileId; }
  for (const e of entries) pushVarint(out, e.runLength);
  for (const e of entries) pushVarint(out, e.length);
  // offset + 1 (0 would mean "contiguous with previous entry"; we always store explicitly)
  for (const e of entries) pushVarint(out, e.offset + 1);
  return Buffer.from(out);
}

const gz = (buf) => zlib.gzipSync(buf, { level: 9 });

function writeU64(buf, pos, value) {
  const v = BigInt(value);
  buf.writeUInt32LE(Number(v & 0xffffffffn), pos);
  buf.writeUInt32LE(Number(v >> 32n), pos + 4);
}
function writeI32(buf, pos, value) { buf.writeInt32LE(value | 0, pos); }

/**
 * @param {object} opts
 * @param {{z:number,x:number,y:number,data:Buffer}[]} opts.tiles  already-compressed tile payloads
 */
export function writePmtilesArchive(opts) {
  const {
    tiles, tileType = 1, tileCompression = 2, internalCompression = 2,
    metadata = {}, bounds = [-180, -85, 180, 85], center = [0, 0, 2],
    minZoom = 0, maxZoom = 14, clustered = true,
  } = opts;
  const sorted = tiles.map(t => ({ ...t, tileId: zxyToTileId(t.z, t.x, t.y) })).sort((a, b) => a.tileId - b.tileId);
  for (let i = 1; i < sorted.length; i++) if (sorted[i].tileId === sorted[i - 1].tileId) throw new Error('duplicate tile ' + sorted[i].z + '/' + sorted[i].x + '/' + sorted[i].y);

  // ---- tile data. Tiles are appended in tileId order; a payload identical to
  // the immediately preceding one is stored once as a run (runLength > 1).
  // This keeps offsets monotonic, i.e. the archive is "clustered".
  const tileChunks = [];
  const entries = [];
  let dataOffset = 0;
  let prevData = null;
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    const prev = entries[entries.length - 1];
    if (prev && prev.runLength > 0 && t.tileId === prev.tileId + prev.runLength && prevData && prevData.equals(t.data)) {
      prev.runLength++;
      continue;
    }
    const offset = dataOffset, length = t.data.length;
    tileChunks.push(t.data); dataOffset += length;
    entries.push({ tileId: t.tileId, offset, length, runLength: 1 });
    prevData = t.data;
  }
  const tileData = Buffer.concat(tileChunks);

  // ---- directories
  let rootDir, leafDir = Buffer.alloc(0), leafCount = 0;
  if (entries.length <= LEAF_SIZE) {
    rootDir = gz(serializeDirectory(entries));
  } else {
    const rootEntries = []; const chunks = [];
    let leafOffset = 0;
    for (let i = 0; i < entries.length; i += LEAF_SIZE) {
      const chunk = entries.slice(i, i + LEAF_SIZE);
      const raw = serializeDirectory(chunk);
      const gzLeaf = gz(raw);
      rootEntries.push({ tileId: chunk[0].tileId, offset: leafOffset, length: gzLeaf.length, runLength: 0 });
      chunks.push(gzLeaf); leafOffset += gzLeaf.length;
      leafCount++;
    }
    for (let i = 1; i < rootEntries.length; i++) if (rootEntries[i].tileId <= rootEntries[i - 1].tileId) throw new Error('leaf order');
    leafDir = Buffer.concat(chunks);
    rootDir = gz(serializeDirectory(rootEntries));
  }
  const metaBuf = gz(Buffer.from(JSON.stringify(metadata), 'utf8'));

  // ---- header
  const header = Buffer.alloc(HEADER_SIZE);
  header.write('PMTiles', 0, 'ascii');
  header.writeUInt8(3, 7);
  header.writeUInt8(internalCompression, 97);
  header.writeUInt8(tileCompression, 98);
  header.writeUInt8(tileType, 99);
  header.writeUInt8(minZoom, 100);
  header.writeUInt8(maxZoom, 101);
  writeI32(header, 102, Math.round(bounds[0] * 1e7));
  writeI32(header, 106, Math.round(bounds[1] * 1e7));
  writeI32(header, 110, Math.round(bounds[2] * 1e7));
  writeI32(header, 114, Math.round(bounds[3] * 1e7));
  header.writeUInt8(center[2] | 0, 118);
  writeI32(header, 119, Math.round(center[0] * 1e7));
  writeI32(header, 123, Math.round(center[1] * 1e7));
  const rootOff = HEADER_SIZE;
  const metaOff = rootOff + rootDir.length;
  const leafOff = metaOff + metaBuf.length;
  const dataOff = leafOff + leafDir.length;
  writeU64(header, 8, rootOff); writeU64(header, 16, rootDir.length);
  writeU64(header, 24, metaOff); writeU64(header, 32, metaBuf.length);
  writeU64(header, 40, leafOff); writeU64(header, 48, leafDir.length);
  writeU64(header, 56, dataOff); writeU64(header, 64, tileData.length);
  let addressed = 0; for (const e of entries) addressed += e.runLength;
  writeU64(header, 72, addressed);
  writeU64(header, 80, entries.length);
  writeU64(header, 88, entries.length); // every run has its own payload
  header.writeUInt8(clustered ? 1 : 0, 96);

  return Buffer.concat([header, rootDir, metaBuf, leafDir, tileData]);
}
