import fs from "node:fs";
import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
const proj=process.argv[2];
const gj=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/local_ets2/route-graph-local_ets2.json","utf8"));
const nodes=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/parser/europe-nodes.json","utf8"));
console.log("nodes",nodes.length);
const nk=(x,y)=>Math.round(x*10)+","+Math.round(y*10);
const byXY=new Map(); for(const n of nodes) byXY.set(nk(n.x,n.y),n);
let matched=0; for(const p of gj.nodes){ if(byXY.has(nk(p[0],p[1]))) matched++; } console.log("graph nodes matched",matched,"of",gj.nodes.length);
const g=RouteGraph.load(proj+"/data/maps/local_ets2","route-graph-local_ets2");
const r=g.route(1360.656,39039.769,10348,39929,{profile:"fastest"});
console.log("steps",r.steps.map(s=>({i:s.index,t:s.type,n:s.node,a:+s.angleDeg.toFixed(1)})));
// list long route edges
const seen=new Set();
for(let i=1;i<r.points.length;i++){ const p=r.points[i-1],q=r.points[i]; const e=q.edge; if(seen.has(e)) continue; seen.add(e); const segLen=Math.hypot(q.x-p.x,q.z-p.z); const A=g.edgeA[e],B=g.edgeB[e]; const m=g.midOff[e+1]-g.midOff[e]; if(segLen>40||m===0){ const na=byXY.get(nk(g.nodes[2*A],g.nodes[2*A+1])); const nb=byXY.get(nk(g.nodes[2*B],g.nodes[2*B+1])); console.log("edge",e,"pts",i,"lenM",g.edgeM[e].toFixed(1),"midCount",m,"segLen",segLen.toFixed(1),"A",A,na&&na.uid,"rotA",na&&na.rotation.toFixed(2),"B",B,nb&&nb.uid,"rotB",nb&&nb.rotation.toFixed(2)); if(i>100) break; } }
// inspect edge at i=80 in route points: find edge used from point 80 to 81
for(let i=75;i<=85;i++){ const p=r.points[i],q=r.points[i+1]; if(!q)break; console.log("pt",i,"node",p.node,"edge",p.edge,"next edge",q.edge,"gap",Math.hypot(q.x-p.x,q.z-p.z).toFixed(1),"midcount",p.edge!=null?g.midOff[p.edge+1]-g.midOff[p.edge]:"-"); }
