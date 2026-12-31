// Build a CDP expression that injects the real live Firenze route state (saved from the C# API)
// into the already-open test page, then probes the maneuver card at the start and at the first apex.
import fs from 'node:fs';
const raw = fs.readFileSync('research/nav-fix/logs/state-firenze-live.json', 'utf8').replace(/^\uFEFF/, '');
const state = JSON.parse(raw);
const nav = state.navigation;
const expr = `(async () => {
  const d = window.__routeDeckDebug, a = d.app, M = d.MapCtl;
  if (a.socket) { try { a.socket.close(); } catch {} }
  clearTimeout(a.reconnectTimer);
  clearInterval(window.__navStopTimer);
  window.__navStopTimer = setInterval(() => { clearTimeout(a.reconnectTimer); a.socketOpen = true; }, 40);
  M.updateVehicle = () => false;
  if (a.motionRaf) cancelAnimationFrame(a.motionRaf);
  a.motionRaf = null;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const nav = ${JSON.stringify(nav)};
  a.state.navigation = nav;
  const geo = nav.route.geometry;
  const look = async (i) => {
    a.motion = { fromLng: geo[i][0], fromLat: geo[i][1], fromBearing: 0, toLng: geo[i][0], toLat: geo[i][1], toBearing: 0, startAt: performance.now(), durationMs: 0 };
    M.applyMotionFrame(performance.now());
    await sleep(60);
    const q = s => document.querySelector(s);
    return { at: i, icon: q('#maneuverIcon use')?.getAttribute('href'), dist: q('#maneuverDistance')?.textContent, text: q('#maneuverText')?.textContent };
  };
  const out = [];
  out.push(await look(0));
  out.push(await look(27));
  out.push(await look(28));
  out.push(await look(43));
  out.push(await look(44));
  return { out, routeDist: nav.route.distanceMeters, points: geo.length, steps: nav.route.steps.slice(0, 4).map(s => ({ i: s.index, m: s.maneuver, d: s.distanceMeters })) };
})()`;
fs.writeFileSync('research/nav-fix/cdp-firenze-inject.js', expr);
console.log('written', expr.length);
