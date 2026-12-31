import fs from "node:fs";
import { RouteGraph } from "../../runtime/map-service/route-graph.mjs";
const proj=process.argv[2];
const g=RouteGraph.load(proj+"/data/maps/local_ets2","route-graph-local_ets2");
const e=222949;
console.log("edge",e,"A",g.edgeA[e],"B",g.edgeB[e],"len",g.edgeM[e],"flags",g.edgeF[e],"mids",g.midOff[e+1]-g.midOff[e],"G",g.edgeG&&g.edgeG[e]);
// find boundary between road and prefab edges via edgeG? print around 100k..260k edges flags? maybe builder order
console.log("first/last edge indices with G",g.edgeG&&g.edgeG[0],g.edgeG&&g.edgeG[222949],g.edgeG&&g.edgeG[260872]);
const roads=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/parser/europe-roads.json","utf8"));
const ua="762e4186e1b0430", ub="853a263922d0002";
const hits=roads.filter(r=>(r.startNodeUid===ua&&r.endNodeUid===ub)||(r.startNodeUid===ub&&r.endNodeUid===ua));
console.log("matching roads",hits.length, JSON.stringify(hits).slice(0,1000));
const nodes=JSON.parse(fs.readFileSync(proj+"/research/map-vanilla/work/parser/europe-nodes.json","utf8"));
for(const u of [ua,ub, "762e418895b042a","762e4189beb0423"]){ const n=nodes.find(x=>x.uid===u); console.log("node",u,n&&{x:n.x,y:n.y,rot:n.rotation,fwd:n.forwardItemUid,bwd:n.backwardItemUid}); }
