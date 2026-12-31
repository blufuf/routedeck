import { RouteGraph } from "../../runtime/map-service/route-graph.mjs"; import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const g=RouteGraph.load(process.argv[2]+"/local_ets2","route-graph-local_ets2");
const nodes=[163315,163324,163343,163337,163314,163332,163316,163320];
for(const n of nodes){ const ll=ets2ToLngLat(g.nodes[2*n],g.nodes[2*n+1]).map(v=>+v.toFixed(5)); let outs=[]; for(let e=0;e<g.ne;e++){ const a=g.edgeA[e],b=g.edgeB[e]; if(a!==n&&b!==n) continue; outs.push({e,to:a===n?b:a,f:g.edgeF[e],len:+g.edgeM[e].toFixed(1)}); } console.log(n,ll,JSON.stringify(outs)); }
