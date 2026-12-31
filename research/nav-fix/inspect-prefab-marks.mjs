import fs from "node:fs";
import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const proj=process.argv[2];
const buf=fs.readFileSync(proj+"/data/maps/local_ets2/route-graph-local_ets2-prefabs.bin");
const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
console.log("magic",buf.subarray(0,4).toString(),"ver",dv.getUint32(4,true),"n",dv.getUint32(8,true),"ne",dv.getUint32(12,true),"len",buf.length);
const ne=dv.getUint32(12,true); const pad=(k)=>(k+3)&~3; let off=16+pad(ne);
console.log("after color",off,buf.subarray(off,off+4).toString());
let marks=null; if(buf.subarray(off,off+4).toString()==="TDRB"){ const n=dv.getUint32(off+4,true); marks=buf.subarray(off+8,off+8+n); console.log("TDRB edges",n,"marked",Array.from(marks).filter(x=>x).length); }
const g=RouteGraph.load(proj+"/data/maps/local_ets2","route-graph-local_ets2");
const r=g.route(1360.656,39039.769,10348,39929,{profile:"fastest"});
let seen=new Set(); for(let i=1;i<Math.min(r.points.length,80);i++){ const e=r.points[i].edge; if(seen.has(e))continue; seen.add(e); if(marks && marks[e]) console.log("marked edge along route",e,"pt",i,"node",r.points[i].node??"-","len",g.edgeM[e].toFixed(1),"color",g.prefabs[e]); }
console.log("marks count in first 80 route edges",Array.from(seen).filter(e=>marks&&marks[e]).length,"of",seen.size);
// list marked edges near node 163545/163538/163548 etc
for(const n of [163545,163538,163548,163547,163556,163530,163529,163555]){ let arr=[]; for(let e=0;e<g.ne;e++){ if(g.edgeA[e]===n||g.edgeB[e]===n){ arr.push({e,to:g.edgeA[e]===n?g.edgeB[e]:g.edgeA[e],len:+g.edgeM[e].toFixed(1),color:g.prefabs[e],mark:marks?marks[e]:null}); } } console.log("node",n,"deg",g.degree[n],"edges",JSON.stringify(arr)); }
