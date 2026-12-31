import fs from "node:fs";
const dir=process.argv[2];
const descs=JSON.parse(fs.readFileSync(dir+"/europe-prefabDescriptions.json","utf8"));
const counts={}; const samples={};
for(const d of descs){ for(const p of d.mapPoints||[]){ const t=String(p.type||"?"); counts[t]=(counts[t]||0)+1; if(!samples[t]) samples[t]=p; } }
console.log("types",counts);
for(const t of Object.keys(counts)) console.log(t, JSON.stringify(samples[t]).slice(0,500));
const d=descs.find(x=>(x.mapPoints||[]).some(p=>p.type==="road")) || descs[0];
console.log("desc",d.token,d.path,"mapPoints",d.mapPoints?.length,"types",[...new Set((d.mapPoints||[]).map(p=>p.type))]);
console.log("road sample",JSON.stringify((d.mapPoints||[]).filter(p=>p.type==="road").slice(0,3)));
