import fs from "node:fs";
const base = process.argv[2];
const cities = JSON.parse(fs.readFileSync(base + "/enriched/cities.geojson", "utf8")).features;
const ams = cities.find(f => /amsterdam/i.test(f.properties?.name || ""));
console.log("Amsterdam", JSON.stringify(ams));
const pois = JSON.parse(fs.readFileSync(base + "/enriched/pois.geojson", "utf8")).features;
const [lng, lat] = ams.geometry.coordinates;
const near = pois.map(f => ({f, p: f.properties, c: f.geometry.coordinates, d: Math.hypot((f.geometry.coordinates[0]-lng)*Math.cos(lat*Math.PI/180), f.geometry.coordinates[1]-lat)})).filter(x => x.p.kind === "company" || x.p.icon === "fuel" || x.p.icon === "parking" || x.p.icon === "bus").sort((a,b)=>a.d-b.d).slice(0,12);
for (const x of near) console.log(x.p.kind, x.p.icon||"", x.p.name||x.p.label||"", x.c, x.d.toFixed(4));
