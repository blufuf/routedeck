import { openArchive, parseTile } from "../../research/map-style2/tools/lib/mvt-decode.mjs";
const [file, zs, lngs, lats] = process.argv.slice(2); const z=+zs,lng=+lngs,lat=+lats;
const { archive, close } = openArchive(file); const n=2**z; const tx=Math.floor((lng+180)/360*n), ty=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
const t=await archive.getZxy(z,tx,ty); console.log("tile",z,tx,ty,"exists",!!t);
if(t){ for(const layer of parseTile(t.data)){ console.log("layer",layer.name,"features",layer.feats.length,"extent",layer.extent); const types={}; for(const f of layer.feats){ const k=(f.props.type||"?")+"/"+(f.props.roadType||f.props.prefabType||f.props.class||"")+"|"+Object.keys(f.props).slice(0,8).join(","); types[k]=(types[k]||0)+1;} console.log(JSON.stringify(types,null,1).slice(0,1500)); console.log("sample",JSON.stringify(layer.feats.slice(0,3).map(f=>f.props)).slice(0,1200)); } }
close();
