import { openArchive, parseTile } from "../../research/map-style2/tools/lib/mvt-decode.mjs";
const [file, zs, lngs, lats] = process.argv.slice(2); const z=+zs,lng=+lngs,lat=+lats;
const { archive, close } = openArchive(file); const n=2**z; const tx=Math.floor((lng+180)/360*n), ty=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
const t=await archive.getZxy(z,tx,ty); console.log("tile",z,tx,ty,"exists",!!t);
if(t){ for(const layer of parseTile(t.data)){ let roads=layer.feats.filter(f=>f.props.type==="road"); let cnt={hidden:0,prefab:0,normal:0,hiddenPrefab:0}; for(const f of roads){ const hidden=!!f.props.hidden, prefab=!!f.props.prefab; if(hidden)cnt.hidden++; if(prefab)cnt.prefab++; if(!hidden&&!prefab)cnt.normal++; if(hidden&&prefab)cnt.hiddenPrefab++; } console.log(layer.name,"roads",roads.length,cnt); console.log(JSON.stringify(roads.slice(0,3).map(f=>f.props))); } }
close();
