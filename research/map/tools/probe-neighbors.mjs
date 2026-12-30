// Check neighbours around a point at several zooms to see tile presence.
import fs from 'node:fs';
import vm from 'node:vm';
const VENDOR = 'C:/Users/Blufuf/AppData/Local/TruckDash/webcache/app/vendor';
vm.runInThisContext(fs.readFileSync(`${VENDOR}/pmtiles-4.5.0.js`, 'utf8'));
const pmtiles = globalThis.pmtiles;
const PMT = 'C:/Users/Blufuf/AppData/Local/TruckDash/maps/ets2-d781b9adc913/vector/local_ets2.pmtiles';
const fd = fs.openSync(PMT, 'r');
const p = new pmtiles.PMTiles({ getKey: () => 'x', async getBytes(o, l) { const b = Buffer.alloc(l); const n = fs.readSync(fd, b, 0, l, o); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + n) }; } });
const [lng, lat] = (process.argv[2] || '13.405,52.52').split(',').map(Number);
const tileXY = (lng, lat, z) => { const n = 2 ** z; return [Math.floor((lng + 180) / 360 * n), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n)]; };
for (const z of [8, 10, 11, 12, 13]) {
  const [x, y] = tileXY(lng, lat, z);
  let found = 0; const rows = [];
  for (let dy = -2; dy <= 2; dy++) { let row = ''; for (let dx = -2; dx <= 2; dx++) { const t = await p.getZxy(z, x + dx, y + dy); row += t ? ` ${t.data.byteLength.toString().padStart(6)}` : '      -'; if (t) found++; } rows.push(row); }
  console.log(`z${z} center x${x} y${y} found ${found}/25`); for (const r of rows) console.log('   ' + r);
}
