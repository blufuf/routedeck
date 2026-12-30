import fs from "node:fs";
import { RouteGraph, decodePrefabsBin } from "../../runtime/map-service/route-graph.mjs";
import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const base = process.argv[2];
const g = RouteGraph.load(base + "/local_ets2", "route-graph-local_ets2");
const buf = fs.readFileSync(base + "/local_ets2/route-graph-local_ets2-prefabs.bin");
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const pref = decodePrefabsBin(ab, g.n, g.ne);
const dv = new DataView(ab); let off = 16 + ((g.ne+3)&~3);
let marks = null;
if (ab.byteLength >= off+8 && String.fromCharCode(...new Uint8Array(ab,off,4)) === "TDRB") { const n = dv.getUint32(off+4,true); marks = new Uint8Array(ab, off+8, n); console.log("TDRB", n); }
let round = 0, roundWithMid = 0, roundNoMid = 0, roundOneWay = 0;
const byPair = new Map();
let prefEdges = 0, prefMid = 0, prefNoMid = 0, prefOneWay = 0;
for (let e=0;e<g.ne;e++) {
  if (pref[e]) { prefEdges++; const nm = g.midOff[e+1]-g.midOff[e]; if (nm) prefMid++; else prefNoMid++; if (g.edgeF[e]&2) prefOneWay++; }
  if (marks && marks[e]) { round++; const nm = g.midOff[e+1]-g.midOff[e]; if (nm) roundWithMid++; else roundNoMid++; if (g.edgeF[e]&2) roundOneWay++; }
}
console.log({prefEdges,prefMid,prefNoMid,prefOneWay,round,roundWithMid,roundNoMid,roundOneWay});
// Show first 5 roundabout-marked edges with geometry
let shown=0;
for (let e=0;e<g.ne && shown<8;e++) {
  if (!marks || !marks[e]) continue;
  const a=g.edgeA[e], b=g.edgeB[e];
  const A=ets2ToLngLat(g.nodes[2*a], g.nodes[2*a+1]);
  const B=ets2ToLngLat(g.nodes[2*b], g.nodes[2*b+1]);
  const nm=g.midOff[e+1]-g.midOff[e];
  console.log(`e=${e} pref=${pref[e]} a=${a} b=${b} len=${g.edgeM[e]} flags=${g.edgeF[e]} mids=${nm} A=(${A[0].toFixed(5)},${A[1].toFixed(5)}) B=(${B[0].toFixed(5)},${B[1].toFixed(5)})`);
  if (nm) { const pts=[]; for(let m=g.midOff[e];m<g.midOff[e+1];m++){const ll=ets2ToLngLat(g.midXY[2*m],g.midXY[2*m+1]); pts.push([+ll[0].toFixed(5),+ll[1].toFixed(5)]);} console.log("  mids", JSON.stringify(pts)); }
  shown++;
}
