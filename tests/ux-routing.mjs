// Verifies the "routing" gap of an in-place rebuild: old line stays, arrival does not re-fit the camera.
// Usage: node tests/ux-routing.mjs <port>
const port = Number(process.argv[2] || 9345);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find(t => t.type === 'page' && /^https?:/.test(t.url));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let nextId = 1; const pending = new Map();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.reload', { ignoreCache: true });
await sleep(2500);
const script = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const d = window.__routeDeckDebug; const app = d.app; const m = app.map;
  for (let i = 0; i < 150 && !(app.mapReady && m.isStyleLoaded() && app.headingUpApplied && m.getPitch() > 40); i++) await sleep(250);
  await sleep(800);
  try { app.socket.onclose = null; app.socket.onmessage = null; app.socket.close(); } catch {}
  clearTimeout(app.reconnectTimer);
  await sleep(300);
  const nav = app.state.navigation;
  const src = () => { const data = m.getSource('rd-route').serialize().data; const g = data.geometry ? data.geometry.coordinates : null; return g ? { count: g.length, first: g[0], last: g[g.length - 1] } : { count: 0 }; };
  const snap = () => ({ zoom: +m.getZoom().toFixed(2), pitch: +m.getPitch().toFixed(2), bearing: +m.getBearing().toFixed(2), key: app.routeKey, syncedKey: app.routeSyncedKey, line: src(), destMarker: !!app.destMarker, headingUp: app.headingUpApplied, trigger: nav.trigger, status: nav.status, active: nav.active });
  const before = snap();
  // Phase 1: the rebuild gap — active=false, route=null, status="routing".
  const route = nav.route;
  nav.active = false; nav.route = null; nav.status = 'routing'; nav.trigger = 'reroute';
  d.MapCtl.onState();
  await sleep(500);
  const during = snap();
  // Phase 2: the rebuilt route arrives (same destination/count/distance, new first + mid point).
  route.geometry[0][0] += 0.002; route.geometry[0][1] += 0.001;
  const mid = Math.floor(route.geometry.length / 2);
  route.geometry[mid][0] += 0.001; route.geometry[mid][1] += 0.001;
  nav.route = route; nav.active = true; nav.status = 'ready';
  d.MapCtl.onState();
  await sleep(1600);
  const after = snap();
  return { before, during, after, expectedFirst: route.geometry[0] };
})()`;
const out = await evaluate(script);
const changed = out.before.key !== out.after.key;
const lineUpdated = Math.abs(out.after.line.first[0] - out.expectedFirst[0]) < 1e-9 && Math.abs(out.after.line.first[1] - out.expectedFirst[1]) < 1e-9;
const keptDuringRouting = out.during.line.count === out.before.line.count && out.during.destMarker === true && out.during.key === out.before.key;
const noRefitAfterArrival = out.after.zoom >= 10.9 && Math.abs(out.after.pitch - 42) < 0.6 && out.after.headingUp === true;
console.log(JSON.stringify({ changed, lineUpdated, keptDuringRouting, noRefitAfterArrival, before: out.before, during: out.during, after: out.after }, null, 1));
ws.close();
