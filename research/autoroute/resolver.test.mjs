// Unit + integration tests for automatic job-destination resolution.
//
//   cd roaddeck
//   .\vendor\node\node.exe --test research\autoroute\resolver.test.mjs
//
// 1. RoadDeckMap.resolveJobDestination against the real map in data\maps
//    (including the real telemetry case: Duisburg / "ITCC").
// 2. The sidecar HTTP endpoint GET /job-destination (status codes and JSON contract).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadDeckMap } from '../../runtime/map-service/roaddeck-map.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const dataDir = path.join(root, 'data', 'maps');
const service = path.join(root, 'runtime', 'map-service', 'roaddeck-map-service.mjs');

const map = new RoadDeckMap({ dataDir });

test('Duisburg + ITCC resolves to the itcc company (map name "Liebherr")', () => {
  const p = map.resolveJobDestination({ cityId: 'duisburg', company: 'ITCC' });
  assert.ok(p, 'destination must resolve');
  assert.equal(p.id, 'company:355');
  assert.equal(p.kind, 'company');
  assert.equal(p.name, 'Liebherr');
  assert.equal(p.city, 'Duisburg');
  assert.equal(p.cityToken, 'duisburg');
  assert.equal(p.code, 'itcc');
  assert.equal(p.resolvedBy, 'company');
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z));
  assert.equal(typeof p.lng, 'number');
  assert.equal(typeof p.lat, 'number');
});

test('companyId (destination_company_id) picks the company even without a matching display name', () => {
  const p = map.resolveJobDestination({ cityId: 'duisburg', company: 'Совершенно другое имя', companyId: 'itcc' });
  assert.equal(p.id, 'company:355');
  assert.equal(p.resolvedBy, 'company');
});

test('companyId is matched against company codes only (Berlin sanbuilders → HOCHTIEF, not the company named Sanbuilders)', () => {
  const p = map.resolveJobDestination({ cityId: 'berlin', company: 'HOCHTIEF', companyId: 'sanbuilders' });
  assert.equal(p.id, 'company:109');
  assert.equal(p.name, 'HOCHTIEF');
  assert.equal(p.code, 'sanbuilders');
  // Without companyId the display name decides, so the same word may pick the other brand.
  const byName = map.resolveJobDestination({ cityId: 'berlin', company: 'Sanbuilders' });
  assert.equal(byName.id, 'company:82');
  assert.equal(byName.code, 'sanbuild_win');
  // companyId that is not a code in that city falls through to the display-name lookup.
  const koln = map.resolveJobDestination({ cityId: 'koln', company: 'ITCC', companyId: 'itcc' });
  assert.equal(koln.id, 'company:341');
  assert.equal(koln.name, 'ITCC');
});

test('case, spaces, punctuation and prefixes are normalized', () => {
  const variants = [
    { cityId: 'DUISBURG', company: 'iTcC' },
    { cityId: 'city:duisburg', company: 'itcc' },
    { cityId: ' Duisburg ', company: '  ITCC  ' },
    { cityId: 'duisburg', company: 'LieBHerR' },
    { cityId: 'duisburg', company: 'LIEBHERR' },
    { cityId: 'duisburg', company: 'a.p. moller maersk' }, // vs "A.P. Moller - Maersk"
  ];
  assert.equal(map.resolveJobDestination(variants[0]).id, 'company:355');
  assert.equal(map.resolveJobDestination(variants[1]).id, 'company:355');
  assert.equal(map.resolveJobDestination(variants[2]).id, 'company:355');
  assert.equal(map.resolveJobDestination(variants[3]).id, 'company:355');
  assert.equal(map.resolveJobDestination(variants[4]).id, 'company:355');
  const maersk = map.resolveJobDestination(variants[5]);
  assert.equal(maersk.resolvedBy, 'company');
  assert.equal(maersk.name, 'A.P. Moller - Maersk');
  assert.equal(maersk.cityToken, 'duisburg');
});

test('diacritics in city names/tokens are ignored', () => {
  const byName = map.resolveJobDestination({ cityName: 'Gdańsk' });
  assert.equal(byName.id, 'city:gdansk');
  const byToken = map.resolveJobDestination({ cityId: 'GDAŃSK' });
  assert.equal(byToken.id, 'city:gdansk');
  const byRu = map.resolveJobDestination({ cityName: 'Гданьск' });
  assert.equal(byRu.id, 'city:gdansk');
});

test('company missing in the destination city falls back to the city itself', () => {
  const p = map.resolveJobDestination({ cityId: 'frankfurt', company: 'ITCC' });
  assert.equal(p.id, 'city:frankfurt');
  assert.equal(p.kind, 'city');
  assert.equal(p.resolvedBy, 'city');
});

test('no company: the destination city is returned', () => {
  const p = map.resolveJobDestination({ cityId: 'frankfurt' });
  assert.equal(p.id, 'city:frankfurt');
  assert.equal(p.resolvedBy, 'city');
});

test('city is resolved by display name when it is not a token', () => {
  const p = map.resolveJobDestination({ cityName: 'Frankfurt am Main' });
  assert.equal(p.id, 'city:frankfurt');
  const de = map.resolveJobDestination({ cityName: 'München' });
  assert.equal(de.id, 'city:munchen');
});

test('demo job (Берлин / Tradeaux) resolves to Berlin: Tradeaux is not in Berlin on this map', () => {
  const p = map.resolveJobDestination({ cityName: 'Берлин', company: 'Tradeaux' });
  assert.equal(p.id, 'city:berlin');
  assert.equal(p.kind, 'city');
  assert.equal(p.resolvedBy, 'city');
});

test('unknown cityId falls back to a known cityName; unknown everything yields null', () => {
  const p = map.resolveJobDestination({ cityId: 'nonexistent', cityName: 'Берлин', company: 'ITCC' });
  assert.equal(p.id, 'city:berlin');
  assert.equal(p.resolvedBy, 'city');
  assert.equal(map.resolveJobDestination({ cityId: 'nonexistent' }), null);
  assert.equal(map.resolveJobDestination({ cityId: 'franfurt' }), null);
  assert.equal(map.resolveJobDestination({}), null);
  assert.equal(map.resolveJobDestination(), null);
});

test('an unknown city token can still resolve a company from POI cityToken', () => {
  // Company entries keep their cityToken even if Cities.json has no such city; use a
  // synthetic map-like object to cover that branch of resolveJobDestination.
  const fake = Object.create(RoadDeckMap.prototype);
  fake.cities = [];
  fake._cityByToken = new Map();
  fake._cityByNormToken = new Map();
  fake._entries = [{
    id: 'company:7', kind: 'company', name: 'Acme', code: 'acme_log', company: 'Acme',
    city: null, cityToken: 'atlantis', x: 10, z: 20, lng: 0, lat: 0, icon: 'company', subtitle: 'Компания',
  }];
  fake.placeOf = RoadDeckMap.prototype.placeOf;
  fake.search = () => [];
  const p = fake.resolveJobDestination({ cityId: 'Atlantis', company: 'ACME' });
  assert.ok(p);
  assert.equal(p.id, 'company:7');
  assert.equal(p.resolvedBy, 'company');
});

// ---------------------------------------------------------------------------
// HTTP integration: real sidecar process on an ephemeral loopback port.
// ---------------------------------------------------------------------------
let child;
let base;

test.before(async () => {
  child = spawn(process.execPath, [service, '--port', '0', '--data', dataDir], {
    cwd: path.dirname(service), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let err = '';
  child.stderr.on('data', (d) => { err += d.toString(); });
  base = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('sidecar did not start: ' + err)), 20000);
    child.stdout.on('data', (d) => {
      buf += d.toString();
      const line = buf.split('\n')[0];
      if (buf.includes('\n')) {
        try {
          const info = JSON.parse(line);
          clearTimeout(timer);
          resolve(info.url);
        } catch (e) { reject(e); }
      }
    });
    child.on('exit', (code) => reject(new Error(`sidecar exited ${code}: ${err}`)));
  });
});

test.after(() => {
  if (child && child.exitCode === null) child.kill();
});

test('HTTP GET /job-destination resolves Duisburg/ITCC (telemetry field names)', async () => {
  const res = await fetch(base + '/job-destination?cityId=duisburg&company=ITCC&cityName=Duisburg');
  assert.equal(res.status, 200);
  const p = await res.json();
  assert.equal(p.id, 'company:355');
  assert.equal(p.kind, 'company');
  assert.equal(p.name, 'Liebherr');
  assert.equal(p.city, 'Duisburg');
  assert.equal(p.company, 'Liebherr');
  assert.equal(p.code, 'itcc');
  assert.equal(p.resolvedBy, 'company');
});

test('HTTP GET /job-destination accepts dest* aliases and companyId', async () => {
  const res = await fetch(base + '/job-destination?destCityId=duisburg&destCompany=whatever&destCompanyId=itcc');
  assert.equal(res.status, 200);
  const p = await res.json();
  assert.equal(p.id, 'company:355');
  assert.equal(p.resolvedBy, 'company');
});

test('HTTP GET /job-destination falls back to the city and reports resolvedBy=city', async () => {
  const res = await fetch(base + '/job-destination?cityId=frankfurt&company=ITCC');
  assert.equal(res.status, 200);
  const p = await res.json();
  assert.equal(p.id, 'city:frankfurt');
  assert.equal(p.kind, 'city');
  assert.equal(p.resolvedBy, 'city');
});

test('HTTP GET /job-destination with an unknown city returns 404 + JSON error', async () => {
  const res = await fetch(base + '/job-destination?cityId=nowhere&company=ITCC');
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /application\/json/);
  const body = await res.json();
  assert.equal(typeof body.error, 'string');
  assert.match(body.error, /job destination not found/);
  assert.match(body.error, /nowhere/);
});

test('HTTP GET /job-destination without lookup fields returns 400 + JSON error', async () => {
  const res = await fetch(base + '/job-destination');
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /at least one of/);
});

test('HTTP POST /job-destination returns 405; existing /place contract is unchanged', async () => {
  const post = await fetch(base + '/job-destination', { method: 'POST', body: '{}' });
  assert.equal(post.status, 405);
  const place = await (await fetch(base + '/place?id=company:355')).json();
  assert.equal(place.id, 'company:355');
  assert.equal(place.name, 'Liebherr');
  assert.equal(place.city, 'Duisburg');
  assert.equal(place.code, 'itcc');
});
