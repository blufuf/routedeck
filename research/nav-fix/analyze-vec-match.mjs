import fs from "node:fs";
import { ets2FromLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const proj=process.argv[2];
const gj=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/local_ets2/route-graph-local_ets2.json","utf8"));
const nodes=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/parser/europe-nodes.json","utf8"));
const nk=(x,y)=>Math.round(x*10)+","+Math.round(y*10);
const byXY=new Map(); for(const n of nodes) byXY.set(nk(n.x,n.y),n);
const uid=gj.nodes.map(p=>{const n=byXY.get(nk(p[0],p[1])); return n?n.uid:null;});
console.log("mapped",uid.filter(Boolean).length,"of",uid.length);
const vec=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/vec/ets2.geojson","utf8"));
const map=new Map();
for(const f of vec.features){ if(!f.properties||f.properties.type!=="road"||f.geometry.type!=="LineString")continue; const a=f.properties.startNodeUid,b=f.properties.endNodeUid; if(!a||!b||a===b)continue; const k=a<b?a+"|"+b:b+"|"+a; let arr=map.get(k); if(!arr){arr=[];map.set(k,arr);} arr.push(f); }
console.log("endpoint pairs",map.size);
let hit=0,miss=0,hitPrefab=0,hitRoad=0,multi=0,zeroOff=0,nonzero=0; const stats={};
for(let e=0;e<gj.edges.length;e++){ const [a,b]=gj.edges[e]; const ua=uid[a],ub=uid[b]; if(!ua||!ub){miss++;continue;} const key=ua<ub?ua+"|"+ub:ub+"|"+ua; const arr=map.get(key); if(arr&&arr.length){hit++; if(arr.length>1)multi++; const hasZero=arr.some(f=>!f.properties.offset); if(hasZero)zeroOff++; else nonzero++; if(arr[0].properties.prefab)hitPrefab++; else hitRoad++;} else miss++; }
console.log({hit,miss,hitPrefab,hitRoad,multi,zeroOff,nonzero});
// specific
const e=222949; const ua=uid[gj.edges[e][0]],ub=uid[gj.edges[e][1]]; const k=ua<ub?ua+"|"+ub:ub+"|"+ua; const arr=map.get(k)||[]; console.log("edge222949 candidates",arr.length); for(const f of arr){ const p=f.properties; const coords=f.geometry.coordinates.map(c=>ets2FromLngLat(c[0],c[1])); let len=0; for(let i=1;i<coords.length;i++)len+=Math.hypot(coords[i][0]-coords[i-1][0],coords[i][1]-coords[i-1][1]); console.log({prefab:p.prefab,off:p.offset,ll:p.leftLanes,rl:p.rightLanes,len:+len.toFixed(1),start:p.startNodeUid,end:p.endNodeUid,n:coords.length,first:coords[0],last:coords[coords.length-1]}); }
