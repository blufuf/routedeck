import fs from "node:fs";
import { RouteGraph, decodePrefabsBin } from "../../runtime/map-service/route-graph.mjs";
const base = process.argv[2] + "/data/maps-vanilla/local_ets2";
const graph = RouteGraph.load(base, "route-graph-local_ets2");
const buf = fs.readFileSync(base + "/route-graph-local_ets2-prefabs.bin");
const prefabAb = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
console.log("ne", graph.ne, "len", prefabAb.byteLength, "buf", buf.length, "offset", buf.byteOffset);
const prefabColor = decodePrefabsBin(prefabAb, graph.n, graph.ne);
let roundMark = null;
{
  const dv = new DataView(prefabAb);
  const off = 16 + ((graph.ne + 3) & ~3);
  console.log("off", off, "bytes", [...new Uint8Array(prefabAb, off, 8)].map(x=>x.toString(16).padStart(2,"0")).join(" "));
  if (prefabAb.byteLength >= off + 8 && prefabAb[off] === 0x54 && prefabAb[off + 1] === 0x44 && prefabAb[off + 2] === 0x52 && prefabAb[off + 3] === 0x42) {
    const n = dv.getUint32(off + 4, true);
    console.log("TDRB n", n);
    if (n === graph.ne) roundMark = new Uint8Array(prefabAb, off + 8, n);
  }
}
let r=0; for (let e=0;e<graph.ne;e++) if (roundMark && roundMark[e]) r++;
console.log("roundMark count", r);
