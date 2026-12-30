// Builds the MapLibre sprite sheet for POI/company icons:
//   data/maps/vendor/sprite.json, sprite.png, sprite@2x.json, sprite@2x.png
// and the source SVGs in data/maps/vendor/poi-icons/<id>.svg.
// Icons are drawn as SVG on a canvas inside headless Edge (no image libs).
//
//   node tools/build-sprites.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, sleep } from './lib/cdp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..', '..');
const OUT = path.join(ROOT, 'data', 'maps-vanilla', 'vendor');
const SVG_DIR = path.join(OUT, 'poi-icons');
const COLS = 5, SIZE = 40, PAD = 2, CELL = SIZE + PAD * 2;

// White glyphs on a coloured round badge. All coordinates in a 40x40 viewBox.
const W = 'stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"';
const ICONS = [
  { id: 'company', color: '#e0664e', glyph: `<g fill="none" ${W}><rect x="11.6" y="15.2" width="16.8" height="11.8" rx="2.2"/><path d="M16.2 15.2v-2.1a1.7 1.7 0 0 1 1.7-1.7h4.2a1.7 1.7 0 0 1 1.7 1.7v2.1"/><path d="M11.8 20.4h16.4"/><path d="M18.6 20.4v2.2h2.8v-2.2"/></g>` },
  { id: 'fuel', color: '#168f5a', glyph: `<g fill="none" ${W}><rect x="13.6" y="11.8" width="10" height="16.4" rx="1.6"/><path d="M11.6 28.2h14.4"/><rect x="16.1" y="14.2" width="5" height="4.2" rx=".6" fill="#ffffff" stroke="none"/><path d="M23.6 15.8h2.4l3 3.4v6.4a1.9 1.9 0 0 0 3.8 0v-8.4"/></g>` },
  { id: 'parking', color: '#2b78d6', glyph: `<text x="20" y="27.2" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="19.5" fill="#ffffff">P</text>` },
  { id: 'service', color: '#6b5bd2', glyph: `<g fill="none" ${W}><circle cx="20" cy="20" r="8" stroke-width="3.2" stroke-dasharray="3.5 2.8"/><circle cx="20" cy="20" r="4.1"/></g>` },
  { id: 'garage', color: '#a55b2a', glyph: `<g fill="none" ${W}><path d="M10.8 19.6 20 12l9.2 7.6"/><path d="M13.2 18.6V28h13.6v-9.4"/><path d="M16.6 28v-6.2h6.8V28"/><path d="M16.6 24.6h6.8"/></g>` },
  { id: 'dealer', color: '#c43e70', glyph: `<g fill="none" ${W}><path d="M10.6 16.6h12v9.2h-12z"/><path d="M22.6 19.1h4.1l3.2 3.4v3.3h-7.3z"/><circle cx="15.1" cy="26.8" r="1.9" fill="#c43e70"/><circle cx="25.3" cy="26.8" r="1.9" fill="#c43e70"/></g>` },
  { id: 'weigh', color: '#5f6b7a', glyph: `<g fill="none" ${W}><path d="M20 11.6v16.8M12 28.4h16M14.4 15.2h11.2"/><path d="M14.4 15.2 11.3 21.8h6.2zM25.6 15.2l-3.1 6.6h6.2z"/></g>` },
  { id: 'viewpoint', color: '#0f93a8', glyph: `<g fill="none" ${W}><rect x="11.2" y="15.2" width="17.6" height="12.2" rx="2.4"/><circle cx="20" cy="21.3" r="3.4"/><path d="M15.4 15.2l1.4-2.3h6.4l1.4 2.3"/></g>` },
  { id: 'ferry', color: '#1f6fb5', glyph: `<g fill="none" ${W}><path d="M10.8 22.2h18.4l-2.6 5.6H13.4z"/><path d="M15.4 22.2v-5.6h9.2v5.6"/><path d="M19.2 16.6v-3h1.6v3"/></g>` },
  { id: 'train', color: '#2767a8', glyph: `<g fill="none" ${W}><rect x="13" y="11.4" width="14" height="14.6" rx="3"/><path d="M13 20.8h14"/><circle cx="16.6" cy="23.2" r=".95" fill="#fff" stroke="none"/><circle cx="23.4" cy="23.2" r=".95" fill="#fff" stroke="none"/><path d="M16.2 27.6 14 30M23.8 27.6 26 30"/></g>` },
  { id: 'bus', color: '#2d7fc1', glyph: `<g fill="none" ${W}><rect x="11.4" y="11.8" width="17.2" height="14.8" rx="2.8"/><path d="M11.4 20.6h17.2"/><circle cx="15.4" cy="23.9" r=".95" fill="#fff" stroke="none"/><circle cx="24.6" cy="23.9" r=".95" fill="#fff" stroke="none"/><path d="M15.2 28.2v2M24.8 28.2v2"/></g>` },
  { id: 'landmark', color: '#c8871a', glyph: `<g fill="none" ${W}><path d="M20 11.2l3.2 6.2h-6.4z"/><path d="M16.6 17.4h6.8M14.2 28.4h11.6M17.4 17.6l-1.5 10.6M22.6 17.6l1.5 10.6"/></g>` },
  { id: 'poi', color: '#6b7280', glyph: `<circle cx="20" cy="20" r="4.6" fill="#ffffff"/>` },
];

const cellSvg = (ic) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40"><circle cx="20" cy="20" r="17.7" fill="${ic.color}" stroke="#ffffff" stroke-width="2.2" stroke-opacity="0.96"/>${ic.glyph}</svg>`;

// ---- write individual SVGs
fs.mkdirSync(SVG_DIR, { recursive: true });
for (const ic of ICONS) fs.writeFileSync(path.join(SVG_DIR, ic.id + '.svg'), cellSvg(ic) + '\n', 'utf8');

// ---- render sprite sheet in headless Edge (SVG -> <img> -> canvas)
const rows = Math.ceil(ICONS.length / COLS);
const sheetW = COLS * CELL, sheetH = rows * CELL;
const html = `<!doctype html><meta charset="utf-8"><title>sprite</title><style>html,body{margin:0;background:transparent}</style>
<script>
window.__icons = ${JSON.stringify(ICONS.map((ic, i) => ({ id: ic.id, svg: cellSvg(ic), col: i % COLS, row: Math.floor(i / COLS) })))};
window.__CELL = ${CELL}; window.__SIZE = ${SIZE}; window.__PAD = ${PAD}; window.__W = ${sheetW}; window.__H = ${sheetH};
window.__render = async (scale) => {
  const c = document.createElement('canvas'); c.width = window.__W * scale; c.height = window.__H * scale;
  const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  for (const ic of window.__icons) {
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(ic.svg);
    await img.decode();
    ctx.drawImage(img, (ic.col * window.__CELL + window.__PAD) * scale, (ic.row * window.__CELL + window.__PAD) * scale, window.__SIZE * scale, window.__SIZE * scale);
  }
  return c.toDataURL('image/png');
};
</script>`;
const browser = await launchBrowser({ width: 400, height: 300 });
try {
  const url = 'data:text/html;base64,' + Buffer.from(html, 'utf8').toString('base64');
  await browser.navigate(url);
  const ok = await browser.waitFor('typeof window.__render === "function"', 15000);
  if (!ok) throw new Error('sprite page did not load');
  for (const scale of [1, 2]) {
    const dataUrl = await browser.evaluate(`window.__render(${scale})`);
    const png = Buffer.from(String(dataUrl).split(',')[1], 'base64');
    fs.writeFileSync(path.join(OUT, scale === 1 ? 'sprite.png' : 'sprite@2x.png'), png);
    const sheet = {};
    for (const [i, ic] of ICONS.entries()) {
      sheet[ic.id] = { x: (i % COLS) * CELL + PAD, y: Math.floor(i / COLS) * CELL + PAD, width: SIZE, height: SIZE, pixelRatio: scale, sdf: false };
    }
    fs.writeFileSync(path.join(OUT, scale === 1 ? 'sprite.json' : 'sprite@2x.json'), JSON.stringify(sheet, null, 2) + '\n');
    console.log(`${scale === 1 ? 'sprite' : 'sprite@2x'}: ${sheetW * scale}x${sheetH * scale} px, ${Object.keys(sheet).length} icons`);
  }
  const errs = browser.events.filter(e => e.type.startsWith('console.error') || e.type === 'exception');
  if (errs.length) console.log('browser events:', errs);
} finally {
  await browser.close();
}
console.log('icons:', ICONS.map(i => i.id).join(', '));
