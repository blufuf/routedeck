import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
const g=RouteGraph.load(process.argv[2]+"/local_ets2","route-graph-local_ets2");
const r=g.route(1472.828,39200.492,10348,39929,{profile:"fastest"});
console.log("dist",r.distanceMeters,"pts",r.points.length,"steps",r.steps.length);
console.log(r.steps.slice(0,40).map(s=>({i:s.index,t:s.type,dir:s.direction,a:s.angleDeg,d:+s.distanceMeters.toFixed(0),n:s.node,rn:s.exitNumber})));
