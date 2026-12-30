// Print lng/lat for selected Cities.json entries using the same LCC projection as TruckDash.
import fs from 'node:fs';
import vm from 'node:vm';
const VENDOR = process.env.TRUCKDASH_VENDOR || 'C:/Users/Blufuf/AppData/Local/TruckDash/webcache/app/vendor';
vm.runInThisContext(fs.readFileSync(`${VENDOR}/proj4-2.15.0.js`, 'utf8'));
const proj4 = globalThis.proj4;
const EARTH = 6370997, LOD = EARTH * Math.PI / 180;
const DEF = { lat1: 37, lat2: 65, origin: [50, 15], offset: [16660, 4150], factor: [-0.000171570875, 0.0001729241463] };
const p = proj4(`+proj=lcc +R=${EARTH} +lat_1=${DEF.lat1} +lat_2=${DEF.lat2} +lat_0=${DEF.origin[0]} +lon_0=${DEF.origin[1]}`);
const inGb = (x, z) => { const sx = Math.floor(x / 4000), sz = Math.floor(z / 4000); return sx <= -8 && sz <= -2 && !(sx === -8 && sz === -2); };
export function toLngLat(x, z) {
  const isUk = inGb(x, z);
  x -= DEF.offset[0]; z -= DEF.offset[1];
  if (isUk) { x = (x + -31100 / 2) * 0.75; z = (z + -5500 / 2) * 0.75; }
  return p.inverse([x * DEF.factor[1] * LOD, z * DEF.factor[0] * LOD]);
}
if (process.argv[1].endsWith('proj-probe.mjs')) {
  const c = JSON.parse(fs.readFileSync('C:/Users/Blufuf/AppData/Local/TruckDash/maps/ets2-d781b9adc913/local_ets2/Cities.json', 'utf8'));
  for (const n of ['Berlin', 'Moscow', 'Paris', 'London', 'Madrid', 'Istanbul', 'Warszawa', 'Aberdeen']) {
    const r = c.find(x => x.Name === n); if (!r) continue;
    console.log(n, 'x=' + r.X.toFixed(1), 'z=' + r.Y.toFixed(1), '->', toLngLat(r.X, r.Y).map(v => v.toFixed(5)).join(','));
  }
}
