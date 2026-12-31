import { RouteGraph, findRoundaboutRing } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const g=RouteGraph.load(process.argv[2]+"/local_ets2","route-graph-local_ets2");
const r=g.route(1360.656,39039.769,10348,39929,{profile:"fastest"});
console.log("dist",r.distanceMeters,"pts",r.points.length,"steps",r.steps.length);
console.log(r.steps.slice(0,20).map(s=>({i:s.index,t:s.type,dir:s.direction,a:+s.angleDeg.toFixed(1),rn:s.exitNumber,n:s.node})));
console.log("--- pts 0..40 ---");
for(let i=0;i<Math.min(45,r.points.length);i++){const p=r.points[i]; const ll=ets2ToLngLat(p.x,p.z); console.log(i,"node",p.node,"deg",p.node!=null?g.degree[p.node]:"-","edge",p.edge,"ll",ll.map(v=>+v.toFixed(5)));}
console.log("--- rings along route nodes ---");
for(let i=1;i<Math.min(45,r.points.length);i++){ const p=r.points[i]; if(p.node==null) continue; let nextIdx=-1; for(let j=i+1;j<r.points.length;j++){ if(r.points[j].node!=null){nextIdx=j;break;} } if(nextIdx<0)break; const nextNode=r.points[nextIdx].node; const outEdge=r.points[i+1].edge; let arc=-1; for(let k=g.csr[p.node];k<g.csr[p.node+1];k++){ if(g.adjEdge[k]===outEdge && g.adjTo[k]===nextNode){arc=k;break;} } if(arc<0) continue; if(g.degree[p.node]>=2){ const ring=findRoundaboutRing(g,p.node,arc); if(ring) console.log("idx",i,"node",p.node,"deg",g.degree[p.node],"ring nodes",ring.cycleNodes.length,"perim",ring.perimeter&&ring.perimeter.toFixed(1),"R",ring.radius&&ring.radius.toFixed(1),"dev?",ring.nodeSet.size,"cycle",ring.cycleNodes.join(",")); else console.log("idx",i,"node",p.node,"deg",g.degree[p.node],"no ring (outEdge",outEdge,"next",nextNode,")"); } }
