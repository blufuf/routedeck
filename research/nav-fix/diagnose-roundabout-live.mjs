import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2FromLngLat, ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const g=RouteGraph.load(process.argv[2]+"/local_ets2","route-graph-local_ets2");
const from=[685.3,39517.0], to=[899,41060];
const r=g.route(from[0],from[1],to[0],to[1],{profile:"fastest"});
console.log("dist",r.distanceMeters,"geom",r.geometryMeters,"pts",r.points.length,"steps",r.steps.map(s=>({i:s.index,t:s.type,dir:s.direction,a:s.angleDeg,d:s.distanceMeters,n:s.node,rn:s.exitNumber})));
for(let i=0;i<Math.min(r.points.length,70);i++){const p=r.points[i]; if(i>=28&&i<=52) console.log(i, "node",p.node,"deg",p.node!=null?(g.degree?.[p.node]??"?"):"-", "edge",p.edge,"ll",ets2ToLngLat(p.x,p.z).map(v=>+v.toFixed(5)));}
console.log("graph keys",Object.keys(g));
// print edges for nodes around 30..45
const nodes=[]; for(let i=28;i<=52;i++){ if(r.points[i].node!=null) nodes.push(r.points[i].node); }
console.log("nodes",nodes);
