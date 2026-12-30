// Game distance scale, mirroring TruckDash pure.js createCityScale with its
// defaults: outside city = 1:19 for ETS2, inside city = 1:3, city rectangles
// from pois-<variant>.json (areas: [x0, z0, w, h]) expanded by 30 m, sampled
// every ~50 m; gapM = 0, so only samples inside a rectangle count as city.
export const CITY_SCALE = 3;
export const ETS2_OUTSIDE_SCALE = 19;
export const CITY_MARGIN_M = 30;
export const SAMPLE_STEP_M = 50;

export class CityScale {
  constructor(areas, { city = CITY_SCALE, outside = ETS2_OUTSIDE_SCALE, cell = 1000, margin = CITY_MARGIN_M, step = SAMPLE_STEP_M } = {}) {
    this.city = city; this.outside = outside; this.step = step; this.cell = cell;
    this.cells = new Map();
    for (const a of areas || []) {
      if (!Array.isArray(a) || a.length < 4) continue;
      const [x0, z0, w0, h0] = a; if (!(w0 > 0 && h0 > 0)) continue;
      const x = x0 - margin, z = z0 - margin, w = w0 + 2 * margin, h = h0 + 2 * margin;
      const box = [x, z, w, h];
      for (let i = Math.floor(x / cell); i <= Math.floor((x + w) / cell); i++) {
        for (let j = Math.floor(z / cell); j <= Math.floor((z + h) / cell); j++) {
          const k = `${i},${j}`; let list = this.cells.get(k); if (!list) this.cells.set(k, list = []); list.push(box);
        }
      }
    }
  }
  inside(x, z) {
    const list = this.cells.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`);
    if (!list) return false;
    for (const [ax, az, w, h] of list) if (x >= ax && x <= ax + w && z >= az && z <= az + h) return true;
    return false;
  }
  /** Game metres (what the in-game GPS shows as km * 1000) along a route. */
  distance(points) {
    let m = 0;
    for (let i = 1; i < (points ? points.length : 0); i++) {
      const p = points[i - 1], q = points[i];
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (!(len > 0)) continue;
      const n = Math.max(1, Math.ceil(len / this.step));
      const part = len / n;
      for (let k = 0; k < n; k++) {
        const f = (k + 0.5) / n;
        m += part * (this.inside(p.x + (q.x - p.x) * f, p.z + (q.z - p.z) * f) ? this.city : this.outside);
      }
    }
    return m;
  }
  /** Same, but only segments flagged as ferry/train (at the outside scale). */
  ferryDistance(points) {
    let m = 0;
    for (let i = 1; i < (points ? points.length : 0); i++) {
      if (!points[i].ferry) continue;
      const p = points[i - 1], q = points[i];
      m += Math.hypot(q.x - p.x, q.z - p.z) * this.outside;
    }
    return m;
  }
}
