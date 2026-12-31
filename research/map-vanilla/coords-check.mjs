import { ets2FromLngLat, ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
for(const c of [[5.55548,50.80642],[5.553846,50.81163],[5.55548,50.8064],[5.55599,50.80467]]){ const g=ets2FromLngLat(...c); console.log(c, g.map(v=>v.toFixed(1)), ets2ToLngLat(...g).map(v=>v.toFixed(5))); }
