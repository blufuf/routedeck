// Tiny Chrome DevTools Protocol probe for automated browser checks.
// Usage: node cdp-probe.mjs <debug-port> [url-to-navigate] [wait-ms]
const port = Number(process.argv[2] || 9223);
const arg3 = process.argv[3] || '';
const navUrl = /^https?:/.test(arg3) ? arg3 : '';
const waitMs = Number((navUrl ? process.argv[4] : arg3) || 7000);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find(t => t.type === 'page' && /^https?:/.test(t.url)) ||
  targets.find(t => t.type === 'page' && !/^edge:\/\//.test(t.url));
if (!page) { console.error('NO PAGE TARGET', targets); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
const logs = [];
ws.onmessage = event => {
  const msg = JSON.parse(event.data);
  if (msg.id) {
    const p = pending.get(msg.id);
    if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
    return;
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const text = msg.params.args.map(a => a.value ?? a.description ?? a.type).join(' ');
    logs.push(`[console.${msg.params.type}] ${text}`);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    logs.push(`[exception] ${msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text}`);
  } else if (msg.method === 'Log.entryAdded') {
    logs.push(`[log.${msg.params.entry.level}] ${msg.params.entry.text} ${msg.params.entry.url || ''}`);
  }
};
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) return { error: result.exceptionDetails.text };
  return result.result.value;
}
await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__ROUTEDECK_DEBUG__ = true;' });
if (navUrl) {
  await send('Page.navigate', { url: navUrl });
} else {
  await send('Page.reload', { ignoreCache: true });
}
await sleep(waitMs);
const diagnostics = await evaluate(`(() => {
  const d = window.__routeDeckDebug;
  if (!d) return { noDebug: true, title: document.title, bodyText: document.body.innerText.slice(0, 500) };
  const map = d.app.map;
  let info = null;
  if (map) {
    let style = null; try { style = map.getStyle(); } catch (e) { style = { error: String(e) }; }
    info = {
      mapReady: d.app.mapReady, styleLoaded: map.isStyleLoaded(), loaded: map.loaded(),
      center: map.getCenter().toArray(), zoom: map.getZoom(), bearing: map.getBearing(),
      layers: style?.layers?.map(l => l.id), sources: style?.sources ? Object.keys(style.sources) : [],
      routeSource: !!map.getSource('rd-route'),
      routeLayers: !!map.getLayer('rd-route-line'),
      canvas: (() => { const c = map.getCanvas(); return { w: c.width, h: c.height }; })(),
      glyphs: style?.glyphs || '',
      pmtilesProto: d.app.pmtilesProtocolAdded === true,
      hasMapPos: d.app.state?.telemetry?.hasMapPosition,
      navActive: d.app.state?.navigation?.active,
      routeKey: d.app.routeKey,
    };
  }
  return {
    title: document.title, debug: info,
    mapError: document.querySelector('#mapError')?.textContent,
    mapErrorHidden: document.querySelector('#mapError')?.classList.contains('hidden'),
    view: d.app.view, theme: d.app.theme,
    searchText: document.querySelector('#searchTriggerText')?.textContent,
    speed: document.querySelector('#hudSpeed')?.textContent,
    musicTitle: document.querySelector('#musicTitle')?.textContent,
    errors: Array.from(document.querySelectorAll('.toast.error')).map(x => x.textContent),
  };
})()`);
console.log(JSON.stringify({ diagnostics, logs }, null, 2));
if (process.env.CDP_SHOT) {
  const fs = await import('node:fs');
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(process.env.CDP_SHOT, Buffer.from(shot.data, 'base64'));
  console.log('screenshot=' + process.env.CDP_SHOT);
}
ws.close();
