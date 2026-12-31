import fs from "node:fs";
const base=process.argv[2]+"/research/map-vanilla/work/parser";
const descs=JSON.parse(fs.readFileSync(base+"/europe-prefabDescriptions.json","utf8"));
console.log("descs",descs.length,"sample keys",Object.keys(descs[0]));
for(const token of ["dlc_it_136","dlc_it_5","dlc_it_49","dlc_it_106","dlc_it_24"]){ const d=descs.find(x=>x.token===token); console.log(token,d&&{path:d.path,keys:Object.keys(d),navNodes:d.navNodes?.length,navCurves:d.navCurves?.length,mapPoints:d.mapPoints?.length}); if(d&&token==="dlc_it_136"){ console.log("sample navNodes",JSON.stringify(d.navNodes?.slice(0,6)).slice(0,800)); console.log("sample mapPoints",JSON.stringify(d.mapPoints?.[0]).slice(0,500)); } }
