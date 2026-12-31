import { RouteGraph } from "../../runtime/map-service/route-graph.mjs"; import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs"; import fs from "node:fs";
const base=process.argv[2]; const g=RouteGraph.load(base+"/local_ets2","route-graph-local_ets2");
for(const n of [50249,50250,50253,50272,50275,50276,50277]) { const [lng,lat]=ets2ToLngLat(g.nodes[2*n],g.nodes[2*n+1]); console.log(n, [lng.toFixed(5),lat.toFixed(5)]); }
