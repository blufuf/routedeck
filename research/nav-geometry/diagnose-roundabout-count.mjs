import fs from "node:fs";
import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const proj=process.argv[2];
const g=RouteGraph.load(proj+"/data/maps/local_ets2","route-graph-local_ets2");
const r=g.route(3315.853,41134.583,10348,39929,{profile:"fastest"});
console.log("steps",r.steps.map(s=>({i:s.index,t:s.type,dir:s.direction,rn:s.exitNumber,n:s.node,d:+s.distanceMeters.toFixed(0)})));
const target=r.steps.find(s=>s.type==='roundabout' && s.index>250 && s.index<400); console.log("target",target);
if(target){ const i=target.index; const marks=g.prefabRoundabout; const color=g.prefabs[target.node!=null?r.points[i+1].edge:null];
 // find run
 let start=i; let e0=r.points[start+1]?.edge; let col=g.prefabs[e0]; let end=start+1; while(end<r.points.length-1 && r.points[end+1].edge!=null && g.prefabs[r.points[end+1].edge]===col && marks[r.points[end+1].edge]===1) end++;
 console.log("run",{start,end,color:col,entry:r.points[start].node,exit:r.points[end].node,edges:r.points.slice(start+1,end+1).map(p=>p.edge)});
 // BFS ring by color
 const entry=r.points[start].node, exit=r.points[end].node; const ring=new Set([entry,exit]); const q=[entry,exit]; while(q.length&&ring.size<500){const v=q.pop(); for(let k=g.csr[v];k<g.csr[v+1];k++){const e=g.adjEdge[k],nb=g.adjTo[k]; if(ring.has(nb)||g.prefabs[e]!==col)continue; if(col===0&&!(marks&&marks[e]===1))continue; ring.add(nb); q.push(nb);}}
 const distToRun=(x,z)=>{let best=Infinity; for(let i=start+1;i<=end;i++){const a=r.points[i-1],b=r.points[i]; const dx=b.x-a.x,dz=b.z-a.z,l2=dx*dx+dz*dz; let t=l2>0?((x-a.x)*dx+(z-a.z)*dz)/l2:0; t=Math.max(0,Math.min(1,t)); best=Math.min(best,Math.hypot(x-(a.x+dx*t),z-(a.z+dz*t)));} return best;};
 const nodeInfo=[]; for(const v of ring){ let ext=[]; for(let k=g.csr[v];k<g.csr[v+1];k++){const e=g.adjEdge[k]; if(g.prefabs[e]!==col) ext.push({e,to:g.adjTo[k],color:g.prefabs[e],mark:marks?marks[e]:null});} if(ext.length) nodeInfo.push({v,ll:ets2ToLngLat(g.nodes[2*v],g.nodes[2*v+1]).map(x=>+x.toFixed(5)),dist:+distToRun(g.nodes[2*v],g.nodes[2*v+1]).toFixed(1),entry:v===entry,exit:v===exit,ext}); }
 console.log("ring size",ring.size,"exit nodes",nodeInfo);
}
