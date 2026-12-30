import fs from "node:fs";
const p = process.argv[2];
const j = JSON.parse(fs.readFileSync(p, "utf8"));
console.log("keys", Object.keys(j));
for (const k of Object.keys(j)) {
  const v = j[k];
  console.log(k, Array.isArray(v) ? `array ${v.length} sample=${JSON.stringify(v[0]).slice(0,200)}` : typeof v === "object" ? `object ${JSON.stringify(v).slice(0,300)}` : `${typeof v} ${v}`);
}
