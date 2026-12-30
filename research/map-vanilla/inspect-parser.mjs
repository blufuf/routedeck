import fs from "node:fs";
const dir = process.argv[2];
for (const f of ["europe-prefabs.json","europe-roads.json","europe-nodes.json"]) {
  const p = dir + "/" + f;
  const raw = fs.readFileSync(p, "utf8");
  const data = JSON.parse(raw);
  console.log(f, Array.isArray(data) ? "array " + data.length : "object " + Object.keys(data).slice(0,10));
  const first = Array.isArray(data) ? data[0] : data[Object.keys(data)[0]];
  console.log(JSON.stringify(first).slice(0,1200));
}
