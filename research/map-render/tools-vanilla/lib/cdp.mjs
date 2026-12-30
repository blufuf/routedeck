// Tiny headless-Edge CDP driver (Node 24: global WebSocket + fetch, no deps).
// Used by build-sprites.mjs and shoot.mjs. Launches its own headless Edge with
// a throw-away profile and a free DevTools port; never touches the installed app.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

export const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

export async function launchBrowser({ width = 1280, height = 720 } = {}) {
  if (!fs.existsSync(EDGE)) throw new Error('Edge not found at ' + EDGE);
  const port = await freePort();
  const profile = path.join(os.tmpdir(), 'roaddeck-maprender-cdp-' + Date.now() + '-' + port);
  const child = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`, '--hide-scrollbars', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--disable-background-networking', '--disable-sync', '--disable-extensions', 'about:blank',
  ], { stdio: 'ignore' });
  let target = null;
  for (let i = 0; i < 120 && !target; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/list`); const j = await r.json(); target = j.find(x => x.type === 'page'); } catch { /* not ready */ }
    if (!target) await sleep(250);
  }
  if (!target) { try { child.kill(); } catch { /* ignore */ } throw new Error('DevTools target not found'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP websocket error')); });
  let nextId = 0;
  const pending = new Map(), listeners = new Map(), events = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      const text = m.params.args.map(a => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
      events.push({ type: 'console.' + m.params.type, text: text.slice(0, 800), at: Date.now() });
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails; events.push({ type: 'exception', text: (d.text + ' ' + (d.exception && d.exception.description || '')).slice(0, 900), at: Date.now() });
    } else if (m.method === 'Log.entryAdded') {
      const e = m.params.entry; events.push({ type: 'log.' + e.level, text: (e.text + ' ' + (e.url || '')).slice(0, 600), at: Date.now() });
    } else if (m.method === 'Network.loadingFailed') {
      events.push({ type: 'netfail', text: (m.params.errorText + ' ' + (m.params.type || '')).slice(0, 300), at: Date.now() });
    } else if (m.method === 'Network.responseReceived') {
      const r = m.params.response; if (r.status >= 400) events.push({ type: 'http' + r.status, text: r.url, at: Date.now() });
    }
    for (const fn of listeners.get(m.method) || []) fn(m.params);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
  const api = {
    port, events, send,
    on(method, fn) { if (!listeners.has(method)) listeners.set(method, []); listeners.get(method).push(fn); },
    async setViewport(w, h, deviceScaleFactor = 1, mobile = false) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    },
    async evaluate(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error('evaluate: ' + r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || ''));
      return r.result.value;
    },
    async waitFor(expression, timeoutMs = 30000, intervalMs = 250) {
      const started = Date.now();
      for (;;) {
        let v; try { v = await api.evaluate(expression); } catch (e) { v = undefined; }
        if (v) return v;
        if (Date.now() - started > timeoutMs) return null;
        await sleep(intervalMs);
      }
    },
    async navigate(url, { waitMs = 800, timeoutMs = 30000 } = {}) {
      await send('Page.navigate', { url });
      await sleep(waitMs);
      return api.waitFor(`document.readyState === 'complete'`, timeoutMs);
    },
    async screenshot(file) {
      const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      return fs.statSync(file).size;
    },
    async close() {
      try { await send('Browser.close'); } catch { /* ignore */ }
      try { ws.close(); } catch { /* ignore */ }
      await sleep(200);
      try { child.kill(); } catch { /* ignore */ }
    },
  };
  return api;
}
