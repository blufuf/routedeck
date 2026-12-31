import fs from "node:fs";
const base=process.argv[2];
const p=JSON.parse(fs.readFileSync(base+"/pois-local_ets2.json","utf8"));
console.log(Object.keys(p));
const comps=p.companies||[];
const hits=comps.filter(c=>/ikea/i.test(c[3]||"")||/ikea/i.test(c[2]||"")||/ikea/i.test(c[4]||""));
console.log("IKEA hits",hits.length); for(const c of hits.slice(0,10)) console.log(c);
const near=comps.filter(c=>(c[4]||"")==="firenze" || /firenze/i.test(String(c[4])));
console.log("firenze companies", near.length); for(const c of near.slice(0,20)) console.log(c);
