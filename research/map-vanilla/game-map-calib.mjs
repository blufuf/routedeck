import { ets2ToLngLat } from "../../runtime/map-service/ets2-projection.mjs";
const player=[11.24037298,43.80920400]; const ikea=ets2ToLngLat(1448,38933); const costr=ets2ToLngLat(1050,38903);
console.log("ikea",ikea,"costr",costr);
const sx=(1135-1046)/(ikea[0]-player[0]), sy=(572-540)/(ikea[1]-player[1]); console.log("px/deg",sx,sy);
const pix=ll=>[1046+(ll[0]-player[0])*sx,540+(ll[1]-player[1])*sy]; console.log("costr px",pix(costr));
