import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
for(const [x,z,lng,lat] of [[4295.23,41116.185,11.993150720531853,43.44361886946818],[4304.178,41104.244,11.99521,43.44577],[4345.24,41069.594,11.99829,43.44834]]){ const ll=ets2ToLngLat(x,z); console.log({x,z,provided:[lng,lat],projected:ll,dlng:ll[0]-lng,dlat:ll[1]-lat}); }
