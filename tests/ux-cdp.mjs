// Headless-Edge CDP checks for the RouteDeck map UX work (3D arrow, heading-up camera,
// minZoom floor, style URL fixing, route line refresh). Test-only helper.
// Usage: node tests/ux-cdp.mjs <debugPort> <url> <scenario: drive|mobile|ui|diag> [width] [height] [shotDir]
import fs from 'node:fs';
import path from 'node:path';

const port = Number(process.argv[2] || 9345);
const url = process.argv[3];
const scenario = process.argv[4] || 'diag';
const width = Number(process.argv[5] || 1280);
const height = Number(process.argv[6] || 720);
const shotDir = path.resolve(process.argv[7] || 'tests/ux-shots');
if (!url) { console.error('usage: node ux-cdp.mjs <port> <url> <scenario> [w] [h] [shotDir]'); process.exit(2); }
fs.mkdirSync(shotDir, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mobile = scenario === 'mobile';

async function getPage() {
  for (let i = 0; i < 60; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find(t => t.type === 'page');
      if (page) return page;
    } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error('No page target');
}

const page = await getPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 1; const pending = new Map(); const events = [];
ws.onmessage = ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id) {
    const p = pending.get(msg.id);
    if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') events.push('[exception] ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
  else if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) events.push(`[console.${msg.params.type}] ` + msg.params.args.map(a => a.value ?? a.description ?? a.type).join(' ').slice(0, 400));
  else if (msg.method === 'Log.entryAdded' && ['error', 'warning'].includes(msg.params.entry.level)) events.push(`[log.${msg.params.entry.level}] ${msg.params.entry.text} ${msg.params.entry.url || ''}`.slice(0, 500));
  else if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400) events.push(`[http ${msg.params.response.status}] ${msg.params.response.url}`);
  else if (msg.method === 'Network.loadingFailed' && !msg.params.canceled) events.push(`[netfail] ${msg.params.errorText}`);
};
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
function send(method, params = {}) { const id = nextId++; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function shot(name, clip) {
  const params = { format: 'png', fromSurface: true };
  if (clip) params.clip = { scale: 1, ...clip };
  const r = await send('Page.captureScreenshot', params);
  const file = path.join(shotDir, name);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  console.log('SHOT', file, fs.statSync(file).size);
}
async function waitFor(expr, timeout = 15000, every = 250) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try { if (await evaluate(`!!(${expr})`)) return true; } catch { /* retry */ }
    await sleep(every);
  }
  return false;
}

const DIAG = `(() => {
  const d = window.__routeDeckDebug; const app = d && d.app; const map = app && app.map;
  const t = (app && app.state && app.state.telemetry) || {}; const nav = (app && app.state && app.state.navigation) || {};
  const arrow = app && app.vehicleEl ? app.vehicleEl.querySelector('.vehicle-arrow') : null;
  let arrowDeg = null;
  if (arrow) {
    const m = getComputedStyle(arrow).transform;
    const parts = m && m !== 'none' ? (m.match(/matrix\\(([^)]+)\\)/) || m.match(/matrix3d\\(([^)]+)\\)/)) : null;
    if (parts) { const p = parts[1].split(',').map(Number); arrowDeg = Math.atan2(p[1], p[0]) * 180 / Math.PI; }
  }
  const style = map && map.getStyle ? map.getStyle() : null;
  const sources = {};
  if (style && style.sources) for (const [k, v] of Object.entries(style.sources)) {
    sources[k] = v.url || (typeof v.data === 'string' ? v.data : (v.data ? 'inline-geojson' : '')) || (v.tiles ? v.tiles[0] : '');
  }
  const loaded = {};
  if (map) for (const k of Object.keys(sources)) { try { loaded[k] = map.isSourceLoaded(k); } catch { loaded[k] = null; } }
  let route = null;
  try {
    const src = map && map.getSource('rd-route');
    const data = src && src.serialize ? src.serialize().data : null;
    if (data && data.geometry) route = { type: data.geometry.type, count: data.geometry.coordinates.length, first: data.geometry.coordinates[0], last: data.geometry.coordinates[data.geometry.coordinates.length - 1] };
    else route = { type: data ? data.type : null };
  } catch (e) { route = { error: String(e) }; }
  const box = app && app.vehicleEl ? app.vehicleEl.getBoundingClientRect() : null;
  const arrowBox = arrow ? arrow.getBoundingClientRect() : null;
  const de = document.documentElement;
  return {
    title: document.title, view: app && app.view, theme: app && app.theme,
    mapReady: !!(app && app.mapReady), styleLoaded: !!(map && map.isStyleLoaded()), loaded: !!(map && map.loaded()),
    center: map ? [Number(map.getCenter().lng.toFixed(5)), Number(map.getCenter().lat.toFixed(5))] : null,
    zoom: map ? Number(map.getZoom().toFixed(3)) : null, minZoom: map && map.getMinZoom ? map.getMinZoom() : null,
    maxZoom: map && map.getMaxZoom ? map.getMaxZoom() : null, maxPitch: map && map.getMaxPitch ? map.getMaxPitch() : null,
    pitch: map ? Number(map.getPitch().toFixed(2)) : null, bearing: map ? Number(map.getBearing().toFixed(2)) : null,
    telemetry: { speedKph: t.speedKph, heading: t.heading, bearing: t.bearing, hasBearing: t.hasBearing, hasMapPosition: t.hasMapPosition, live: t.live, connected: t.connected, lng: t.lng, lat: t.lat },
    detailAvailable: app && app.detailAvailable, detailKey: app && app.detailKey, detailChecking: app && app.detailChecking,
    headingUpApplied: app && app.headingUpApplied, suppressMs: app ? app.suppressFollowUntil - Date.now() : null,
    cameraBearingTarget: app && map ? Number(((app.vehicleBearing - map.getBearing()) % 360).toFixed(2)) : null,
    arrowTransform: arrow ? arrow.style.transform : null, arrowDeg: arrowDeg === null ? null : Number(arrowDeg.toFixed(2)),
    arrowTransition: arrow ? getComputedStyle(arrow).transitionDuration : null,
    vehicleBox: box ? { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) } : null,
    arrowBox: arrowBox ? { w: Math.round(arrowBox.width), h: Math.round(arrowBox.height) } : null,
    arrowSvgPaths: arrow ? arrow.querySelectorAll('svg path').length : 0,
    sources, sourceLoaded: loaded, glyphs: style && style.glyphs, sprite: style && style.sprite,
    metadata: style && style.metadata, layers: style && style.layers ? style.layers.map(l => l.id) : null,
    routeLayers: !!(map && map.getLayer('rd-route-line')), routeSource: route,
    routeKey: app && app.routeKey, routeSyncedKey: app && app.routeSyncedKey,
    destMarker: !!(app && app.destMarker), vehicleMarker: !!(app && app.vehicleMarker),
    nav: { active: nav.active, status: nav.status, trigger: nav.trigger, source: nav.source, follow: nav.follow, destId: nav.destination && nav.destination.id, geometryLen: nav.route && nav.route.geometry ? nav.route.geometry.length : 0, distanceMeters: nav.route ? nav.route.distanceMeters : null },
    mapError: document.querySelector('#mapError') ? document.querySelector('#mapError').textContent : null,
    mapErrorHidden: document.querySelector('#mapError') ? document.querySelector('#mapError').classList.contains('hidden') : null,
    toasts: Array.from(document.querySelectorAll('.toast')).map(x => x.textContent),
    toastErrors: Array.from(document.querySelectorAll('.toast.error')).map(x => x.textContent),
    layout: { innerW: window.innerWidth, innerH: window.innerHeight, scrollW: de.scrollWidth, clientW: de.clientWidth, bodyScrollW: document.body.scrollWidth, overflowX: de.scrollWidth > window.innerWidth + 1 },
    speedText: document.querySelector('#hudSpeed') ? document.querySelector('#hudSpeed').textContent : null,
    searchText: document.querySelector('#searchTriggerText') ? document.querySelector('#searchTriggerText').textContent : null,
    canvas: map ? { w: map.getCanvas().width, h: map.getCanvas().height } : null,
  };
})()`;
async function diag(label) {
  const d = await evaluate(DIAG);
  console.log('DIAG ' + label + ' ' + JSON.stringify(d));
  return d;
}
const setFollow = async (on) => { await evaluate(`(() => { const b = document.getElementById('followToggle'); if (b.getAttribute('aria-checked') !== '${on}') b.click(); return true; })()`); };
const suspendSocket = async () => {
  await evaluate(`(() => { const a = window.__routeDeckDebug.app; try { a.socket.onclose = null; a.socket.onmessage = null; a.socket.close(); } catch {} clearTimeout(a.reconnectTimer); return true; })()`);
  await sleep(400);
};

async function setup() {
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__ROUTEDECK_DEBUG__ = true;' });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', { url });
  const ready = await waitFor(`(() => { const d = window.__routeDeckDebug; return d && d.app && d.app.mapReady && d.app.map && d.app.map.isStyleLoaded(); })()`, 30000, 300);
  console.log('MAP_READY', ready, 'after', 'wait');
  await sleep(1200);
}

async function uiRegression(prefix) {
  // Search
  await evaluate(`document.getElementById('searchTrigger').click()`);
  await sleep(250);
  await evaluate(`(() => { const i = document.getElementById('searchInput'); i.value = 'Берлин'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const gotResults = await waitFor(`document.querySelectorAll('#searchResults .result-item').length > 0`, 9000, 300);
  await sleep(350);
  const searchInfo = await evaluate(`(() => ({ results: document.querySelectorAll('#searchResults .result-item').length, first: document.querySelector('#searchResults .result-name') ? document.querySelector('#searchResults .result-name').textContent : null, open: document.getElementById('searchDock') ? true : document.querySelector('.search-dock').classList.contains('search-open'), overflow: document.querySelector('.search-panel') ? document.querySelector('.search-panel').scrollWidth > document.querySelector('.search-panel').clientWidth + 1 : null }))()`);
  console.log('SEARCH', JSON.stringify({ gotResults, ...searchInfo }));
  await shot(`${prefix}-search-${width}x${height}.png`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await sleep(250);
  // Music
  await evaluate(`(() => { const b = document.querySelector('.tab-btn[data-nav="music"], .rail-btn[data-nav="music"]'); b.click(); return true; })()`);
  await sleep(700);
  const music = await evaluate(`(() => { const de = document.documentElement; const view = document.getElementById('view-music'); return { view: window.__routeDeckDebug.app.view, title: document.getElementById('musicTitle').textContent, overflowX: de.scrollWidth > window.innerWidth + 1, viewScrollW: view.scrollWidth, viewClientW: view.clientWidth }; })()`);
  console.log('MUSIC', JSON.stringify(music));
  await shot(`${prefix}-music-${width}x${height}.png`);
  // Settings
  await evaluate(`(() => { const b = document.querySelector('.tab-btn[data-nav="settings"], .rail-btn[data-nav="settings"]'); b.click(); return true; })()`);
  await sleep(700);
  const settings = await evaluate(`(() => { const de = document.documentElement; const view = document.getElementById('view-settings'); return { view: window.__routeDeckDebug.app.view, follow: document.getElementById('followToggle').getAttribute('aria-checked'), maps: document.getElementById('mapsSettingChip').textContent, overflowX: de.scrollWidth > window.innerWidth + 1, viewScrollW: view.scrollWidth, viewClientW: view.clientWidth }; })()`);
  console.log('SETTINGS', JSON.stringify(settings));
  await shot(`${prefix}-settings-${width}x${height}.png`);
  // back to map
  await evaluate(`(() => { const b = document.querySelector('.tab-btn[data-nav="map"], .rail-btn[data-nav="map"]'); b.click(); return true; })()`);
  await sleep(400);
}

async function styleUnit() {
  const result = await evaluate(`(async () => {
    const d = window.__routeDeckDebug; const orig = window.fetch;
    const style = { version: 8, metadata: { 'roaddeck:minzoom': 2, 'roaddeck:pmtilesMinzoom': 4, custom: 'keep' }, center: [10, 50], zoom: 3,
      glyphs: 'vendor/glyphs/{fontstack}/{range}.pbf', sprite: '__MAPS__/vendor/sprite',
      sources: {
        vec: { type: 'vector', url: 'pmtiles://__PMTILES_URL__' },
        w: { type: 'geojson', data: 'vendor/basemap/water.geojson' },
        b: { type: 'geojson', data: '__MAPS__/vendor/basemap/countries.geojson' },
        c: { type: 'geojson', data: '/maps/enriched/pois.geojson' },
        d: { type: 'geojson', data: 'https://example.com/a.geojson' },
        e: { type: 'vector', tiles: ['pmtiles://__MAPS__/enriched/roads.pmtiles/{z}/{x}/{y}', 'vendor/t.png'] },
        f: { type: 'vector', url: 'pmtiles://__PMTILES__' },
        g: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
      }, layers: [] };
    window.fetch = async () => new Response(JSON.stringify(style), { status: 200, headers: { 'Content-Type': 'application/json' } });
    let out; try { out = await d.MapCtl.fetchStyle('dark'); } finally { window.fetch = orig; }
    return { meta: out.meta, metadata: out.style.metadata, glyphs: out.style.glyphs, sprite: out.style.sprite, sources: out.style.sources };
  })()`);
  console.log('STYLE_UNIT ' + JSON.stringify(result));
  const noHint = await evaluate(`(async () => {
    const d = window.__routeDeckDebug; const orig = window.fetch;
    window.fetch = async () => new Response(JSON.stringify({ version: 8, sources: {}, layers: [] }), { status: 200 });
    let out; try { out = await d.MapCtl.fetchStyle('dark'); } finally { window.fetch = orig; }
    return out.meta;
  })()`);
  console.log('STYLE_NO_HINT ' + JSON.stringify(noHint));
}

// ── scenarios ─────────────────────────────────────────────────────────
if (scenario === 'drive') {
  await setup();
  await diag('initial');
  await shot(`desktop-overview-${width}x${height}.png`);
  const up = await waitFor(`window.__routeDeckDebug.app.headingUpApplied && window.__routeDeckDebug.app.map.getPitch() > 30`, 25000, 300);
  console.log('HEADING_UP_REACHED', up);
  // Let the camera ease finish and the vector tiles for the tilted view actually arrive before shooting.
  await waitFor(`(() => { const d = window.__routeDeckDebug; const m = d.app.map; return d.app.headingUpApplied && m.getPitch() > 41.5 && m.areTilesLoaded(); })()`, 12000, 250);
  await sleep(1400);
  const dUp = await diag('heading-up');
  await shot(`desktop-heading-up-${width}x${height}.png`);
  const box = dUp.vehicleBox;
  if (box) await shot(`${scenario}-arrow-closeup.png`, { x: Math.max(0, box.x - 36), y: Math.max(0, box.y - 36), width: box.w + 72, height: box.h + 72, scale: 3 });

  // 1) zoom floor: direct camera call + real "−" button clicks
  await evaluate(`(() => { const d = window.__routeDeckDebug; d.app.suppressFollowUntil = Date.now() + 15000; d.app.map.zoomTo(1, { duration: 200 }); return true; })()`);
  await sleep(900);
  const dZoom1 = await diag('zoomTo-1');
  for (let i = 0; i < 6; i++) { await evaluate(`document.getElementById('btnZoomOut').click()`); await sleep(330); }
  await sleep(450);
  const dZoom2 = await diag('zoom-out-buttons');
  await shot(`desktop-zoom-floor-${width}x${height}.png`);
  console.log('ZOOM_FLOOR_OK', dZoom1.zoom >= dZoom1.minZoom - 0.001 && dZoom2.zoom >= dZoom2.minZoom - 0.001, 'minZoom=', dZoom1.minZoom);
  // back to follow/heading-up
  await evaluate(`(() => { const d = window.__routeDeckDebug; d.app.suppressFollowUntil = 0; d.MapCtl.followVehicle(true, true); return true; })()`);
  await waitFor(`window.__routeDeckDebug.app.headingUpApplied && window.__routeDeckDebug.app.map.getPitch() > 30`, 6000, 250);
  await sleep(500);
  await diag('back-to-heading-up');

  // 2) follow toggle OFF via the real settings switch (API round-trip) → flat/north-up
  await setFollow('false');
  await sleep(1700);
  const dFollowOff = await diag('follow-off');
  await setFollow('true');
  await waitFor(`window.__routeDeckDebug.app.headingUpApplied && window.__routeDeckDebug.app.map.getPitch() > 30`, 7000, 250);
  await sleep(400);
  await diag('follow-on-again');

  // 3) stop / pause via suspended socket + in-page state mutation (real WS must not overwrite it)
  await suspendSocket();
  await evaluate(`(() => { const d = window.__routeDeckDebug; d.app.state.telemetry.speedKph = 0; d.MapCtl.onState(); return true; })()`);
  await sleep(1700);
  const dStop = await diag('stopped');
  await shot(`desktop-stop-reset-${width}x${height}.png`);
  await evaluate(`(() => { const d = window.__routeDeckDebug; d.app.state.telemetry.speedKph = 80; d.MapCtl.onState(); return true; })()`);
  await waitFor(`window.__routeDeckDebug.app.headingUpApplied && window.__routeDeckDebug.app.map.getPitch() > 30`, 6000, 250);
  await sleep(400);
  await diag('moving-again');
  await evaluate(`(() => { const d = window.__routeDeckDebug; d.app.state.telemetry.live = false; d.MapCtl.onState(); return true; })()`);
  await sleep(1700);
  const dPause = await diag('paused');
  await evaluate(`(() => { const d = window.__routeDeckDebug; d.app.state.telemetry.live = true; d.MapCtl.onState(); return true; })()`);
  await waitFor(`window.__routeDeckDebug.app.headingUpApplied && window.__routeDeckDebug.app.map.getPitch() > 30`, 6000, 250);
  await sleep(400);
  await diag('live-again');

  // 4) teleport (socket suspended): must snap to the new place, not animate across the map
  const before = await diag('before-teleport');
  await evaluate(`(() => { const d = window.__routeDeckDebug; const t = d.app.state.telemetry; t.lng = 12.6775; t.lat = 52.6910; t.hasMapPosition = true; t.hasBearing = true; t.bearing = 90; t.speedKph = 80; t.live = true; t.connected = true; d.MapCtl.onState(); return true; })()`);
  await sleep(120);
  const dJump = await diag('teleport-instant');
  // Socket is suspended, so simulate the next 200 ms state tick that the WS would normally deliver.
  await sleep(900);
  await evaluate(`window.__routeDeckDebug.MapCtl.onState()`);
  await sleep(1400);
  const dSettled = await diag('teleport-settled');
  await shot(`desktop-teleport-${width}x${height}.png`);
  console.log('TELEPORT_SNAP', JSON.stringify({ beforeZoom: before.zoom, jumpZoom: dJump.zoom, settledZoom: dSettled.zoom, jumpPitch: dJump.pitch, center: dJump.center }));

  // 5) route rebuilt with the same destination, same point count/distance, new start + mid point
  const rebuilt = await evaluate(`(() => {
    const d = window.__routeDeckDebug; const nav = d.app.state.navigation; const g = nav.route.geometry;
    const before = { key: d.app.routeKey, zoom: d.app.map.getZoom(), center: [d.app.map.getCenter().lng, d.app.map.getCenter().lat], first: g[0].slice() };
    g[0] = [g[0][0] + 0.002, g[0][1] + 0.001];
    const mid = Math.floor(g.length / 2); g[mid] = [g[mid][0] + 0.001, g[mid][1] + 0.001];
    nav.trigger = 'reroute'; d.MapCtl.onState();
    return { before, afterKey: d.app.routeKey };
  })()`);
  await sleep(1300);
  const dRoute = await diag('route-rebuilt');
  console.log('ROUTE_REBUILD', JSON.stringify({ keyChanged: rebuilt.afterKey !== rebuilt.before.key, expectedFirst: [rebuilt.before.first[0] + 0.002, rebuilt.before.first[1] + 0.001], ...rebuilt }));
  await shot(`desktop-route-rebuilt-${width}x${height}.png`);

  // 6) style URL resolver unit checks (synthetic styles, no server files touched)
  await styleUnit();

  // 7) UI regression in the same page (search / music / settings), then reload to the live demo feed
  await uiRegression('desktop');
  await send('Page.reload', { ignoreCache: true });
  const ready2 = await waitFor(`(() => { const d = window.__routeDeckDebug; return d && d.app && d.app.mapReady && d.app.map.isStyleLoaded(); })()`, 25000, 300);
  console.log('RELOAD_READY', ready2);
  await sleep(1500);
  await diag('after-reload');
} else if (scenario === 'ui') {
  await setup();
  await diag('ready');
  await uiRegression('desktop');
  await sleep(800);
  await diag('after-ui');
} else if (scenario === 'mobile') {
  await setup();
  await diag('mobile-ready');
  const up = await waitFor(`window.__routeDeckDebug.app.headingUpApplied && window.__routeDeckDebug.app.map.getPitch() > 30`, 25000, 300);
  console.log('HEADING_UP_REACHED', up);
  await waitFor(`(() => { const d = window.__routeDeckDebug; const m = d.app.map; return d.app.headingUpApplied && m.getPitch() > 41.5 && m.areTilesLoaded(); })()`, 12000, 250);
  await sleep(1400);
  const dUp = await diag('mobile-heading-up');
  await shot(`mobile-heading-up-${width}x${height}.png`);
  // map controls visible & reachable?
  const controls = await evaluate(`(() => { const q = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 }; }; return { search: q('#searchTrigger'), locate: q('#btnLocate'), zoomOut: q('#btnZoomOut'), tabbar: q('.tabbar'), routeCard: q('#routeCard'), hud: q('#hud') }; })()`);
  console.log('MOBILE_CONTROLS', JSON.stringify(controls));
  await uiRegression('mobile');
  // back to map, locate button must bring the heading-up camera back
  await evaluate(`document.getElementById('btnLocate').click()`);
  const back = await waitFor(`window.__routeDeckDebug.app.headingUpApplied && window.__routeDeckDebug.app.map.getPitch() > 30`, 7000, 250);
  await sleep(500);
  await diag('mobile-after-locate');
  await shot(`mobile-heading-up-after-ui-${width}x${height}.png`);
  console.log('MOBILE_LOCATE_OK', back);
  // mobile follow toggle off/on through the settings switch
  await evaluate(`(() => { document.querySelector('.tab-btn[data-nav="settings"]').click(); return true; })()`);
  await sleep(500);
  await setFollow('false');
  await sleep(1600);
  await evaluate(`(() => { document.querySelector('.tab-btn[data-nav="map"]').click(); return true; })()`);
  await sleep(700);
  const dOff = await diag('mobile-follow-off');
  await evaluate(`(() => { document.querySelector('.tab-btn[data-nav="settings"]').click(); return true; })()`);
  await sleep(400);
  await setFollow('true');
  await sleep(300);
  await evaluate(`(() => { document.querySelector('.tab-btn[data-nav="map"]').click(); return true; })()`);
  await waitFor(`window.__routeDeckDebug.app.headingUpApplied && window.__routeDeckDebug.app.map.getPitch() > 30`, 7000, 250);
  await sleep(400);
  await diag('mobile-follow-on');
  console.log('MOBILE_FOLLOW_OFF_FLAT', dOff.pitch === 0 || dOff.pitch < 0.5);

  // mobile zoom floor via the map API (buttons are hidden on mobile; pinch/wheel respect minZoom too)
  await evaluate(`(() => { const d = window.__routeDeckDebug; d.app.suppressFollowUntil = Date.now() + 15000; d.app.map.zoomTo(1, { duration: 200 }); return true; })()`);
  await sleep(900);
  const dZoom = await diag('mobile-zoom-floor');
  console.log('MOBILE_ZOOM_FLOOR_OK', dZoom.zoom >= dZoom.minZoom - 0.001, 'zoom=', dZoom.zoom, 'minZoom=', dZoom.minZoom);
} else {
  await setup();
  await diag('ready');
  await sleep(8000);
  await diag('after-8s');
  await shot(`diag-${width}x${height}.png`);
}

console.log('EVENTS ' + JSON.stringify(events.slice(0, 60)));
ws.close();
