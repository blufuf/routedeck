// Wheel zoom-out check: the camera must stop at the style/archive minZoom and the map must stay visible.
// Usage: node tests/ux-wheel.mjs <port> <outPng>
import fs from 'node:fs';
const port = Number(process.argv[2] || 9345);
const out = process.argv[3] || 'tests/ux-shots/desktop-wheel-zoom-floor-1280x720.png';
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
for (let i = 0; i < 150; i++) {
  const ok = await evaluate(`(() => { const d = window.__routeDeckDebug; return !!(d && d.app && d.app.mapReady && d.app.map.isStyleLoaded()); })()`).catch(() => false);
  if (ok) break;
  await sleep(300);
}
await sleep(800);
// Wait for the heading-up follow to start, then freeze follow so only the wheel changes the zoom.
for (let i = 0; i < 100; i++) {
  const up = await evaluate(`(() => { const d = window.__routeDeckDebug; return !!(d.app.headingUpApplied && d.app.map.getPitch() > 40); })()`).catch(() => false);
  if (up) break;
  await sleep(300);
}
await evaluate(`window.__routeDeckDebug.app.suppressFollowUntil = Date.now() + 60000`);
const before = await evaluate(`(() => { const m = window.__routeDeckDebug.app.map; return { zoom: m.getZoom(), minZoom: m.getMinZoom(), pitch: m.getPitch(), bearing: m.getBearing() }; })()`);
for (let i = 0; i < 32; i++) {
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 360, deltaX: 0, deltaY: 1000, modifiers: 0 });
  await sleep(120);
}
await sleep(1500);
const after = await evaluate(`(() => { const d = window.__routeDeckDebug; const m = d.app.map; const feats = m.queryRenderedFeatures(); const counts = {}; for (const f of feats) counts[f.source] = (counts[f.source] || 0) + 1; return { zoom: +m.getZoom().toFixed(3), minZoom: m.getMinZoom(), pitch: +m.getPitch().toFixed(1), bearing: +m.getBearing().toFixed(1), loaded: m.loaded(), tilesLoaded: m.areTilesLoaded(), featureCounts: counts, canvas: { w: m.getCanvas().width, h: m.getCanvas().height } }; })()`);
const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log(JSON.stringify({ before, after, wheelZoomFloorOk: after.zoom >= after.minZoom - 0.001 && after.minZoom >= 2 }, null, 1));
ws.close();
