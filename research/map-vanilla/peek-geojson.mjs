import fs from "node:fs";
const p=process.argv[2]; const fd=fs.openSync(p,"r"); const b=Buffer.alloc(5000); fs.readSync(fd,b,0,5000,0); console.log(b.toString("utf8")); fs.closeSync(fd);
