import fs from "node:fs";
const proj=process.argv[2];
const roads=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/parser/europe-roads.json","utf8"));
const nodes=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/parser/europe-nodes.json","utf8"));
const ua="77b8eecdf360000", ub="77b8c07de560067";
for(const u of [ua,ub]){ const n=nodes.find(x=>x.uid===u); console.log("node",u,n&&{x:n.x,y:n.y,rot:n.rotation}); }
const hits=roads.filter(r=>(r.startNodeUid===ua&&r.endNodeUid===ub)||(r.startNodeUid===ub&&r.endNodeUid===ua)); console.log("roads",JSON.stringify(hits));
const vec=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/vec/ets2.geojson","utf8"));
const vh=vec.features.filter(f=>{const p=f.properties||{}; return p.startNodeUid===ua||p.endNodeUid===ua||p.startNodeUid===ub||p.endNodeUid===ub;}); console.log("vec hits",vh.length); for(const f of vh.slice(0,10)) console.log(JSON.stringify({p:f.properties,n:f.geometry.coordinates.length,first:f.geometry.coordinates[0],last:f.geometry.coordinates[f.geometry.coordinates.length-1]}).slice(0,600));
