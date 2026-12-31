import fs from "node:fs";
import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const proj=process.argv[2];
const g=RouteGraph.load(proj+"/data/maps/local_ets2","route-graph-local_ets2");
const r=g.route(1360.656,39039.769,10348,39929,{profile:"fastest"});
const gj=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/local_ets2/route-graph-local_ets2.json","utf8"));
const nodes=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/parser/europe-nodes.json","utf8"));
const nk=(x,y)=>Math.round(x*10)+","+Math.round(y*10); const byXY=new Map(); for(const n of nodes) byXY.set(nk(n.x,n.y),n);
const uidOf=(idx)=>{const p=gj.nodes[idx]; const n=byXY.get(nk(p[0],p[1])); return n&&n.uid;};
const vec=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/vec/ets2.geojson","utf8"));
const vecByPair=new Map(); for(const f of vec.features){ if(!f.properties||f.properties.type!=="road"||f.geometry.type!=="LineString")continue; const a=f.properties.startNodeUid,b=f.properties.endNodeUid; if(!a||!b||a===b)continue; const k=a<b?a+"|"+b:b+"|"+a; let arr=vecByPair.get(k); if(!arr){arr=[];vecByPair.set(k,arr);} arr.push(f); }
const edgeInfo=(e)=>{ const A=g.edgeA[e],B=g.edgeB[e]; const ua=uidOf(A),ub=uidOf(B); let cands=[]; if(ua&&ub){ const k=ua<ub?ua+"|"+ub:ub+"|"+ua; for(const f of vecByPair.get(k)||[]){ const c=f.geometry.coordinates; const p0=c[0], p1=c[c.length-1]; cands.push({prefab:f.properties.prefab||null,off:f.properties.offset||0,ll:f.properties.leftLanes,rl:f.properties.rightLanes,n:c.length}); } } return {e,len:+g.edgeM[e].toFixed(1),mids:g.midOff[e+1]-g.midOff[e],prefab:g.prefabs?g.prefabs[e]:0,mark:g.prefabRoundabout?g.prefabRoundabout[e]:null,A,B,ua,ub,cands}; };
for(const i of [35,36,37,308,692,693,694]){ const p=r.points[i], q=r.points[i+1]; if(!q)continue; console.log("pt",i,"node",p.node,"edge",p.edge,"gap",Math.hypot(q.x-p.x,q.z-p.z).toFixed(1),"ll",ets2ToLngLat(p.x,p.z).map(v=>+v.toFixed(5))); const e=q.edge; if(e!=null) console.log("  ",JSON.stringify(edgeInfo(e))); }
