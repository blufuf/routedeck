import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2FromLngLat, ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const base=process.argv[2]; const g=RouteGraph.load(base+"/local_ets2","route-graph-local_ets2");
const fromLL=[11.091088170771986,43.692518934826936], toLL=[11.167902976810472,43.42536345560823];
const from=ets2FromLngLat(...fromLL), to=ets2FromLngLat(...toLL); console.log("from",from,"to",to,"llfrom",ets2ToLngLat(...from),"llto",ets2ToLngLat(...to));
for(const profile of ["fastest","shortest"]){ const r=g.route(from[0],from[1],to[0],to[1],{profile}); console.log(profile,r.distanceMeters,r.points.length,r.geometryMeters,r.steps.length,r.steps.slice(0,5).map(s=>({i:s.index,type:s.type,d:s.distanceMeters}))); }
