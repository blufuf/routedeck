import fs from "node:fs";
const proj=process.argv[2];
const gj=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/local_ets2/route-graph-local_ets2.json","utf8"));
const nodes=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/parser/europe-nodes.json","utf8"));
const nk=(x,y)=>Math.round(x*10)+","+Math.round(y*10); const byXY=new Map(); for(const n of nodes) byXY.set(nk(n.x,n.y),n);
for(const idx of [163518,163556,163533,163577]){ const p=gj.nodes[idx]; const n=byXY.get(nk(p[0],p[1])); console.log("graph node",idx,p,"parser",n&&{uid:n.uid,x:n.x,y:n.y,rot:n.rotation,fwd:n.forwardItemUid,bwd:n.backwardItemUid}); }
const prefabs=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/parser/europe-prefabs.json","utf8"));
console.log("prefabs",prefabs.length,"sample",JSON.stringify(prefabs[0]).slice(0,500));
const uids=[]; for(const idx of [163518,163556,163533,163577]){ const p=gj.nodes[idx]; const n=byXY.get(nk(p[0],p[1])); if(n)uids.push(n.uid); }
const hits=prefabs.filter(p=>(p.nodeUids||[]).some(u=>uids.includes(u)));
console.log("hits",hits.length); for(const h of hits.slice(0,6)) console.log(JSON.stringify(h).slice(0,900));
