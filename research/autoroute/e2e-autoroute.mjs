// End-to-end check of automatic job routing (RouteDeck server-only instances on test ports).
//
//   cd roaddeck
//   .\vendor\node\node.exe research\autoroute\e2e-autoroute.mjs
//
// Part 1 (--demo, port 17343): a) the demo job Гданьск → Берлин is routed automatically,
//   b) POST /api/route wins and is not overwritten, c) /api/route/cancel suppresses the
//   auto route for the same job.
// Part 2 (no --demo, port 17344): UDP ROUTEDECK_TELEMETRY with a real Frankfurt → Duisburg /
//   ITCC job, a 20 km teleport (paused), a job change, a cancel followed by another job, a
//   manual route and a manual-route teleport. The packets go to --telemetry-port 48166 because
//   the running installed RouteDeck owns UDP 48156/48152 on this machine; the code path is the
//   same (TelemetryService.Bind/ReceiveLoopAsync/ApplyPacket). Finally a teleport and a job
//   change arrive in the same packet: one auto route from the new position, no redundant reroute.
//
// The script only touches its own state folders tests\autoroute-state\{demo,live} and
// processes it started itself. It never uses the installed app's port 17321.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const exe = path.join(root, 'src', 'RouteDeck', 'bin', 'Release', 'net8.0-windows10.0.19041.0', 'RouteDeck.exe');
const mapsDir = path.join(root, 'data', 'maps');
const stateRoot = path.join(root, 'tests', 'autoroute-state');
const TEST_TELEMETRY_PORT = 48166; // default 48156 is occupied by the installed app during dev

if (!fs.existsSync(exe)) {
  console.error('RouteDeck.exe not found: ' + exe + '\nBuild it first: tools\\dotnet\\dotnet.exe build src\\RouteDeck\\RouteDeck.csproj -c Release');
  process.exit(2);
}

const failures = [];
let passed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}
function section(title) { console.log('\n=== ' + title + ' ==='); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => Array.isArray(a) && Math.abs(a[0] - b.x) <= tol && Math.abs(a[1] - b.z) <= tol;

function logText(dataDir) {
  try { return fs.readFileSync(path.join(dataDir, 'logs', 'route-deck.log'), 'utf8'); } catch { return ''; }
}
function countBuilds(dataDir) { return (logText(dataDir).match(/Маршрут построен \(/g) || []).length; }
function countTeleports(dataDir) { return (logText(dataDir).match(/Телепорт: позиция изменилась/g) || []).length; }
function buildLines(dataDir) { return logText(dataDir).split(/\r?\n/).filter((l) => l.includes('Маршрут построен (') || l.includes('Телепорт:') || l.includes('[ERR]')); }
function navSummary(s) {
  const nav = s?.navigation || {};
  return {
    active: nav.active, status: nav.status, source: nav.source, trigger: nav.trigger, jobKey: nav.jobKey,
    destination: nav.destination && { id: nav.destination.id, name: nav.destination.name, city: nav.destination.city, kind: nav.destination.kind, resolvedBy: nav.destination.resolvedBy },
    origin: nav.origin, error: nav.error, distance: nav.route?.distanceMeters, points: nav.route?.geometry?.length,
    job: s?.telemetry?.job && { active: s.telemetry.job.active, cargo: s.telemetry.job.cargo, destCity: s.telemetry.job.destCity, destCityId: s.telemetry.job.destCityId, destCompany: s.telemetry.job.destCompany, destCompanyId: s.telemetry.job.destCompanyId },
  };
}

async function startServer({ demo, port, name, telemetryPort }) {
  const dataDir = path.join(stateRoot, name);
  // Safe cleanup: only our own folder under tests\autoroute-state.
  assert.ok(path.resolve(dataDir).startsWith(path.resolve(stateRoot) + path.sep), 'unexpected state dir: ' + dataDir);
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const args = ['--server-only', '--port', String(port), '--data-dir', dataDir, '--maps-dir', mapsDir];
  if (demo) args.push('--demo');
  if (telemetryPort) args.push('--telemetry-port', String(telemetryPort));
  const output = [];
  // The framework-dependent build resolves the runtime from the repository-pinned SDK.
  const env = { ...process.env, DOTNET_ROOT: path.join(root, 'tools', 'dotnet') };
  const child = spawn(exe, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => output.push(d.toString()));
  child.stderr.on('data', (d) => output.push(d.toString()));
  const server = { child, dataDir, name, output, exit: null };
  child.on('exit', (code, signal) => { server.exit = { code, signal }; });
  const portFile = path.join(dataDir, 'server.port');
  const startedAt = Date.now();
  while (Date.now() - startedAt < 60000) {
    if (server.exit) throw new Error(`RouteDeck exited early (${JSON.stringify(server.exit)}): ${output.join('')}\n${logText(dataDir)}`);
    if (fs.existsSync(portFile)) {
      try {
        const info = JSON.parse(fs.readFileSync(portFile, 'utf8'));
        if (info.pid === child.pid && info.token && info.port) {
          const base = `http://127.0.0.1:${info.port}`;
          try {
            const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(2000) });
            if (r.ok) {
              server.base = base;
              server.port = info.port;
              server.token = info.token;
              return server;
            }
          } catch { /* not ready yet */ }
        }
      } catch { /* partially written file */ }
    }
    await sleep(150);
  }
  throw new Error('server did not start in 60 s: ' + output.join(''));
}

async function stopServer(server) {
  if (!server || server.exit) return;
  spawnSync('taskkill', ['/PID', String(server.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  for (let i = 0; i < 60 && !server.exit; i++) await sleep(100);
  await sleep(400);
}

function apiFor(server) {
  return async function api(pathname, { method = 'GET', body } = {}) {
    const sep = pathname.includes('?') ? '&' : '?';
    const res = await fetch(`${server.base}${pathname}${sep}k=${encodeURIComponent(server.token)}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(40000),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text; }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${method} ${pathname}: ${text}`);
    return json;
  };
}

async function waitForState(api, dataDir, predicate, { timeout = 15000, label = 'state' } = {}) {
  const startedAt = Date.now();
  let last = null;
  let lastError = null;
  while (Date.now() - startedAt < timeout) {
    try {
      last = await api('/api/state');
      lastError = null;
      if (predicate(last)) return last;
    } catch (e) { lastError = e; }
    await sleep(100);
  }
  throw new Error(`timeout ${timeout} ms waiting for ${label}; last state=${JSON.stringify(navSummary(last))}; lastError=${lastError}; log=${buildLines(dataDir).slice(-8).join(' | ')}`);
}

function createTelemetry(port) {
  const socket = dgram.createSocket('udp4');
  let current = null;
  let timer = null;
  const send = () => {
    if (!current) return;
    const payload = Buffer.from('ROUTEDECK_TELEMETRY ' + JSON.stringify(current) + '\n', 'utf8');
    socket.send(payload, port, '127.0.0.1');
  };
  return {
    set(packet) {
      current = packet;
      send();
      if (!timer) timer = setInterval(send, 500);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      current = null;
      try { socket.close(); } catch { /* ignore */ }
    },
  };
}

// ===========================================================================
// Part 1: demo mode
// ===========================================================================
section('DEMO (--demo, port 17343, state tests\\autoroute-state\\demo)');
let demo = null;
let live = null;
let telemetry = null;
try {
  demo = await startServer({ demo: true, port: 17343, name: 'demo' });
  console.log('  server: ' + demo.base);
  check('test port is not the installed app port 17321', demo.port !== 17321, `port=${demo.port}`);
  const api = apiFor(demo);

  // (a) auto route for the demo job
  let st = await waitForState(api, demo.dataDir,
    (s) => s.navigation?.active === true && s.navigation?.status === 'ready' && s.navigation?.destination?.city === 'Berlin' && s.navigation?.source === 'job',
    { timeout: 25000, label: 'demo job auto route' });
  check('demo: active job Гданьск → Берлин is routed automatically, without POST /api/route',
    true, `destination=${st.navigation.destination.id} «${st.navigation.destination.name}» (${st.navigation.destination.city})`);
  check('demo: state has source=job, trigger=job, jobKey and origin',
    st.navigation.source === 'job' && st.navigation.trigger === 'job' && typeof st.navigation.jobKey === 'string' && st.navigation.jobKey.length > 0 && Array.isArray(st.navigation.origin),
    `jobKey=${st.navigation.jobKey}`);
  check('demo: telemetry job is active with source Гданьск / dest Берлин / company Tradeaux',
    st.telemetry.job.active === true && st.telemetry.job.sourceCity === 'Гданьск' && st.telemetry.job.destCity === 'Берлин' && st.telemetry.job.destCompany === 'Tradeaux');
  check('demo: Tradeaux is not in Berlin on this map, so destination is the city Berlin itself',
    st.navigation.destination.id === 'city:berlin' && st.navigation.destination.kind === 'city' && st.navigation.destination.resolvedBy === 'city');
  check('demo: route has geometry and distance',
    st.navigation.route.geometry.length > 1 && st.navigation.route.distanceMeters > 0,
    `${st.navigation.route.geometry.length} points, ${(st.navigation.route.distanceMeters / 1000).toFixed(1)} km`);
  const buildsAfterAuto = countBuilds(demo.dataDir);
  await sleep(2600);
  st = await api('/api/state');
  check('demo: no rebuild loop for the unchanged job (build count stable over 2.6 s)',
    countBuilds(demo.dataDir) === buildsAfterAuto && st.navigation.destination.id === 'city:berlin' && st.navigation.source === 'job' && st.navigation.trigger === 'job',
    `builds=${buildsAfterAuto}`);

  // (b) manual choice wins
  const search = await api('/api/search?q=' + encodeURIComponent('Дрезден') + '&limit=8');
  const dresden = search.results.find((p) => p.kind === 'city' && p.id === 'city:dresden') || search.results.find((p) => p.kind === 'city');
  assert.ok(dresden, 'search must return a city for Дрезден');
  const manual = await api('/api/route', { method: 'POST', body: { destination: dresden } });
  check('demo: manual POST /api/route builds a manual route',
    manual.ok === true && manual.navigation.active === true && manual.navigation.destination.id === dresden.id && manual.navigation.source === 'manual' && manual.navigation.trigger === 'manual',
    `dest=${manual.navigation.destination.id} «${manual.navigation.destination.name}»`);
  const buildsAfterManual = countBuilds(demo.dataDir);
  await sleep(2600);
  st = await api('/api/state');
  check('demo: manual route is NOT overwritten by the auto job route',
    st.navigation.active === true && st.navigation.destination.id === dresden.id && st.navigation.source === 'manual' && st.navigation.trigger === 'manual' && countBuilds(demo.dataDir) === buildsAfterManual,
    `dest=${st.navigation.destination.id}, builds=${buildsAfterManual}`);

  // (c) cancel suppresses the same job
  const cancel = await api('/api/route/cancel', { method: 'POST', body: {} });
  check('demo: /api/route/cancel clears navigation immediately',
    cancel.ok === true && cancel.state.navigation.active === false && cancel.state.navigation.destination == null && cancel.state.navigation.status === 'idle');
  const buildsAfterCancel = countBuilds(demo.dataDir);
  await sleep(2600);
  st = await api('/api/state');
  check('demo: after cancel the route does NOT come back for the same job',
    st.navigation.active === false && st.navigation.destination == null && st.navigation.source == null && countBuilds(demo.dataDir) === buildsAfterCancel,
    `builds=${buildsAfterCancel}`);
} finally {
  await stopServer(demo);
}

// ===========================================================================
// Part 2: live telemetry over UDP (no --demo)
// ===========================================================================
section(`LIVE (no --demo, UDP 127.0.0.1:${TEST_TELEMETRY_PORT} via --telemetry-port, port 17344, state tests\\autoroute-state\\live)`);
try {
  const map = new RoadDeckMap({ dataDir: mapsDir });
  const fr = map.city('frankfurt');
  assert.ok(fr, 'map must contain Frankfurt');
  const P1 = { x: fr.x, z: fr.z }; // Frankfurt am Main
  const P2 = { x: fr.x + 20000, z: fr.z + 3000 }; // ~20.2 km away: teleport target
  const P3 = { x: fr.x, z: fr.z }; // teleport back for the manual-route reroute

  live = await startServer({ demo: false, port: 17344, name: 'live', telemetryPort: TEST_TELEMETRY_PORT });
  console.log('  server: ' + live.base);
  check('live: test port is not the installed app port 17321', live.port !== 17321, `port=${live.port}`);
  const api = apiFor(live);
  const initial = await api('/api/state');
  check(`live: telemetry UDP ${TEST_TELEMETRY_PORT} is bound by this instance (--telemetry-port; no "UDP-порт ... недоступен" in the log)`,
    initial.server?.telemetryPort === TEST_TELEMETRY_PORT && !new RegExp(`UDP-порт ${TEST_TELEMETRY_PORT} недоступен`).test(logText(live.dataDir)),
    `server.telemetryPort=${initial.server?.telemetryPort}; default 48156 is held by the running installed RouteDeck`);
  telemetry = createTelemetry(TEST_TELEMETRY_PORT);

  const job1 = {
    cargo: 'Металлический центратор', sourceCity: 'Frankfurt am Main', sourceCityId: 'frankfurt', sourceCompany: 'ITCC',
    destCity: 'Duisburg', destCityId: 'duisburg', destCompany: 'ITCC', destCompanyId: 'itcc', income: 12345,
  };
  const packet = (pos, job, extra = {}) => ({
    x: pos.x, y: 0, z: pos.z, headingDeg: 0, speedKph: 0, paused: false, jobActive: true, ...job, ...extra,
  });

  // (d) auto route from live telemetry: Frankfurt → Duisburg / ITCC
  telemetry.set(packet(P1, job1));
  let s = await waitForState(api, live.dataDir,
    (x) => x.navigation?.active === true && x.navigation?.status === 'ready' && x.navigation?.destination?.id === 'company:355' && x.navigation?.source === 'job' && x.telemetry?.job?.active === true,
    { timeout: 20000, label: 'live auto route Duisburg/ITCC' });
  check('live: active job (Frankfurt → Duisburg, company ITCC) is routed automatically to the ITCC company',
    s.navigation.destination.id === 'company:355' && s.navigation.destination.name === 'Liebherr' && s.navigation.destination.city === 'Duisburg' && s.navigation.destination.code === 'itcc',
    `destination=${s.navigation.destination.id} «${s.navigation.destination.name}» (${s.navigation.destination.subtitle}), resolvedBy=${s.navigation.destination.resolvedBy}`);
  check('live: telemetry destCompanyId=itcc reached TelemetryService/JobState',
    s.telemetry.job.destCompanyId === 'itcc' && s.telemetry.job.destCompany === 'ITCC' && s.telemetry.job.destCityId === 'duisburg' && s.telemetry.job.destCity === 'Duisburg');
  check('live: route origin is the reported position P1 (Frankfurt)', near(s.navigation.origin, P1, 0.01), `origin=${JSON.stringify(s.navigation.origin)}`);
  const buildsAuto = countBuilds(live.dataDir);
  const firstRoute = { start: s.navigation.route.geometry[0], dist: s.navigation.route.distanceMeters };
  console.log(`  first route: ${(firstRoute.dist / 1000).toFixed(1)} km, start=${JSON.stringify(firstRoute.start)}`);
  await sleep(2600);
  s = await api('/api/state');
  check('live: unchanged job + position does not rebuild (build count stable over 2.6 s)',
    countBuilds(live.dataDir) === buildsAuto && s.navigation.trigger === 'job' && s.navigation.destination.id === 'company:355',
    `builds=${buildsAuto}`);

  // teleport 20 km while paused
  const jumpStarted = Date.now();
  telemetry.set(packet(P2, job1, { paused: true }));
  const sReroute = await waitForState(api, live.dataDir,
    (x) => x.navigation?.active === true && x.navigation?.trigger === 'reroute' && x.navigation?.source === 'job' && x.navigation?.destination?.id === 'company:355' && Array.isArray(x.navigation?.origin) && near(x.navigation.origin, P2, 1),
    { timeout: 9000, label: 'teleport reroute (job)' });
  const rerouteDelayMs = Date.now() - jumpStarted;
  check('live: teleport by ~20 km (paused game) rebuilds the route to the same destination',
    true, `reroute visible after ${(rerouteDelayMs / 1000).toFixed(2)} s (debounce 1.5 s + build)`);
  check('live: rerouted route starts from the NEW position (geometry/distance changed)',
    JSON.stringify(sReroute.navigation.route.geometry[0]) !== JSON.stringify(firstRoute.start) && sReroute.navigation.route.distanceMeters !== firstRoute.dist,
    `start=${JSON.stringify(sReroute.navigation.route.geometry[0])}, ${(sReroute.navigation.route.distanceMeters / 1000).toFixed(1)} km`);
  check('live: destination and jobKey are preserved by the reroute',
    sReroute.navigation.destination.id === 'company:355' && sReroute.navigation.jobKey === s.navigation.jobKey);
  const buildsAfterReroute = countBuilds(live.dataDir);
  await sleep(3200);
  s = await api('/api/state');
  check('live: exactly one rebuild for the jump and no loop (build count stable for 3.2 s afterwards)',
    countBuilds(live.dataDir) === buildsAfterReroute && buildsAfterReroute === buildsAuto + 1 && s.navigation.trigger === 'reroute' && near(s.navigation.origin, P2, 1),
    `builds=${buildsAfterReroute} (was ${buildsAuto})`);
  check('live: one teleport jump logged once', countTeleports(live.dataDir) === 1, `teleport log lines=${countTeleports(live.dataDir)}`);

  // new job key: Berlin / HOCHTIEF
  const job2 = {
    cargo: 'Кирпичи', sourceCity: 'Gdańsk', sourceCityId: 'gdansk', sourceCompany: 'ITCC',
    destCity: 'Berlin', destCityId: 'berlin', destCompany: 'HOCHTIEF', destCompanyId: 'sanbuilders', income: 22222,
  };
  const buildsBeforeJob2 = countBuilds(live.dataDir);
  telemetry.set(packet(P2, job2));
  s = await waitForState(api, live.dataDir,
    (x) => x.navigation?.active === true && x.navigation?.source === 'job' && x.navigation?.trigger === 'job' && x.navigation?.destination?.city === 'Berlin' && x.telemetry?.job?.cargo === 'Кирпичи',
    { timeout: 10000, label: 'job2 auto route' });
  check('live: changed job key builds a new auto route (Berlin / HOCHTIEF company)',
    s.navigation.destination.kind === 'company' && s.navigation.destination.name === 'HOCHTIEF' && s.navigation.destination.city === 'Berlin' && s.navigation.destination.code === 'sanbuilders',
    `destination=${s.navigation.destination.id} «${s.navigation.destination.name}»`);
  check('live: exactly one build for the new job', countBuilds(live.dataDir) === buildsBeforeJob2 + 1, `builds=${countBuilds(live.dataDir)}`);

  // cancel for job2: no automatic return
  const buildsBeforeCancel = countBuilds(live.dataDir);
  const cancel2 = await api('/api/route/cancel', { method: 'POST', body: {} });
  check('live: /api/route/cancel clears navigation', cancel2.state.navigation.active === false && cancel2.state.navigation.status === 'idle');
  await sleep(2600);
  s = await api('/api/state');
  check('live: cancelled current job is not re-routed automatically',
    s.navigation.active === false && s.navigation.destination == null && countBuilds(live.dataDir) === buildsBeforeCancel && s.telemetry.job.cargo === 'Кирпичи',
    `builds=${buildsBeforeCancel}`);

  // job3 after the cancel: a different key is routed again
  const job3 = {
    cargo: 'Паллеты', sourceCity: 'Berlin', sourceCityId: 'berlin', sourceCompany: 'HOCHTIEF',
    destCity: 'Köln', destCityId: 'koln', destCompany: 'ITCC', destCompanyId: 'itcc', income: 33333,
  };
  telemetry.set(packet(P2, job3));
  s = await waitForState(api, live.dataDir,
    (x) => x.navigation?.active === true && x.navigation?.source === 'job' && x.navigation?.trigger === 'job' && x.telemetry?.job?.cargo === 'Паллеты',
    { timeout: 10000, label: 'job3 auto route after cancel' });
  check('live: a different job key after cancel builds again (Köln / ITCC)',
    s.navigation.destination.kind === 'company' && s.navigation.destination.cityToken === 'koln',
    `destination=${s.navigation.destination.id} «${s.navigation.destination.name}» · ${s.navigation.destination.city}`);

  // manual route overrides the job route, then teleport reroutes the manual route
  const search = await api('/api/search?q=' + encodeURIComponent('Дрезден') + '&limit=8');
  const dresden = search.results.find((p) => p.kind === 'city' && p.id === 'city:dresden') || search.results.find((p) => p.kind === 'city');
  assert.ok(dresden, 'search must return a city for Дрезден');
  const manual = await api('/api/route', { method: 'POST', body: { destination: dresden } });
  check('live: manual POST /api/route sets source=manual and wins over the job route',
    manual.ok === true && manual.navigation.active === true && manual.navigation.source === 'manual' && manual.navigation.destination.id === dresden.id,
    `destination=${manual.navigation.destination.id} «${manual.navigation.destination.name}»`);
  const buildsBeforeManualWait = countBuilds(live.dataDir);
  await sleep(2400);
  s = await api('/api/state');
  check('live: manual route is not overwritten while the job key stays the same',
    s.navigation.destination.id === dresden.id && s.navigation.source === 'manual' && s.navigation.trigger === 'manual' && countBuilds(live.dataDir) === buildsBeforeManualWait,
    `builds=${buildsBeforeManualWait}`);
  const manualStart = { start: s.navigation.route.geometry[0], dist: s.navigation.route.distanceMeters };

  telemetry.set(packet(P3, job3, { paused: true })); // ~20.2 km jump back to Frankfurt
  s = await waitForState(api, live.dataDir,
    (x) => x.navigation?.active === true && x.navigation?.trigger === 'reroute' && x.navigation?.source === 'manual' && x.navigation?.destination?.id === dresden.id && Array.isArray(x.navigation?.origin) && near(x.navigation.origin, P3, 1),
    { timeout: 9000, label: 'teleport reroute (manual)' });
  check('live: teleport rebuilds a MANUAL route to the same manual destination',
    s.navigation.destination.id === dresden.id && s.navigation.source === 'manual' &&
    JSON.stringify(s.navigation.route.geometry[0]) !== JSON.stringify(manualStart.start) && s.navigation.route.distanceMeters !== manualStart.dist,
    `origin=${JSON.stringify(s.navigation.origin)}, ${(s.navigation.route.distanceMeters / 1000).toFixed(1)} km`);
  const buildsAfterManualReroute = countBuilds(live.dataDir);
  await sleep(3200);
  s = await api('/api/state');
  check('live: after the manual-route teleport reroute no further rebuilds (one per jump, no loop)',
    countBuilds(live.dataDir) === buildsAfterManualReroute && s.navigation.trigger === 'reroute' && s.navigation.source === 'manual' && near(s.navigation.origin, P3, 1),
    `builds=${buildsAfterManualReroute}`);
  check('live: two teleport jumps produced exactly two teleport log lines', countTeleports(live.dataDir) === 2, `teleport log lines=${countTeleports(live.dataDir)}`);

  // teleport AND job change in the same packet/tick: the new job route already starts from the
  // new position, so the teleport detector must not schedule a redundant reroute afterwards.
  const P4 = { x: fr.x + 25000, z: fr.z - 5000 }; // ~20+ km from P3 (Frankfurt)
  const job4 = {
    cargo: 'Станки', sourceCity: 'Gdańsk', sourceCityId: 'gdansk', sourceCompany: 'ITCC',
    destCity: 'Dresden', destCityId: 'dresden', destCompany: '', destCompanyId: '', income: 44444,
  };
  const buildsBeforeJob4 = countBuilds(live.dataDir);
  telemetry.set(packet(P4, job4, { paused: true })); // big jump + new job key at once
  s = await waitForState(api, live.dataDir,
    (x) => x.navigation?.active === true && x.navigation?.source === 'job' && x.navigation?.trigger === 'job' && x.telemetry?.job?.cargo === 'Станки' && x.navigation?.destination?.id === 'city:dresden' && Array.isArray(x.navigation?.origin) && near(x.navigation.origin, P4, 1),
    { timeout: 10000, label: 'job4 auto route with simultaneous teleport' });
  check('live: teleport + new job in the same tick → auto route from the new position to Dresden (city fallback, no company given)',
    s.navigation.destination.id === 'city:dresden' && s.navigation.destination.kind === 'city',
    `destination=${s.navigation.destination.id} «${s.navigation.destination.name}», origin=${JSON.stringify(s.navigation.origin)}`);
  await sleep(3200);
  s = await api('/api/state');
  check('live: no redundant reroute after the simultaneous teleport+job (trigger stays job, exactly one build)',
    countBuilds(live.dataDir) === buildsBeforeJob4 + 1 && s.navigation.trigger === 'job' && s.navigation.source === 'job' && near(s.navigation.origin, P4, 1),
    `builds=${countBuilds(live.dataDir)} (was ${buildsBeforeJob4})`);
} catch (e) {
  failures.push('live exception: ' + (e && e.message ? e.message : e));
  console.error('\n  ERROR ' + (e && e.stack ? e.stack : e));
} finally {
  if (telemetry) telemetry.stop();
  await stopServer(live);
}

// ===========================================================================
// Summary
// ===========================================================================
if (live) {
  const builds = buildLines(live.dataDir);
  console.log(`\nlive build teleport log lines (${builds.length}):`);
  for (const line of builds) console.log('  ' + line);
}
section('RESULT');
console.log(`  passed checks: ${passed}; failed checks: ${failures.length}`);
if (failures.length) {
  for (const f of failures) console.log('  FAILED: ' + f);
  process.exitCode = 1;
} else {
  console.log('  ALL CHECKS PASSED');
}
