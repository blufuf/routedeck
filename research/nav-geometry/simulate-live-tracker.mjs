import fs from "node:fs";
const S=JSON.parse(fs.readFileSync(process.argv[2]+"/research/nav-geometry/live-recording.json","utf8")); const pk=S.packets.filter(x=>x[8]===1&&x[9]===0&&x[7]>20); console.log("packets",pk.length);
function simulate(useUpdated){
  const samples=[]; let st=null; const now0=pk[0][0]; const out=[];
  for(const x of pk){ const t = useUpdated ? x[10] : x[0]; const lng=x[1], lat=x[2];
    if(!st){ st={x:lng,y:lat,vx:0,vy:0,at:t}; samples.push({t,lng,lat}); continue; }
    const dt=(t-st.at)/1000; if(dt<=0.001) continue; const px=st.x+st.vx*dt, py=st.y+st.vy*dt; const rx=lng-px, ry=lat-py; const a=0.35,b=0.07; st.x=px+a*rx; st.y=py+a*ry; st.vx+=(b/dt)*rx; st.vy+=(b/dt)*ry; st.at=t; samples.push({t,lng:st.x,lat:st.y,vx:st.vx,vy:st.vy});
  }
  // sample at 60Hz over moving period; speed of predicted p = p(t)+v*(t-at)
  let lastT=Math.min(...samples.map(s=>s.t)); let end=Math.max(...samples.map(s=>s.t)); let i=0; const speeds=[]; const cos=Math.cos(samples[0].lat*Math.PI/180), R=111320; let prev=null;
  for(let ms=lastT; ms<=end; ms+=1000/60){ const t=ms; while(i+1<samples.length && samples[i+1].t<=t) i++; const s=samples[i]; const dt=(t-s.t)/1000; const lng=s.lng+(s.vx||0)*dt, lat=s.lat+(s.vy||0)*dt; if(prev){ const ddt=(t-prev.t)/1000; if(ddt>0) speeds.push(Math.hypot((lng-prev.lng)*cos*R,(lat-prev.lat)*R)/ddt); } prev={t,lng,lat}; }
  const mean=speeds.reduce((a,b)=>a+b,0)/speeds.length; const sd=Math.sqrt(speeds.reduce((a,b)=>a+(b-mean)*(b-mean),0)/speeds.length); const sorted=[...speeds].sort((a,b)=>a-b); return {n:speeds.length,mean:+mean.toFixed(1),sd:+sd.toFixed(1),p5:+sorted[Math.floor(sorted.length*.05)].toFixed(1),p50:+sorted[Math.floor(sorted.length*.5)].toFixed(1),p95:+sorted[Math.floor(sorted.length*.95)].toFixed(1),min:+sorted[0].toFixed(1),max:+sorted[sorted.length-1].toFixed(1)};
}
console.log("arrival-time:",simulate(false)); console.log("updatedAt:",simulate(true));
