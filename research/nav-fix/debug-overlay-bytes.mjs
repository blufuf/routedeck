import fs from "node:fs";
const buf=fs.readFileSync(process.argv[2]+"/data/maps/local_ets2/route-graph-local_ets2-geometry.bin");
const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
const nRec=dv.getUint32(12,true),nPts=dv.getUint32(16,true);
console.log({ne:dv.getUint32(8,true),nRec,nPts});
const edges=[]; for(let i=0;i<5;i++) edges.push(dv.getUint32(20+4*i,true)); console.log("first edges",edges);
const off=20+4*nRec; const offs=[]; for(let i=0;i<6;i++) offs.push(dv.getUint32(off+4*i,true)); console.log("first offs",offs,"last offs",dv.getUint32(off+4*nRec,true));
let bad=0,badIdx=-1,prev=-1; for(let r=0;r<nRec;r++){const e=dv.getUint32(20+4*r,true); if(e<=prev||e>=dv.getUint32(8,true)){bad++;badIdx=r;break;} prev=e;} console.log("bad edges",bad,badIdx);
let badoff=0; for(let r=0;r<nRec;r++){const a=dv.getUint32(off+4*r,true),b=dv.getUint32(off+4*(r+1),true); if(b<a||b>nPts){badoff=r;break;}} console.log("badoff",badoff, "off0",dv.getUint32(off,true),"offN",dv.getUint32(off+4*nRec,true));
