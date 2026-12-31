import fs from "node:fs";
for(const theme of ["dark","light"]){ const s=JSON.parse(fs.readFileSync(process.argv[2]+"/data/maps/style-"+theme+".json","utf8")); console.log("===",theme); for(const l of s.layers){ if(l.type==="line"&&/road|route|detail|ferry/.test(l.id)){ console.log(l.id, JSON.stringify(l.paint?.["line-width"]), "casing", l.paint?.["line-color"]); } } }
