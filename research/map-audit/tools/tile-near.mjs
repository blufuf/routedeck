import { openArchive, parseTile, lngLatToTile, tilePointToLngLat } from '../../map-style2/tools/lib/mvt-decode.mjs';
const {archive,close}=openArchive('./data/maps/vector/local_ets2.pmtiles');
const target=[11.2508,43.7813];
for(const z of [11,12,13]){
  const [tx0,ty0]=lngLatToTile(target[0],target[1],z);
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
    const tx=tx0+dx,ty=ty0+dy; const t=await archive.getZxy(z,tx,ty); if(!t)continue;
    for(const layer of parseTile(t.data)){ const roads=layer.feats.filter(f=>f.props.type==='road'); let best=1e9,bestF=null;
      for(const f of roads){ const pts=f.parts.flat().map(p=>tilePointToLngLat(z,tx,ty,layer.extent,p[0],p[1])); for(const p of pts){ const d=Math.hypot((p[0]-target[0])*Math.cos(target[1]*Math.PI/180),(p[1]-target[1])); if(d<best){best=d;bestF={pts:pts.length,first:p.map(v=>+v.toFixed(5)),props:f.props};} } }
      console.log(`z${z} tile ${tx}/${ty} roads=${roads.length} feats=${layer.feats.length} nearestRoadDistDeg=${best.toFixed(5)} nearest=${JSON.stringify(bestF)}`);
    }
  }
}
close();
