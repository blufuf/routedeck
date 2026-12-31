import { RouteGraph } from "../../runtime/map-service/route-graph.mjs"; import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs"; import fs from "node:fs";
const base=process.argv[2]; const g=RouteGraph.load(base+"/local_ets2","route-graph-local_ets2");
console.log(Object.keys(g).join(","));
console.log("prefabs", !!g.prefabs, "lanes", !!g.lanes, "csr", !!g.csr, g.csr && Object.keys(g.csr));
const around=[163324,163315,163316,163343];
for(const n of around){ console.log("node",n,ets2ToLngLat(g.nodes[2*n],g.nodes[2*n+1]).map(v=>+v.toFixed(5))); let outs=[]; for(let e=0;e<g.ne;e++){ if(g.edgeA[e]===n||g.edgeB[e]===n) outs.push({e,a:g.edgeA[e],b:g.edgeB[e],f:g.edgeF[e],len:+g.edgeM[e].toFixed(1),to:g.edgeA[e]===n?g.edgeB[e]:g.edgeA[e]});} for(const o of outs.slice(0,20)) console.log(" ",JSON.stringify(o)); }
