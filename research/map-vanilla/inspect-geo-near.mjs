import fs from "node:fs"; import readline from "node:readline";
const [file,lngS,latS,radS]=process.argv.slice(2); const lng=+lngS,lat=+latS,rad=+radS;
const rl=readline.createInterface({input:fs.createReadStream(file,{encoding:"utf8"}),crlfDelay:Infinity});
let rows=[];
for await (const line of rl){ if(!line.includes('"type":"Feature"')) continue; const m=line.match(/\{"type":"Feature".*\}/); if(!m) continue; let f; try{f=JSON.parse(m[0]);}catch{continue;} const p=f.properties||{}; if(p.type!=="road") continue; const c=f.geometry?.coordinates||[]; if(!c.some(pt=>Math.abs(pt[0]-lng)<rad&&Math.abs(pt[1]-lat)<rad)) continue; rows.push({id:f.id,prefab:p.prefab||null,roadType:p.roadType,lanes:[p.leftLanes,p.rightLanes],offset:p.offset,n:c.length,pts:c.slice(0,3).map(x=>[+x[0].toFixed(5),+x[1].toFixed(5)])}); }
console.log("rows",rows.length); for(const r of rows.slice(0,40)) console.log(JSON.stringify(r));
