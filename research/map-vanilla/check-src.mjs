import fs from "node:fs";
const base = process.argv[2];
const src = base + "/research/map-render/tools-vanilla/build-roads.mjs";
const text = fs.readFileSync(src, "utf8");
for (const s of ["data\\', 'maps-vanilla", "roundMark", "prefabRound"]) console.log(s, text.includes(s));
