import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const g=RouteGraph.load(process.argv[2]+"/local_ets2","route-graph-local_ets2");
const r=g.route(1354.851,39177.166,10348,39929,{profile:"fastest"});
console.log("dist",r.distanceMeters,"pts",r.points.length,"steps",r.steps.length,"originSnap",r.originSnapDistance);
console.log(r.steps.map(s=>({i:s.index,t:s.type,dir:s.direction,a:+s.angleDeg.toFixed(1),d:+s.distanceMeters.toFixed(1),n:s.node,rn:s.exitNumber})));
console.log("--- points 0..45 ---");
for(let i=0;i<Math.min(50,r.points.length);i++){const p=r.points[i]; const ll=ets2ToLngLat(p.x,p.z); const deg=p.node!=null?g.degree[p.node]:null; console.log(i,"node",p.node,"deg",deg,"edge",p.edge,"x",+p.x.toFixed(1),"z",+p.z.toFixed(1),"ll",ll.map(v=>+v.toFixed(5)));}
