import { openArchive, parseTile, lngLatToTile, tilePointToLngLat } from '../../map-style2/tools/lib/mvt-decode.mjs';
const {archive,close}=openArchive('./data/maps/vector/local_ets2.pmtiles');
const target=[11.2505,43.7825]; const R=0.0025;
for(const z of [11,12,13]){
  const [tx0,ty0]=lngLatToTile(target[0],target[1],z);
  let found=[];
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
    const tx=tx0+dx,ty=ty0+dy; const t=await archive.getZxy(z,tx,ty); if(!t)continue;
    for(const layer of parseTile(t.data)) for(const f of layer.feats){ if(f.props.type!=='road')continue;
      const pts=f.parts.flat().map(p=>tilePointToLngLat(z,tx,ty,layer.extent,p[0],p[1]));
      const near=pts.filter(p=>Math.abs(p[0]-target[0])<R&&Math.abs(p[1]-target[1])<R);
      if(near.length) found.push({tx,ty,pts:pts.length,near:near.length,round:Math.max(...pts.map(p=>Math.hypot((p[0]-target[0])*Math.cos(target[1]*Math.PI/180),(p[1]-target[1])))), first:near[0].map(v=>+v.toFixed(5))});
    }
  }
  console.log('z'+z,'features near target:',JSON.stringify(found));
}
close();

