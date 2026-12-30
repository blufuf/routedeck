import fs from "node:fs";
const base = process.argv[2];
const pois = JSON.parse(fs.readFileSync(base + "/enriched/pois.geojson", "utf8"));
const kinds = {};
for (const f of pois.features) { const k = f.properties?.kind || "unknown"; kinds[k] = (kinds[k] || 0) + 1; }
console.log("pois", pois.features.length, kinds);
const style = JSON.parse(fs.readFileSync(base + "/style-dark.json", "utf8"));
console.log("style layers", style.layers.length, "sources", Object.keys(style.sources).length, "maxzoom", style.metadata["roaddeck:maxzoom"]);
const meta = JSON.parse(fs.readFileSync(base + "/enriched/roads.meta.json", "utf8"));
console.log("roads.meta", meta);
