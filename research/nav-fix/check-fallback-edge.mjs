import fs from "node:fs"; import { RouteGraph, decodeGeometryOverlay } from "../../runtime/map-service/route-graph.mjs";
const proj=process.argv[2]; const g=RouteGraph.load(proj+"/data/maps/local_ets2","route-graph-local_ets2");
const buf=fs.readFileSync(proj+"/data/maps/local_ets2/route-graph-local_ets2-geometry.bin"); const ov=decodeGeometryOverlay(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),g.ne);
for(const e of [224227,222964,224241,222885]){ const r=ov.edgeIndex.indexOf(e); console.log("edge",e,"record",r,"count",r>=0?ov.pointOff[r+1]-ov.pointOff[r]:null,"graph mids",g.midOff[e+1]-g.midOff[e],"first",Array.from(g.midXY.slice(g.midOff[e]*2,g.midOff[e]*2+Math.min(10,(g.midOff[e+1]-g.midOff[e])*2))).map(v=>+v.toFixed(1))); }
