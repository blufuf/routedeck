import { openArchive, parseTile, tilePointToLngLat } from "../../research/map-style2/tools/lib/mvt-decode.mjs";
const [file, zs, lngs, lats] = process.argv.slice(2);
const z=Number(zs), lng=Number(lngs), lat=Number(lats);
const { archive, close } = openArchive(file);
const n=2**z, tx=Math.floor((lng+180)/360*n), ty=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
const t=await archive.getZxy(z,tx,ty);
console.log("tile", z, tx, ty, "exists", !!t, "center", lng, lat);
if(t){ for(const layer of parseTile(t.data)){ console.log("layer",layer.name,"features",layer.feats.length); const rows=[]; for(const f of layer.feats){ let pts=[]; for(const part of f.parts){ const q=part.map(p=>tilePointToLngLat(z,tx,ty,layer.extent,p[0],p[1])); pts.push(q);} const all=pts.flat(); const minLng=Math.min(...all.map(p=>p[0])), maxLng=Math.max(...all.map(p=>p[0])), minLat=Math.min(...all.map(p=>p[1])), maxLat=Math.max(...all.map(p=>p[1])); if(minLng-0.006<=lng&&maxLng+0.006>=lng&&minLat-0.006<=lat&&maxLat+0.006>=lat){ const endpoints=pts.map(part=>({a:part[0],b:part[part.length-1],n:part.length})); rows.push({c:f.props.c,r:f.props.r,n:all.length,bbox:[+minLng.toFixed(5),+minLat.toFixed(5),+maxLng.toFixed(5),+maxLat.toFixed(5)],endpoints}); } } for(const row of rows.slice(0,20)) console.log(JSON.stringify(row)); } }
close();
