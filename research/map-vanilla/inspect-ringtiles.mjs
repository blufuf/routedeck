import { openArchive, parseTile, tilePointToLngLat } from "../../research/map-style2/tools/lib/mvt-decode.mjs";
const [file, zs, lngs, lats] = process.argv.slice(2);
const z=Number(zs), lng=Number(lngs), lat=Number(lats);
const { archive, close } = openArchive(file);
const n=2**z, tx0=Math.floor((lng+180)/360*n), ty0=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
let rings=0;
for(let dx=-1;dx<=1;dx++) for(let dy=-1;dy<=1;dy++){
 const tx=tx0+dx, ty=ty0+dy; const t=await archive.getZxy(z,tx,ty); if(!t) continue; const layers=parseTile(t.data); for(const layer of layers){ for(const f of layer.feats){ const pts=f.parts.reduce((a,p)=>a+p.length,0); if(pts>=30){ console.log("tile",tx,ty,"feature pts",pts,"parts",f.parts.length,"c",f.props.c); rings++; } } }
}
console.log("features with >=30 pts in 3x3:", rings, "around tile", tx0, ty0);
close();
