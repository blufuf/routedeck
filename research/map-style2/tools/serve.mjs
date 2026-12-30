// Dev server for map-style2 (separate from the app on port 17321).
//   node tools/serve.mjs [--port 17361]
// /            research/map-style2/demo.html
// /styles/...  research/map-style2/styles/...   (experiment style variants)
// /maps/...    data/maps/...                    (real data, Range supported)
// /libs/...    research/map/vendor/...          (MapLibre + PMTiles bundles)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEMO_ROOT = path.resolve(here, '..');
const ROOT = path.resolve(DEMO_ROOT, '..', '..');
const MAPS = path.join(ROOT, 'data', 'maps');
const STYLES = path.join(DEMO_ROOT, 'styles');
const LIBS = path.join(ROOT, 'research', 'map', 'vendor');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const port = Number(opt('--port', process.env.ROADSTYLE2_PORT || 17361));
const HOST = '127.0.0.1';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.geojson': 'application/geo+json; charset=utf-8',
  '.pbf': 'application/x-protobuf', '.pmtiles': 'application/octet-stream', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};
const sendText = (res, status, text) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text); };

const server = http.createServer((req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method Not Allowed');
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, `http://${HOST}`).pathname); } catch { return sendText(res, 400, 'Bad path'); }
    let file;
    if (pathname === '/' || pathname === '/demo.html') file = path.join(DEMO_ROOT, 'demo.html');
    else if (pathname.startsWith('/maps/')) {
      file = path.resolve(MAPS, '.' + pathname.slice('/maps'.length));
      if (!(file === MAPS || file.startsWith(MAPS + path.sep))) return sendText(res, 403, 'Forbidden');
    } else if (pathname.startsWith('/styles/')) {
      file = path.resolve(STYLES, '.' + pathname.slice('/styles'.length));
      if (!(file === STYLES || file.startsWith(STYLES + path.sep))) return sendText(res, 403, 'Forbidden');
    } else if (pathname.startsWith('/libs/')) {
      file = path.resolve(LIBS, '.' + pathname.slice('/libs'.length));
      if (!(file === LIBS || file.startsWith(LIBS + path.sep))) return sendText(res, 403, 'Forbidden');
    } else if (pathname.startsWith('/demo-assets/')) {
      file = path.resolve(DEMO_ROOT, '.' + pathname.slice('/demo-assets'.length));
      if (!(file === DEMO_ROOT || file.startsWith(DEMO_ROOT + path.sep))) return sendText(res, 403, 'Forbidden');
    } else return sendText(res, 404, 'Not found: ' + pathname);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return sendText(res, 404, 'Not found: ' + pathname);
    const stat = fs.statSync(file);
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const baseHeaders = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (!m || (m[1] === '' && m[2] === '')) { res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
      let start, end;
      if (m[1] === '') { const suffix = Number(m[2]); start = Math.max(0, stat.size - suffix); end = stat.size - 1; }
      else { start = Number(m[1]); end = m[2] === '' ? stat.size - 1 : Math.min(Number(m[2]), stat.size - 1); }
      if (start > end || start >= stat.size) { res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
      res.writeHead(206, { ...baseHeaders, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { ...baseHeaders, 'Content-Length': stat.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    }
  } catch (e) {
    if (!res.headersSent) sendText(res, 500, 'Server error: ' + e.message); else res.end();
  }
});
server.on('error', (e) => { console.error('server error:', e.message); process.exit(1); });
server.listen(port, HOST, () => {
  console.log(JSON.stringify({ event: 'listening', url: `http://${HOST}:${server.address().port}/demo.html`, port: server.address().port, maps: MAPS, styles: STYLES, libs: LIBS, pid: process.pid }));
});
