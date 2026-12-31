// Generate two CDP expressions that leave the card showing an exit-right (Gdańsk, loop exit)
// and a roundabout-1 (Nürnberg) for screenshots.
import fs from 'node:fs';
const load = (name) => {
  const r = JSON.parse(fs.readFileSync(`research/nav-fix/logs/route-${name}-v2.json`, 'utf8').replace(/^\uFEFF/, ''));
  return { geometry: r.geometry, distanceMeters: r.distanceMeters, durationSeconds: r.durationSeconds, steps: r.steps };
};
const routes = { gdansk: load('gdansk-berlin'), nurnberg: load('nurnberg-roundabout') };
const make = (name, gi) => `(async () => {
  const d = window.__routeDeckDebug, a = d.app, M = d.MapCtl;
  if (a.socket) { try { a.socket.close(); } catch {} }
  clearTimeout(a.reconnectTimer); clearInterval(window.__navStopTimer);
  window.__navStopTimer = setInterval(() => { clearTimeout(a.reconnectTimer); a.socketOpen = true; }, 40);
  M.updateVehicle = () => false;
  if (a.motionRaf) cancelAnimationFrame(a.motionRaf);
  a.motionRaf = null;
  const rt = ${JSON.stringify(routes[name])};
  a.state.navigation = { active: true, follow: true, destination: { id: 'shot:${name}', name: '${name === 'gdansk' ? 'Berlin' : 'Roundabout'}' }, route: { geometry: rt.geometry, distanceMeters: rt.distanceMeters, durationSeconds: rt.durationSeconds, steps: rt.steps } };
  const geo = rt.geometry, gi = ${gi};
  a.motion = { fromLng: geo[gi][0], fromLat: geo[gi][1], fromBearing: 0, toLng: geo[gi][0], toLat: geo[gi][1], toBearing: 0, startAt: performance.now(), durationMs: 0 };
  M.applyMotionFrame(performance.now());
  await new Promise(r => setTimeout(r, 150));
  return { icon: document.querySelector('#maneuverIcon use')?.getAttribute('href'), dist: document.querySelector('#maneuverDistance')?.textContent, text: document.querySelector('#maneuverText')?.textContent };
})()`;
fs.writeFileSync('research/nav-fix/cdp-shot-gdansk-exit.js', make('gdansk', 0));
fs.writeFileSync('research/nav-fix/cdp-shot-nurnberg-rb.js', make('nurnberg', 22));
console.log('written');
