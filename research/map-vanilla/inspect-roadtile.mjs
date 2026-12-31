import { openArchive, parseTile, tilePointToLngLat } from "../../research/map-style2/tools/lib/mvt-decode.mjs";
const [file, zs, lngs, lats] = process.argv.slice(2);
const z=Number(zs), lng=Number(lngs), lat=Number(lats);
const { archive, close } = openArchive(file);
const n=2**z, tx=Math.floor((lng+180)/360*n), ty=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
const t=await archive.getZxy(z,tx,ty);
console.log("tile", z, tx, ty, "exists", !!t);
if(t){ const layers=parseTile(t.data); for(const layer of layers){ let near=[]; for(const f of layer.feats){ let minLng=Infinity,maxLng=-Infinity,minLat=Infinity,maxLat=-Infinity,pts=0; for(const part of f.parts){ pts+=part.length; for(const p of part){ const [la,lo]=tilePointToLngLat(z,tx,ty,layer.extent,p[0],p[1]); minLng=Math.min(minLng,lo); maxLng=Math.max(maxLng,lo); minLat=Math.min(minLat,la); maxLat=Math.max(maxLat,la);} } if(minLng-0.002<=lng&&maxLng+0.002>=lng&&minLat-0.002<=lat&&maxLat+0.002>=lat) near.push({c:f.props.c, parts:f.parts.length, pts, bbox:[minLng.toFixed(5),minLat.toFixed(5),maxLng.toFixed(5),maxLat.toFixed(5)]}); } console.log("layer",layer.name,"features",layer.feats.length,"near",near.length); console.log(JSON.stringify(near.filter(x=>x.pts>=40).slice(0,8),null,1)); } }
close();
