// Headless-Edge screenshots of the map-render demo (~/shots/*.png).
//   node tools/shoot.mjs [--only id1,id2] [--base http://127.0.0.1:17351]
// Requires tools/serve.mjs running on the same port (separate from the app).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, sleep } from './lib/cdp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const SHOTS = path.join(ROOT, 'shots');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const base = opt('--base', 'http://127.0.0.1:17351').replace(/\/$/, '');
const only = opt('--only', '');
const W = 1280, H = 720, MW = 390, MH = 844;

// id, theme, center [lng, lat], zoom, viewport, optional ui/pitch
const SHOTS_SPEC = [
  { id: 'europe-z4', theme: 'dark', center: [10.5, 50.5], zoom: 4, w: W, h: H },
  { id: 'europe-z4', theme: 'light', center: [10.5, 50.5], zoom: 4, w: W, h: H },
  // central Germany (Leipzig/Dresden/Erfurt/Halle area): a dense mid-zoom view
  { id: 'germany-z8', theme: 'dark', center: [11.4, 51.3], zoom: 8, w: W, h: H },
  { id: 'germany-z8', theme: 'light', center: [11.4, 51.3], zoom: 8, w: W, h: H },
  // NOTE: game coordinates, not real-world ones — ETS2 Germany/Poland are shifted:
  // Frankfurt am Main is at 8.40,50.26 and Gdańsk at 18.369,54.497 in the game projection.
  { id: 'frankfurt-z13', theme: 'dark', center: [8.40, 50.26], zoom: 13, w: W, h: H },
  { id: 'frankfurt-z13', theme: 'light', center: [8.40, 50.26], zoom: 13, w: W, h: H },
  { id: 'gdansk-z13', theme: 'dark', center: [18.369, 54.497], zoom: 13, w: W, h: H },
  { id: 'gdansk-z13', theme: 'light', center: [18.369, 54.497], zoom: 13, w: W, h: H },
  { id: 'minzoom-z2', theme: 'dark', center: [10.5, 50.5], zoom: 2, w: W, h: H },
  { id: 'minzoom-z2', theme: 'light', center: [10.5, 50.5], zoom: 2, w: W, h: H },
  { id: 'extra-minzoom-z3', theme: 'dark', center: [10.5, 50.5], zoom: 3, w: W, h: H },
  { id: 'extra-minzoom-z25', theme: 'dark', center: [10.5, 50.5], zoom: 2.5, w: W, h: H },
  // extra QA views (not required but useful): graph/vendor hand-over at z8, overzoom at z15, wide region z10
  { id: 'extra-boundary-z8-berlin', theme: 'dark', center: [13.2, 52.3], zoom: 8, w: W, h: H },
  { id: 'extra-frankfurt-z10', theme: 'dark', center: [8.40, 50.26], zoom: 10, w: W, h: H },
  { id: 'extra-frankfurt-z11', theme: 'dark', center: [8.40, 50.26], zoom: 11, w: W, h: H },
  { id: 'extra-frankfurt-z12', theme: 'dark', center: [8.40, 50.26], zoom: 12, w: W, h: H },
  { id: 'extra-gdansk-z12', theme: 'dark', center: [18.369, 54.497], zoom: 12, w: W, h: H },
  { id: 'extra-gdansk-z11', theme: 'dark', center: [18.369, 54.497], zoom: 11, w: W, h: H },
  { id: 'extra-gdansk-z10', theme: 'dark', center: [18.369, 54.497], zoom: 10, w: W, h: H },
  { id: 'extra-frankfurt-z15', theme: 'dark', center: [8.40, 50.26], zoom: 15, w: W, h: H },
  { id: 'extra-berlin-z10', theme: 'light', center: [12.717, 52.68], zoom: 10, w: W, h: H },
  { id: 'mobile-europe', theme: 'dark', center: [10.5, 50.5], zoom: 2.6, w: MW, h: MH, mobile: true, ui: 0 },
  { id: 'mobile-frankfurt', theme: 'dark', center: [8.40, 50.26], zoom: 13, w: MW, h: MH, mobile: true, ui: 0 },
  { id: 'mobile-frankfurt', theme: 'light', center: [8.40, 50.26], zoom: 13, w: MW, h: MH, mobile: true, ui: 0 },
  { id: 'mobile-gdansk', theme: 'light', center: [18.369, 54.497], zoom: 13, w: MW, h: MH, mobile: true, ui: 0 },
  { id: 'mobile-ui', theme: 'dark', center: [10.5, 50.5], zoom: 4, w: MW, h: MH, mobile: true, ui: 1 },
];
const spec = only ? SHOTS_SPEC.filter(s => only.split(',').includes(s.id) || only.split(',').includes(s.id + '-' + s.theme)) : SHOTS_SPEC;

const browser = await launchBrowser({ width: W, height: H });
const report = [];
fs.mkdirSync(SHOTS, { recursive: true });
try {
  for (const s of spec) {
    const file = path.join(SHOTS, `${s.id}-${s.theme}${s.w === MW ? '-mobile' : ''}.png`);
    const evStart = browser.events.length;
    await browser.setViewport(s.w, s.h, 1, !!s.mobile);
    // reload from scratch so MSAA/WebGL canvas size matches and no stale map is reused
    await browser.send('Page.navigate', { url: 'about:blank' });
    await sleep(150);
    const params = new URLSearchParams({ theme: s.theme, center: s.center.join(','), zoom: String(s.zoom), ui: String(s.ui || 0) });
    const url = `${base}/demo.html?${params}`;
    const started = Date.now();
    await browser.navigate(url, { waitMs: 600 });
    const ok = await browser.waitFor('!!(window.__roaddeck && (window.__roaddeck.ready || window.__roaddeck.fatal || window.__roaddeck.readyStalled))', 45000, 300);
    if (!ok) console.log(`  ${s.id}-${s.theme}: timeout waiting for map`);
    await sleep(s.readyExtraMs || 700);
    const info = await browser.evaluate(`(() => { const r = window.__roaddeck || {}; const m = r.map; return {
      ready: !!r.ready, fatal: r.fatal || null, stalled: !!r.readyStalled, errors: r.errors || [], layers: r.layers || null,
      sources: r.sources || null, zoom: m ? m.getZoom() : null, center: m ? [m.getCenter().lng, m.getCenter().lat] : null,
      hasCanvas: !!document.querySelector('.maplibregl-canvas'), sprites: !!(m && m.style && m.style.sprite && m.style.sprite.length),
      styleLoaded: !!(m && m.isStyleLoaded()),
    }; })()`);
    const bytes = await browser.screenshot(file);
    const ms = Date.now() - started;
    const newEvents = browser.events.slice(evStart);
    const problems = newEvents.filter(e => ['error', 'warning'].includes(e.type.split('.').pop()) || e.type === 'exception' || e.type === 'netfail' || /^http[45]/.test(e.type));
    report.push({ id: s.id, theme: s.theme, file: path.basename(file), url, viewport: [s.w, s.h], center: s.center, zoom: s.zoom, ready: info.ready, fatal: info.fatal, ms, bytes, layerCount: info.layers, styleLoaded: info.styleLoaded,
      mapErrors: info.errors, consoleProblems: problems.slice(0, 12), sources: info.sources });
    console.log(`${s.id}-${s.theme}${s.w === MW ? '-mobile' : ''}: ${info.ready ? 'ready' : (info.fatal ? 'FATAL ' + info.fatal : 'not-ready')} in ${ms}ms, ${bytes} bytes, layers=${info.layers}, mapErrors=${info.errors.length}, consoleProblems=${problems.length}`);
    if (info.errors.length) console.log('   map errors:', info.errors.slice(0, 5));
    if (problems.length) console.log('   console problems:', problems.slice(0, 5));
  }
  // merge into an existing report so partial runs (--only) do not drop entries
  const reportFile = path.join(SHOTS, 'report.json');
  let merged = [];
  try {
    const old = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    merged = Array.isArray(old.shots) ? old.shots : [];
  } catch { /* no previous report */ }
  const byFile = new Map(merged.map(r => [r.file, r]));
  for (const r of report) byFile.set(r.file, r);
  fs.writeFileSync(reportFile, JSON.stringify({ generatedAt: new Date().toISOString(), base, shots: [...byFile.values()] }, null, 2));
} finally {
  await browser.close();
}
console.log(`done: ${report.length} shots -> ${SHOTS}`);
