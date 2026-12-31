import fs from "node:fs";
const proj=process.argv[2];
const gj=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/vec/ets2.geojson","utf8"));
console.log("features",gj.features.length);
const propsKeys={}; for(const f of gj.features){ for(const k of Object.keys(f.properties||{})) propsKeys[k]=(propsKeys[k]||0)+1; } console.log("property keys",propsKeys);
const ua="762e4186e1b0430", ub="853a263922d0002";
const hits=gj.features.filter(f=>{const p=f.properties||{}; return p.startNodeUid===ua||p.endNodeUid===ua||p.startNodeUid===ub||p.endNodeUid===ub;});
console.log("features touching edge nodes",hits.length);
for(const h of hits.slice(0,8)) console.log(h.geometry.type, JSON.stringify(h.properties).slice(0,500), "coords", h.geometry.coordinates.length, JSON.stringify(h.geometry.coordinates[0]?.slice(0,2)));
// prefab sample
const pf=gj.features.find(f=>f.properties&&f.properties.prefab);
console.log("sample prefab",JSON.stringify(pf.properties).slice(0,700),"geom",pf.geometry.type,pf.geometry.coordinates.length);
