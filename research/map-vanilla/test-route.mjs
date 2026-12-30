import { RoadDeckMap } from "../../runtime/map-service/roaddeck-map.mjs";
const map = new RoadDeckMap({ dataDir: process.argv[2] });
console.log("cities", map.cities.length, "graph", map.graph.n, map.graph.ne);
const berlin = map.search("Berlin", { limit: 5 }).find(x => x.kind === "city");
const paris = map.search("Paris", { limit: 5 }).find(x => x.kind === "city");
const r = map.route(berlin.x, berlin.z, paris.x, paris.z);
console.log("Berlin", berlin?.name, "-> Paris", paris?.name, r ? `${(r.gameDistanceMeters/1000).toFixed(1)} km, ${r.polyline.length} pts` : "NO ROUTE");
const gd = map.search("Gdansk", { limit: 8 }).find(x => x.kind === "city");
const b = map.search("Berlin", { limit: 5 }).find(x => x.kind === "city");
const r2 = map.route(gd.x, gd.z, b.x, b.z);
console.log("Gdansk", gd?.name, "-> Berlin", b?.name, r2 ? `${(r2.gameDistanceMeters/1000).toFixed(1)} km, ${r2.polyline.length} pts` : "NO ROUTE");
const omsk = map.search("Omsk", { limit: 5 });
console.log("Omsk results", omsk.length);

