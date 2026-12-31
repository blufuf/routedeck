import fs from "node:fs"; import readline from "node:readline";
const rl=readline.createInterface({input:fs.createReadStream(process.argv[2],{encoding:"utf8"}),crlfDelay:Infinity});
let counts={},roads=0,prefabRoads=0,hiddenRoads=0,prefabPoly=0; let samples=[];
for await (const line of rl){ if(!line.includes('"type":"Feature"')) continue; if(!line.includes('"properties":')) continue; const m=line.match(/\{"type":"Feature".*\}/); if(!m) continue; let f; try{f=JSON.parse(m[0]);}catch{continue;} const p=f.properties||{}; counts[p.type]=(counts[p.type]||0)+1; if(p.type==="road"){ roads++; if(p.prefab){prefabRoads++; if(samples.length<2) samples.push({id:f.id,props:p,geomType:f.geometry?.type,n:f.geometry?.coordinates?.length});} if(p.hidden) hiddenRoads++; } if(p.type==="prefab") prefabPoly++; }
console.log({counts,roads,prefabRoads,hiddenRoads,prefabPoly}); console.log(JSON.stringify(samples).slice(0,2000));
