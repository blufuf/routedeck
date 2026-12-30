// Least-squares affine fit real-world Iceland city coordinates -> game (lon/lat).
// Prints residuals; the fitted coefficients are hard-coded into build-water-fixed.mjs.
const pairs = [
  // name, realLon, realLat, gameLon, gameLat
  ['Akureyri', -18.0878, 65.6835, -12.44, 62.38],
  ['Blonduos', -20.2800, 65.6590, -13.47, 62.37],
  ['Borgarnes', -21.9200, 64.5380, -14.77, 61.60],
  ['Egilsstadir', -14.3948, 65.2653, -9.92, 61.93],
  ['Hofn', -15.2082, 64.2539, -10.41, 61.15],
  ['Holmavik', -21.3770, 65.7040, -14.25, 62.43],
  ['Husavik', -17.3380, 66.0449, -11.80, 62.82],
  ['Isafjordur', -23.1350, 66.0740, -15.64, 62.85],
  ['Keflavik', -22.5620, 63.9980, -15.57, 60.98],
  ['Olafsvik', -23.7090, 64.8940, -16.16, 61.79],
  ['Patreksfjord', -23.9650, 65.5980, -16.71, 62.42],
  ['Reykjavik', -21.8954, 64.1466, -14.79, 61.18],
  ['Selfoss', -21.0000, 63.9330, -13.84, 60.98],
  ['Thorshofn', -15.9000, 66.2000, -9.96, 62.76],
];
function solve3(A, b) { // Gaussian elimination for 3x3
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < 3; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = [0, 0, 0];
  for (let r = 2; r >= 0; r--) { let s = M[r][3]; for (let k = r + 1; k < 3; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}
function fit(getX, getY) {
  let A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bx = [0, 0, 0], by = [0, 0, 0];
  for (const p of pairs) {
    const v = [getX(p), getY(p), 1];
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A[i][j] += v[i] * v[j]; bx[i] += v[i] * p[3]; by[i] += v[i] * p[4]; }
  }
  return { x: solve3(A, bx), y: solve3(A, by) };
}
const { x: cx, y: cy } = fit(p => p[1], p => p[2]);
console.log('lon_game = %.6f*lon_real + %.6f*lat_real + %.6f' , cx[0], cx[1], cx[2]);
console.log('lat_game = %.6f*lon_real + %.6f*lat_real + %.6f' , cy[0], cy[1], cy[2]);
let maxe = 0;
for (const p of pairs) {
  const gl = cx[0] * p[1] + cx[1] * p[2] + cx[2], ga = cy[0] * p[1] + cy[1] * p[2] + cy[2];
  const e = Math.hypot(gl - p[3], ga - p[4]); maxe = Math.max(maxe, e);
  console.log(`${p[0].padEnd(12)} fit ${gl.toFixed(2)},${ga.toFixed(2)} vs game ${p[3]},${p[4]}  err ${e.toFixed(3)}`);
}
console.log('max err', maxe.toFixed(3), 'deg');
