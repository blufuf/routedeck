import fs from "node:fs";
import { RouteGraph, decodePrefabsBin } from "../../runtime/map-service/route-graph.mjs";
const base = process.argv[2];
const g = RouteGraph.load(base + "/local_ets2", "route-graph-local_ets2");
console.log("graph", g.n, g.ne, "nMid", g.nMid, "prefabs?", !!g.prefabs, "lanes?", !!g.lanes);
const buf = fs.readFileSync(base + "/local_ets2/route-graph-local_ets2-prefabs.bin");
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const pref = decodePrefabsBin(ab, g.n, g.ne);
let tagged = 0; for (let i=0;i<g.ne;i++) if (pref[i]) tagged++;
console.log("prefab-tagged edges", tagged, "of", g.ne, "bytes", buf.length);
// TDRB marks
const dv = new DataView(ab); let off = 16 + ((g.ne+3)&~3);
if (ab.byteLength >= off+8 && String.fromCharCode(...new Uint8Array(ab,off,4)) === "TDRB") { const n = dv.getUint32(off+4,true); const marks = new Uint8Array(ab, off+8, n); let c=0; for (let i=0;i<n;i++) if (marks[i]) c++; console.log("roundabout-marked edges", c); }
else console.log("no TDRB section; bytes", ab.byteLength, "off", off);
