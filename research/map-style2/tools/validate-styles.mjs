// Sanity-check the generated styles: layer ids unique, layer sources exist,
// data-driven icon ids exist in the sprite, metadata flags present, files exist.
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const MAPS = path.join(ROOT, 'data', 'maps');
const sprite = JSON.parse(fs.readFileSync(path.join(MAPS, 'vendor', 'sprite.json'), 'utf8'));
for (const theme of ['dark', 'light']) {
  const f = path.join(MAPS, `style-${theme}.json`);
  const s = JSON.parse(fs.readFileSync(f, 'utf8'));
  const ids = new Set(); const dup = []; const missing = [];
  for (const l of s.layers) {
    if (ids.has(l.id)) dup.push(l.id); ids.add(l.id);
    if (l.source && !s.sources[l.source]) missing.push(`${l.id} -> ${l.source}`);
    const icon = l.layout && l.layout['icon-image'];
    if (icon && typeof icon === 'string' && !sprite[icon]) missing.push(`${l.id} icon ${icon}`);
    if (icon && Array.isArray(icon) && icon[0] === 'match') for (const v of icon.slice(2)) if (typeof v === 'string' && !['ferry', 'train'].includes(v) && !sprite[v]) missing.push(`${l.id} icon ${v}`);
  }
  const srcPaths = Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, (v.url || v.data || '').replace('__MAPS__/', '')]));
  const absent = Object.entries(srcPaths).filter(([k, p]) => !p.startsWith('pmtiles://') && !fs.existsSync(path.join(MAPS, p)));
  console.log(`\n${theme}: layers=${s.layers.length} sources=${Object.keys(s.sources).length} size=${(fs.statSync(f).size / 1024).toFixed(1)}KB`);
  console.log('  duplicate layer ids:', dup.length ? dup : 'none');
  console.log('  layers with unknown source / icon:', missing.length ? missing : 'none');
  console.log('  sources:', Object.keys(s.sources).join(', '));
  console.log('  geojson sources missing on disk:', absent.length ? absent : 'none');
  console.log('  metadata:', JSON.stringify(Object.fromEntries(Object.entries(s.metadata).filter(([k]) => k !== 'roaddeck:notes'))));
}
