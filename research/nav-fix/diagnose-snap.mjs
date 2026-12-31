import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2FromLngLat, ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const g=RouteGraph.load(process.argv[2]+"/local_ets2","route-graph-local_ets2");
for(const [name,x,z] of [["current",1354.851,39177.166],["origin",1472.828,39200.492],["dest",10348,39929]]) {
  const snap=g.nearestNode(x,z,{real:true});
  const ll=ets2ToLngLat(x,z);
  const back=ets2FromLngLat(ll[0],ll[1]);
  console.log(name,"input",x,z,"ll",ll,"back",back,"snap",snap,"snapLL",snap?ets2ToLngLat(snap.x,snap.z):null);
}
const r=g.route(1354.851,39177.166,10348,39929,{profile:"fastest"});
console.log("route from current: dist",r&&r.distanceMeters,"originSnap",r&&r.originSnapDistance,"snappedStart",r&&r.snappedStart,"points",r&&r.points.length,"steps",r&&r.steps&&r.steps.length);
if(r&&r.points&&r.points.length){ console.log("first pts",r.points.slice(0,4).map(p=>({x:+p.x.toFixed(1),z:+p.z.toFixed(1),node:p.node}))); }
console.log("nearestNode fn:", g.nearestNode.toString().slice(0,500));
