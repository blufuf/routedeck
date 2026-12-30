// Runs arbitrary JS in the current Edge DevTools tab and optionally captures a screenshot.
// Environment: CDP_PORT (default 9223), CDP_EVAL, CDP_SHOT, CDP_WAIT, CDP_WIDTH, CDP_HEIGHT, CDP_MOBILE=1, CDP_RELOAD=1
const port = Number(process.env.CDP_PORT || 9223);
const waitMs = Number(process.env.CDP_WAIT || 800);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fs = await import('node:fs');
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find(t => t.type === 'page' && /^https?:/.test(t.url));
if (!page) { console.error('NO HTTP PAGE TARGET'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 1; const pending = new Map(); const logs = [];
ws.onmessage = event => {
  const msg = JSON.parse(event.data);
  if (msg.id) { const p = pending.get(msg.id); if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); } return; }
  if (msg.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') logs.push('ERROR ' + msg.params.args.map(a => a.value ?? a.description).join(' '));
};
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
function send(method, params = {}) { const id = nextId++; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result.value;
}
await send('Runtime.enable'); await send('Page.enable');
if (process.env.CDP_WIDTH) {
  const width = Number(process.env.CDP_WIDTH), height = Number(process.env.CDP_HEIGHT || 844);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: Number(process.env.CDP_DPR || 1), mobile: process.env.CDP_MOBILE === '1' });
  if (process.env.CDP_MOBILE === '1') await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}
if (process.env.CDP_RELOAD === '1') { await send('Page.reload', { ignoreCache: true }); await sleep(2500); }
if (process.env.CDP_EVAL) {
  const result = await evaluate(process.env.CDP_EVAL);
  console.log('eval=' + JSON.stringify(result));
}
await sleep(waitMs);
if (process.env.CDP_SHOT) {
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(process.env.CDP_SHOT, Buffer.from(shot.data, 'base64'));
  console.log('screenshot=' + process.env.CDP_SHOT);
}
if (logs.length) console.log(logs.join('\n'));
ws.close();
