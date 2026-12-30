// Minimal static server for the research demo (supports HTTP Range for PMTiles).
// Usage: node tools/serve-demo.mjs [--port 8787] [--root <research/map>] [--pmtiles <local_ets2.pmtiles>]
// Serves research/map at http://127.0.0.1:PORT/ and maps /local_ets2.pmtiles to the
// TruckDash PMTiles file (ROADDECK_PMTILES or %LOCALAPPDATA%/TruckDash/maps/ets2-d781b9adc913/vector/local_ets2.pmtiles).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const getOpt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const port = Number(getOpt('--port', process.env.ROADDECK_DEMO_PORT || 8787));
const root = path.resolve(getOpt('--root', path.resolve(here, '..')));
const pmtilesPath = path.resolve(getOpt('--pmtiles', process.env.ROADDECK_PMTILES ||
  path.join(process.env.LOCALAPPDATA || '.', 'TruckDash', 'maps', 'ets2-d781b9adc913', 'vector', 'local_ets2.pmtiles')));
const HOST = '127.0.0.1';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.geojson': 'application/geo+json; charset=utf-8',
  '.pbf': 'application/x-protobuf', '.pmtiles': 'application/octet-stream', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};
function sendText(res, status, text) { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text); }

const server = http.createServer((req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method Not Allowed');
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, `http://${HOST}`).pathname); } catch { return sendText(res, 400, 'Bad path'); }
    let file, stat;
    if (pathname === '/local_ets2.pmtiles') {
      file = pmtilesPath;
      if (!fs.existsSync(file)) return sendText(res, 404, `PMTiles not found: ${pmtilesPath}`);
    } else {
      if (pathname === '/') pathname = '/demo.html';
      file = path.resolve(root, '.' + pathname);
      if (!(file === root || file.startsWith(root + path.sep))) return sendText(res, 403, 'Forbidden');
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return sendText(res, 404, 'Not found: ' + pathname);
    }
    stat = fs.statSync(file);
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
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
  const url = `http://${HOST}:${server.address().port}/demo.html`;
  console.log(JSON.stringify({ event: 'listening', url, root, pmtilesPath, pid: process.pid }));
});
