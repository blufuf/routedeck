// Thin-plate spline (2D) with affine base: maps real-world Iceland coastline
// coordinates onto the game's Iceland position using city correspondences.
//   f(p) = a0 + a1*x + a2*y + sum_i w_i * U(|p - c_i|),  U(r) = r^2 * ln(r)

function solve(A, b) {
  const n = b.length; const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (p !== c) [M[c], M[p]] = [M[p], M[c]];
    const piv = M[c][c] || 1e-12;
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / piv; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / (M[r][r] || 1e-12); }
  return x;
}
const U = (r2) => (r2 <= 1e-18 ? 0 : r2 * Math.log(Math.sqrt(r2)));

export function fitTPS(sources, targets) {
  const n = sources.length, N = n + 3;
  const A = Array.from({ length: N }, () => new Array(N).fill(0));
  const bx = new Array(N).fill(0), by = new Array(N).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const dx = sources[i][0] - sources[j][0], dy = sources[i][1] - sources[j][1];
      A[i][j] = U(dx * dx + dy * dy);
    }
    A[i][n] = 1; A[i][n + 1] = sources[i][0]; A[i][n + 2] = sources[i][1];
    A[n][i] = 1; A[n + 1][i] = sources[i][0]; A[n + 2][i] = sources[i][1];
    bx[i] = targets[i][0]; by[i] = targets[i][1];
  }
  const w = solve(A, bx), v = solve(A, by);
  return (x, y) => {
    let rx = w[n] + w[n + 1] * x + w[n + 2] * y;
    let ry = v[n] + v[n + 1] * x + v[n + 2] * y;
    for (let i = 0; i < n; i++) {
      const dx = x - sources[i][0], dy = y - sources[i][1]; const u = U(dx * dx + dy * dy);
      rx += w[i] * u; ry += v[i] * u;
    }
    return [rx, ry];
  };
}
export function tpsError(fn, sources, targets) {
  let max = 0; const errs = [];
  for (let i = 0; i < sources.length; i++) { const [x, y] = fn(sources[i][0], sources[i][1]); const e = Math.hypot(x - targets[i][0], y - targets[i][1]); max = Math.max(max, e); errs.push(e); }
  return { max, errs };
}
