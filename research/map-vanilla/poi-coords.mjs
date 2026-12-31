import { ets2FromLngLat, ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
console.log("firenze game", ets2FromLngLat(11.05581,43.89343));
for(const c of [[1448,38933],[1376,39191],[899,41060],[-117,41182]]) console.log(c, ets2ToLngLat(c[0],c[1]));
