// Unit tests for the graph-aware buildSteps() in runtime/map-service/route-graph.mjs.
// Run: node research/nav-fix/steps.test.mjs
// Coordinates: ETS2 world x (east+), z (south+); north is -z. right turn = positive bearing delta.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RouteGraph, buildSteps } from '../../runtime/map-service/route-graph.mjs';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';

const round = (v) => Math.round(v * 10) / 10;
const moves = (steps) => steps.filter(s => !['depart', 'arrive'].includes(s.type));

/** Build a real RouteGraph (adjacency, degree, midpoints) from simple test definitions. */
function buildGraph(nodeXY, edgeDefs, prefabs = null) {
  const n = nodeXY.length, ne = edgeDefs.length;
  const nodes = new Float64Array(n * 2);
  nodeXY.forEach(([x, z], i) => { nodes[2 * i] = x; nodes[2 * i + 1] = z; });
  const edgeA = new Uint32Array(ne), edgeB = new Uint32Array(ne), edgeM = new Float64Array(ne);
  const edgeS = new Uint16Array(ne), edgeF = new Uint8Array(ne);
  const allMids = [], midOff = new Uint32Array(ne + 1);
  for (let e = 0; e < ne; e++) {
    const d = edgeDefs[e];
    edgeA[e] = d.a; edgeB[e] = d.b; edgeF[e] = d.oneWay ? 2 : 0;
    const mids = d.mids || [];
    const arr = [[nodeXY[d.a][0], nodeXY[d.a][1]], ...mids, [nodeXY[d.b][0], nodeXY[d.b][1]]];
    let len = 0;
    for (let j = 1; j < arr.length; j++) len += Math.hypot(arr[j][0] - arr[j - 1][0], arr[j][1] - arr[j - 1][1]);
    edgeM[e] = len;
    allMids.push(...mids);
    midOff[e + 1] = allMids.length;
  }
  const midXY = new Float64Array(allMids.length * 2);
  allMids.forEach(([x, z], i) => { midXY[2 * i] = x; midXY[2 * i + 1] = z; });
  return new RouteGraph({
    version: 3, n, ne, nMid: allMids.length, nComp: 1, nodes, edgeA, edgeB, edgeM, edgeS, edgeF,
    midOff, midXY, shiftA: null, shiftB: null, edgeG: null,
  }, prefabs ? { prefabs } : {});
}

/** Route points along a sequence of graph nodes, following adjacency and emitting edge midpoints. */
function routePoints(graph, seq) {
  const pt = (x, z, node, edge) => ({ x, z, lng: x, lat: z, node, edge, ferry: false });
  const points = [pt(graph.nodes[2 * seq[0]], graph.nodes[2 * seq[0] + 1], seq[0], null)];
  for (let k = 1; k < seq.length; k++) {
    const a = seq[k - 1], b = seq[k];
    let found = -1, rev = false;
    for (let idx = graph.csr[a]; idx < graph.csr[a + 1]; idx++) {
      if (graph.adjTo[idx] === b) { found = graph.adjEdge[idx]; rev = graph.adjRev[idx] === 1; break; }
    }
    if (found < 0) throw new Error(`no arc ${a} -> ${b}`);
    const e = found, m0 = graph.midOff[e], m1 = graph.midOff[e + 1];
    if (!rev) for (let m = m0; m < m1; m++) points.push(pt(graph.midXY[2 * m], graph.midXY[2 * m + 1], null, e));
    else for (let m = m1 - 1; m >= m0; m--) points.push(pt(graph.midXY[2 * m], graph.midXY[2 * m + 1], null, e));
    points.push(pt(graph.nodes[2 * b], graph.nodes[2 * b + 1], b, e));
  }
  return points;
}
const stepsFor = (graph, seq) => buildSteps(routePoints(graph, seq), graph);
const circleMid = (deg, r, cx = 0, cz = 0) => [cx + r * Math.cos(deg * Math.PI / 180), cz + r * Math.sin(deg * Math.PI / 180)];

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok  ' + name); }
  catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1; }
}

test('straight line: only depart + arrive', () => {
  const g = buildGraph([[0, 0], [0, -100], [0, -200]], [{ a: 0, b: 1 }, { a: 1, b: 2 }]);
  const s = stepsFor(g, [0, 1, 2]);
  assert.deepEqual(s.map(x => x.type), ['depart', 'arrive']);
  assert.equal(s[0].index, 0);
  assert.equal(s[1].index, 2);
  assert.equal(round(s[1].distanceMeters), 200);
});

test('single road with a smooth >22° bend: NO maneuver (no alternative at the bend)', () => {
  // N0 -> N1 north, then a 90° clockwise arc (radius 100) from N1 to N2. N1 has only 2 neighbours.
  const mids = [];
  for (let k = 1; k <= 10; k++) {
    const t = (k / 11) * Math.PI / 2;
    mids.push([100 - 100 * Math.cos(t), -100 - 100 * Math.sin(t)]);
  }
  const g = buildGraph([[0, 0], [0, -100], [100, -200]], [{ a: 0, b: 1 }, { a: 1, b: 2, mids }]);
  const s = stepsFor(g, [0, 1, 2]);
  assert.deepEqual(moves(s), [], JSON.stringify(moves(s)));
});

test('single road with a sharp 90° bend and no branch: NO maneuver', () => {
  const g = buildGraph([[0, 0], [0, -100], [100, -100]], [{ a: 0, b: 1 }, { a: 1, b: 2 }]);
  assert.deepEqual(moves(stepsFor(g, [0, 1, 2])), []);
});

test('city 4-way junction: right / left / straight', () => {
  // C centre; approach from south going north. E is east, W west, N north.
  const g = buildGraph([[0, 0], [0, 100], [0, -100], [100, 0], [-100, 0]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }, { a: 0, b: 4 },
  ]);
  const right = moves(stepsFor(g, [1, 0, 3]));
  assert.equal(right.length, 1, JSON.stringify(right));
  assert.equal(right[0].type, 'turn');
  assert.equal(right[0].direction, 'right');
  assert.equal(right[0].node, 0);
  assert.ok(Math.abs(right[0].angleDeg - 90) < 1);
  const left = moves(stepsFor(g, [1, 0, 4]));
  assert.equal(left.length, 1);
  assert.equal(left[0].type, 'turn');
  assert.equal(left[0].direction, 'left');
  assert.equal(left[0].angleDeg, -90);
  assert.deepEqual(moves(stepsFor(g, [1, 0, 2])), []);
});

test('real fork right / left with the main road continuing: exit-right / exit-left', () => {
  // The branches continue beyond the fork (the route must not end right after the exit).
  const g = buildGraph([[0, 0], [0, 100], [0, -100], [60, -80], [-60, -80], [120, -160], [-120, -160]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }, { a: 0, b: 4 }, { a: 3, b: 5 }, { a: 4, b: 6 },
  ]);
  const right = moves(stepsFor(g, [1, 0, 3, 5]));
  assert.equal(right.length, 1, JSON.stringify(right));
  assert.equal(right[0].type, 'exit');
  assert.equal(right[0].direction, 'right');
  assert.ok(Math.abs(right[0].angleDeg - 36.9) < 1);
  const left = moves(stepsFor(g, [1, 0, 4, 6]));
  assert.equal(left.length, 1);
  assert.equal(left[0].type, 'exit');
  assert.equal(left[0].direction, 'left');
});

test('real fork right at 30°: no "slight", classified as exit-right', () => {
  const g = buildGraph([[0, 0], [0, 100], [0, -100], [50, -86.6], [100, -173.2]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }, { a: 3, b: 4 },
  ]);
  const m = moves(stepsFor(g, [1, 0, 3, 4]));
  assert.equal(m.length, 1);
  assert.equal(m[0].type, 'exit');
  assert.equal(m[0].direction, 'right');
  assert.ok(Math.abs(m[0].angleDeg - 30) < 1);
});

test('prefab seam: no turn/exit when every forward branch is the same next prefab', () => {
  // Road -> prefab piece 1 -> node where prefab piece 2 has two forward branches.
  // Both branches belong to piece 2; this is an internal interchange seam, not a turn.
  const g = buildGraph([[0, 0], [0, 100], [0, -100], [13.9, -98.6], [0, -200], [27.8, -197.2]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }, { a: 2, b: 4 }, { a: 3, b: 5 },
  ], [1, 2, 2, 2, 2, 2]);
  assert.deepEqual(moves(stepsFor(g, [1, 0, 3, 5])), []);
});

test('prefab seam: a real exit ramp that bends away stays exit-right', () => {
  // Same prefab seam, but the displayed route really leaves the straight mainline:
  // chosen branch bends 36.9° right while the alternative continues straight.
  const g = buildGraph([[0, 0], [0, 100], [0, -100], [60, -80], [0, -200], [120, -160]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }, { a: 2, b: 4 }, { a: 3, b: 5 },
  ], [1, 2, 2, 2, 2, 2]);
  const m = moves(stepsFor(g, [1, 0, 3, 5]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'exit');
  assert.equal(m[0].direction, 'right');
  assert.equal(m[0].node, 0);
});

test('route following the straightest branch (mainline) at a junction: NO exit even at 30°', () => {
  // Approach north. Chosen branch bends 30° right; the only alternative bends 60° left. The chosen
  // branch is the straightest continuation → the road simply bends, no maneuver.
  const g = buildGraph([[0, 0], [0, 100], [50, -86.6], [-86.6, -50]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 },
  ]);
  assert.deepEqual(moves(stepsFor(g, [1, 0, 2])), []);
});

test('exit that initially continues almost straight (delta < 22°) but leaves the mainline → exit-right', () => {
  // Chosen branch +10° right, mainline +4° right: an alternative is ≥2° straighter than the chosen
  // one, so the route leaves the mainline and must be an exit even though delta < 22°.
  const g = buildGraph([[0, 0], [0, 100], [17.4, -98.5], [7.0, -99.8], [34.8, -197]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }, { a: 2, b: 4 },
  ]);
  const m = moves(stepsFor(g, [1, 0, 2, 4]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'exit');
  assert.equal(m[0].direction, 'right');
  assert.ok(m[0].angleDeg < 22, 'angle ' + m[0].angleDeg);
});

test('loop ramp exit (270° clockwise) = exit-right, NOT uturn', () => {
  // J at origin, approach from south, main road north. Exit edge J->K winds 270° clockwise (R=30)
  // around centre (30,0); the route comes back close to J (cloverleaf loop). Only midpoints, no nodes.
  const mids = [];
  for (let k = 1; k <= 33; k++) {
    const t = (k / 34) * 270 * Math.PI / 180;
    mids.push([30 - 30 * Math.cos(t), -30 * Math.sin(t)]);
  }
  const K = [30 - 30 * Math.cos(270 * Math.PI / 180), -30 * Math.sin(270 * Math.PI / 180)]; // (30, 30)
  const g = buildGraph([[0, 0], [0, 100], [0, -100], K], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3, mids },
  ]);
  const m = moves(stepsFor(g, [1, 0, 3]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'exit', JSON.stringify(m));
  assert.equal(m[0].direction, 'right', JSON.stringify(m));
  assert.equal(m[0].node, 0);
  assert.ok(!m.some(x => x.type === 'uturn'), 'must not be a U-turn');
});

test('loop ramp exit curving left from a straight branch = exit-left (not uturn)', () => {
  const mids = [];
  for (let k = 1; k <= 33; k++) {
    const t = (k / 34) * 270 * Math.PI / 180;
    mids.push([-30 + 30 * Math.cos(t), -30 * Math.sin(t)]);
  }
  const K = [-30 + 30 * Math.cos(270 * Math.PI / 180), -30 * Math.sin(270 * Math.PI / 180)]; // (-30, 30)
  const g = buildGraph([[0, 0], [0, 100], [0, -100], K], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3, mids },
  ]);
  const m = moves(stepsFor(g, [1, 0, 3]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'exit');
  assert.equal(m[0].direction, 'left');
});

test('true U-turn at a dead end (reverse along the same edge) stays uturn', () => {
  const g = buildGraph([[0, 0], [0, -100]], [{ a: 0, b: 1 }]);
  const m = moves(stepsFor(g, [0, 1, 0]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'uturn');
  assert.equal(m[0].node, 1);
});

test('U-turn at a junction onto an edge heading back stays uturn', () => {
  const g = buildGraph([[0, 0], [0, 100], [0, -100], [10, 100]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 },
  ]);
  const m = moves(stepsFor(g, [1, 0, 3]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'uturn');
  assert.ok(m[0].angleDeg > 160);
});

test('sharp turn (130°) at a real junction with alternatives stays sharp-right', () => {
  const b = [100 * Math.sin(130 * Math.PI / 180), -100 * Math.cos(130 * Math.PI / 180)];
  const g = buildGraph([[0, 0], [0, 100], [0, -100], b], [{ a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }]);
  const m = moves(stepsFor(g, [1, 0, 3]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'sharp');
  assert.equal(m[0].direction, 'right');
  assert.ok(Math.abs(m[0].angleDeg - 130) < 1);
});

// Roundabout fixture: 4 ring nodes on a radius-25 circle (W, N, E, S) with curved edges, entry
// from the west and three exits (north, east, south). Ring is one-way clockwise.
function roundaboutGraph({ counterClockwise = false, oneWayRing = true } = {}) {
  // nodes: 0=W, 1=N, 2=E, 3=S, 4=approach A0, 5=exit E1(N), 6=exit E2(E), 7=exit E3(S)
  const nodes = [[-25, 0], [0, -25], [25, 0], [0, 25], [-70, 0], [0, -70], [70, 0], [0, 70]];
  // quadrant arcs between W->N, N->E, E->S, S->W (clockwise as seen on a north-up map)
  const arc = (fromDeg, toDeg) => {
    const mids = [];
    for (let k = 1; k <= 4; k++) mids.push(circleMid(fromDeg + (toDeg - fromDeg) * k / 5, 25));
    return mids;
  };
  // Angles in world x/z: W=180°, N=270°, E=0°(360), S=90°. Clockwise motion: W(180)->N(270)? In
  // x/z with z south, clockwise on a north-up map increases bearing; W(180)->N(270) is clockwise.
  const W = 180, N = 270, E = 360, S = 90;
  const edges = [];
  const ring = [[W, N, 0, 1], [N, E, 1, 2], [E, S + 360, 2, 3], [S, W, 3, 0]];
  for (const [d0, d1, a, b] of ring) {
    const mids = arc(d0, d1);
    if (counterClockwise) edges.push(oneWayRing ? { a: b, b: a, mids: mids.slice().reverse(), oneWay: true } : { a, b, mids });
    else edges.push(oneWayRing ? { a, b, mids, oneWay: true } : { a, b, mids });
  }
  edges.push({ a: 4, b: 0 });            // approach -> W
  edges.push({ a: 1, b: 5 });            // N -> exit 1
  edges.push({ a: 2, b: 6 });            // E -> exit 2
  edges.push({ a: 3, b: 7 });            // S -> exit 3
  return buildGraph(nodes, edges);
}

test('roundabout: first exit → roundabout + exitNumber 1', () => {
  const g = roundaboutGraph();
  const m = moves(stepsFor(g, [4, 0, 1, 5]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'roundabout');
  assert.equal(m[0].exitNumber, 1);
  assert.equal(m[0].node, 0);
  assert.equal(m[0].index, 1);
});

test('roundabout: second exit → exitNumber 2', () => {
  const g = roundaboutGraph();
  const m = moves(stepsFor(g, [4, 0, 1, 2, 6]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'roundabout');
  assert.equal(m[0].exitNumber, 2);
});

test('roundabout: third exit → exitNumber 3', () => {
  const g = roundaboutGraph();
  const m = moves(stepsFor(g, [4, 0, 1, 2, 3, 7]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'roundabout');
  assert.equal(m[0].exitNumber, 3);
});

test('roundabout: counter-clockwise (left-hand) ring counts exits in the travel direction', () => {
  const g = roundaboutGraph({ counterClockwise: true });
  // W -> S -> E, then exit 2 at E (the exits passed are S's exit first, then E's)
  const m = moves(stepsFor(g, [4, 0, 3, 2, 6]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'roundabout');
  assert.equal(m[0].exitNumber, 2);
});

test('roundabout entry is NOT also reported as exit/turn/uturn', () => {
  const g = roundaboutGraph();
  const m = moves(stepsFor(g, [4, 0, 1, 2, 6]));
  assert.equal(m.filter(x => ['exit', 'turn', 'sharp', 'uturn'].includes(x.type)).length, 0, JSON.stringify(m));
});

test('tiny triangular slip loop (2 junctions + 1 degree-2 node) is NOT a roundabout', () => {
  // A-B-C-A triangle on a ~10 m circle (C degree 2), with approach P at A and exit Q at B.
  const g = buildGraph([[5, 0], [25, 0], [15, 10], [5, 20], [40, 0]], [
    { a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 0 }, { a: 3, b: 0 }, { a: 1, b: 4 },
  ]);
  const m = moves(stepsFor(g, [3, 0, 1, 4]));
  assert.ok(!m.some(x => x.type === 'roundabout'), JSON.stringify(m));
});

test('final exit-like step into destination/dead end within 150 m → turn-right (not exit)', () => {
  // J is the fork; branch J->E->D ends at D only ~125 m after J (company yard / dead end).
  const g = buildGraph([[0, 0], [0, 100], [0, -100], [30, -95], [30, -120]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }, { a: 3, b: 4 },
  ]);
  const m = moves(stepsFor(g, [1, 0, 3, 4]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'turn', JSON.stringify(m));
  assert.equal(m[0].direction, 'right');
  assert.ok(Math.abs(m[0].angleDeg - 17.5) < 1);
});

test('real exit far from the destination (>150 m before route end) stays exit', () => {
  // Branch continues 100 m beyond E: remaining after J ≈ 200 m.
  const g = buildGraph([[0, 0], [0, 100], [0, -100], [30, -95], [60, -190]], [
    { a: 0, b: 1 }, { a: 0, b: 2 }, { a: 0, b: 3 }, { a: 3, b: 4 },
  ]);
  const m = moves(stepsFor(g, [1, 0, 3, 4]));
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.equal(m[0].type, 'exit', JSON.stringify(m));
  assert.equal(m[0].direction, 'right');
});

test('arrive step keeps its leg length and the last index', () => {
  const g = buildGraph([[0, 0], [0, -100], [100, -100]], [{ a: 0, b: 1 }, { a: 1, b: 2 }]);
  const s = stepsFor(g, [0, 1, 2]);
  assert.equal(s[s.length - 1].type, 'arrive');
  assert.equal(s[s.length - 1].index, 2);
  // No real junction on this bend, so the only leg is depart → arrive.
  assert.equal(round(s[s.length - 1].distanceMeters), 200);
});

test('REGRESSION Firenze 664.394,39520.227 → Tesoro Gustoso: first exit is early, not at the far end', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const map = new RoadDeckMap({ dataDir: path.resolve(here, '..', '..', 'data', 'maps') });
  const r = map.route(664.394, 39520.227, 899, 41060, { profile: 'fastest' });
  assert.ok(r, 'route must exist');
  const m = moves(r.steps);
  assert.ok(m.length >= 1, 'route must have maneuvers');
  assert.equal(m[0].type, 'exit', JSON.stringify(r.steps));
  assert.equal(m[0].direction, 'right', JSON.stringify(r.steps));
  assert.equal(m[0].node, 163654, 'first exit is the real junction 163654');
  assert.ok(m[0].cumDistanceMeters < 500, 'first exit must be close, got ' + Math.round(m[0].cumDistanceMeters) + ' m');
  const firstLegGame = map.cityScale.distance(r.points.slice(0, m[0].index + 1));
  assert.ok(firstLegGame < 5000, 'first exit must be close, got ' + Math.round(firstLegGame) + ' m');
  // … and not the old far-away exit at the end of the route.
  assert.ok(m[0].index < r.points.length - 20);
});

test('REGRESSION Firenze 685.3,39517 → Tesoro Gustoso: roundabout-2 at node 163315, final turn right', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const map = new RoadDeckMap({ dataDir: path.resolve(here, '..', '..', 'data', 'maps') });
  const r = map.route(685.3, 39517.0, 899, 41060, { profile: 'fastest' });
  assert.ok(r, 'route must exist');
  const m = moves(r.steps);
  const rb = m.find(s => s.type === 'roundabout' && s.node === 163315);
  assert.ok(rb, 'roundabout step must exist: ' + JSON.stringify(r.steps.map(s => [s.index, s.type, s.node, s.exitNumber])));
  // The real entry is node 163315; the route leaves the ring at 163341 → the 2nd exit.
  assert.equal(rb.exitNumber, 2, 'second exit');
  assert.ok(!m.some(s => s.type === 'exit' && s.node === 163324), 'node 163324 must not stay exit-left');
  const gameAtEntry = map.cityScale.distance(r.points.slice(0, rb.index + 1));
  const oldExitIdx = r.points.findIndex((p, i) => i > rb.index && p.node === 163324);
  const gameAtOldExit = oldExitIdx > 0 ? map.cityScale.distance(r.points.slice(0, oldExitIdx + 1)) : Infinity;
  assert.ok(gameAtEntry < gameAtOldExit, `entry ${Math.round(gameAtEntry)} m vs old exit ${Math.round(gameAtOldExit)} m`);
  assert.equal(m[0].type, 'exit');
  assert.equal(m[0].direction, 'right');
  assert.equal(m[0].node, 163654);
  // The last step before arrive is the ordinary entrance turn into Tesoro Gustoso (39° right),
  // not a road exit; roundabout-2 before it must stay a roundabout.
  const last = m[m.length - 1];
  assert.equal(last.type, 'turn', JSON.stringify(m));
  assert.equal(last.direction, 'right');
  assert.equal(last.node, 163963);
  assert.ok(Math.abs(last.angleDeg - 39) < 1);
  assert.ok(rb.index < last.index, 'roundabout before the final turn');
});

test('REGRESSION Cantiere Navale: city/industrial branches are turns, not exits', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const map = new RoadDeckMap({ dataDir: path.resolve(here, '..', '..', 'data', 'maps') });
  // This route starts just inside the Firenze prefab roundabout (TDRB run at idx 0), so there is
  // no roundabout step at the start; after leaving the ring the city forks are ordinary turns.
  const r = map.route(1360.656, 39039.769, 10348, 39929, { profile: 'fastest' });
  assert.ok(r, 'route must exist');
  const m = moves(r.steps);
  // First five maneuvers in the Firenze city / industrial area are ordinary turns, not exits.
  assert.deepEqual(m.slice(0, 5).map(s => s.type), ['turn', 'turn', 'turn', 'turn', 'turn'], JSON.stringify(m.slice(0, 7)));
  assert.deepEqual(m.slice(0, 5).map(s => s.direction), ['right', 'right', 'left', 'left', 'right']);
});

test('REGRESSION prefab roundabout (TDRB): entry node 163533 → roundabout-2; false ring at 163549 is not roundabout', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const map = new RoadDeckMap({ dataDir: path.resolve(here, '..', '..', 'data', 'maps') });
  const r = map.route(1354.851, 39177.166, 10348, 39929, { profile: 'fastest' });
  assert.ok(r, 'route must exist');
  const m = moves(r.steps);
  // The geometric triangle at node 163549 is not a roundabout (the user: it is an ordinary right turn).
  assert.ok(!m.some(s => s.type === 'roundabout' && s.node === 163549), JSON.stringify(m.slice(0, 5)));
  const turn = m.find(s => s.node === 163549);
  assert.ok(turn, 'the real junction 163549 still has a maneuver');
  assert.equal(turn.type, 'turn');
  assert.equal(turn.direction, 'right');
  // Real prefab roundabout: entry node 163533, exit node 163556, expected 2nd exit.
  const rb = m.find(s => s.type === 'roundabout' && s.node === 163533);
  assert.ok(rb, 'prefab roundabout step at node 163533: ' + JSON.stringify(m.slice(0, 6)));
  assert.equal(rb.exitNumber, 2, 'second exit');
  const exitIdx = r.points.findIndex((p, i) => i > rb.index && p.node === 163556);
  assert.ok(exitIdx > rb.index, 'exit node 163556 must follow the entry');
  // No extra turn/exit steps for the nodes inside the ring run.
  assert.ok(!m.some(s => s.index > rb.index && s.index <= exitIdx), 'no maneuvers inside the ring run');
});

test('REGRESSION prefab roundabout: route starting inside the ring has no duplicate roundabout at idx0', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const map = new RoadDeckMap({ dataDir: path.resolve(here, '..', '..', 'data', 'maps') });
  const r = map.route(1360.656, 39039.769, 10348, 39929, { profile: 'fastest' });
  assert.ok(r, 'route must exist');
  const m = moves(r.steps);
  // The marked run starts at idx0 (node 163518) and ends at node 163556; no step at/inside it.
  assert.ok(!m.some(s => s.type === 'roundabout' && s.node === 163518), 'no duplicate roundabout at start');
  const exitIdx = r.points.findIndex(p => p.node === 163556);
  assert.ok(!m.some(s => s.index <= exitIdx), 'no maneuvers inside the starting ring run');
  assert.equal(m[0].type, 'turn');
  assert.equal(m[0].direction, 'right');
  assert.equal(m[0].node, 163545);
});

test('REGRESSION roundabout Ancona: attached exit arm makes node 165659 the third exit', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const map = new RoadDeckMap({ dataDir: path.resolve(here, '..', '..', 'data', 'maps') });
  const r = map.route(3315.853, 41134.583, 10348, 39929, { profile: 'fastest' });
  assert.ok(r, 'route must exist');
  const m = moves(r.steps);
  const rb = m.find(s => s.type === 'roundabout' && s.node === 165659);
  assert.ok(rb, 'roundabout at node 165659: ' + JSON.stringify(m.filter(s => s.type === 'roundabout')));
  // The ring has exits at 165658 and 165661 (an attached T-prefab arm whose own
  // nodes are not in the graph); the route leaves at 165660, hence exit 3.
  assert.equal(rb.exitNumber, 3, 'third exit');
});

console.log(`\n${passed} tests passed`);
