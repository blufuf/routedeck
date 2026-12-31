import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const g=RouteGraph.load(process.argv[2]+"/local_ets2","route-graph-local_ets2");
const r=g.route(131,38677.2,10348,39929,{profile:"fastest"});
function hav(a,b){const R=6371000; const la1=a[1]*Math.PI/180,la2=b[1]*Math.PI/180,dla=(b[1]-a[1])*Math.PI/180,dlo=(b[0]-a[0])*Math.PI/180; const h=Math.sin(dla/2)**2+Math.cos(la1)*Math.cos(la2)*Math.sin(dlo/2)**2; return 2*R*Math.asin(Math.sqrt(h));}
let len=0; for(let i=1;i<r.points.length;i++){len+=hav(ets2ToLngLat(r.points[i-1].x,r.points[i-1].z),ets2ToLngLat(r.points[i].x,r.points[i].z));}
console.log("points",r.points.length,"graph distanceMeters",r.distanceMeters,"gameDistanceMeters",r.gameDistanceMeters,"gameKm",r.gameKm,"geometry haversine",len,"display/geom",r.gameDistanceMeters/len);
let disp=r.gameDistanceMeters; console.log("demo at 28m/s along geometry => display rate m/s",28*disp/len,"km/h",28*disp/len*3.6);
console.log("demo route length if display 256km -> geometry",len);
