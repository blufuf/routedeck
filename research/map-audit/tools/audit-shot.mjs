// QA screenshot/measurement helper for research/map-audit (read-only against app sources).
// Usage: node audit-shot.mjs <spec.json> [outdir]
// Spec: { "shots": [ { "name": "...", "lng": 11.24, "lat": 43.8, "zoom": 12, "hideUi": true,
//                        "waitMs": 600, "route": [[lng,lat],...], "keepRoute": false } ] }
const fs = await import('node:fs');
const path = await import('node:path');
const port = Number(process.env.CDP_PORT || 9371);
const specPath = process.argv[2];
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const outDir = process.argv[3] || path.join(path.dirname(specPath), '..', 'shots');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find((t) => t.type === 'page' && /^http:\/\/127\.0\.0\.1:17470/.test(t.url));
if (!page) { console.error('NO ROADECK PAGE TARGET'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 1; const pending = new Map();
const events = { exceptions: [], consoleErrors: [], consoleWarnings: [], logErrors: [], netFailures: [], httpErrors: [] };
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id) { const p = pending.get(msg.id); if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); } return; }
  if (msg.method === 'Runtime.exceptionThrown') events.exceptions.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  if (msg.method === 'Runtime.consoleAPICalled') {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (msg.params.type === 'error') events.consoleErrors.push(text);
    if (msg.params.type === 'warning') events.consoleWarnings.push(text);
  }
  if (msg.method === 'Log.entryAdded') {
    const e = msg.params.entry;
    if (e.level === 'error') events.logErrors.push(`${e.source}: ${e.text} ${e.url || ''}`);
  }
  if (msg.method === 'Network.loadingFailed') events.netFailures.push(`${msg.params.errorText} ${msg.params.type || ''} ${msg.params.requestId || ''}`);
  if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400) events.httpErrors.push(`${msg.params.response.status} ${msg.params.response.url}`);
};
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
function send(method, params = {}) { const id = nextId++; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result.value;
}
await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable'); await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

// install map error hook once
await evaluate(`(() => {
  const d = window.__routeDeckDebug; if (!d || !d.app.map) return 'no-map';
  window.__qaMapErrors = window.__qaMapErrors || [];
  if (!window.__qaHooked) { window.__qaHooked = true; d.app.map.on('error', (e) => { window.__qaMapErrors.push(String(e?.error?.message || e?.message || e)); }); }
  window.__qaSyncRoute = d.app.syncRouteLayer;
  return 'ok';
})()`);

const report = { startedAt: new Date().toISOString(), url: page.url, viewport: [1920, 1080], shots: [] };
for (const shot of spec.shots) {
  const t0 = Date.now();
  const js = `(async () => {
    const d = window.__routeDeckDebug; const m = d.app.map;
    const hide = ${shot.hideUi ? 'true' : 'false'};
    let st = document.getElementById('qa-hide-ui');
    if (!st) { st = document.createElement('style'); st.id = 'qa-hide-ui'; document.head.appendChild(st); }
    st.textContent = hide ? '.map-tint,.search-dock,#maneuverBanner,#hud,#mapFabs,#routeCard,#musicMini,#mapAttribution,.rail,.maplibregl-marker,.topbar,.header,header,.story,#musicDock,#appHeader,#topBar{display:none!important}' : '';
    const route = ${JSON.stringify(shot.route || null)};
    if (route) {
      d.app.syncRouteLayer = () => {};
      const src = m.getSource('rd-route');
      if (src) src.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route } });
    } else if (!${shot.keepRoute ? 'true' : 'false'}) {
      d.app.syncRouteLayer = window.__qaSyncRoute || d.app.syncRouteLayer;
      const src = m.getSource('rd-route');
      if (src) src.setData({ type: 'FeatureCollection', features: [] });
    }
    m.stop();
    m.jumpTo({ center: [${shot.lng}, ${shot.lat}], zoom: ${shot.zoom}, bearing: 0, pitch: 0 });
    const idleStart = performance.now();
    let idleFired = false;
    await new Promise((res) => { let done = false; const fin = () => { if (done) return; done = true; res(); };
      m.once('idle', () => { idleFired = true; setTimeout(fin, 300); }); setTimeout(fin, 12000); });
    await new Promise((r) => setTimeout(r, ${Number(shot.waitMs ?? 600)}));
    const layers = ['pm-road-casing', 'pm-road'];
    const counts = {};
    for (const id of layers) counts[id] = m.getLayer(id) ? m.queryRenderedFeatures({ layers: [id] }).length : -1;
    let srcRoadKeys = null, srcRoadTypes = null, srcTypes = null;
    try {
      const feats = m.querySourceFeatures('vec', { sourceLayer: 'ets2' });
      const road = feats.filter((f) => f.properties && f.properties.type === 'road');
      srcTypes = {};
      for (const f of feats) { const k = String(f.properties?.type); srcTypes[k] = (srcTypes[k] || 0) + 1; }
      srcRoadTypes = {};
      for (const f of road) { const k = String(f.properties?.roadType); srcRoadTypes[k] = (srcRoadTypes[k] || 0) + 1; }
      srcRoadKeys = { sourceFeatures: feats.length, roadFeatures: road.length };
    } catch (e) { srcRoadKeys = 'ERR ' + e.message; }
    const style = m.getStyle();
    return {
      center: m.getCenter().toArray().map((v) => +v.toFixed(6)), zoom: +m.getZoom().toFixed(3), theme: d.app.theme,
      loaded: m.loaded(), styleLoaded: m.isStyleLoaded(), tilesLoaded: m.areTilesLoaded(), idleFired,
      idleMs: Math.round(performance.now() - idleStart), counts,
      roadColor: m.getPaintProperty('pm-road', 'line-color'), casingColor: m.getPaintProperty('pm-road-casing', 'line-color'),
      layerCount: style.layers.length,
      pmRoads: style.layers.filter((l) => l.id === 'pm-road' || l.id === 'pm-road-casing').map((l) => ({ id: l.id, filter: l.filter, width: l.paint['line-width'], color: l.paint['line-color'], minzoom: l.minzoom, maxzoom: l.maxzoom, layout: l.layout })),
      routePaint: { fill: m.getLayer('rd-route-line') ? { width: m.getPaintProperty('rd-route-line', 'line-width'), color: m.getPaintProperty('rd-route-line', 'line-color') } : null,
                    casing: m.getLayer('rd-route-casing') ? { width: m.getPaintProperty('rd-route-casing', 'line-width'), color: m.getPaintProperty('rd-route-casing', 'line-color') } : null },
      src: srcRoadKeys, srcRoadTypes, srcTypes,
      mapErrors: (window.__qaMapErrors || []).slice(0, 10), maxZoom: m.getMaxZoom(), minZoom: m.getMinZoom(),
      camera: m.getCameraPosition ? undefined : undefined,
    };
  })()`;
  const info = await evaluate(js);
  const shotPath = path.join(outDir, shot.name + '.png');
  const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(shotPath, Buffer.from(img.data, 'base64'));
  const rec = { name: shot.name, lng: shot.lng, lat: shot.lat, zoom: shot.zoom, hideUi: !!shot.hideUi, wallMs: Date.now() - t0, info, file: shotPath };
  report.shots.push(rec);
  console.log(`${shot.name}: z${info.zoom} rendered roads=${JSON.stringify(info.counts)} idleMs=${info.idleMs} loaded=${info.loaded}/${info.styleLoaded}/${info.tilesLoaded} src=${JSON.stringify(info.src)} types=${JSON.stringify(info.srcRoadTypes)} mapErr=${info.mapErrors.length}`);
  await sleep(150);
}
report.finishedAt = new Date().toISOString();
report.events = events;
fs.writeFileSync(path.join(outDir, 'audit-report.json'), JSON.stringify(report, null, 2));
console.log('events:', JSON.stringify(events).slice(0, 2000));
ws.close();
