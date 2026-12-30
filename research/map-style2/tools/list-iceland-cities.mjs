import fs from 'node:fs';
import path from 'node:path';
import { ets2ToLngLat } from '../../map/src/ets2-projection.mjs';
const MAPS = path.resolve(import.meta.dirname, '..', '..', '..', 'data', 'maps');
const c = JSON.parse(fs.readFileSync(path.join(MAPS, 'local_ets2', 'Cities.json'), 'utf8'));
const ice = c.filter(x => /iceland/i.test(JSON.stringify(x)) || /(reyk|akurey|keflav|selfoss|borgarn|blond|blönd|isafj|ísafj|hofn|höfn|egils|husav|húsav|thorsh|þórsh|olafsv|patreks|holmav|sauðark|saudark|dalvik|dalvík|neskaup|eskifj|siglu|vopna|hvamm|fludir|flúðir|hverager|grindav|gardur|garður|stykk|budard|búðard|varmahlid|varmahlíð|blondu|blöndu|sigluf|tálkna|talkna|bildud|bíldud|bolung|suðureyri|sudureyri)/i.test(JSON.stringify(x)));
for (const x of ice) { const [lng, lat] = ets2ToLngLat(x.X, x.Y); console.log(`${x.Token} | ${x.Name} | ${x.Native} | ${lng.toFixed(2)},${lat.toFixed(2)}`); }
