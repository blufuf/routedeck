import fs from "node:fs";
const pois = JSON.parse(fs.readFileSync(process.argv[2] + "/enriched/pois.geojson", "utf8"));
const sample = pois.features.find(f => f.properties?.kind === "facility");
console.log(JSON.stringify(sample));
const fac = {};
for (const f of pois.features) { if (f.properties?.kind === "facility") { const k = f.properties.icon || f.properties.category || "?"; fac[k] = (fac[k] || 0) + 1; } }
console.log(JSON.stringify(fac));
