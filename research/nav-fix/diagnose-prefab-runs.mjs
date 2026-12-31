import fs from "node:fs";
import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const proj=process.argv[2];
const buf=fs.readFileSync(proj+"/data/maps/local_ets2/route-graph-local_ets2-prefabs.bin"); const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength); const ne=dv.getUint32(12,true); const pad=k=>(k+3)&~3; let off=16+pad(ne); let marks=null; if(buf.subarray(off,off+4).toString()==="TDRB"){ const n=dv.getUint32(off+4,true); marks=buf.subarray(off+8,off+8+n); }
const g=RouteGraph.load(proj+"/data/maps/local_ets2","route-graph-local_ets2");
for(const [name,fx,fz] of [["old 1354",1354.851,39177.166],["current-origin 1360",1360.656,39039.769]]){ const r=g.route(fx,fz,10348,39929,{profile:"fastest"}); console.log("=== "+name+" pts",r.points.length,"dist",r.distanceMeters); let i=0; while(i<r.points.length-1){ const e=r.points[i+1].edge; if(marks && marks[e]){ const col=g.prefabs[e]; let j=i+1; while(j<r.points.length-1 && r.points[j+1].edge===e) j++; // move to end of this edge
 // find run of edges with same color/mark
 let k=i+1; const runStart=i; while(k<r.points.length-1){ const kk=k+1; if(r.points[kk].edge==null) break; const ee=r.points[kk].edge; if(g.prefabs[ee]!==col || !marks[ee]) break; k=kk; } console.log("run entry pt",runStart,"node",r.points[runStart].node,"-> runEnd pt",k,"node",r.points[k].node,"color",col,"edges", [...new Set(r.points.slice(runStart+1,k+1).map(p=>p.edge))]); console.log(" entry ll",ets2ToLngLat(r.points[runStart].x,r.points[runStart].z).map(v=>+v.toFixed(5)),"exit ll",ets2ToLngLat(r.points[k].x,r.points[k].z).map(v=>+v.toFixed(5))); i=k; } else i++; } }
