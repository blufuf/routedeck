import fs from "node:fs";
const proj=process.argv[2]; const g=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/local_ets2/route-graph-local_ets2.json","utf8"));
for(const e of [224227,222964]){ const [a,b,len,flags,s,mids]=g.edges[e]; console.log("edge",e,"a",a,g.nodes[a],"b",b,g.nodes[b],"len",len,"mids",JSON.stringify(mids)); }
