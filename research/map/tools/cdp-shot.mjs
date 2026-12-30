// Headless Edge screenshot via CDP with real waiting for map load (dev verification helper).
// Usage: node tools/cdp-shot.mjs <url> <out.png> [waitMs]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const url = process.argv[2]; const out = process.argv[3]; const waitMs = Number(process.argv[4] || 30000);
if (!url || !out) { console.error('usage: node tools/cdp-shot.mjs <url> <out.png> [waitMs]'); process.exit(2); }
const edge = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9300 + Math.floor(Math.random() * 300);
const profile = path.join(os.tmpdir(), 'roaddeck-edge-cdp-' + Date.now());
const child = spawn(edge, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,800', '--hide-scrollbars', '--enable-unsafe-swiftshader', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function getTarget() {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/list`); const j = await r.json(); const t = j.find(x => x.type === 'page'); if (t) return t; } catch { /* not ready */ }
    await sleep(250);
  }
  throw new Error('DevTools target not found');
}
let ws;
try {
  const target = await getTarget();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = (e) => rej(new Error('ws error')); });
  let nextId = 0; const pending = new Map(); const events = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      const text = m.params.args.map(a => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
      if (/error|warn|demo|fail/i.test(text) || m.params.type === 'error' || m.params.type === 'warning') events.push(`[console.${m.params.type}] ${text.slice(0, 500)}`);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails; events.push(`[exception] ${d.text} ${d.exception && d.exception.description ? d.exception.description.slice(0, 500) : ''}`);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  const started = Date.now(); let status = ''; let loaded = false; let lastChange = Date.now();
  while (Date.now() - started < waitMs) {
    await sleep(500);
    try {
      const r = await send('Runtime.evaluate', { expression: `(() => { const s = document.getElementById('status'); const m = window.__roaddeckDemo; return { status: s ? s.innerText : null, loaded: !!(m && m.loaded && m.loaded()), hasCanvas: !!document.querySelector('.maplibregl-canvas') }; })()`, returnByValue: true });
      const v = r.result.value || {};
      if (v.status !== status) { status = v.status; lastChange = Date.now(); console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] status: ${String(status).replace(/\n/g, ' | ')}`); }
      loaded = !!v.loaded || !!(status && !/Загрузка карты/.test(status));
      if (loaded && Date.now() - lastChange > 2500) break;
    } catch (e) { console.log('evaluate failed:', e.message); }
  }
  await sleep(2500);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log(`screenshot saved: ${out} (${fs.statSync(out).size} bytes), final status: ${String(status).replace(/\n/g, ' | ')}`);
  if (events.length) { console.log('--- browser events ---'); for (const e of events.slice(0, 30)) console.log(e); }
  try { await send('Browser.close'); } catch { /* ignore */ }
} finally {
  try { if (ws) ws.close(); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
}
