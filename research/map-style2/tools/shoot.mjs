// Headless-Edge screenshots for the map-style2 demo.
//   node tools/shoot.mjs --spec <file.json> [--out <dir>] [--only id1,id2] [--base http://127.0.0.1:17361]
// Spec: { "shots": [{ id, style?, theme, center:[lng,lat], zoom, w, h, mobile?, pitch?, bearing?, waitMs?, probe?: [layerIds] }] }
// `style` is a path under styles/ (experiment variant); omitted = final data/maps/style-<theme>.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, sleep } from '../../map-render/tools/lib/cdp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const base = opt('--base', 'http://127.0.0.1:17361').replace(/\/$/, '');
const specFile = opt('--spec', path.join(ROOT, 'specs', 'final.json'));
const outDir = path.resolve(opt('--out', path.join(ROOT, 'shots')));
const only = opt('--only', '').split(',').filter(Boolean);
const spec = JSON.parse(fs.readFileSync(specFile, 'utf8').replace(/^\uFEFF/, ''));
let shots = spec.shots;
if (only.length) {
  // accept id, id:theme, or style-qualified name
  shots = shots.filter(s => only.includes(s.id) || only.includes(`${s.id}:${s.theme}`) || only.includes(`${s.style || 'final'}/${s.id}/${s.theme}`));
}
const browser = await launchBrowser({ width: 1280, height: 720 });
const report = [];
fs.mkdirSync(outDir, { recursive: true });
try {
  for (const s of shots) {
    const w = s.w || 1280, h = s.h || 720;
    const file = path.join(outDir, s.file || `${s.id}-${s.theme}${s.style ? '-' + s.style.replaceAll('/', '_') : ''}${w < 600 ? '-mobile' : ''}.png`);
    const evStart = browser.events.length;
    await browser.setViewport(w, h, 1, !!s.mobile);
    await browser.send('Page.navigate', { url: 'about:blank' });
    await sleep(120);
    const params = new URLSearchParams({ theme: s.theme, center: s.center.join(','), zoom: String(s.zoom), ui: '0' });
    if (s.style) params.set('style', s.style);
    if (s.pitch != null) params.set('pitch', String(s.pitch));
    if (s.bearing != null) params.set('bearing', String(s.bearing));
    const url = `${base}/demo.html?${params}`;
    const started = Date.now();
    await browser.navigate(url, { waitMs: 500 });
    const ok = await browser.waitFor('!!(window.__roaddeck && (window.__roaddeck.ready || window.__roaddeck.fatal || window.__roaddeck.readyStalled))', 60000, 250);
    if (!ok) console.log(`  ${s.id}-${s.theme}: timeout waiting for map`);
    await sleep(s.waitMs || 600);
    const probe = s.probe ? await browser.evaluate(`(() => { const r = window.__roaddeck; const out = {}; if (!r || !r.map) return out; for (const l of ${JSON.stringify(s.probe)}) { if (!r.map.getLayer(l)) { out[l] = 'absent'; continue; } try { out[l] = r.map.queryRenderedFeatures({ layers: [l] }).length; } catch (e) { out[l] = 'ERR'; } } return out; })()`) : undefined;
    const info = await browser.evaluate(`(() => { const r = window.__roaddeck || {}; const m = r.map; return {
      ready: !!r.ready, fatal: r.fatal || null, stalled: !!r.readyStalled, errors: r.errors || [], layers: r.layers || null,
      sources: r.sources || null, styleId: r.styleId || null, zoom: m ? m.getZoom() : null, center: m ? [m.getCenter().lng, m.getCenter().lat] : null,
      hasCanvas: !!document.querySelector('.maplibregl-canvas'), sprites: !!(m && m.style && m.style.sprite && m.style.sprite.length),
      styleLoaded: !!(m && m.isStyleLoaded()),
    }; })()`);
    const bytes = await browser.screenshot(file);
    const ms = Date.now() - started;
    const newEvents = browser.events.slice(evStart);
    const problems = newEvents.filter(e => ['error', 'warning'].includes(e.type.split('.').pop()) || e.type === 'exception' || e.type === 'netfail' || /^http[45]/.test(e.type));
    report.push({ id: s.id, theme: s.theme, style: s.style || null, file: path.relative(outDir, file), viewport: [w, h], center: s.center, zoom: s.zoom, pitch: s.pitch ?? 0,
      ready: info.ready, fatal: info.fatal, ms, bytes, layerCount: info.layers, styleLoaded: info.styleLoaded, mapErrors: info.errors, probe: probe || null,
      consoleProblems: problems.slice(0, 8).map(e => e.type + ': ' + e.text.slice(0, 200)) });
    console.log(`${s.style ? '[' + s.style + '] ' : ''}${s.id}-${s.theme}${w < 600 ? '-mobile' : ''}: ${info.ready ? 'ready' : (info.fatal ? 'FATAL ' + info.fatal : 'not-ready')} in ${ms}ms, ${(bytes / 1024).toFixed(0)}KB, layers=${info.layers}, mapErrors=${info.errors.length}, console=${problems.length}${probe ? ', probe=' + JSON.stringify(probe) : ''}`);
    if (info.errors.length) console.log('   map errors:', info.errors.slice(0, 4));
    if (info.fatal) console.log('   fatal:', info.fatal);
    if (problems.length) console.log('   console problems:', problems.slice(0, 4).map(p => p.type + ': ' + p.text.slice(0, 200)));
  }
  const reportFile = path.join(outDir, 'report.json');
  let merged = [];
  try { const old = JSON.parse(fs.readFileSync(reportFile, 'utf8')); merged = Array.isArray(old.shots) ? old.shots : []; } catch { /* none */ }
  const byFile = new Map(merged.map(r => [r.file, r]));
  for (const r of report) byFile.set(r.file, r);
  fs.writeFileSync(reportFile, JSON.stringify({ generatedAt: new Date().toISOString(), base, spec: path.relative(ROOT, specFile), shots: [...byFile.values()] }, null, 2));
} finally {
  await browser.close();
}
console.log(`done: ${report.length} shots -> ${outDir}`);
