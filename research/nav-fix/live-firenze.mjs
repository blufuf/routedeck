// End-to-end live test: feed a Firenze telemetry position to the test instance (UDP JSON protocol),
// then build a manual route to Tesoro Gustoso (Firenze) through the real C# API.
// Usage: node research/nav-fix/live-firenze.mjs [holdSeconds]
import dgram from 'node:dgram';
import fs from 'node:fs';

const key = fs.readFileSync('research/nav-fix/logs/app-live.key', 'utf8').trim();
const base = 'http://127.0.0.1:17461';
const udpPort = 48165;
const holdSeconds = Number(process.argv[2] || 60);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const socket = dgram.createSocket('udp4');
// Same position as the Scania depot in Firenze вЂ” the nearest snapped graph node is also the one
// the installed app used for the live 278-point route to Tesoro Gustoso.
const packet = { x: 1066.7, y: 0, z: 38922.3, headingDeg: 180, speedKph: 0, paused: true, jobActive: false };
const send = () => socket.send(Buffer.from('ROUTEDECK_TELEMETRY ' + JSON.stringify(packet) + '\n'), udpPort, '127.0.0.1');
send();
const iv = setInterval(send, 400);

async function api(path, opts = {}) {
  const r = await fetch(base + path, { ...opts, headers: { 'X-RouteDeck-Key': key, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const text = await r.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { status: r.status, body };
}

await sleep(1500);
const search = await api('/api/search?q=' + encodeURIComponent('Tesoro Gustoso') + '&limit=10');
const results = search.body.results || [];
console.log('search', search.status, results.map(p => `${p.id} ${p.name} (${p.city})`).join(' | '));
const dest = results.find(p => p.city === 'Firenze') || results[0];
if (!dest) { console.error('no destination found'); process.exit(1); }
const routeRes = await api('/api/route', { method: 'POST', body: JSON.stringify({ destination: dest }) });
console.log('route', routeRes.status, routeRes.body?.ok, routeRes.body?.navigation?.status, routeRes.body?.navigation?.destination?.name, routeRes.body?.navigation?.error || '');

let saved = false;
for (let i = 0; i < 40; i++) {
  const st = await api('/api/state');
  const nav = st.body.navigation;
  if (nav?.active && nav.route) {
    console.log(JSON.stringify({
      active: nav.active, status: nav.status, routeDist: nav.route.distanceMeters,
      points: nav.route.geometry.length, steps: nav.route.steps.length,
      origin: nav.origin, telemetry: [st.body.telemetry?.lng, st.body.telemetry?.lat],
    }));
    for (const s of nav.route.steps) console.log(`${s.maneuver}\t${s.index}\t${s.distanceMeters}\t${s.instruction}`);
    fs.writeFileSync('research/nav-fix/logs/state-firenze-live.json', JSON.stringify(st.body));
    saved = true;
    break;
  }
  await sleep(300);
}
if (!saved) console.error('route did not become active');
await sleep(holdSeconds * 1000);
clearInterval(iv);
socket.close();

