import fs from "node:fs";
const j=JSON.parse(fs.readFileSync(process.argv[2]+"/research/map-vanilla/work/local_ets2/route-graph-local_ets2.json","utf8"));
console.log("keys",Object.keys(j));
for(const k of Object.keys(j)){ const v=j[k]; console.log(k, Array.isArray(v)?("array "+v.length+" sample "+JSON.stringify(v[0]).slice(0,300)):typeof v); }
if(j.edges){ const withMid=j.edges.filter(e=>e[5]); console.log("edges",j.edges.length,"with mids",withMid.length,"sample",JSON.stringify(withMid[0]).slice(0,700)); }
