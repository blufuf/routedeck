import fs from "node:fs";
const cities = JSON.parse(fs.readFileSync(process.argv[2] + "/data/maps/enriched/cities.geojson", "utf8")).features;
for (const f of cities) if (/frankfurt|bruxelles|brussels|amsterdam|eindhoven|münchen|munchen/i.test(f.properties.name)) console.log(f.properties.name, f.geometry.coordinates);
