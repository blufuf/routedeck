import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2FromLngLat, ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const base=process.argv[2];
const g=RouteGraph.load(base+"/local_ets2","route-graph-local_ets2");
const fromLL=[11.091088170771986,43.692518934826936], toLL=[11.167902976810472,43.42536345560823];
const from=ets2FromLngLat(...fromLL), to=ets2FromLngLat(...toLL);
const r=g.route(from[0],from[1],to[0],to[1],{profile:"fastest"});
console.log("route dist",r.distanceMeters,"points",r.points.length,"steps",r.steps.length);
console.log(r.steps.map(s=>({i:s.index,type:s.type,dir:s.direction,angle:s.angleDeg,d:s.distanceMeters,node:s.node})));
// nearest point to vehicle
let best=0,bd=Infinity; for(let i=0;i<r.points.length;i++){const p=r.points[i];const d=(p.x-from[0])**2+(p.z-from[1])**2;if(d<bd){bd=d;best=i;}}
console.log("nearest idx",best,"dist",Math.sqrt(bd));
let prevHeading=null; let rows=[];
for(let i=best;i<Math.min(r.points.length,best+180);i++){const p=r.points[i]; const n=p.node; const deg=n!=null?g.degree?.[n]:null; const h=p.i>0?null:null; rows.push({i,node:n,edge:p.edge,deg:p.node!=null? (g.degree?g.degree[p.node]:null):null,ll:ets2ToLngLat(p.x,p.z).map(v=>+v.toFixed(5))});}
// print only degree>=3 nodes and select every 20th point
console.log("degree>=3 nodes in next 180:"); for(const row of rows){ if(row.node!=null && row.deg>=3) console.log(JSON.stringify(row)); }
console.log("every 20th:"); for(let k=0;k<rows.length;k+=20) console.log(JSON.stringify(rows[k]));
// inspect graph fields
console.log("graph keys",Object.keys(g).slice(0,20));
