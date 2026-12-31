import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const g=RouteGraph.load(process.argv[2]+"/local_ets2","route-graph-local_ets2");
console.log("nodes/edges",g.n,g.ne,"midpoints",g.nMid,"edges with mids avg", (g.nMid/g.ne).toFixed(2));
let hist={}; for(let e=0;e<g.ne;e++){const c=g.midOff[e+1]-g.midOff[e]; hist[c]=(hist[c]||0)+1;} console.log("mid count hist",hist);
for(const n of [163549,163550,163585,163632]){ const idx=[]; for(let e=0;e<g.ne;e++) if(g.edgeA[e]===n||g.edgeB[e]===n) idx.push(e); const ll=ets2ToLngLat(g.nodes[2*n],g.nodes[2*n+1]); console.log("node",n,"deg",g.degree[n],"ll",ll.map(v=>+v.toFixed(5)),"edges",idx.map(e=>({e,to:g.edgeA[e]===n?g.edgeB[e]:g.edgeA[e],len:+g.edgeM[e].toFixed(1),mids:g.midOff[e+1]-g.midOff[e]}))); }
const r=g.route(1354.851,39177.166,10348,39929,{profile:"fastest"});
console.log("steps",r.steps.map(s=>({i:s.index,t:s.type,dir:s.direction,a:+s.angleDeg.toFixed(1),d:+s.distanceMeters.toFixed(0),n:s.node,rn:s.exitNumber})));
console.log("--- pts 0..40 ---"); for(let i=0;i<Math.min(42,r.points.length);i++){const p=r.points[i]; const ll=ets2ToLngLat(p.x,p.z); console.log(i,"node",p.node,"deg",p.node!=null?g.degree[p.node]:"-","edge",p.edge,"x",+p.x.toFixed(1),"z",+p.z.toFixed(1));}
