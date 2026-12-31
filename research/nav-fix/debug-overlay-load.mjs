import fs from "node:fs";
import { RouteGraph, decodeGeometryOverlay, applyGeometryOverlay, decodeRouteGraphBin } from "../../runtime/map-service/route-graph.mjs";
const proj=process.argv[2];
const base=proj+"/data/maps/local_ets2/route-graph-local_ets2";
const buf=fs.readFileSync(base+"-geometry.bin"); const ab=buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength);
console.log("overlay bytes",buf.length,"magic",buf.subarray(0,4).toString(),"ver",buf.readUInt32LE(4),"ne",buf.readUInt32LE(8),"nRec",buf.readUInt32LE(12),"nPts",buf.readUInt32LE(16));
const g=RouteGraph.load(proj+"/data/maps/local_ets2","route-graph-local_ets2");
console.log("g.nMid",g.nMid,"midOff length",g.midOff.length);
const ov=decodeGeometryOverlay(ab,g.ne); console.log("decoded ov",ov&&{nRecords:ov.nRecords,nPoints:ov.nPoints, firstEdge:ov.edgeIndex[0], firstCount:ov.pointOff[1]-ov.pointOff[0]});
const r=g.route(1354.851,39177.166,10348,39929,{profile:"fastest"}); console.log("pts",r.points.length,"steps",r.steps.length,"dist",r.distanceMeters);
// find edge 222949 midcount
const e=222949; console.log("edge 222949 midcount",g.midOff[e+1]-g.midOff[e], "first mids", Array.from(g.midXY.slice(g.midOff[e]*2, g.midOff[e]*2+6)).map(v=>+v.toFixed(1)));
