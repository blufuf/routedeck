// Evaluate the contents of a JS file in the current page of a CDP-enabled Edge (test helper).
// Usage: node tests/ux-eval.mjs <debugPort> <expression.js>
// Optional env: UX_WIDTH/UX_HEIGHT (+ UX_MOBILE=1) set device metrics for this CDP session,
//               UX_WAIT=<ms> wait before the screenshot, UX_SHOT=<file.png>, UX_RELOAD=1.
import fs from 'node:fs';
const port = Number(process.argv[2] || 9345);
const file = process.argv[3];
if (!file) { console.error('usage: node ux-eval.mjs <port> <expression.js>'); process.exit(2); }
const expression = fs.readFileSync(file, 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find(t => t.type === 'page' && /^https?:/.test(t.url)) || targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let nextId = 1; const pending = new Map();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
if (process.env.UX_WIDTH) {
  const width = Number(process.env.UX_WIDTH), height = Number(process.env.UX_HEIGHT || 720), mobile = process.env.UX_MOBILE === '1';
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}
if (process.env.UX_RELOAD === '1') { await send('Page.reload', { ignoreCache: true }); await sleep(2500); }
const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
if (r.exceptionDetails) { console.error('EXCEPTION', r.exceptionDetails.exception?.description || r.exceptionDetails.text); process.exitCode = 1; }
else console.log(JSON.stringify(r.result.value, null, 1));
if (process.env.UX_WAIT) await sleep(Number(process.env.UX_WAIT));
if (process.env.UX_SHOT) {
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(process.env.UX_SHOT, Buffer.from(shot.data, 'base64'));
  console.log('SHOT ' + process.env.UX_SHOT);
}
ws.close();
