import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat, ets2FromLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const g=RouteGraph.load(process.argv[2]+"/data/maps/local_ets2","route-graph-local_ets2");
const r=g.route(1360.656,39039.769,10348,39929,{profile:"fastest"});
for(let i=680;i<=690;i++){const p=r.points[i]; if(!p)break; const ll=ets2ToLngLat(p.x,p.z); console.log(i,"node",p.node,"edge",p.edge,"x",p.x.toFixed(1),"z",p.z.toFixed(1),"ll",ll.map(v=>+v.toFixed(5)));}
for(const [name,x,z] of [["A",9691.5,40076],["B",9574.5,40032.2],["C",9602,39999.9],["mid1",9603.9,40018.8]]) console.log(name,"ll",ets2ToLngLat(x,z).map(v=>+v.toFixed(5)));
