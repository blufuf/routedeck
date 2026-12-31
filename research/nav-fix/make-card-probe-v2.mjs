// Build a CDP expression that injects real sidecar route contracts (v2: exits + roundabouts)
// into the test page and reads the maneuver card at every maneuver index-1 / index.
import fs from 'node:fs';
const load = (name) => {
  const r = JSON.parse(fs.readFileSync(`research/nav-fix/logs/route-${name}-v2.json`, 'utf8').replace(/^\uFEFF/, ''));
  return { geometry: r.geometry, distanceMeters: r.distanceMeters, durationSeconds: r.durationSeconds, steps: r.steps };
};
const routes = {
  firenze: load('firenze'),
  gdansk: load('gdansk-berlin'),
  nurnberg: load('nurnberg-roundabout'),
};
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
  const q = s => document.querySelector(s);
  const read = () => ({ visible: !q('#maneuverBanner').classList.contains('hidden'), icon: q('#maneuverIcon use')?.getAttribute('href'), dist: q('#maneuverDistance')?.textContent, text: q('#maneuverText')?.textContent });
  const routes = ${JSON.stringify(routes)};
  const look = async (geo, gi) => {
    a.motion = { fromLng: geo[gi][0], fromLat: geo[gi][1], fromBearing: 0, toLng: geo[gi][0], toLat: geo[gi][1], toBearing: 0, startAt: performance.now(), durationMs: 0 };
    M.applyMotionFrame(performance.now());
    await sleep(70);
    return { at: gi, ...read() };
  };
  const out = {};
  for (const [name, rt] of Object.entries(routes)) {
    a.state.navigation = { active: true, follow: true, destination: { id: 'test:' + name, name }, route: { geometry: rt.geometry, distanceMeters: rt.distanceMeters, durationSeconds: rt.durationSeconds, steps: rt.steps } };
    const pts = new Set([0]);
    for (const s of rt.steps) if (s.maneuver !== 'depart' && s.maneuver !== 'arrive') { pts.add(Math.max(0, s.index - 1)); pts.add(s.index); }
    const probes = [];
    for (const gi of [...pts].sort((x, y) => x - y)) probes.push(await look(rt.geometry, gi));
    out[name] = { routeDist: Math.round(rt.distanceMeters), points: rt.geometry.length, steps: rt.steps.map(s => ({ i: s.index, m: s.maneuver, d: s.distanceMeters, e: s.exitNumber, inst: s.instruction })), probes };
  }
  // Fake roundabout-2 / roundabout-3 steps on the Nürnberg geometry to check the icon/number mapping.
  const geo = routes.nurnberg.geometry, last = geo.length - 1;
  for (const n of [2, 3]) {
    const steps = [
      { maneuver: 'depart', instruction: 'Начало маршрута. Двигайтесь вперёд', index: 0, distanceMeters: 0, at: geo[0] },
      { maneuver: 'roundabout-' + n, instruction: n === 2 ? 'Круговое движение — второй съезд' : 'Круговое движение — третий съезд', index: 5, distanceMeters: 120, at: geo[5], exitNumber: n },
      { maneuver: 'arrive', instruction: 'Вы прибыли в пункт назначения', index: last, distanceMeters: 400, at: geo[last] },
    ];
    a.state.navigation = { active: true, follow: true, destination: { id: 'fake-rb' + n, name: 'RB' }, route: { geometry: geo, distanceMeters: 520, durationSeconds: 60, steps } };
    out['fake-roundabout-' + n] = [await look(geo, 0)];
  }
  return out;
})()`;
fs.writeFileSync('research/nav-fix/cdp-card-probe-v2.js', expr);
console.log('written', expr.length);
