import fs from "node:fs";
import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const proj=process.argv[2];
console.log("loading vec geojson...");
const gj=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/vec/ets2-with-missing.geojson","utf8"));
const feats=gj.features.filter(f=>f.properties && f.properties.type==="road" && f.geometry && f.geometry.type==="LineString");
console.log("road features",feats.length);
// grid of segments in lng/lat
const CELL=0.004; const grid=new Map(); let segCount=0;
const key=(ix,iy)=>ix+","+iy;
for(let fi=0;fi<feats.length;fi++){ const c=feats[fi].geometry.coordinates; for(let i=1;i<c.length;i++){ const a=c[i-1], b=c[i]; const minx=Math.min(a[0],b[0]),maxx=Math.max(a[0],b[0]),miny=Math.min(a[1],b[1]),maxy=Math.max(a[1],b[1]); const x0=Math.floor(minx/CELL),x1=Math.floor(maxx/CELL),y0=Math.floor(miny/CELL),y1=Math.floor(maxy/CELL); for(let ix=x0;ix<=x1;ix++)for(let iy=y0;iy<=y1;iy++){ const k=key(ix,iy); let arr=grid.get(k); if(!arr){arr=[];grid.set(k,arr);} arr.push([a[0],a[1],b[0],b[1],fi]); segCount++; } } }
console.log("indexed segs",segCount,"cells",grid.size);
const cos=Math.cos(43.7*Math.PI/180); const mPerDeg=111320;
function nearest(lng,lat){ const ix=Math.floor(lng/CELL), iy=Math.floor(lat/CELL); const px=lng*cos*mPerDeg, py=lat*mPerDeg; let best=Infinity,bestfi=-1; for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){ const arr=grid.get(key(ix+dx,iy+dy)); if(!arr)continue; for(const s of arr){ const ax=s[0]*cos*mPerDeg, ay=s[1]*mPerDeg, bx=s[2]*cos*mPerDeg, by=s[3]*mPerDeg; const vx=bx-ax,vy=by-ay; const L=vx*vx+vy*vy; let t=L>0?((px-ax)*vx+(py-ay)*vy)/L:0; t=Math.max(0,Math.min(1,t)); const d=Math.hypot(px-(ax+vx*t),py-(ay+vy*t)); if(d<best){best=d;bestfi=s[4];} } } return {d:best,fi:bestfi}; }
const g=RouteGraph.load(proj+"/data/maps/local_ets2","route-graph-local_ets2");
const r=g.route(1360.656,39039.769,10348,39929,{profile:"fastest"});
console.log("route dist",r.distanceMeters,"pts",r.points.length);
const rows=[]; let worst=0;
for(let i=1;i<r.points.length;i++){ const a=r.points[i-1], b=r.points[i]; const la=ets2ToLngLat(a.x,a.z), lb=ets2ToLngLat(b.x,b.z); const segLen=Math.hypot(b.x-a.x,b.z-a.z); for(const t of [0.25,0.5,0.75]){ const lng=la[0]+(lb[0]-la[0])*t, lat=la[1]+(lb[1]-la[1])*t; const n=nearest(lng,lat); rows.push({i,d:n.d,lng,lat,segLen,fi:n.fi}); if(n.d>worst) worst=n.d; } }
rows.sort((a,b)=>b.d-a.d);
console.log("samples",rows.length,"max",worst.toFixed(1),"p95",rows[Math.floor(rows.length*0.05)].d.toFixed(1),"p50",rows[Math.floor(rows.length*0.5)].d.toFixed(1));
console.log(">20m",rows.filter(x=>x.d>20).length,">50m",rows.filter(x=>x.d>50).length,">100m",rows.filter(x=>x.d>100).length);
console.log("worst 15:"); for(const x of rows.slice(0,15)) console.log(JSON.stringify({i:x.i,d:+x.d.toFixed(1),segLen:+x.segLen.toFixed(1),lng:+x.lng.toFixed(5),lat:+x.lat.toFixed(5)}));
