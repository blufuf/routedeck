import fs from "node:fs";
const base=process.argv[2]+"/research/map-vanilla/work/parser";
for(const f of ["europe-nodes.json","europe-roads.json","europe-routes.json"]){
  const j=JSON.parse(fs.readFileSync(base+"/"+f,"utf8"));
  console.log("=== "+f+" === type",Array.isArray(j)?"array":typeof j, Array.isArray(j)?("len "+j.length):("keys "+Object.keys(j).slice(0,20)));
  const arr=Array.isArray(j)?j:(j.records||j.data||j.nodes||j.roads||Object.values(j)[0]);
  if(Array.isArray(arr)){ console.log("len",arr.length); console.log(JSON.stringify(arr[0]).slice(0,1500)); console.log("---second---"); console.log(JSON.stringify(arr[1]).slice(0,800)); }
  else console.log(JSON.stringify(j).slice(0,1500));
}
