import fs from "node:fs";
const base = process.argv[2];
const cities = JSON.parse(fs.readFileSync(base + "/enriched/cities.geojson", "utf8")).features;
const fl = cities.find(f => /firenze|florence/i.test((f.properties?.ascii || "") + " " + (f.properties?.name || "")));
console.log("Florence", fl && fl.geometry.coordinates, fl && fl.properties);
const pois = JSON.parse(fs.readFileSync(base + "/enriched/pois.geojson", "utf8")).features;
const ikea = pois.filter(f => /ikea/i.test(String(f.properties?.name || "")));
console.log("IKEA count", ikea.length);
for (const f of ikea) console.log(f.properties, f.geometry.coordinates);
