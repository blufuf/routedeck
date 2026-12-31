import fs from "node:fs";
const dir=process.argv[2];
const descs=JSON.parse(fs.readFileSync(dir+"/europe-prefabDescriptions.json","utf8"));
console.log("descs",descs.length);
const d=descs[0];
console.log("keys",Object.keys(d));
for(const k of Object.keys(d)){ const v=d[k]; console.log(k, Array.isArray(v)?`array ${v.length} sample ${JSON.stringify(v[0]).slice(0,300)}`:typeof v==="object"?JSON.stringify(v).slice(0,300):String(v).slice(0,200)); }
