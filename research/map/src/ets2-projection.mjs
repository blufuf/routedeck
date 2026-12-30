// ETS2 game coordinates (x east, z south, metres) <-> WGS84 [lng, lat].
// Ported from truckermudgeon/maps packages/libs/map/projections.ts and
// TruckDash webcache/app/app.js (ets2ToLngLatImpl / ets2FromLngLatImpl).
// Pure math: Lambert Conformal Conic on a sphere, R = 6370997 m.
// No dependencies (validated against vendored proj4 2.15.0, see selftest).

export const EARTH_RADIUS_M = 6370997;
export const LENGTH_OF_DEGREE = (EARTH_RADIUS_M * Math.PI) / 180;

export const ETS2_DEF = Object.freeze({
  lat1: 37,
  lat2: 65,
  lat0: 50,
  lon0: 15,
  offset: [16660, 4150],
  // mapFactor: [z factor, x factor] (same order as the game's climate.sii)
  factor: [-0.000171570875, 0.0001729241463],
});

const RAD = Math.PI / 180;
const { lat1, lat2, lat0, lon0 } = ETS2_DEF;
const PHI1 = lat1 * RAD, PHI2 = lat2 * RAD, PHI0 = lat0 * RAD, LAM0 = lon0 * RAD;

// Spherical LCC constants. R cancels in n; F carries the units of R.
const N = Math.log(Math.cos(PHI1) / Math.cos(PHI2)) /
  Math.log(Math.tan(Math.PI / 4 + PHI2 / 2) / Math.tan(Math.PI / 4 + PHI1 / 2));
const F = (Math.cos(PHI1) * Math.pow(Math.tan(Math.PI / 4 + PHI1 / 2), N)) / N;
const RHO0 = (EARTH_RADIUS_M * F) / Math.pow(Math.tan(Math.PI / 4 + PHI0 / 2), N);

// "UK hack": everything at or above-left of the sector containing Calais is
// authored at a slightly larger scale (0.75). Same test as TruckDash pure.js.
export function ets2InGb(x, z) {
  const sx = Math.floor(x / 4000);
  const sz = Math.floor(z / 4000);
  return sx <= -8 && sz <= -2 && !(sx === -8 && sz === -2);
}

const CALAIS_X = -31100;
const CALAIS_Z = -5500;
const UK_SCALE = 0.75;

/** Project game (x, z) metres to [lng, lat] degrees. */
export function ets2ToLngLat(x, z) {
  const isUk = ets2InGb(x, z);
  x -= ETS2_DEF.offset[0];
  z -= ETS2_DEF.offset[1];
  if (isUk) {
    x = (x + CALAIS_X / 2) * UK_SCALE;
    z = (z + CALAIS_Z / 2) * UK_SCALE;
  }
  // proj4 LCC: easting = x * factor[1] * LOD, northing = z * factor[0] * LOD
  // (factor[0] is negative; z is south-positive, so northing matches).
  const easting = x * ETS2_DEF.factor[1] * LENGTH_OF_DEGREE;
  const northing = z * ETS2_DEF.factor[0] * LENGTH_OF_DEGREE;
  // inverse spherical LCC
  const rho = Math.hypot(easting, RHO0 - northing);
  const theta = Math.atan2(easting, RHO0 - northing);
  const lng = (LAM0 + theta / N) / RAD;
  const lat = (2 * Math.atan(Math.pow((EARTH_RADIUS_M * F) / rho, 1 / N)) - Math.PI / 2) / RAD;
  return [lng, lat];
}

/** Inverse projection: [lng, lat] degrees to game (x, z) metres. */
export function ets2FromLngLat(lng, lat) {
  const lam = lng * RAD, phi = lat * RAD;
  const rho = (EARTH_RADIUS_M * F) / Math.pow(Math.tan(Math.PI / 4 + phi / 2), N);
  const theta = N * (lam - LAM0);
  const easting = rho * Math.sin(theta);
  const northing = RHO0 - rho * Math.cos(theta);
  const tryConvert = (assumeUk) => {
    let x = easting / (ETS2_DEF.factor[1] * LENGTH_OF_DEGREE);
    let z = northing / (ETS2_DEF.factor[0] * LENGTH_OF_DEGREE);
    if (assumeUk) {
      x = x / UK_SCALE - CALAIS_X / 2;
      z = z / UK_SCALE - CALAIS_Z / 2;
    }
    return [x + ETS2_DEF.offset[0], z + ETS2_DEF.offset[1]];
  };
  const cont = tryConvert(false);
  const gb = tryConvert(true);
  // ets2PickSide from TruckDash pure.js: choose the reading that falls on
  // the correct side of the UK border.
  if (ets2InGb(cont[0], cont[1])) return gb;
  if (!ets2InGb(gb[0], gb[1])) return cont;
  return cont[1] > -6100 && cont[1] < -4900 ? cont : gb;
}

/** Bearing (degrees clockwise from north) of the vector (dx, dz) in game space. */
export function bearingDeg(dx, dz) {
  return (Math.atan2(dx, -dz) * 180) / Math.PI;
}
