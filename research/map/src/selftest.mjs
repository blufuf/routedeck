// Self-test for RoadDeck map module. Run: node src/selftest.mjs
// Exit code 0 = all checks passed.
import assert from 'node:assert/strict';
import { RoadDeckMap } from './roaddeck-map.mjs';
import { ets2ToLngLat, ets2FromLngLat, ets2InGb } from './ets2-projection.mjs';

const results = [];
const check = (name, fn) => {
  try { fn(); results.push([name, true, '']); console.log('PASS', name); }
  catch (e) { results.push([name, false, e.message]); console.log('FAIL', name, '::', e.message); }
};

const t0 = performance.now();
const map = new RoadDeckMap();
const loadMs = performance.now() - t0;
console.log(`loaded graph+pois in ${loadMs.toFixed(0)} ms`);

check('graph decoded: 321504 nodes / 401909 edges / 634588 midpoints', () => {
  assert.equal(map.graph.n, 321504); assert.equal(map.graph.ne, 401909); assert.equal(map.graph.nMid, 634588);
  assert.equal(map.graph.bytesRead, map.graph.source.endsWith('-v3.bin') ? 18120564 : map.graph.bytesRead);
  assert.ok(map.graph.edgeT && map.graph.prefabs && map.graph.lanes, 'aux files should load');
  assert.equal(map.graph.edgeStats.ferryEdges, 85);
  assert.equal(map.graph.componentSize[map.graph.giantComponent], 310786);
});
check('projection: Berlin city centre -> 12.717315, 52.680327', () => {
  const [lng, lat] = ets2ToLngLat(8897.591796875, -11127.2939453125);
  assert.ok(Math.abs(lng - 12.717315) < 1e-5); assert.ok(Math.abs(lat - 52.680327) < 1e-5);
});
check('projection roundtrip (London, Moscow, Paris, Madrid)', () => {
  for (const [x, z] of [[-40196.99, -12259.34], [87335.74, -41793.96], [-31427.47, 6366.07], [-65897.8, 48202.9]]) {
    const [lng, lat] = ets2ToLngLat(x, z); const [x2, z2] = ets2FromLngLat(lng, lat);
    assert.ok(Math.hypot(x2 - x, z2 - z) < 1e-3, `roundtrip ${x},${z} -> ${x2},${z2}`);
  }
  assert.equal(ets2InGb(-40196.99, -12259.34), true);
  assert.equal(ets2InGb(8897.59, -11127.29), false);
});
check('search: city first for Berlin, native Москва, POI IKEA', () => {
  const b = map.search('Berlin', { limit: 5 });
  assert.equal(b[0].kind, 'city'); assert.equal(b[0].name, 'Berlin'); assert.ok(b[0].id === 'city:berlin');
  const m = map.search('Москва', { limit: 3 });
  assert.equal(m[0].kind, 'city'); assert.ok(['Moscow', 'Москва'].includes(m[0].asciiName)); assert.equal(m[0].token, 'moscow_pr');
  const ikea = map.search('IKEA', { limit: 10 });
  assert.ok(ikea.length >= 3 && ikea.every(r => r.kind === 'company'));
  assert.ok(ikea[0].city && ikea[0].city.length > 0);
  assert.equal(map.search('zzzz-no-such-place').length, 0);
  assert.equal(map.search('').length, 0);
});
check('search: diacritics-insensitive (Nurnberg finds Nürnberg companies)', () => {
  const r = map.search('nurnberg', { limit: 20 });
  assert.ok(r.some(x => x.kind === 'company' && /nurnberg/i.test(x.cityToken)));
});
check('search: Russian exonyms (Берлин, Париж, Вена, Копенгаген, Стамбул)', () => {
  for (const [ru, token] of [['Берлин', 'berlin'], ['Париж', 'paris'], ['Вена', 'wien'], ['Копенгаген', 'kobenhavn'], ['Стамбул', 'istanbul']]) {
    const r = map.search(ru, { limit: 3 });
    assert.equal(r[0].kind, 'city', `${ru}: first result must be a city`);
    assert.equal(r[0].token, token, `${ru} -> ${r[0].token}`);
  }
  assert.equal(map.city('Берлин')?.token, 'berlin');
});

const routes = {};
const pairs = [
  ['Berlin', 'Paris', 1100, 1250],
  ['Moscow', 'Saint Petersburg', 650, 850],
  ['Madrid', 'Istanbul', 3400, 3900],
  ['London', 'Aberdeen', 1000, 1300],
  ['Helsinki', 'Riga', 300, 500],
];
for (const [a, b, lo, hi] of pairs) {
  check(`route ${a} -> ${b}`, () => {
    const ca = map.city(a), cb = map.city(b);
    assert.ok(ca && cb, 'cities resolved');
    const t = performance.now(); const r = map.routeBetween(ca, cb); const ms = performance.now() - t;
    assert.ok(r, 'route exists');
    assert.ok(r.points.length > 2 && r.edges.length > 0 && r.steps.length >= 2);
    assert.ok(r.gameDistanceMeters / 1000 >= lo && r.gameDistanceMeters / 1000 <= hi, `game km ${(r.gameDistanceMeters / 1000).toFixed(1)} outside ${lo}..${hi}`);
    assert.ok(Math.abs(r.geometryMeters - r.distanceMeters) / r.distanceMeters < 0.1, 'geometry ≈ graph edge sum');
    assert.ok(r.gameDistanceMeters > r.distanceMeters * 2.5, 'game km must apply the compression scale');
    assert.ok(r.etaSeconds > r.timeSeconds, 'ETA heuristic is in real-ish seconds, graph time is not');
    for (let i = 1; i < r.points.length; i++) {
      const d = Math.hypot(r.points[i].x - r.points[i - 1].x, r.points[i].z - r.points[i - 1].z);
      // Ferry/train legs are single long edges (e.g. Helsinki-Tallinn ~4 km world),
      // so gaps are allowed when the arriving point is flagged as ferry.
      if (!r.points[i].ferry) assert.ok(d < 800, `gap ${d} m at point ${i}`);
    }
    const p0 = r.points[0], pn = r.points[r.points.length - 1];
    assert.equal(p0.node, r.snappedStart.node); assert.equal(pn.node, r.snappedEnd.node);
    assert.ok(Math.abs(r.polyline[0][0] - p0.lng) < 1e-12 && Math.abs(r.polyline[0][1] - p0.lat) < 1e-12);
    assert.ok(r.polyline.every(p => p[0] > -30 && p[0] < 190 && p[1] > 30 && p[1] < 85));
    routes[a + '->' + b] = r;
    console.log(`   ${a} -> ${b}: game ${(r.gameDistanceMeters / 1000).toFixed(1)} km, world ${(r.distanceMeters / 1000).toFixed(1)} km, graph ${(r.timeSeconds / 3600).toFixed(2)} h, ETA~${(r.etaSeconds / 3600).toFixed(2)} h, ${r.points.length} pts/${r.edges.length} edges/${r.nodesUsed} nodes, snap ${r.snappedStart.distanceMeters.toFixed(0)}/${r.snappedEnd.distanceMeters.toFixed(0)} m, ${ms.toFixed(0)} ms`);
  });
}
check('ferry: Helsinki -> Riga uses a ferry/train leg', () => {
  const r = routes['Helsinki->Riga']; assert.ok(r && r.ferryGameMeters > 0, 'ferry leg exists'); assert.ok(r.gameLandMeters < r.gameDistanceMeters);
});
check('shortest profile works and differs or equals by valid amount', () => {
  const r = map.routeBetween('Berlin', 'Paris', { profile: 'shortest' });
  assert.ok(r && r.profile === 'shortest' && r.points.length > 2);
  assert.ok(r.distanceMeters <= routes['Berlin->Paris'].distanceMeters + 1e-6, 'shortest must not be longer in world metres');
  console.log(`   shortest Berlin->Paris: world ${(r.distanceMeters / 1000).toFixed(1)} km, game ${(r.gameDistanceMeters / 1000).toFixed(1)} km`);
});
check('route from arbitrary telemetry x,z (Berlin Alex) and heading-less snap', () => {
  const r = map.route(8897.6, -11127.3, -31427.5, 6366.1);
  assert.ok(r && r.points.length > 2);
  assert.ok(r.snappedToStartComponent === false);
  assert.ok(r.etaSeconds > 0 && Number.isFinite(r.timeSeconds));
});
check('route to a company POI (IKEA in Berlin or nearest found)', () => {
  const ikea = map.search('IKEA', { limit: 30 }).find(x => x.kind === 'company');
  assert.ok(ikea);
  const r = map.route(8897.6, -11127.3, ikea.x, ikea.z);
  assert.ok(r && r.points.length > 2);
  console.log(`   to ${ikea.name} [${ikea.city}]: game ${(r.gameDistanceMeters / 1000).toFixed(2)} km, world ${(r.distanceMeters / 1000).toFixed(2)} km`);
});
check('routeBetween accepts names and rejects unknown', () => {
  assert.ok(map.routeBetween('Berlin', 'Dresden'));
  assert.throws(() => map.routeBetween('Berlin', 'NoSuchCity-123'), /unknown place/i);
  assert.throws(() => map.route(NaN, 0, 0, 0), /finite number/);
});
check('nearestCity works', () => {
  const c = map.nearestCity(8897.6, -11127.3, { maxDistanceMeters: 3000 });
  assert.ok(c); assert.equal(c.token, 'berlin'); assert.ok(c.distanceMeters < 100);
});

const failed = results.filter(r => !r[1]);
console.log(`\n${results.length - failed.length}/${results.length} checks passed in ${(performance.now() - t0).toFixed(0)} ms total`);
if (failed.length) { for (const f of failed) console.log('FAILED:', f[0], '::', f[2]); process.exit(1); }
