// Validate pure-math projection against vendored proj4 reference (app.js formulas).
import fs from 'node:fs';
import vm from 'node:vm';
const VENDOR = process.env.TRUCKDASH_VENDOR || 'C:/Users/Blufuf/AppData/Local/TruckDash/webcache/app/vendor';
vm.runInThisContext(fs.readFileSync(`${VENDOR}/proj4-2.15.0.js`, 'utf8'));
const proj4 = globalThis.proj4;
const EARTH = 6370997, LOD = EARTH * Math.PI / 180;
const DEF = { lat1: 37, lat2: 65, origin: [50, 15], offset: [16660, 4150], factor: [-0.000171570875, 0.0001729241463] };
const p4 = proj4(`+proj=lcc +R=${EARTH} +lat_1=${DEF.lat1} +lat_2=${DEF.lat2} +lat_0=${DEF.origin[0]} +lon_0=${DEF.origin[1]}`);
const inGb = (x, z) => { const sx = Math.floor(x / 4000), sz = Math.floor(z / 4000); return sx <= -8 && sz <= -2 && !(sx === -8 && sz === -2); };
function refToLngLat(x, z) {
  const isUk = inGb(x, z);
  x -= DEF.offset[0]; z -= DEF.offset[1];
  if (isUk) { x = (x + -31100 / 2) * 0.75; z = (z + -5500 / 2) * 0.75; }
  return p4.inverse([x * DEF.factor[1] * LOD, z * DEF.factor[0] * LOD]);
}
function refFromLngLat(lng, lat) {
  const [lccX, lccY] = p4.forward([lng, lat]);
  const tryC = (uk) => { let x = lccX / (DEF.factor[1] * LOD), z = lccY / (DEF.factor[0] * LOD); if (uk) { x = x / 0.75 - -31100 / 2; z = z / 0.75 - -5500 / 2; } return [x + DEF.offset[0], z + DEF.offset[1]]; };
  const cont = tryC(false), gb = tryC(true);
  let pick;
  if (inGb(cont[0], cont[1])) pick = gb; else if (!inGb(gb[0], gb[1])) pick = cont; else pick = cont[1] > -6100 && cont[1] < -4900 ? cont : gb;
  return pick;
}
const { ets2ToLngLat, ets2FromLngLat } = await import('../src/ets2-projection.mjs');
// deterministic pseudo-random points in Europe-ish game coords
let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
let maxDLat = 0, maxDLng = 0, maxDX = 0, maxDZ = 0, n = 0;
const samples = [[8897.59, -11127.29], [-40196.99, -12259.34], [-31427.47, 6366.07], [87335.74, -41793.96], [73653.38, 45623.83], [-39596.79, -56040.47]];
for (let i = 0; i < 20000; i++) samples.push([-80000 + rnd() * 240000, -100000 + rnd() * 200000]);
for (const [x, z] of samples) {
  const a = ets2ToLngLat(x, z), b = refToLngLat(x, z);
  maxDLng = Math.max(maxDLng, Math.abs(a[0] - b[0])); maxDLat = Math.max(maxDLat, Math.abs(a[1] - b[1]));
  const c = ets2FromLngLat(b[0], b[1]), d = refFromLngLat(b[0], b[1]);
  maxDX = Math.max(maxDX, Math.abs(c[0] - d[0])); maxDZ = Math.max(maxDZ, Math.abs(c[1] - d[1]));
  n++;
}
console.log(`samples=${n} max dLng=${maxDLng.toExponential(2)} deg, max dLat=${maxDLat.toExponential(2)} deg`);
console.log(`inverse: max dX=${maxDX.toExponential(2)} m, max dZ=${maxDZ.toExponential(2)} m`);
const berlin = ets2ToLngLat(8897.591796875, -11127.2939453125);
console.log('Berlin', berlin.map(v => v.toFixed(6)).join(', '));
console.log('roundtrip Berlin', ets2FromLngLat(berlin[0], berlin[1]));
console.log('reference  Berlin', refToLngLat(8897.591796875, -11127.2939453125).map(v => v.toFixed(6)).join(', '));
