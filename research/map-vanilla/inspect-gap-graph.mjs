import fs from "node:fs";
import { RouteGraph, decodePrefabsBin } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const base=process.argv[2]; const [clng,clat]=[Number(process.argv[3]),Number(process.argv[4])];
const g=RouteGraph.load(base+"/local_ets2","route-graph-local_ets2");
const buf=fs.readFileSync(base+"/local_ets2/route-graph-local_ets2-prefabs.bin"); const ab=buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength); const pref=decodePrefabsBin(ab,g.n,g.ne);
const near=new Set();
for(let n=0;n<g.n;n++){ const [lng,lat]=ets2ToLngLat(g.nodes[2*n],g.nodes[2*n+1]); if(Math.abs(lng-clng)<0.008&&Math.abs(lat-clat)<0.008) near.add(n); }
console.log("near nodes",near.size);
const rows=[];
for(let e=0;e<g.ne;e++){ const a=g.edgeA[e],b=g.edgeB[e]; if(!near.has(a)&&!near.has(b)) continue; const A=ets2ToLngLat(g.nodes[2*a],g.nodes[2*a+1]), B=ets2ToLngLat(g.nodes[2*b],g.nodes[2*b+1]); const nm=g.midOff[e+1]-g.midOff[e]; const d=Math.hypot((A[0]-clng)*Math.cos(clat*Math.PI/180),A[1]-clat)+Math.hypot((B[0]-clng)*Math.cos(clat*Math.PI/180),B[1]-clat); if(d<0.02) rows.push({e,a,b,pc:pref[e],nm,flags:g.edgeF[e],len:+g.edgeM[e].toFixed(1),A:[+A[0].toFixed(5),+A[1].toFixed(5)],B:[+B[0].toFixed(5),+B[1].toFixed(5)]}); }
rows.sort((x,y)=>x.e-y.e);
for(const r of rows.slice(0,80)) console.log(JSON.stringify(r));
