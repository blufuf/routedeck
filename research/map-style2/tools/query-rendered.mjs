// One-off: open the demo with a given style and query rendered features per layer.
//   node tools/query-rendered.mjs <style> <theme> <lng,lat> <zoom> <layer1,layer2,...>
import { launchBrowser, sleep } from '../../map-render/tools/lib/cdp.mjs';
const [style, theme, center, zoom, layersArg] = process.argv.slice(2);
const layers = layersArg.split(',');
const browser = await launchBrowser({ width: 1280, height: 720 });
try {
  await browser.setViewport(1280, 720, 1, false);
  const url = `http://127.0.0.1:17361/demo.html?theme=${theme}&center=${center}&zoom=${zoom}&ui=0&style=${style}`;
  await browser.navigate(url, { waitMs: 500 });
  await browser.waitFor('!!(window.__roaddeck && (window.__roaddeck.ready || window.__roaddeck.fatal || window.__roaddeck.readyStalled))', 60000, 250);
  await sleep(600);
  const res = await browser.evaluate(`(() => { const r = window.__roaddeck; const m = r.map; const out = {}; for (const l of ${JSON.stringify(layers)}) { if (!m.getLayer(l)) { out[l] = 'absent'; continue; } const fs = m.queryRenderedFeatures({ layers: [l] }); const stats = {}; for (const f of fs) { const k = JSON.stringify(f.properties && (f.properties.roadType ?? f.properties.roadtype ?? f.properties.c ?? f.properties.type)); stats[k] = (stats[k] || 0) + 1; } out[l] = { count: fs.length, props: stats, sample: fs.slice(0, 2).map(f => f.properties) }; } return { zoom: m.getZoom(), errors: r.errors.slice(0, 3), out }; })()`);
  console.log(JSON.stringify(res, null, 1));
} finally { await browser.close(); }
