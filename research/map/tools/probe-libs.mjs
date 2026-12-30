// Probe: load vendored pmtiles + proj4 UMD in Node, read PMTiles header/metadata,
// decode one tile's MVT layers to verify source-layer name and attribute keys.
import fs from 'node:fs';
import vm from 'node:vm';
import zlib from 'node:zlib';

const VENDOR = process.env.TRUCKDASH_VENDOR || 'C:/Users/Blufuf/AppData/Local/TruckDash/webcache/app/vendor';
const PMT = process.env.PMTILES || 'C:/Users/Blufuf/AppData/Local/TruckDash/maps/ets2-d781b9adc913/vector/local_ets2.pmtiles';

for (const [name, file, globalName] of [
  ['proj4', 'proj4-2.15.0.js', 'proj4'],
  ['pmtiles', 'pmtiles-4.5.0.js', 'pmtiles'],
]) {
  const src = fs.readFileSync(`${VENDOR}/${file}`, 'utf8');
  try {
    vm.runInThisContext(src, { filename: file });
    console.log(name, 'loaded as global:', typeof globalThis[globalName]);
  } catch (e) {
    console.log(name, 'runInThisContext failed:', e.message, '| typeof exports/module:', typeof exports, typeof module);
  }
}
console.log('pmtiles keys:', typeof globalThis.pmtiles === 'object' ? Object.keys(globalThis.pmtiles).slice(0, 40) : 'n/a');
console.log('proj4 type:', typeof globalThis.proj4, globalThis.proj4 && Object.keys(globalThis.proj4).slice(0, 10));
