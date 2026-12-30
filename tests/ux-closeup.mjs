// Close-up capture of the vehicle marker, with/without the pulse layer (visual diagnostic).
// Usage: node tests/ux-closeup.mjs <port> <outPrefix>
import fs from 'node:fs';
const port = Number(process.argv[2] || 9345);
const prefix = process.argv[3] || 'tests/ux-shots/closeup';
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
for (let i = 0; i < 120; i++) {
  const ok = await evaluate(`(() => { const d = window.__routeDeckDebug; return !!(d && d.app && d.app.headingUpApplied && d.app.map.getPitch() > 40 && d.app.map.areTilesLoaded() && d.app.vehicleEl); })()`).catch(() => false);
  if (ok) break;
  await sleep(300);
}
await sleep(1200);
const box = await evaluate(`(() => { const r = document.querySelector('.vehicle-marker').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
const clip = { x: Math.round(box.x - 30), y: Math.round(box.y - 30), width: Math.round(box.w + 60), height: Math.round(box.h + 60), scale: 3 };
async function shoot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, clip });
  fs.writeFileSync(`${prefix}-${name}.png`, Buffer.from(r.data, 'base64'));
  console.log('SHOT', `${prefix}-${name}.png`);
}
await shoot('pulse-on');
await evaluate(`document.querySelector('.vehicle-pulse').style.display = 'none'`);
await sleep(200);
await shoot('pulse-off');
await evaluate(`document.querySelector('.vehicle-pulse').style.display = ''`);
await evaluate(`document.querySelector('.vehicle-pulse').style.animation = 'none'`);
await evaluate(`document.querySelector('.vehicle-pulse').style.opacity = '0.45'`);
await sleep(200);
await shoot('pulse-static');
console.log(JSON.stringify({ box, clip }));
ws.close();
