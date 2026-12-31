import { RouteGraph, decodePrefabsBin } from "../../runtime/map-service/route-graph.mjs";
import fs from "node:fs";
const base=process.argv[2]; const g=RouteGraph.load(base+"/local_ets2","route-graph-local_ets2"); const ids=[50250,50275,50272,50276,50249,50277,50253];
for(const n of ids) console.log(n, g.nodes[2*n], g.nodes[2*n+1]);
const d=(a,b)=>Math.hypot(g.nodes[2*a]-g.nodes[2*b],g.nodes[2*a+1]-g.nodes[2*b+1]);
console.log("d 50250-50276",d(50250,50276),"d 50275-50272",d(50275,50272),"min",Math.min(d(50250,50272),d(50250,50276),d(50275,50272),d(50275,50276)));
