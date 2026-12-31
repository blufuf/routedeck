(async () => {
  // Freeze the demo vehicle and drive the card with synthetic fixes along the real route.
  const d = window.__routeDeckDebug, a = d.app, M = d.MapCtl;
  M.updateVehicle = () => false;
  if (a.motionRaf) cancelAnimationFrame(a.motionRaf);
  a.motionRaf = null; a.motion = null;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const q = s => document.querySelector(s);
  const geo = a.state.navigation.route.geometry;
  const routeSteps = a.state.navigation.route.steps;
  const g = a.navGuide;

  const read = () => ({
    visible: !q('#maneuverBanner').classList.contains('hidden'),
    icon: q('#maneuverIcon use')?.getAttribute('href'),
    distance: q('#maneuverDistance')?.textContent,
    text: q('#maneuverText')?.textContent,
  });
  const at = async (lng, lat, posHint) => {
    a.currentFix = { lng, lat, bearing: 0 };
    a.navGuidePos = -1;
    await sleep(280);
    return { ...read(), pos: a.navGuidePos, posHint };
  };
  const out = [];
  // For every manoeuvre step: probe at the geometry vertex just before its apex, so the
  // upcoming card must show exactly that step with its full leg distance.
  for (let k = 1; k < routeSteps.length - 1; k++) {
    const s = routeSteps[k];
    const i = Math.max(0, s.index - 1);
    const r = await at(geo[i][0], geo[i][1], 'before step ' + k + ' idx ' + s.index);
    out.push({ k, stepIdx: s.index, maneuver: s.maneuver, instruction: s.instruction, leg: s.distanceMeters, ...r });
  }
  // Countdown on the first step: start of the last segment, midpoint, 2 m before the apex (Сейчас).
  const first = routeSteps[1];
  const gi = first.index;
  const cum = g.cum;
  const pointAt = (dist) => {
    let lo = 0, hi = cum.length - 1;
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (cum[mid] <= dist) lo = mid; else hi = mid; }
    const f = (dist - cum[lo]) / Math.max(1e-9, cum[lo + 1] - cum[lo]);
    return [geo[lo][0] + (geo[lo + 1][0] - geo[lo][0]) * f, geo[lo][1] + (geo[lo + 1][1] - geo[lo][1]) * f];
  };
  const countdown = [];
  for (const f of [1.0, 0.75, 0.5, 0.25]) {
    const dist = cum[gi - 1] + (cum[gi] - cum[gi - 1]) * f;
    const pt = pointAt(dist);
    const r = await at(pt[0], pt[1], 'first step f=' + f);
    countdown.push({ f, geomDist: Math.round(dist), ...r });
  }
  const near = pointAt(cum[gi] - 2);
  countdown.push({ f: 'apex-2m', ...(await at(near[0], near[1], 'first step apex-2m')) });
  // At the apex itself the card must advance to the next step.
  const apex = await at(geo[gi][0], geo[gi][1], 'first step apex');
  countdown.push({ f: 'apex', ...apex });
  // Last steps: heading to arrive after the final turn.
  const lastTurn = routeSteps[routeSteps.length - 2];
  const lastIdx = Math.min(geo.length - 1, lastTurn.index + 1);
  const towardArrive = await at(geo[lastIdx][0], geo[lastIdx][1], 'after last turn');
  out.push({ k: 'arrive?', stepIdx: lastTurn.index, maneuver: '(after last turn)', instruction: '', leg: '', ...towardArrive });
  return { count: routeSteps.length, out, countdown, finalFixPos: a.navGuidePos, iconSpriteIds: [...document.querySelectorAll('svg.svg-sprite symbol')].map(s => s.id) };
})()
