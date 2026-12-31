#!/usr/bin/env node
// RoadDeck local map sidecar — HTTP JSON API on loopback (Node ESM, no deps).
//
// Start:
//   node roaddeck-map-service.mjs [--port 0] [--data <truckdash map dir>] [--port-file <file>]
//   (port also from env ROADDECK_MAP_PORT or PORT; default 0 = ephemeral)
// On listen it prints ONE JSON line to stdout:
//   {"event":"listening","host":"127.0.0.1","port":51234,"url":"http://127.0.0.1:51234",...}
// Logs go to stderr only.
//
// Endpoints (CORS *, JSON):
//   GET  /health
//   GET  /search?q=<text>&limit=<1..100>     -> Place[]
//   GET  /place?id=<place id>                -> Place
//   GET  /job-destination?cityId=<id>&company=<name>&cityName=<name>&companyId=<id>
//                                             -> Place (company in the destination city, else the city)
//                                             -> 400 if no lookup field given, 404 if nothing matches
//   POST /route {fromX,fromZ,toX,toZ,profile?,avgSpeedKmh?,ferrySpeedKmh?,ferryWaitSeconds?,fromName?,toName?}
//                                             -> RouteResult
//
// Place = { id, name, city, kind, subtitle, x, z, lng, lat, icon, company, ...extras }
// RouteResult = {
//   geometry: [[lng,lat],...],                 // polyline for MapLibre
//   distanceMeters,                            // DISPLAY distance, metres at GAME scale
//                                              //   (same number as in-game GPS km * 1000)
//   durationSeconds,                           // realistic driving estimate (heuristic)
//   bounds: [[minLng,minLat],[maxLng,maxLat]], center: [lng,lat],
//   steps: [{ instruction (ru), maneuver, distanceMeters, at: [lng,lat], ... }],
//   roadSummary: "Берлин → Париж", fromCity, toCity,
//   raw: { worldDistanceMeters, geometryMeters, gameDistanceMeters, gameKm,
//          gameLandMeters, ferryMeters, ferryGameMeters, graphTimeSeconds,
//          graphTimeHours, graphModelSpeedKmh, avgSpeedKmh, ferrySpeedKmh,
//          ferryWaitSeconds, ferryLegs, etaSeconds },
//   snappedStart, snappedEnd, snappedToStartComponent, pointCount, edgeCount
// }
import http from 'node:http';
import fs from 'node:fs';
import { RoadDeckMap, DEFAULT_MAP_DIR } from './roaddeck-map.mjs';

const SERVICE = 'roaddeck-map';
const VERSION = '1.0.0';
const LOOPBACK = '127.0.0.1';

function fail(code, message) { const e = new Error(message); e.statusCode = code; return e; }

function parseCli(argv) {
  const opt = { port: null, data: null, portFile: null, parentPid: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' || a === '-p') opt.port = argv[++i];
    else if (a.startsWith('--port=')) opt.port = a.slice(7);
    else if (a === '--data') opt.data = argv[++i];
    else if (a.startsWith('--data=')) opt.data = a.slice(7);
    else if (a === '--port-file') opt.portFile = argv[++i];
    else if (a === '--parent-pid') opt.parentPid = Number(argv[++i]);
    else if (a === '--help' || a === '-h') { opt.help = true; }
    else if (opt.port == null && /^\d+$/.test(a)) opt.port = a;
    else { console.error(`[${SERVICE}] ignoring unknown argument: ${a}`); }
  }
  return opt;
}
const cli = parseCli(process.argv.slice(2));
if (cli.help) {
  console.log('Usage: node roaddeck-map-service.mjs [--port <0..65535>] [--data <dir>] [--port-file <file>]');
  process.exit(0);
}
const rawPort = cli.port ?? process.env.ROADDECK_MAP_PORT ?? process.env.PORT ?? '0';
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error(`[${SERVICE}] invalid port: ${rawPort}`); process.exit(2); }
const dataDir = cli.data || process.env.ROADDECK_MAP_DATA || DEFAULT_MAP_DIR;

// ---- load map ----
const t0 = performance.now();
let map;
try {
  map = new RoadDeckMap({ dataDir });
} catch (e) {
  console.error(`[${SERVICE}] failed to load map from ${dataDir}: ${e.stack || e}`);
  process.exit(1);
}
const loadMs = Math.round(performance.now() - t0);
const g = map.graph;
console.error(`[${SERVICE}] loaded ${g.source} from ${map.routesDir}: ${g.n} nodes, ${g.ne} edges, ${g.componentSize.length} components, ${loadMs} ms`);

const startedAt = Date.now();

// ---- helpers ----
function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}
function readJsonBody(req, maxBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) { reject(fail(413, 'request body too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) { resolve({}); return; }
      try {
        const v = JSON.parse(text);
        if (v === null || typeof v !== 'object' || Array.isArray(v)) reject(fail(400, 'JSON body must be an object')); else resolve(v);
      } catch { reject(fail(400, 'invalid JSON body')); }
    });
    req.on('error', reject);
  });
}
function finiteNumber(v, name) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw fail(400, `${name} must be a finite number`);
  return n;
}
function optionalPositive(v, name, def, max) {
  if (v == null) return def;
  const n = finiteNumber(v, name);
  if (!(n > 0) || n > max) throw fail(400, `${name} must be in (0, ${max}]`);
  return n;
}
function placeOr404(id) {
  const p = map.getPlace(id);
  if (!p) throw fail(404, `place not found: ${id}`);
  return p;
}
const MANEUVER = { depart: 'depart', arrive: 'arrive', uturn: 'uturn' };
const ORDINAL_RU = ['', 'первый', 'второй', 'третий', 'четвёртый', 'пятый', 'шестой', 'седьмой', 'восьмой', 'девятый', 'десятый'];
function roundaboutInstruction(n) {
  return n >= 1 && n <= 10 ? `Круговое движение — ${ORDINAL_RU[n]} съезд` : `Круговое движение — съезд ${n}`;
}
function maneuverOf(step) {
  if (step.type === 'turn') return step.direction === 'left' ? 'left' : 'right';
  if (step.type === 'slight') return step.direction === 'left' ? 'slight-left' : 'slight-right';
  if (step.type === 'sharp') return step.direction === 'left' ? 'sharp-left' : 'sharp-right';
  if (step.type === 'exit') return step.direction === 'left' ? 'exit-left' : 'exit-right';
  if (step.type === 'roundabout') return `roundabout-${Math.max(1, Number(step.exitNumber) || 1)}`;
  return MANEUVER[step.type] || 'straight';
}
const INSTRUCTION = {
  depart: 'Начало маршрута. Двигайтесь вперёд',
  arrive: 'Вы прибыли в пункт назначения',
  'slight-left': 'Плавно возьмите левее', 'slight-right': 'Плавно возьмите правее',
  left: 'Поверните налево', right: 'Поверните направо',
  'sharp-left': 'Резко поверните налево', 'sharp-right': 'Резко поверните направо',
  'exit-left': 'Держитесь левее, съезд', 'exit-right': 'Держитесь правее, съезд',
  'keep-left': 'Держитесь левее, съезд', 'keep-right': 'Держитесь правее, съезд',
  uturn: 'Развернитесь',
};
function instructionOf(step, maneuver) {
  if (INSTRUCTION[maneuver]) return INSTRUCTION[maneuver];
  const rb = /^roundabout-(\d+)$/.exec(maneuver);
  if (rb) return roundaboutInstruction(Number(rb[1]));
  return 'Двигайтесь вперёд';
}
function countFerryLegs(points) {
  let n = 0;
  for (let i = 1; i < points.length; i++) if (points[i].ferry && !points[i - 1].ferry) n++;
  return n;
}

function buildRoute(body) {
  const fromX = finiteNumber(body.fromX, 'fromX'), fromZ = finiteNumber(body.fromZ, 'fromZ');
  const toX = finiteNumber(body.toX, 'toX'), toZ = finiteNumber(body.toZ, 'toZ');
  const profile = body.profile === 'shortest' ? 'shortest' : 'fastest';
  const avgSpeedKmh = optionalPositive(body.avgSpeedKmh, 'avgSpeedKmh', 70, 200);
  const ferrySpeedKmh = optionalPositive(body.ferrySpeedKmh, 'ferrySpeedKmh', 35, 120);
  const ferryWaitSeconds = body.ferryWaitSeconds == null ? 1200 : finiteNumber(body.ferryWaitSeconds, 'ferryWaitSeconds');
  if (ferryWaitSeconds < 0 || ferryWaitSeconds > 86400) throw fail(400, 'ferryWaitSeconds must be in [0, 86400]');
  const fromName = typeof body.fromName === 'string' && body.fromName.trim() ? body.fromName.trim().slice(0, 120) : null;
  const toName = typeof body.toName === 'string' && body.toName.trim() ? body.toName.trim().slice(0, 120) : null;

  const r = map.route(fromX, fromZ, toX, toZ, { profile, avgSpeedKmh });
  if (!r) throw fail(404, 'no route found between these points (different/disconnected graph components)');

  const ferryLegs = countFerryLegs(r.points);
  const durationSeconds = Math.round(
    r.gameLandMeters / (avgSpeedKmh / 3.6) + r.ferryGameMeters / (ferrySpeedKmh / 3.6) + ferryLegs * ferryWaitSeconds);

  // bounds / center from geometry
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const [lng, lat] of r.polyline) {
    if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
  }
  const bounds = [[minLng, minLat], [maxLng, maxLat]];
  const center = [(minLng + maxLng) / 2, (minLat + maxLat) / 2];

  // steps in contract format; distanceMeters is game-scale metres from the previous maneuver point
  // (buildSteps detects real graph junctions/forks/roundabouts; single-road bends are not steps;
  //  `index` is the geometry vertex of the junction where the maneuver starts)
  const steps = [];
  for (let k = 0; k < r.steps.length; k++) {
    const s = r.steps[k];
    const prevIdx = k === 0 ? 0 : r.steps[k - 1].index;
    const segment = r.points.slice(prevIdx, s.index + 1);
    const dist = k === 0 ? 0 : map.cityScale.distance(segment);
    const maneuver = maneuverOf(s);
    steps.push({
      instruction: instructionOf(s, maneuver),
      maneuver,
      distanceMeters: Math.round(dist),
      at: [s.lng, s.lat],
      ...(maneuver.startsWith('roundabout-')
        ? { exitNumber: Math.max(1, Number(s.exitNumber) || Number(maneuver.slice('roundabout-'.length)) || 1) }
        : {}),
      // extras for debugging / custom UI
      type: s.type, direction: s.direction, angleDeg: s.angleDeg,
      index: s.index, node: s.node,
    });
  }

  const fc = map.nearestCity(fromX, fromZ, { maxDistanceMeters: 40000 });
  const tc = map.nearestCity(toX, toZ, { maxDistanceMeters: 40000 });
  const roadSummary = `${fromName || fc?.name || 'Точка A'} → ${toName || tc?.name || 'Точка B'}`;

  return {
    geometry: r.polyline,
    distanceMeters: r.gameDistanceMeters,   // display distance at game scale
    durationSeconds,
    distanceKm: r.gameKm,
    bounds, center,
    steps,
    roadSummary,
    fromCity: fc?.name || null,
    toCity: tc?.name || null,
    raw: {
      worldDistanceMeters: r.distanceMeters,
      geometryMeters: r.geometryMeters,
      gameDistanceMeters: r.gameDistanceMeters,
      gameKm: r.gameKm,
      gameLandMeters: r.gameLandMeters,
      ferryMeters: r.ferryMeters,
      ferryGameMeters: r.ferryGameMeters,
      graphTimeSeconds: r.timeSeconds,
      graphTimeHours: r.timeHours,
      graphModelSpeedKmh: r.timeSeconds > 0 ? +((r.distanceMeters / r.timeSeconds) * 3.6).toFixed(2) : null,
      avgSpeedKmh, ferrySpeedKmh, ferryWaitSeconds, ferryLegs,
      etaSeconds: r.etaSeconds,
      profile,
    },
    snappedStart: r.snappedStart,
    snappedEnd: r.snappedEnd,
    snappedToStartComponent: r.snappedToStartComponent,
    pointCount: r.points.length,
    edgeCount: r.edges.length,
  };
}

function health() {
  const addr = server.address();
  return {
    ok: true, service: SERVICE, version: VERSION,
    host: LOOPBACK, port: addr && typeof addr === 'object' ? addr.port : serverPort,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    dataDir: map.dataDir, routesDir: map.routesDir, variant: map.variant, graphSource: g.source,
    graph: {
      nodes: g.n, edges: g.ne, midPoints: g.nMid, directedArcs: g.nDir,
      components: g.componentSize.length, giantComponentNodes: g.componentSize[g.giantComponent],
      ferryEdges: g.edgeStats.ferryEdges, oneWayEdges: g.edgeStats.oneWay,
      hasTimes: !!g.edgeT, hasPrefabs: !!g.prefabs, hasLanes: !!g.lanes, hasDlcGuards: !!g.edgeG,
    },
    cities: map.cities.length, companies: (map.pois?.companies || []).length,
    facilities: (map.pois?.facilities || []).length, cityAreas: map.areas.length,
    loadMs,
  };
}

// ---- HTTP server ----
let serverPort = null;
const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600',
      });
      res.end(); return;
    }
    const url = new URL(req.url, `http://${LOOPBACK}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'GET' && pathname === '/health') { send(res, 200, health()); return; }

    if (req.method === 'GET' && pathname === '/search') {
      const q = url.searchParams.get('q') || '';
      let limit = Number(url.searchParams.get('limit') || 20);
      if (!Number.isFinite(limit)) limit = 20;
      limit = Math.max(1, Math.min(100, Math.floor(limit)));
      send(res, 200, map.search(q, { limit }));
      return;
    }

    if (req.method === 'GET' && pathname === '/place') {
      const id = url.searchParams.get('id');
      if (!id) throw fail(400, 'query parameter id is required');
      send(res, 200, placeOr404(id));
      return;
    }

    if (req.method === 'GET' && pathname === '/job-destination') {
      // cityId/company/cityName mirror the telemetry field names; the dest* aliases are
      // accepted for clients that pass the raw bridge keys through.
      const param = (...names) => {
        for (const n of names) {
          const v = url.searchParams.get(n);
          if (v != null && v.trim() !== '') return v.trim();
        }
        return '';
      };
      const cityId = param('cityId', 'destCityId');
      const cityName = param('cityName', 'destCity');
      const company = param('company', 'destCompany');
      const companyId = param('companyId', 'destCompanyId');
      if (!cityId && !cityName && !company && !companyId) {
        throw fail(400, 'at least one of cityId, cityName, company, companyId is required');
      }
      const place = map.resolveJobDestination({ cityId, cityName, company, companyId });
      if (!place) {
        throw fail(404, `job destination not found on the map (cityId=${JSON.stringify(cityId)}, cityName=${JSON.stringify(cityName)}, company=${JSON.stringify(company)}, companyId=${JSON.stringify(companyId)})`);
      }
      send(res, 200, place);
      return;
    }

    if (req.method === 'POST' && pathname === '/route') {
      const body = await readJsonBody(req);
      send(res, 200, buildRoute(body));
      return;
    }

    // 405 for known paths with wrong method
    if (['/health', '/search', '/place', '/job-destination', '/route'].includes(pathname)) { throw fail(405, `method ${req.method} not allowed for ${pathname}`); }
    throw fail(404, `not found: ${req.method} ${pathname}`);
  } catch (e) {
    const status = e && e.statusCode ? e.statusCode : 500;
    if (status >= 500) console.error(`[${SERVICE}] error:`, e && e.stack || e);
    if (!res.headersSent) send(res, status, { error: e && e.message ? e.message : String(e) });
    else res.end();
  }
});
server.on('error', (e) => { console.error(`[${SERVICE}] server error: ${e.message}`); process.exitCode = 1; });
server.on('clientError', (err, socket) => { try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch { /* ignore */ } });
server.listen(port, LOOPBACK, () => {
  serverPort = server.address().port;
  const info = {
    event: 'listening', service: SERVICE, version: VERSION, host: LOOPBACK, port: serverPort,
    url: `http://${LOOPBACK}:${serverPort}`, pid: process.pid, nodes: g.n, edges: g.ne, loadMs,
  };
  if (cli.portFile) { try { fs.writeFileSync(cli.portFile, `${serverPort}\n`, 'utf8'); } catch (e) { console.error(`[${SERVICE}] cannot write port file: ${e.message}`); } }
  process.stdout.write(JSON.stringify(info) + '\n');
  console.error(`[${SERVICE}] listening on ${info.url} (data: ${map.routesDir})`);
});
// Exit if the RouteDeck process that launched us disappears (crash, Task Manager, forced update).
if (Number.isInteger(cli.parentPid) && cli.parentPid > 0) {
  setInterval(() => {
    try { process.kill(cli.parentPid, 0); }
    catch { console.error(`[${SERVICE}] parent process ${cli.parentPid} is gone; exiting`); shutdown(); }
  }, 1500).unref();
}
function shutdown() { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
