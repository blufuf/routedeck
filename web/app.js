/* RouteDeck frontend: shared by the in-cab window and the phone browser. */
(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const params = new URLSearchParams(location.search);
  const accessKey = params.get('k') || safeGet('routeDeckKey') || '';
  const isHost = params.get('desktop') === '1' || !!window.chrome?.webview;
  const isCabin = params.get('cabin') === '1';
  // Enlarged in-cabin HUD: only the host window, and only while the game is
  // actually driving with the heading-up focus on the arrow. At a standstill
  // (or pause / outside the game) the normal compact layout returns, just as
  // when the app starts.
  function updateCabinLayout() {
    const t = app.state?.telemetry;
    let drivingFocus = false;
    try {
      drivingFocus = isHost && !!t && t.paused !== true && MapCtl.isHeadingUp(t, app.state);
    } catch { drivingFocus = false; }
    document.body.classList.toggle('cabin', isCabin || drivingFocus);
    updateCabinMetrics();
  }

  // In the cabin layout the small stats card is exactly as wide as the current
  // maneuver card (which sizes itself to its text).
  function updateCabinMetrics() {
    const banner = el?.maneuver;
    const cabin = document.body.classList.contains('cabin');
    let width = 0;
    if (cabin && banner && !banner.classList.contains('hidden')) {
      width = Math.round(banner.getBoundingClientRect().width);
    }
    if (!(width > 0)) width = 354;
    document.documentElement.style.setProperty('--cabin-maneuver-width', width + 'px');
  }
  const appEl = $('#app');
  const SUGGESTIONS = ['Берлин', 'Гданьск', 'Прага', 'Варшава', 'Париж'];
  const KIND_LABELS = {
    city: 'Город', town: 'Город', company: 'Компания', facility: 'Сервис', service: 'Сервис',
    fuel: 'АЗС', gas: 'АЗС', road: 'Дорога', viewpoint: 'Вид', landmark: 'Место', poi: 'Место',
    ferry: 'Паром', train: 'Ж/Д', street: 'Улица', dealer: 'Дилер', garage: 'Гараж',
  };
  const KIND_ICONS = {
    city: 'i-pin', town: 'i-pin', company: 'i-truck', facility: 'i-settings', service: 'i-settings',
    fuel: 'i-pin', gas: 'i-pin', road: 'i-route', viewpoint: 'i-pin', landmark: 'i-pin', poi: 'i-pin',
    ferry: 'i-nav', train: 'i-nav', street: 'i-route', dealer: 'i-truck', garage: 'i-truck',
  };

  const app = {
    state: null, boot: null, urls: null, theme: 'dark', view: 'map',
    map: null, mapReady: false, vehicleMarker: null, vehicleEl: null, vehicleArrowEl: null, destMarker: null,
    popupMarkerEls: null, routeLayerSourceAdded: false, routeKey: '', centeredOnce: false,
    suppressFollowUntil: 0, lastFollowAt: 0, lastNavError: '', lastArtworkKey: '',
    lastQrUrl: '', clockOffset: 0, lastStateAt: 0, searchSeq: 0, searchResults: [],
    searchIndex: -1, searchTimer: null, searchAbort: null, routeRequestSeq: 0,
    socket: null, socketOpen: false, reconnectTimer: null, mapsAvailable: false, serverInstanceId: '',
    lastToast: { text: '', at: 0 },
    detailAvailable: false, detailKey: '', detailChecking: false, lastDetailCheckAt: 0, detailSeq: 0,
    pmtilesArchive: null,
    // Heading-up camera + vehicle marker state.
    routeSyncedKey: '', routeDestId: '', vehicleBearing: 0, vehicleFix: null,
    vehicleArrowAngle: null, headingUpApplied: false,
    // 60 fps rendering from a small buffer of telemetry samples. Rendering a
    // few hundred ms behind the newest sample makes packet irregularity and
    // high-speed jumps invisible (the old linear restart jittered at 50+ km/h).
    motion: null, motionRaf: null, currentFix: null, motionLastTs: 0, cameraHoldUntil: 0,
    fixSamples: [], renderDelayMs: 220, fixIntervalAvg: 0, bearingLastTs: 0, renderPos: null,
    tracker: null,
    drivingPerf: false, hiddenPerfLayers: null,
    motionLastRenderTs: 0, motionFrameBudget: 0,
    // Cached route geometry for the live next-maneuver countdown.
    navGuide: null, navGuideKey: '', navGuidePos: -1, maneuverKey: '',
  };

  const el = {
    boot: $('#bootScreen'), fatal: $('#fatalError'), statusPill: $('#statusPill'), statusText: $('#statusText'),
    demoPill: $('#demoPill'), devBadge: $('#devBadge'), titlebar: $('#titlebar'), host: document.body,
    viewMap: $('#view-map'), viewMusic: $('#view-music'), viewSettings: $('#view-settings'),
    map: $('#map'), mapError: $('#mapError'), mapFabs: $('#mapFabs'), searchDock: $('.search-dock'),
    searchTrigger: $('#searchTrigger'), searchTriggerText: $('#searchTriggerText'), searchPanel: $('#searchPanel'),
    searchInput: $('#searchInput'), searchClear: $('#searchClear'), searchSpinner: $('#searchSpinner'),
    searchHint: $('#searchHint'), searchResults: $('#searchResults'),
    hud: $('#hud'), hudSpeed: $('#hudSpeed'), hudLimit: $('#hudLimit'), limitSign: $('#limitSign'),
    hudTruck: $('#hudTruck'), hudTrip: $('#hudTrip'),
    maneuver: $('#maneuverBanner'), maneuverIcon: $('#maneuverIcon'), maneuverDistance: $('#maneuverDistance'), maneuverText: $('#maneuverText'),
    jobCard: $('#jobCard'), jobOrigin: $('#jobOrigin'), jobDestination: $('#jobDestination'), jobCargo: $('#jobCargo'),
    jobDistance: $('#jobDistance'), jobTime: $('#jobTime'), jobArrival: $('#jobArrival'),
    routeCard: $('#routeCard'), routeDestination: $('#routeDestination'), routeTime: $('#routeTime'),
    routeDistance: $('#routeDistance'), routeArrival: $('#routeArrival'), btnCancelRoute: $('#btnCancelRoute'),
    musicMini: $('#musicMini'), miniArt: $('#miniArt'), miniArtFallback: $('#miniArtFallback'), miniTitle: $('#miniTitle'),
    miniArtist: $('#miniArtist'), miniPlay: $('#miniPlay'), miniPlayIcon: $('#miniPlayIcon'), miniPrev: $('#miniPrev'),
    miniNext: $('#miniNext'), musicMiniOpen: $('#musicMiniOpen'),
    viewMusicEl: $('#view-music'), musicBgArt: $('#musicBgArt'), musicBg: $('.music-bg'), musicArt: $('#musicArt'),
    musicArtFallback: $('#musicArtFallback'), musicTitle: $('#musicTitle'), musicArtist: $('#musicArtist'),
    musicAlbum: $('#musicAlbum'), musicSourceLabel: $('#musicSourceLabel'), musicSourceChip: $('#musicSourceChip'),
    musicPlaybackChip: $('#musicPlaybackChip'), musicProgressFill: $('#musicProgressFill'), musicCurrent: $('#musicCurrent'),
    musicDuration: $('#musicDuration'), musicSeek: $('#musicSeek'), musicPrev: $('#musicPrev'), musicPlay: $('#musicPlay'),
    musicPlayIcon: $('#musicPlayIcon'), musicNext: $('#musicNext'), musicError: $('#musicError'), openWebPlayer: $('#openWebPlayer'),
    musicRefresh: $('#musicRefresh'),
    btnLocate: $('#btnLocate'), btnZoomIn: $('#btnZoomIn'), btnZoomOut: $('#btnZoomOut'),
    btnMinimize: $('#btnMinimize'), btnMaximize: $('#btnMaximize'), btnClose: $('#btnClose'),
    themeToggle: $('#themeToggle'), followToggle: $('#followToggle'), btnCheckUpdate: $('#btnCheckUpdate'), btnReportBug: $('#btnReportBug'), phoneUrl: $('#phoneUrl'), qrBox: $('#qrBox'),
    altUrls: $('#altUrls'), noLanNotice: $('#noLanNotice'), btnCopyUrl: $('#btnCopyUrl'), btnRefreshNet: $('#btnRefreshNet'),
    settingsModeChip: $('#settingsModeChip'), mapsSettingText: $('#mapsSettingText'), mapsSettingChip: $('#mapsSettingChip'),
    aboutVersion: $('#aboutVersion'), aboutTelemetry: $('#aboutTelemetry'), aboutDisplay: $('#aboutDisplay'),
    aboutMaps: $('#aboutMaps'), aboutMusic: $('#aboutMusic'), toastHost: $('#toastHost'),
  };

  // ── Утилиты ─────────────────────────────────────────────────────
  function safeGet(name) { try { return localStorage.getItem(name) || ''; } catch { return ''; } }
  function safeSet(name, value) { try { localStorage.setItem(name, value); } catch { /* private mode */ } }
  function setIcon(node, id) {
    if (!node) return;
    const use = node.tagName && node.tagName.toLowerCase() === 'use' ? node : node.querySelector('use');
    if (use) use.setAttribute('href', '#' + id);
  }
  function setHidden(node, hidden) { if (node) node.classList.toggle('hidden', !!hidden); }
  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }
  function pad2(n) { return String(Math.floor(n)).padStart(2, '0'); }
  function decimal(n, digits = 1) { return Number(n).toFixed(digits).replace('.', ','); }
  function fmtClock(ms) {
    const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
  }
  function fmtDistance(meters) {
    const m = Math.max(0, Number(meters) || 0);
    if (m < 1000) return `${Math.round(m / 10) * 10} м`;
    const km = m / 1000;
    if (km < 100) return `${decimal(km, km < 10 ? 1 : 0)} км`;
    return `${Math.round(km)} км`;
  }
  function fmtKm(km) {
    const v = Math.max(0, Number(km) || 0);
    if (v <= 0) return '—';
    if (v < 1) return `${Math.round(v * 1000)} м`;
    if (v < 100) return `${decimal(v, 1)} км`;
    return `${Math.round(v)} км`;
  }
  function fmtDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    if (s < 60) return '< 1 мин';
    const totalMin = Math.round(s / 60);
    const h = Math.floor(totalMin / 60), m = totalMin % 60;
    if (h <= 0) return `${m} мин`;
    if (m < 5) return `${h} ч`;
    return `${h} ч ${m} мин`;
  }
  function fmtDurationMin(minutes) {
    const m = Math.max(0, Number(minutes) || 0);
    if (m <= 0) return '—';
    if (m < 60) return `${Math.round(m)} мин`;
    return `${Math.floor(m / 60)} ч ${Math.round(m % 60)} мин`;
  }
  function fmtArrival(secondsFromNow) {
    const seconds = Number(secondsFromNow) || 0;
    if (seconds <= 0) return '—';
    const d = new Date(Date.now() + seconds * 1000);
    const now = new Date();
    try {
      if (d.toDateString() === now.toDateString() || seconds < 12 * 3600)
        return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      return d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch { return '—'; }
  }
  function friendlyError(err) {
    if (!err) return 'Неизвестная ошибка';
    if (err.name === 'AbortError') return 'Превышено время ожидания';
    if (err instanceof TypeError) return 'Нет связи с RouteDeck';
    return err.message || String(err);
  }
  function kindLabel(kind) { return KIND_LABELS[String(kind || '').toLowerCase()] || 'Место'; }
  function kindIcon(kind) { return KIND_ICONS[String(kind || '').toLowerCase()] || 'i-pin'; }

  function showFatal(title, message) {
    el.fatal.innerHTML = '';
    const h = document.createElement('h2'); h.textContent = title;
    const p = document.createElement('p'); p.textContent = message;
    el.fatal.append(h, p);
    el.fatal.classList.remove('hidden');
    el.boot?.classList.add('done');
  }

  function reveal() {
    if (el.boot) {
      el.boot.classList.add('done');
      setTimeout(() => { try { el.boot.remove(); } catch { /* ignore */ } }, 500);
    }
    document.body.classList.remove('booting');
  }

  function toast(text, kind = 'info', ttl = 3400) {
    if (!text) return;
    const now = Date.now();
    if (app.lastToast.text === text && now - app.lastToast.at < 1600) return;
    app.lastToast = { text, at: now };
    while (el.toastHost.children.length >= 4) el.toastHost.firstElementChild?.remove();
    const node = document.createElement('div');
    node.className = `toast ${kind === 'error' ? 'error' : kind === 'ok' ? 'ok' : ''}`;
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', kind === 'error' ? '#i-info' : kind === 'ok' ? '#i-flag' : '#i-info');
    icon.append(use);
    const copy = document.createElement('span'); copy.textContent = text;
    node.append(icon, copy);
    el.toastHost.append(node);
    setTimeout(() => { node.classList.add('out'); setTimeout(() => node.remove(), 240); }, ttl);
  }

  async function api(path, { method = 'GET', body = null, timeout = 20000 } = {}) {
    const url = new URL(path, location.origin);
    url.searchParams.set('k', accessKey);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, {
        method,
        cache: 'no-store',
        headers: body != null ? { 'Content-Type': 'application/json' } : undefined,
        body: body != null ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await response.text();
      let data = null;
      if (text) { try { data = JSON.parse(text); } catch { /* not JSON */ } }
      if (!response.ok) {
        const err = new Error(data?.error || `Ошибка сервера (${response.status})`);
        err.status = response.status;
        throw err;
      }
      return data;
    } finally { clearTimeout(timer); }
  }

  function withKey(url) {
    if (!url) return '';
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}k=${encodeURIComponent(accessKey)}`;
  }

  // ── Тема и навигация ────────────────────────────────────────────
  function applyTheme(theme, initial = false) {
    const next = theme === 'light' ? 'light' : 'dark';
    app.theme = next;
    appEl.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    el.themeToggle?.setAttribute('aria-checked', String(next === 'dark'));
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'light' ? '#f4f7fb' : '#0b0e13');
    if (!initial) {
      safeSet('routeDeckTheme', next);
      MapCtl.setTheme(next);
    }
  }

  function setView(view) {
    if (!['map', 'music', 'settings'].includes(view)) return;
    if (app.view === view) { if (view === 'map') { MapCtl.map?.resize(); } return; }
    app.view = view;
    appEl.dataset.view = view;
    el.viewMap.classList.toggle('active', view === 'map');
    el.viewMusic.classList.toggle('active', view === 'music');
    el.viewSettings.classList.toggle('active', view === 'settings');
    $$('[data-nav]').forEach(btn => btn.classList.toggle('active', btn.dataset.nav === view));
    document.title = view === 'map' ? 'RouteDeck — карта' : view === 'music' ? 'RouteDeck — Яндекс Музыка' : 'RouteDeck — настройки';
    if (view !== 'map') closeSearch();
    if (view === 'music' && app.state) renderMusic(app.state.music);
    if (view === 'settings' && app.state) renderServer(app.state);
    if (view === 'map') setTimeout(() => MapCtl.map?.resize(), 40);
  }

  // ── Состояние ───────────────────────────────────────────────────
  function applyState(next, options = {}) {
    if (!next) return;
    const incomingInstance = next.server?.instanceId || '';
    if (incomingInstance) {
      if (app.serverInstanceId && app.serverInstanceId !== incomingInstance) {
        // The server restarted (for example after switching the map pack). Reload once the new
        // server is reachable so styles and map data come from the selected pack.
        app.serverInstanceId = incomingInstance;
        setTimeout(() => { try { location.reload(); } catch { /* ignore */ } }, 200);
        return;
      }
      if (!app.serverInstanceId) app.serverInstanceId = incomingInstance;
    }
    app.state = next;
    updateCabinLayout();
    app.lastStateAt = Date.now();
    app.clockOffset = (Number(next.serverTime) || Date.now()) - Date.now();
    // Keep the settings switch in sync with the server (it used to stay "on" after switching off,
    // so the next click sent the same "off" again and follow could not be re-enabled from the UI).
    el.followToggle?.setAttribute('aria-checked', String(next.navigation?.follow !== false));
    renderConnection();
    renderTelemetry(next.telemetry, next.navigation);
    renderNavigation(next.navigation, next.telemetry);
    updateCabinMetrics();
    renderMusic(next.music);
    renderServer(next);
    MapCtl.onState(options.skipFit === true);
  }

  function renderConnection() {
    const state = app.state;
    if (!state) return;
    const t = state.telemetry || {};
    const s = state.server || {};
    setHidden(el.demoPill, !s.demo);
    el.statusPill.classList.remove('live', 'demo', 'error', 'connecting');
    if (s.demo) {
      el.statusPill.classList.add('demo');
      el.statusText.textContent = 'ТЕЛЕМЕТРИЯ · LIVE';
    } else if (t.connected && t.live) {
      el.statusPill.classList.add('live');
      el.statusText.textContent = 'ETS 2 · LIVE';
    } else if (t.connected && !t.live) {
      el.statusText.textContent = 'ETS 2 · ПАУЗА';
    } else {
      el.statusText.textContent = 'ОЖИДАНИЕ ETS 2';
    }
  }

  function renderTelemetry(t, nav) {
    if (!t) return;
    const speed = Math.round(Number(t.speedKph) || 0);
    const limit = Math.round(Number(t.limitKph) || 0);
    el.hudSpeed.textContent = String(speed);
    el.hudLimit.textContent = limit > 0 ? String(limit) : '–';
    el.limitSign.classList.toggle('none', limit <= 0);
    el.limitSign.classList.toggle('over', limit > 0 && speed > limit + 2);
    el.hud.classList.toggle('stale', !t.connected);

    const truckName = [t.truckMake, t.truckModel].filter(Boolean).join(' ').trim() || t.truck || '';
    if (truckName) el.hudTruck.textContent = truckName;
    else el.hudTruck.textContent = t.connected ? 'Телеметрия активна' : 'Ожидание телеметрии';

    const job = t.job || {};
    const gameTrip = Number(t.routeDistanceKm) > 0 || Number(t.routeTimeMin) > 0;
    if (gameTrip) {
      const parts = [];
      if (Number(t.routeDistanceKm) > 0) parts.push(fmtKm(t.routeDistanceKm));
      if (Number(t.routeTimeMin) > 0) parts.push(fmtDurationMin(t.routeTimeMin));
      el.hudTrip.textContent = parts.join(' · ') + ' по рейсу';
    } else if (job.active && job.sourceCity && job.destCity) {
      el.hudTrip.textContent = `${job.sourceCity} → ${job.destCity}`;
    } else {
      el.hudTrip.textContent = t.hasPosition ? 'Рейс не назначен' : 'Маршрут не построен';
    }

    if (job.active) {
      el.jobOrigin.textContent = job.sourceCity || 'Пункт погрузки';
      el.jobDestination.textContent = job.destCity || 'Пункт выгрузки';
      const cargo = [job.cargo, job.destCompany && job.destCity ? job.destCompany : ''].filter(Boolean).join(' · ');
      el.jobCargo.textContent = cargo || (job.sourceCompany ? job.sourceCompany : 'Грузовой рейс');
      el.jobDistance.textContent = fmtKm(t.routeDistanceKm);
      el.jobTime.textContent = fmtDurationMin(t.routeTimeMin);
      el.jobArrival.textContent = Number(t.routeTimeMin) > 0 ? fmtArrival(Number(t.routeTimeMin) * 60) : '—';
    }
  }

  // Icon selection uses the structured maneuver first (exit-right, roundabout-2, sharp-left, ...);
  // the instruction text is only a fallback for old backends without a `maneuver` field.
  // The ids must match the SVG symbols in index.html: i-turn-*, i-exit-*, i-slight-*, i-sharp-*,
  // i-uturn, i-roundabout[-N], i-straight, i-arrive.
  function maneuverIconId(step) {
    const m = String(step?.maneuver || '').toLowerCase().trim().replace(/[\s_]+/g, '-');
    const dir = String(step?.direction || '').toLowerCase();
    const ordinalOfText = (text, fallback) => {
      const words = { 'перв': 1, 'втор': 2, 'трет': 3, 'четв': 4, 'четверт': 4, 'пят': 5, 'шест': 6, 'седьм': 7, 'восьм': 8, 'девят': 9, 'десят': 10 };
      for (const [stem, n] of Object.entries(words)) if (new RegExp(stem + '[а-яё]*\\s+съезд').test(text)) return n;
      const num = /съезд\s*№?\s*(\d+)/.exec(text) || /roundabout[-_ ]?(\d+)/.exec(m);
      if (num) return Number(num[1]);
      const n = Number(fallback);
      return Number.isFinite(n) && n >= 1 ? n : 0;
    };
    if (/roundabout|rotary|кольц|кругов/.test(m)) {
      const n = ordinalOfText(String(step?.instruction || '').toLowerCase(), step?.exitNumber);
      return n >= 1 && n <= 6 ? `i-roundabout-${n}` : 'i-roundabout';
    }
    if (/u-?turn|разворот/.test(m)) return 'i-uturn';
    if (/(exit|keep)/.test(m)) {
      const side = /left/.test(m) ? 'left' : /right/.test(m) ? 'right' : (dir === 'left' || dir === 'right' ? dir : '');
      if (side) return `i-exit-${side}`;
    }
    if (/slight/.test(m)) {
      const side = /left/.test(m) ? 'left' : /right/.test(m) ? 'right' : (dir === 'left' || dir === 'right' ? dir : '');
      if (side) return `i-slight-${side}`;
    }
    if (/sharp/.test(m)) {
      const side = /left/.test(m) ? 'left' : /right/.test(m) ? 'right' : (dir === 'left' || dir === 'right' ? dir : '');
      if (side) return `i-sharp-${side}`;
    }
    if (/left/.test(m)) return 'i-turn-left';
    if (/right/.test(m)) return 'i-turn-right';
    if ((m === 'turn' || m === '') && (dir === 'left' || dir === 'right')) return `i-turn-${dir}`;
    if (/arrive|destination|finish|flag/.test(m)) return 'i-arrive';
    if (/straight|continue|forward|depart|start/.test(m)) return 'i-straight';

    // Fallback: classify by the instruction text.
    const text = String(step?.instruction || '').toLowerCase();
    if (/кругов|roundabout/.test(text)) {
      const n = ordinalOfText(text, step?.exitNumber);
      return n >= 1 && n <= 6 ? `i-roundabout-${n}` : 'i-roundabout';
    }
    if (/разверн|u-?turn/.test(text)) return 'i-uturn';
    const side = /(левее|налево|влево|\bleft\b)/.test(text) ? 'left'
      : /(правее|направо|вправо|\bright\b)/.test(text) ? 'right' : '';
    if (side) {
      if (/съезд|exit|держитесь|keep/.test(text)) return `i-exit-${side}`;
      if (/резко|sharp/.test(text)) return `i-sharp-${side}`;
      if (/плавно|slight/.test(text)) return `i-slight-${side}`;
      return `i-turn-${side}`;
    }
    if (/прибыт|финиш|arrive/.test(text)) return 'i-arrive';
    return 'i-straight';
  }

  function nearestGeometryIndex(geometry, lng, lat) {
    const cos = Math.cos(lat * Math.PI / 180) || 1;
    let best = -1, bestD = Infinity;
    for (let i = 0; i < geometry.length; i++) {
      const dx = (geometry[i][0] - lng) * cos * 111195;
      const dy = (geometry[i][1] - lat) * 111195;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    return { index: best, distance: Math.sqrt(bestD) };
  }

  // Geometry vertex for every step. RouteStep.Index comes from the sidecar through C#
  // (RouteStep.Index); if an older backend omits it, fall back to the step's `at` point.
  function stepGeometryIndices(steps, geometry) {
    return steps.map(step => {
      const raw = Number(step?.index);
      const valid = Number.isFinite(raw) && raw >= 0 && raw <= geometry.length - 1 ? Math.round(raw) : -1;
      const at = Array.isArray(step?.at) && step.at.length >= 2 ? step.at : null;
      if (!at || !Number.isFinite(Number(at[0])) || !Number.isFinite(Number(at[1]))) return valid;
      if (valid >= 0) {
        const d = haversineMeters(geometry[valid][0], geometry[valid][1], Number(at[0]), Number(at[1]));
        if (d <= 2) return valid; // the index matches the reported maneuver point
      }
      const near = nearestGeometryIndex(geometry, Number(at[0]), Number(at[1]));
      return near.index >= 0 && near.distance < 500 ? near.index : valid;
    });
  }

  // Game-distance progress at a geometry distance. `steps[].distanceMeters` are game metres
  // (1:3 inside cities, 1:19 outside), while the WGS84 geometry is roughly at map scale (19x
  // world) even inside cities. A single global route.distanceMeters/geometryTotal scale therefore
  // overstates in-city distances ~6x. Instead, anchor the cumulative game distance at every
  // step (its index is in the geometry) and interpolate between the neighbouring anchors.
  function gameProgressAt(g, geomProgress) {
    const anchors = g.anchors;
    if (!g.useStepDistances || !anchors || !anchors.length) return geomProgress * g.scale;
    if (geomProgress <= anchors[0].geom) return anchors[0].game;
    const last = anchors[anchors.length - 1];
    if (geomProgress >= last.geom) return last.game + (geomProgress - last.geom) * g.scale;
    let lo = 0, hi = anchors.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (anchors[mid].geom <= geomProgress) lo = mid; else hi = mid;
    }
    const a = anchors[lo], b = anchors[lo + 1];
    const span = b.geom - a.geom;
    const f = span > 0 ? Math.max(0, Math.min(1, (geomProgress - a.geom) / span)) : 0;
    return a.game + (b.game - a.game) * f;
  }

  // ── Живой манёвр: прогресс по геометрии маршрута, а не статичный шаг ──
  function buildNavGuide(nav) {
    const route = nav?.route;
    const geometry = Array.isArray(route?.geometry) ? route.geometry : [];
    if (!route || geometry.length < 2) return null;
    const steps = Array.isArray(route.steps) ? route.steps : [];
    const stepGameTotal = steps.reduce((sum, s, k) => k === 0 ? 0 : sum + Math.max(0, Number(s?.distanceMeters) || 0), 0);
    const key = [
      nav.destination?.id || '', Number(route.distanceMeters) || 0, geometry.length,
      geometry[0]?.[0], geometry[0]?.[1],
      geometry[geometry.length - 1]?.[0], geometry[geometry.length - 1]?.[1], steps.length,
      steps[steps.length - 1]?.index, stepGameTotal,
    ].join('|');
    if (app.navGuide && app.navGuideKey === key) return app.navGuide;
    const cum = new Float64Array(geometry.length);
    for (let i = 1; i < geometry.length; i++) {
      cum[i] = cum[i - 1] + haversineMeters(
        geometry[i - 1][0], geometry[i - 1][1], geometry[i][0], geometry[i][1]);
    }
    const total = cum[geometry.length - 1] || 1;
    const scale = Number(route.distanceMeters) > 0 ? Number(route.distanceMeters) / total : 1;
    const indices = stepGeometryIndices(steps, geometry);
    const cumGame = new Float64Array(steps.length);
    for (let k = 1; k < steps.length; k++) cumGame[k] = cumGame[k - 1] + Math.max(0, Number(steps[k]?.distanceMeters) || 0);
    const anchors = [];
    for (let k = 0; k < steps.length; k++) {
      const gi = indices[k];
      if (gi >= 0 && gi < cum.length) anchors.push({ gi, geom: cum[gi], game: cumGame[k], k });
    }
    anchors.sort((a, b) => a.geom - b.geom || a.k - b.k);
    const useStepDistances = steps.length > 0 && cumGame[steps.length - 1] > 1 && anchors.length > 0;
    app.navGuideKey = key;
    app.navGuide = { key, geometry, cum, total, scale, steps, stepIndices: indices, cumGame, anchors, useStepDistances };
    app.navGuidePos = -1;
    app.maneuverKey = '';
    return app.navGuide;
  }

  function routeProgress(g, lng, lat) {
    const count = g.geometry.length;
    if (count < 2) return { progress: 0, posIndex: 0, offRoute: 0 };
    const cos = Math.cos(lat * Math.PI / 180) || 1;
    const px = lng * cos * 111195, py = lat * 111195;
    const scan = (from, to) => {
      let bestI = from, bestT = 0, bestD2 = Infinity;
      for (let i = from; i <= to; i++) {
        const a = g.geometry[i], b = g.geometry[i + 1];
        const ax = a[0] * cos * 111195, ay = a[1] * 111195;
        const bx = b[0] * cos * 111195, by = b[1] * 111195;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const qx = ax + dx * t, qy = ay + dy * t;
        const d2 = (px - qx) ** 2 + (py - qy) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; bestT = t; }
      }
      return { i: bestI, t: bestT, d2: bestD2 };
    };
    let best;
    if (app.navGuidePos >= 0) {
      best = scan(Math.max(0, app.navGuidePos - 80), Math.min(count - 2, app.navGuidePos + 240));
      if (best.d2 > 250000) { // >500 m from the local window: search the whole route
        const full = scan(0, count - 2);
        if (full.d2 < best.d2) best = full;
      }
    } else {
      best = scan(0, count - 2);
    }
    app.navGuidePos = best.i;
    const segLen = g.cum[best.i + 1] - g.cum[best.i];
    const progress = g.cum[best.i] + segLen * best.t;
    // Advance to the next vertex only when the fix is within ~2 m of it. A fractional threshold
    // (t > 0.985) switched the card tens of metres (on long legs — kilometres) before the turn and
    // skipped the "Сейчас" state entirely.
    const nearVertex = segLen > 0 && (1 - best.t) * segLen <= 2;
    return { progress, posIndex: best.i + (nearVertex ? 1 : 0), offRoute: Math.sqrt(best.d2) };
  }

  function fmtManeuverDistance(meters) {
    const m = Math.max(0, Number(meters) || 0);
    if (m < 8) return 'Сейчас';
    if (m < 1000) return `через ${Math.round(m / 5) * 5} м`;
    return `через ${fmtDistance(m)}`;
  }

  function renderManeuverCard(nav, t) {
    if (!nav?.active || !nav.route) {
      el.maneuver.classList.add('hidden');
      app.maneuverKey = '';
      return;
    }
    const g = buildNavGuide(nav);
    if (!g) { el.maneuver.classList.add('hidden'); app.maneuverKey = ''; return; }
    const fix = app.currentFix || (t?.hasMapPosition ? { lng: Number(t.lng), lat: Number(t.lat) } : null);
    let progress = 0, posIndex = 0;
    if (fix && Number.isFinite(fix.lng) && Number.isFinite(fix.lat)) {
      const p = routeProgress(g, fix.lng, fix.lat);
      progress = p.progress;
      posIndex = p.posIndex;
    }
    const steps = g.steps;
    if (!steps.length) { el.maneuver.classList.add('hidden'); app.maneuverKey = ''; return; }
    const stepIdx = g.stepIndices;
    // First upcoming maneuver that is not depart/arrive; arrive is the fallback.
    let nextK = -1;
    for (let k = 0; k < steps.length; k++) {
      const s = steps[k];
      if (!s || !(stepIdx[k] > posIndex + 0.5)) continue;
      if (['depart', 'arrive'].includes(s.maneuver) || /отправ|прибыт/i.test(s.instruction || '')) continue;
      nextK = k; break;
    }
    if (nextK < 0) {
      for (let k = 0; k < steps.length; k++) if (stepIdx[k] > posIndex + 0.5) { nextK = k; break; }
    }
    if (nextK < 0) nextK = steps.length - 1;
    const next = steps[nextK];
    const pointIdx = Math.max(0, Math.min(g.cum.length - 1, stepIdx[nextK] >= 0 ? stepIdx[nextK] : 0));
    const gameNow = gameProgressAt(g, progress);
    const targetGame = g.useStepDistances
      ? g.cumGame[nextK]
      : (g.cum[pointIdx] || 0) * g.scale;
    const remaining = Math.max(0, targetGame - gameNow);
    const distanceText = fmtManeuverDistance(remaining);
    const instruction = next.instruction || 'Следуйте по маршруту';
    const icon = maneuverIconId(next);
    const key = `${icon}|${distanceText}|${instruction}`;
    if (key !== app.maneuverKey) {
      app.maneuverKey = key;
      setIcon(el.maneuverIcon, icon);
      el.maneuverDistance.textContent = distanceText;
      el.maneuverText.textContent = instruction;
    }
    setHidden(el.maneuver, false);
  }

  function renderNavigation(nav, t) {
    if (!nav) return;
    const route = nav.route;
    const active = !!(nav.active && route && Array.isArray(route.geometry) && route.geometry.length > 1);
    setHidden(el.routeCard, !active);
    const showJob = !active && nav.status !== 'routing' && !!(t.job && t.job.active);
    setHidden(el.jobCard, !showJob);
    el.viewMap.classList.toggle('has-card', active || showJob);
    el.viewMap.classList.toggle('has-route', active);

    if (active) {
      const destinationName = nav.destination?.name || 'Пункт назначения';
      el.routeDestination.textContent = destinationName;
      el.routeTime.textContent = fmtDuration(route.durationSeconds);
      el.routeDistance.textContent = fmtDistance(route.distanceMeters);
      el.routeArrival.textContent = fmtArrival(route.durationSeconds);
      el.searchTriggerText.textContent = destinationName;

      renderManeuverCard(nav, t);
    } else {
      el.maneuver.classList.add('hidden');
      app.maneuverKey = '';
      if (nav.status !== 'routing') el.searchTriggerText.textContent = 'Куда едем?';
    }

    if (nav.error && nav.status === 'error') {
      if (nav.error !== app.lastNavError) {
        toast(nav.error, 'error', 6500);
        app.lastNavError = nav.error;
      }
    } else if (!nav.error) {
      app.lastNavError = '';
    }
  }

  function renderMusic(music) {
    if (!music) return;
    const available = !!music.available;
    const hasTrack = available && !!music.title;
    el.viewMusicEl.classList.toggle('has-track', hasTrack);
    const sourceLabel = music.sourceLabel || (music.isYandex ? 'Яндекс Музыка' : 'Системный плеер');
    const sourceChip = available
      ? (music.isYandex ? 'Яндекс Музыка · Windows' : (sourceLabel || 'Медиа'))
      : 'Системный медиацентр';
    el.musicSourceChip.textContent = sourceChip;
    el.musicSourceLabel.textContent = hasTrack ? sourceLabel : (music.isYandex ? 'Яндекс Музыка' : 'Медиацентр Windows');

    el.musicTitle.textContent = hasTrack ? music.title : 'Ничего не играет';
    el.musicArtist.textContent = hasTrack
      ? (music.artist || 'Исполнитель не указан')
      : 'Запустите Яндекс Музыку на этом компьютере — трек появится здесь автоматически.';
    el.musicAlbum.textContent = hasTrack && music.album ? `Альбом · ${music.album}` : '';
    el.musicPlaybackChip.textContent = !available ? 'Нет сессии' : (music.isPlaying ? 'Играет' : 'Пауза');
    el.musicPlaybackChip.classList.toggle('chip-ok', available && music.isPlaying);
    el.musicPlaybackChip.classList.toggle('chip-muted', !available || !music.isPlaying);

    setIcon(el.musicPlayIcon, music.isPlaying ? 'i-pause' : 'i-play');
    setIcon(el.miniPlayIcon, music.isPlaying ? 'i-pause' : 'i-play');
    el.musicPlay.disabled = !available || music.canPlayPause === false;
    el.musicPrev.disabled = !available || music.canPrevious === false;
    el.musicNext.disabled = !available || music.canNext === false;
    el.miniPlay.disabled = el.musicPlay.disabled;
    el.miniPrev.disabled = el.musicPrev.disabled;
    el.miniNext.disabled = el.musicNext.disabled;
    el.musicPlay.setAttribute('aria-label', music.isPlaying ? 'Пауза' : 'Воспроизвести');
    el.miniPlay.setAttribute('aria-label', music.isPlaying ? 'Пауза' : 'Воспроизвести');

    el.miniTitle.textContent = hasTrack ? music.title : 'Ничего не играет';
    el.miniArtist.textContent = hasTrack ? (music.artist || '') : 'Откройте плеер';

    el.musicError.classList.toggle('hidden', available || !music.error);
    if (!available && music.error) el.musicError.textContent = music.error;

    el.musicMini.classList.remove('hidden');
    const artKey = hasTrack && music.artworkUrl ? (music.artworkVersion || music.artworkUrl) : '';
    if (artKey !== app.lastArtworkKey) {
      app.lastArtworkKey = artKey;
      if (artKey) {
        const src = withKey(music.artworkUrl) + (music.artworkVersion ? `&v=${encodeURIComponent(music.artworkVersion)}` : '');
        el.musicArt.src = src; el.musicBgArt.src = src; el.miniArt.src = src;
        el.musicArt.classList.remove('hidden'); el.miniArt.classList.remove('hidden');
        el.musicArtFallback.classList.add('hidden'); el.miniArtFallback.classList.add('hidden');
        el.musicBg.style.background = '';
        // Broken artwork should quietly fall back to the branded cover.
        el.musicArt.onerror = () => {
          el.musicArt.classList.add('hidden'); el.musicArtFallback.classList.remove('hidden');
          el.musicBgArt.removeAttribute('src');
        };
      } else {
        el.musicArt.classList.add('hidden'); el.miniArt.classList.add('hidden');
        el.musicArtFallback.classList.remove('hidden'); el.miniArtFallback.classList.remove('hidden');
        el.musicArt.removeAttribute('src'); el.musicBgArt.removeAttribute('src'); el.miniArt.removeAttribute('src');
      }
    }
    updateMusicProgress(music);
  }

  function updateMusicProgress(music) {
    if (!music) return;
    const m = app.state?.music || music;
    const duration = Math.max(0, Number(m.durationMs) || 0);
    const serverNow = Date.now() + (app.clockOffset || 0);
    let pos = Math.max(0, Number(m.positionMs) || 0);
    if (m.isPlaying) pos += Math.max(0, serverNow - (Number(m.positionUpdatedAt) || serverNow));
    pos = clamp(pos, 0, Math.max(duration, pos));
    const ratio = duration > 0 ? clamp(pos / duration, 0, 1) : 0;
    el.musicProgressFill.style.width = `${(ratio * 100).toFixed(2)}%`;
    el.musicCurrent.textContent = fmtClock(pos);
    el.musicDuration.textContent = fmtClock(duration);
    el.musicSeek.dataset.duration = String(duration);
  }

  function renderServer(stateOrServer) {
    if (!stateOrServer) return;
    // Callers pass either the full AppState (applyState/setView) or state.server (mediaAction).
    // Reading mapsAvailable/demo from the AppState itself always yielded undefined → the settings
    // screen claimed the map data was missing even when the server reported it available.
    const server = stateOrServer.server || stateOrServer;
    const t = app.state?.telemetry || {};
    const music = app.state?.music || {};
    const mapsOk = !!server.mapsAvailable;
    setHidden(el.devBadge, !/-dev/i.test(String(server.version || '')));
    app.mapsAvailable = mapsOk;
    el.settingsModeChip.textContent = server.demo ? 'Демо-режим' : (isHost ? 'Режим кабины' : 'Телефонный режим');
    el.mapsSettingText.textContent = mapsOk ? 'Локальный граф маршрутов и карта ETS 2' : 'Данные карты не найдены или ещё не подключены';
    el.mapsSettingChip.textContent = mapsOk ? 'ГОТОВО' : 'НЕТ';
    el.mapsSettingChip.className = `chip ${mapsOk ? 'chip-ok' : 'chip-warn'}`;
    el.aboutVersion.textContent = `RouteDeck ${server.version || '—'}`;
    el.aboutTelemetry.textContent = server.demo
      ? 'Демо-поток активен'
      : (t.connected ? `Плагин активен · UDP ${server.telemetryPort || 48156}` : 'Ожидание ETS 2');
    el.aboutDisplay.textContent = server.desktop
      ? (server.pluginInstalled ? 'Мост в кабину установлен' : 'Мост в кабину не установлен')
      : 'Управление с телефона';
    el.aboutMaps.textContent = mapsOk ? 'Локальный граф ETS 2' : 'Маршруты недоступны';
    el.aboutMusic.textContent = music.available ? 'Медиасессия активна' : 'Нет активной медиасессии';
  }

  // ── Плеер ───────────────────────────────────────────────────────
  async function refreshState(silent = true) {
    try {
      const state = await api('/api/state', { timeout: 8000 });
      applyState(state);
      return true;
    } catch (err) {
      if (!silent) toast('Не удалось обновить состояние: ' + friendlyError(err), 'error');
      return false;
    }
  }

  async function mediaAction(action, positionMs = undefined) {
    const payload = { action };
    if (positionMs != null && Number.isFinite(positionMs)) payload.positionMs = Math.round(positionMs);
    try {
      const res = await api('/api/media', { method: 'POST', body: payload, timeout: 10000 });
      if (res?.music) {
        if (app.state) { app.state.music = res.music; renderMusic(res.music); renderServer(app.state.server); }
        else refreshState();
      }
      if (!res?.ok && res?.music?.error) toast(res.music.error, 'error', 4500);
    } catch (err) {
      toast('Не удалось управлять плеером: ' + friendlyError(err), 'error', 4500);
    }
  }

  async function openOfficialPlayer() {
    try {
      await api('/api/player/open', { method: 'POST', body: {}, timeout: 10000 });
      toast(isHost ? 'Открываю официальный веб-плеер Яндекс Музыки…' : 'Плеер открывается на компьютере. Управление — с этого экрана.', 'info', 4200);
    } catch (err) {
      toast('Не удалось открыть плеер: ' + friendlyError(err), 'error', 4500);
    }
  }

  function bindMusicControls() {
    el.musicPlay.addEventListener('click', () => mediaAction('toggle'));
    el.miniPlay.addEventListener('click', () => mediaAction('toggle'));
    el.musicPrev.addEventListener('click', () => mediaAction('previous'));
    el.miniPrev.addEventListener('click', () => mediaAction('previous'));
    el.musicNext.addEventListener('click', () => mediaAction('next'));
    el.miniNext.addEventListener('click', () => mediaAction('next'));
    el.openWebPlayer.addEventListener('click', openOfficialPlayer);
    el.musicRefresh.addEventListener('click', async () => {
      el.musicRefresh.disabled = true;
      await refreshState(false);
      el.musicRefresh.disabled = false;
      toast('Состояние медиацентра обновлено', 'ok', 1800);
    });
    el.musicMiniOpen.addEventListener('click', () => setView('music'));
    el.musicSeek.addEventListener('click', (event) => {
      const music = app.state?.music;
      if (!music?.available || !(music.durationMs > 0)) return;
      const rect = el.musicSeek.getBoundingClientRect();
      const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
      mediaAction('seek', ratio * music.durationMs);
    });
  }

  // ── Поиск и маршрут ─────────────────────────────────────────────
  function openSearch() {
    el.searchDock.classList.add('search-open');
    el.searchPanel.classList.remove('hidden');
    el.searchInput.focus({ preventScroll: true });
    if ((el.searchInput.value || '').trim().length >= 2) onSearchInput();
    else showSearchIdle();
  }

  function closeSearch() {
    if (!el.searchDock.classList.contains('search-open')) return;
    el.searchDock.classList.remove('search-open');
    el.searchPanel.classList.add('hidden');
    el.searchInput.blur();
  }

  function showSearchIdle() {
    app.searchSeq++;
    app.searchResults = []; app.searchIndex = -1;
    setHidden(el.searchSpinner, true);
    setHidden(el.searchClear, true);
    el.searchHint.classList.remove('hidden');
    el.searchHint.textContent = 'Начните вводить название — поиск работает по установленной карте ETS 2.';
    el.searchResults.innerHTML = '';
    const wrap = document.createElement('div'); wrap.className = 'search-suggestions';
    SUGGESTIONS.forEach(name => {
      const chip = document.createElement('button');
      chip.type = 'button'; chip.className = 'suggestion'; chip.textContent = name;
      chip.addEventListener('click', () => {
        el.searchInput.value = name;
        el.searchInput.focus({ preventScroll: true });
        onSearchInput();
      });
      wrap.append(chip);
    });
    el.searchResults.append(wrap);
  }

  function onSearchInput() {
    const query = (el.searchInput.value || '').trim();
    setHidden(el.searchClear, !query);
    if (app.searchAbort) { try { app.searchAbort.abort(); } catch { /* ignore */ } app.searchAbort = null; }
    clearTimeout(app.searchTimer);
    if (query.length < 2) { showSearchIdle(); return; }
    const seq = ++app.searchSeq;
    setHidden(el.searchSpinner, false);
    el.searchHint.classList.add('hidden');
    app.searchTimer = setTimeout(() => performSearch(query, seq), 190);
  }

  async function performSearch(query, seq) {
    const controller = new AbortController();
    app.searchAbort = controller;
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const url = new URL('/api/search', location.origin);
      url.searchParams.set('k', accessKey); url.searchParams.set('q', query); url.searchParams.set('limit', '14');
      const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Ошибка поиска (${response.status})`);
      if (seq !== app.searchSeq) return;
      app.searchResults = Array.isArray(data.results) ? data.results : [];
      app.searchIndex = -1;
      setHidden(el.searchSpinner, true);
      if (!app.searchResults.length) { renderSearchEmpty('Ничего не найдено', `По запросу «${query}» ничего нет. Попробуйте другое название или проверьте раскладку.`); return; }
      renderSearchResults();
    } catch (err) {
      if (seq !== app.searchSeq) return;
      setHidden(el.searchSpinner, true);
      if (err.name === 'AbortError') return;
      renderSearchEmpty('Поиск недоступен', friendlyError(err));
    } finally { clearTimeout(timer); if (app.searchAbort === controller) app.searchAbort = null; }
  }

  function renderSearchEmpty(title, text) {
    el.searchResults.innerHTML = '';
    const node = document.createElement('div'); node.className = 'search-empty';
    node.innerHTML = '<svg><use href="#i-search"/></svg><strong></strong><span></span>';
    $('strong', node).textContent = title;
    $('span', node).textContent = text;
    el.searchResults.append(node);
  }

  function renderSearchResults() {
    el.searchResults.innerHTML = '';
    app.searchResults.forEach((place, index) => {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'result-item'; btn.setAttribute('role', 'option');
      btn.dataset.index = String(index);
      const kind = String(place.kind || 'place').toLowerCase();
      btn.innerHTML = `<span class="result-icon kind-${kind.replace(/[^a-z0-9_-]/g, '')}"><svg><use href="#${kindIcon(kind)}"/></svg></span>
        <span class="result-copy"><span class="result-name"></span><span class="result-sub"></span></span>
        <span class="result-kind"></span><svg class="result-go"><use href="#i-chevron"/></svg>`;
      $('.result-name', btn).textContent = place.name || 'Без названия';
      const subParts = [];
      if (place.subtitle) subParts.push(place.subtitle);
      if (place.city && place.city !== place.name) subParts.push(place.city);
      if (place.company && place.company !== place.name) subParts.push(place.company);
      $('.result-sub', btn).textContent = subParts.join(' · ') || (kindLabel(kind));
      $('.result-kind', btn).textContent = kindLabel(kind);
      btn.addEventListener('pointerenter', () => selectSearchIndex(index, false));
      btn.addEventListener('click', () => choosePlace(place));
      el.searchResults.append(btn);
    });
  }

  function selectSearchIndex(index, scroll = true) {
    if (!app.searchResults.length) return;
    const next = ((index % app.searchResults.length) + app.searchResults.length) % app.searchResults.length;
    app.searchIndex = next;
    $$('.result-item', el.searchResults).forEach((node, i) => node.classList.toggle('selected', i === next));
    if (scroll) $(`.result-item[data-index="${next}"]`, el.searchResults)?.scrollIntoView({ block: 'nearest' });
  }

  function onSearchKey(event) {
    const count = app.searchResults.length;
    if (event.key === 'ArrowDown' && count) { event.preventDefault(); selectSearchIndex(app.searchIndex + 1); }
    else if (event.key === 'ArrowUp' && count) { event.preventDefault(); selectSearchIndex(app.searchIndex - 1); }
    else if (event.key === 'Enter' && count) {
      event.preventDefault();
      const chosen = app.searchResults[app.searchIndex >= 0 ? app.searchIndex : 0];
      if (chosen) choosePlace(chosen);
    } else if (event.key === 'Escape') {
      event.preventDefault(); closeSearch();
    }
  }

  async function choosePlace(place) {
    if (!place) return;
    closeSearch();
    await buildRoute(place);
  }

  async function buildRoute(place) {
    const seq = ++app.routeRequestSeq;
    el.searchTriggerText.textContent = place.name || 'Строю маршрут…';
    toast(`Строю маршрут до «${place.name}»…`, 'info', 1800);
    try {
      const res = await api('/api/route', { method: 'POST', body: { destination: place }, timeout: 35000 });
      if (seq !== app.routeRequestSeq) return;
      if (res?.state) applyState(res.state);
      if (!res?.ok) {
        toast(res?.navigation?.error || 'Маршрут не найден', 'error', 6500);
      } else if (res.navigation?.route) {
        const route = res.navigation.route;
        toast(`Маршрут построен · ${fmtDistance(route.distanceMeters)} · ${fmtDuration(route.durationSeconds)}`, 'ok', 3400);
      }
    } catch (err) {
      if (seq !== app.routeRequestSeq) return;
      toast('Не удалось построить маршрут: ' + friendlyError(err), 'error', 6000);
      if (app.state?.navigation?.active) el.searchTriggerText.textContent = app.state.navigation.destination?.name || 'Куда едем?';
      else el.searchTriggerText.textContent = 'Куда едем?';
    }
  }

  async function cancelRoute() {
    try {
      const res = await api('/api/route/cancel', { method: 'POST', body: {} });
      if (res?.state) applyState(res.state);
      toast('Маршрут завершён', 'info', 2000);
    } catch (err) {
      toast('Не удалось завершить маршрут: ' + friendlyError(err), 'error');
    }
  }

  // ── Настройки, URL и QR ─────────────────────────────────────────
  function renderUrlsUI() {
    const urls = app.urls || {};
    const lan = Array.isArray(urls.lanUrls) ? urls.lanUrls.filter(Boolean) : [];
    const primary = urls.primaryLanUrl || lan[0] || urls.localUrl || '';
    el.phoneUrl.textContent = primary || 'Нет доступного адреса';
    setHidden(el.noLanNotice, !!urls.primaryLanUrl);
    if (primary && primary !== app.lastQrUrl && window.qrcode) {
      try {
        const qr = window.qrcode(0, 'M');
        qr.addData(primary); qr.make();
        el.qrBox.innerHTML = qr.createImgTag(6, 9);
        app.lastQrUrl = primary;
      } catch (err) { console.warn('QR:', err); el.qrBox.textContent = 'QR'; }
    }
    if (!primary) el.qrBox.textContent = '—';
    el.altUrls.innerHTML = '';
    const all = [];
    if (urls.localUrl) all.push({ url: urls.localUrl, label: 'На этом ПК' });
    lan.forEach((url, index) => { if (url !== primary) all.push({ url, label: `Сеть ${index + 1}` }); });
    all.forEach(item => {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'alt-url';
      btn.title = item.url;
      const label = document.createElement('b'); label.textContent = item.label;
      const host = document.createElement('span');
      try { host.textContent = new URL(item.url).host; } catch { host.textContent = item.url; }
      btn.append(label, host);
      btn.addEventListener('click', () => copyText(item.url, 'Адрес скопирован'));
      el.altUrls.append(btn);
    });
  }

  async function refreshUrls() {
    try {
      const res = await api('/api/network/refresh', { method: 'POST', body: {} });
      app.urls = res?.urls || app.urls;
      if (app.boot) app.boot.urls = app.urls;
      renderUrlsUI();
      toast('Сетевые адреса обновлены', 'ok', 2000);
    } catch (err) { toast('Не удалось обновить адреса: ' + friendlyError(err), 'error'); }
  }

  async function copyText(text, okMessage = 'Скопировано') {
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); toast(okMessage, 'ok', 1900); return; }
      throw new Error('clipboard unavailable');
    } catch {
      try {
        const area = document.createElement('textarea');
        area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.top = '-1000px'; area.style.opacity = '0';
        document.body.append(area); area.focus(); area.select();
        const ok = document.execCommand('copy');
        area.remove();
        toast(ok ? okMessage : 'Не удалось скопировать — выделите адрес вручную', ok ? 'ok' : 'error', 2600);
      } catch {
        toast('Не удалось скопировать — выделите адрес вручную', 'error', 3000);
      }
    }
  }

  function setupWindowControls() {
    if (!isHost) return;
    const send = action => { try { window.chrome?.webview?.postMessage({ type: 'window', action }); } catch { /* ignore */ } };
    el.btnMinimize?.addEventListener('click', () => send('minimize'));
    el.btnMaximize?.addEventListener('click', () => send('maximize'));
    el.btnClose?.addEventListener('click', () => send('close'));
    el.btnCheckUpdate?.addEventListener('click', () => send('check-update'));
    el.btnReportBug?.addEventListener('click', () => send('report-bug'));
    el.titlebar.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      if (event.target.closest('button, a, input, [data-no-drag]')) return;
      send('drag');
    });
    el.titlebar.addEventListener('dblclick', event => {
      if (event.target.closest('button, a, input, [data-no-drag]')) return;
      send('maximize');
    });
  }

  function bindEvents() {
    $$('[data-nav]').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.nav)));
    el.searchTrigger.addEventListener('click', openSearch);
    el.searchInput.addEventListener('input', onSearchInput);
    el.searchInput.addEventListener('keydown', onSearchKey);
    el.searchClear.addEventListener('click', () => {
      el.searchInput.value = ''; onSearchInput(); el.searchInput.focus({ preventScroll: true });
    });
    document.addEventListener('pointerdown', event => {
      if (!el.searchDock.classList.contains('search-open')) return;
      if (!el.searchDock.contains(event.target)) closeSearch();
    }, true);
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape' && el.searchDock.classList.contains('search-open')) closeSearch();
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && app.view === 'map') {
        event.preventDefault(); openSearch();
      }
    });
    el.btnCancelRoute.addEventListener('click', cancelRoute);
    el.btnLocate.addEventListener('click', () => {
      if (!app.state?.telemetry?.hasMapPosition) { toast('Координаты грузовика ещё не получены', 'info', 2600); return; }
      app.suppressFollowUntil = 0;
      MapCtl.followVehicle(true, true);
    });
    el.btnZoomIn.addEventListener('click', () => { app.map?.zoomIn({ duration: 260 }); app.suppressFollowUntil = Date.now() + 12000; });
    el.btnZoomOut.addEventListener('click', () => { app.map?.zoomOut({ duration: 260 }); app.suppressFollowUntil = Date.now() + 12000; });
    el.themeToggle.addEventListener('click', () => applyTheme(app.theme === 'dark' ? 'light' : 'dark'));
    el.followToggle.addEventListener('click', async () => {
      const next = el.followToggle.getAttribute('aria-checked') !== 'true';
      try {
        const res = await api('/api/nav/follow', { method: 'POST', body: { follow: next } });
        if (res?.state) applyState(res.state);
        if (next) { app.suppressFollowUntil = 0; MapCtl.followVehicle(true, true); }
        toast(next ? 'Карта следует за грузовиком' : 'Автоцентрирование выключено', 'info', 2000);
      } catch (err) { toast('Не удалось изменить настройку: ' + friendlyError(err), 'error'); }
    });
    el.btnCopyUrl.addEventListener('click', () => copyText(el.phoneUrl.textContent, 'Ссылка для телефона скопирована'));
    el.btnRefreshNet.addEventListener('click', refreshUrls);
    window.addEventListener('resize', () => { try { MapCtl.map?.resize(); } catch { /* ignore */ } });
    window.addEventListener('online', () => { if (app.state) refreshState(true); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && app.state) { refreshState(true); MapCtl.map?.resize(); }
    });
    setupWindowControls();
  }

  // ── WebSocket / резервный опрос ─────────────────────────────────
  function connectSocket() {
    clearTimeout(app.reconnectTimer);
    try {
      const url = new URL('/ws', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      url.searchParams.set('k', accessKey);
      const socket = new WebSocket(url);
      app.socket = socket;
      socket.onopen = () => { app.socketOpen = true; };
      socket.onmessage = event => {
        clientLog('ws message', { length: event.data?.length });
        try {
          const msg = JSON.parse(event.data);
          if (msg?.type === 'state' && msg.data) applyState(msg.data);
        } catch (err) { console.warn('WS message:', err); }
      };
      socket.onclose = () => {
        if (app.socket === socket) app.socketOpen = false;
        app.reconnectTimer = setTimeout(connectSocket, 1500);
      };
      socket.onerror = () => { try { socket.close(); } catch { /* ignore */ } };
    } catch (err) {
      app.reconnectTimer = setTimeout(connectSocket, 2000);
    }
  }

  function clientLog(message, data = {}) {
    // Kept intentionally tiny: useful in the in-cab WebView DevTools (ROUTEDECK_DEVTOOLS=1).
    if (window.__ROUTEDECK_DEBUG__) console.debug('[RouteDeck]', message, data);
  }

  async function pollFallback() {
    if (app.socketOpen || document.hidden) return;
    if (Date.now() - app.lastStateAt < 3000) return;
    await refreshState(true);
  }

  // ── Карта ───────────────────────────────────────────────────────
  const MAP_TUNING = {
    // The bundled PMTiles archive starts at z4, so going lower used to leave an empty canvas.
    // A style can opt into lower zooms by declaring metadata["roaddeck:minzoom"] (see fetchStyle).
    defaultMinZoom: 4,
    absoluteMinZoom: 2,
    maxPitch: 55,
    headingUpMinSpeedKph: 5,
    headingUpPitch: 42,
    // State arrives ~5 times per second; a slightly longer linear bridge keeps
    // the marker and camera moving continuously between packets at 60 fps.
    motionDurationMs: 260,
    followIntervalMs: 850,
    followDurationMs: 850,
    headingResetDurationMs: 900,
    // ETS2 map data is compressed ~19x versus the real world, so zoom 13 shows only ~0.4 world-km
    // and almost no roads/POIs. map-render confirmed z10–11.5 is the useful high-zoom range; 12 is
    // the ceiling (the PMTiles vector archive itself ends at z13).
    // The map stays at the readable city overview (z10 tiles, overzoomed a little).
    // Going deeper switches to a different tile level where local streets split
    // into dozens of extra lines; the user asked to keep the overview geometry.
    // The follow camera may still move to headingUpZoom while actually driving.
    detailMaxZoom: 11.5,
    safeMaxZoom: 10.4,
    safeZoom: 10.2,
    followZoom: 10.4,
    // While driving in heading-up follow the camera now zooms noticeably
    // closer to the arrow (11.5 instead of 10.4). The vector archive's max
    // source zoom is 11, so this is overzoom of z11: the road geometry stays
    // the same, it is simply drawn larger around the truck.
    headingUpZoom: 11.5,
    focusZoom: 10.4,
    // A position jump is treated as a teleport only when it is both large and impossibly fast.
    teleportMinMeters: 60,
    teleportSpeedMps: 55,
    teleportFarMeters: 5000,
  };

  function haversineMeters(aLng, aLat, bLng, bLat) {
    const rad = Math.PI / 180;
    const dLat = (bLat - aLat) * rad;
    const dLon = (bLng - aLng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function normalizeBearing(deg) {
    const n = Number(deg);
    return Number.isFinite(n) ? ((n % 360) + 360) % 360 : 0;
  }

  // Glossy 3D navigation arrow (tip points up at rotation 0). The face is a light-to-dark gradient,
  // the dark copy underneath adds thickness, and the translucent sheen + white bevel give the bevel.
  const VEHICLE_ARROW_SVG = `<svg viewBox="0 0 72 72" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="rdVehicleFace" x1="20" y1="8" x2="54" y2="64" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#b6e6ff"/><stop offset=".34" stop-color="#4aa8ff"/>
        <stop offset=".72" stop-color="#1f78f2"/><stop offset="1" stop-color="#0b47b8"/>
      </linearGradient>
      <linearGradient id="rdVehicleSide" x1="36" y1="45" x2="36" y2="68" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#0d3a94"/><stop offset="1" stop-color="#041a47"/>
      </linearGradient>
      <linearGradient id="rdVehicleSheen" x1="36" y1="8" x2="36" y2="48" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#ffffff" stop-opacity=".78"/><stop offset=".45" stop-color="#ffffff" stop-opacity=".22"/>
        <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
      </linearGradient>
      <radialGradient id="rdVehicleHalo" cx="50%" cy="50%" r="50%">
        <stop offset=".45" stop-color="#4aa8ff" stop-opacity=".32"/><stop offset="1" stop-color="#4aa8ff" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <ellipse cx="36" cy="37" rx="35" ry="35" fill="url(#rdVehicleHalo)" stroke="none"/>
    <path d="M36 12.5 62 65 36 55.5 10 65Z" fill="url(#rdVehicleSide)" stroke="#021233" stroke-opacity=".55" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M36 7.5 62 60 36 50.5 10 60Z" fill="url(#rdVehicleFace)" stroke="#ffffff" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M36 13.5 52.5 46.2 36 40.6 19.5 46.2Z" fill="url(#rdVehicleSheen)" stroke="none"/>
    <path d="M36 12V47.5" fill="none" stroke="#ffffff" stroke-opacity=".36" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`;

  const MapCtl = {
    styleMeta: { center: [15, 50], zoom: 4.2, minZoom: MAP_TUNING.defaultMinZoom },
    onUserMove() { app.suppressFollowUntil = Date.now() + 15000; },

    async fetchStyle(theme) {
      const response = await fetch(`/maps/style-${theme}.json`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`стиль карты style-${theme}.json не найден`);
      const raw = await response.json();
      if (!raw || typeof raw !== 'object') throw new Error('стиль карты повреждён');
      const origin = location.origin.replace(/\/$/, '');
      const mapsBase = origin + '/maps/';
      const pmtilesPath = origin + '/maps/vector/local_ets2.pmtiles';
      const pmtilesUrl = 'pmtiles://' + pmtilesPath;
      // Style files use portable placeholders. Every URL-bearing field (sources, tiles, data,
      // glyphs, sprite) goes through this one resolver so map-render can add sources freely.
      const fix = value => {
        if (typeof value !== 'string') return value;
        let v = value.trim();
        if (!v) return value;
        if (v === '__PMTILES__' || v === 'pmtiles://local_ets2.pmtiles') return pmtilesUrl;
        v = v.replaceAll('__PMTILES_URL__', pmtilesPath).replaceAll('__PMTILES__', pmtilesPath);
        if (v.startsWith('pmtiles:///')) v = 'pmtiles://' + origin + v.slice('pmtiles://'.length);
        // "__MAPS__/vendor/x" (with the slash) and "__MAPS__vendor/x" both map to /maps/vendor/x.
        v = v.replaceAll('__MAPS__/', mapsBase).replaceAll('__MAPS__', mapsBase);
        if (v.startsWith('pmtiles://')) return v;
        // Absolute URLs (http(s), data:, blob:, protocol-relative) are left untouched.
        if (/^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('//')) return v;
        if (v.startsWith('vendor/')) return mapsBase + v;
        if (v.startsWith('./vendor/')) return mapsBase + v.slice(2);
        if (v.startsWith('/maps/')) return origin + v;
        return v;
      };
      const fixSprite = sprite => {
        if (typeof sprite === 'string') return fix(sprite);
        if (Array.isArray(sprite)) {
          return sprite.map(item => {
            if (typeof item === 'string') return fix(item);
            if (item && typeof item === 'object' && typeof item.url === 'string') return { ...item, url: fix(item.url) };
            return item;
          });
        }
        if (sprite && typeof sprite === 'object' && typeof sprite.url === 'string') return { ...sprite, url: fix(sprite.url) };
        return sprite;
      };
      if (raw.sources && typeof raw.sources === 'object') {
        for (const source of Object.values(raw.sources)) {
          if (!source || typeof source !== 'object') continue;
          if (typeof source.url === 'string') source.url = fix(source.url);
          if (Array.isArray(source.tiles)) source.tiles = source.tiles.map(fix);
          // GeoJSON sources (water, borders, POIs, cities…) keep their URL in "data", not "url".
          if (typeof source.data === 'string') source.data = fix(source.data);
        }
      }
      if (typeof raw.glyphs === 'string') raw.glyphs = fix(raw.glyphs);
      if (raw.sprite != null) raw.sprite = fixSprite(raw.sprite);
      // Keep raw.metadata intact (MapLibre ignores it, map-render uses it for hints).
      const metadata = raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : {};
      const declaredMin = Number(metadata['roaddeck:minzoom'] ?? metadata['roaddeck:minZoom'] ?? metadata.minzoom);
      // Only a style that explicitly declares support for lower zooms may relax the safe floor.
      const minZoom = Number.isFinite(declaredMin) && declaredMin >= MAP_TUNING.absoluteMinZoom && declaredMin < MAP_TUNING.defaultMinZoom
        ? Math.ceil(declaredMin)
        : MAP_TUNING.defaultMinZoom;
      const center = Array.isArray(raw.center) && raw.center.length >= 2
        && Number.isFinite(Number(raw.center[0])) && Number.isFinite(Number(raw.center[1]))
        ? [Number(raw.center[0]), Number(raw.center[1])] : [15, 50];
      const meta = {
        center,
        zoom: clamp(Number.isFinite(raw.zoom) ? raw.zoom : 5, minZoom, 15),
        minZoom,
        // The enriched road archive is generated from the complete route graph for every
        // region/zoom that matters, so the old "is there a z13 game tile here?" heuristic
        // must not disable detailed streets and the 3D camera outside a few big cities.
        enrichedDetail: !!(raw.sources && typeof raw.sources === 'object' && Object.values(raw.sources).some(source =>
          source && source.type === 'vector' && typeof source.url === 'string' && source.url.includes('enriched/roads.pmtiles'))),
      };
      delete raw.__center; delete raw.__zoom; delete raw.__comment; delete raw.name;
      return { style: raw, meta };
    },

    async init() {
      if (!window.maplibregl) { this.showError('MapLibre GL JS не загрузился. Перезагрузите страницу.'); return; }
      if (window.pmtiles && !app.pmtilesProtocolAdded) {
        try { maplibregl.addProtocol('pmtiles', new pmtiles.Protocol().tile); app.pmtilesProtocolAdded = true; }
        catch (err) { console.warn('pmtiles protocol:', err); }
      }
      try { app.pmtilesArchive = new pmtiles.PMTiles(location.origin + '/maps/vector/local_ets2.pmtiles'); }
      catch (err) { app.pmtilesArchive = null; }
      let info;
      try { info = await this.fetchStyle(app.theme); }
      catch (err) {
        this.showError('Карта ещё не настроена: ' + friendlyError(err) + '. Поиск маршрутов и телефонный режим при этом доступны.');
        info = { style: { version: 8, sources: {}, layers: [{ id: 'rd-bg', type: 'background', paint: { 'background-color': app.theme === 'dark' ? '#0c1420' : '#dfe7ef' } }] }, meta: { center: [15, 50], zoom: MAP_TUNING.defaultMinZoom, minZoom: MAP_TUNING.defaultMinZoom } };
      }
      this.styleMeta = info.meta;
      app.enrichedDetail = !!info.meta.enrichedDetail;
      if (app.enrichedDetail) app.detailAvailable = true;
      const map = new maplibregl.Map({
        container: 'map', style: info.style, center: info.meta.center, zoom: info.meta.zoom,
        // Start conservatively. Detailed tiles are enabled only where the local archive actually
        // has z12+z13 data for the truck's area (see updateDetail), so zoomed-in views never go blank.
        // minZoom comes from the style hint (2 with low-zoom basemap data) or falls back to 4,
        // the first zoom the PMTiles archive can render.
        minZoom: info.meta.minZoom ?? MAP_TUNING.defaultMinZoom,
        maxZoom: info.meta.enrichedDetail ? MAP_TUNING.detailMaxZoom : MAP_TUNING.safeMaxZoom,
        attributionControl: false, renderWorldCopies: false, fadeDuration: 0,
        dragRotate: false, pitchWithRotate: false, maxPitch: MAP_TUNING.maxPitch,
      });
      app.map = map;
      try {
        map.dragRotate.disable();
        map.touchZoomRotate.disableRotation();
        map.touchPitch?.disable();
        map.keyboard?.disableRotation?.();
      } catch { /* ignore */ }
      map.on('style.load', () => { this.addRouteLayers(); this.syncRouteLayer(); });
      // The map rotates under a heading-up camera; the arrow must counter-rotate on every frame
      // of the camera easing, not only when a new telemetry tick arrives.
      map.on('move', () => this.rotateVehicle());
      map.on('rotate', () => this.rotateVehicle());
      map.on('load', () => {
        app.mapReady = true;
        this.addRouteLayers();
        this.onState(false);
      });
      // If one optional source (water, glyphs, a single missing tile) stalls the load event,
      // the navigation UI must still start once the style itself is ready.
      setTimeout(() => {
        if (!app.mapReady && map.isStyleLoaded()) {
          app.mapReady = true;
          this.addRouteLayers();
          this.onState(false);
        }
      }, 2500);
      map.on('dragstart', () => this.onUserMove());
      map.on('wheel', () => this.onUserMove());
      map.on('touchstart', () => this.onUserMove());
      map.on('zoomstart', event => { if (event?.originalEvent) this.onUserMove(); });
      map.on('error', event => { clientLog('map error', { message: event?.error?.message || String(event) }); });
    },

    showError(message) {
      el.mapError.textContent = message;
      el.mapError.classList.remove('hidden');
    },

    async setTheme(theme) {
      if (!app.map) return;
      try {
        const info = await this.fetchStyle(theme);
        this.styleMeta = info.meta;
        app.enrichedDetail = !!info.meta.enrichedDetail;
        app.detailKey = '';
        app.detailChecking = false;
        app.detailAvailable = app.enrichedDetail;
        try { app.map.setMaxZoom(app.enrichedDetail ? MAP_TUNING.detailMaxZoom : MAP_TUNING.safeMaxZoom); } catch { /* ignore */ }
        try { app.map.setMinZoom(info.meta.minZoom ?? MAP_TUNING.defaultMinZoom); } catch { /* ignore */ }
        app.map.setStyle(info.style, { diff: false });
        this.showError('');
        el.mapError.classList.add('hidden');
      } catch (err) {
        toast('Не удалось переключить оформление карты: ' + friendlyError(err), 'error', 4000);
      }
    },

    addRouteLayers() {
      const map = app.map;
      if (!map || !map.isStyleLoaded()) return;
      try {
        if (!map.getSource('rd-route')) {
          map.addSource('rd-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
          // The source was (re)created (first load or theme switch): force the next sync to push data.
          app.routeSyncedKey = '';
        }
        if (!map.getLayer('rd-route-casing')) map.addLayer({
          id: 'rd-route-casing', type: 'line', source: 'rd-route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': app.theme === 'light' ? '#ffffff' : '#061a33',
            'line-opacity': 0.92,
               // Wider than the road band so the route clearly covers our
               // carriageway and cannot be mistaken for the oncoming lane.
               'line-width': ['interpolate', ['linear'], ['zoom'], 5, 7.0, 8, 11.5, 10, 15.0, 11, 16.5, 12, 18.0, 13, 19.5, 14, 21.0],
          },
        });
        if (!map.getLayer('rd-route-line')) map.addLayer({
          id: 'rd-route-line', type: 'line', source: 'rd-route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': app.theme === 'light' ? '#1f78ee' : '#42a0ff',
               'line-width': ['interpolate', ['linear'], ['zoom'], 5, 5.6, 8, 10.0, 10, 13.0, 11, 14.5, 12, 16.0, 13, 17.5, 14, 19.0],
          },
        });
      } catch (err) { clientLog('addRouteLayers', { error: String(err) }); }
    },

    // Identity of a route: destination + size + distance + start/middle/end coordinates.
    // Endpoints matter: after a teleport the rebuilt route can keep the same destination, point
    // count and rounded distance, yet start somewhere else.
    routeSignature(route, dest) {
      const geometry = Array.isArray(route?.geometry) ? route.geometry : [];
      if (geometry.length < 2) return '';
      const point = value => {
        const x = Number(value?.[0]), y = Number(value?.[1]);
        return Number.isFinite(x) && Number.isFinite(y) ? `${x.toFixed(5)},${y.toFixed(5)}` : 'na';
      };
      return [
        dest?.id || '',
        geometry.length,
        Math.round(Number(route.distanceMeters) || 0),
        point(geometry[0]),
        point(geometry[geometry.length >> 1]),
        point(geometry[geometry.length - 1]),
      ].join('|');
    },

    syncRouteLayer(force = false) {
      const map = app.map;
      if (!map || !map.isStyleLoaded()) return;
      const source = map.getSource('rd-route');
      if (!source) return;
      const nav = app.state?.navigation;
      const geometry = nav?.active && nav?.route?.geometry?.length > 1 ? nav.route.geometry : null;
      const key = geometry ? this.routeSignature(nav.route, nav.destination) : '';
      // The WS state arrives five times a second; only re-upload the GeoJSON when it changed.
      if (!force && key === app.routeSyncedKey) return;
      source.setData(geometry
        ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: this.smoothRouteGeometry(geometry) } }
        : { type: 'FeatureCollection', features: [] });
      app.routeSyncedKey = key;
    },

    // Display-only smoothing of the route polyline. Narrow roads in the game
    // data can jog left/right by a lane at junctions; at high zoom that looks
    // like a zigzag on an otherwise straight road. A 5-point Gaussian pass
    // removes those high-frequency kinks without moving straight runs (the
    // filter preserves collinear points and keeps the route endpoints).
    smoothRouteGeometry(geometry) {
      if (!Array.isArray(geometry) || geometry.length < 7) return geometry;
      const pts = geometry.map(p => [Number(p[0]), Number(p[1])]);
      if (pts.some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return geometry;
      for (let pass = 0; pass < 2; ++pass) {
        const src = pts.map(p => [p[0], p[1]]);
        for (let i = 2; i < pts.length - 2; ++i) {
          const w0 = 0.0625, w1 = 0.25, w2 = 0.375, w3 = 0.25, w4 = 0.0625;
          pts[i][0] = src[i - 2][0] * w0 + src[i - 1][0] * w1 + src[i][0] * w2 + src[i + 1][0] * w3 + src[i + 2][0] * w4;
          pts[i][1] = src[i - 2][1] * w0 + src[i - 1][1] * w1 + src[i][1] * w2 + src[i + 1][1] * w3 + src[i + 2][1] * w4;
        }
      }
      return pts;
    },

    ensureVehicleMarker() {
      if (!app.map || app.vehicleMarker) return;
      const wrapper = document.createElement('div'); wrapper.className = 'vehicle-marker';
      wrapper.innerHTML = `<span class="vehicle-pulse"></span><span class="vehicle-arrow">${VEHICLE_ARROW_SVG}</span>`;
      app.vehicleEl = wrapper;
      app.vehicleArrowEl = wrapper.querySelector('.vehicle-arrow');
      app.vehicleMarker = new maplibregl.Marker({ element: wrapper, anchor: 'center' });
    },

    // MapLibre markers do not rotate with the map, so the icon must be counter-rotated:
    // screenAngle = vehicle bearing − camera bearing (updated on every map "move" frame and on
    // every state tick, with no CSS transition lag). The angle is kept continuous (unwrapped)
    // so the icon never takes the long way across the 360° seam.
    rotateVehicle() {
      if (!app.map || !app.vehicleEl) return;
      const arrow = app.vehicleArrowEl || (app.vehicleArrowEl = $('.vehicle-arrow', app.vehicleEl));
      if (!arrow) return;
      const target = app.vehicleBearing - app.map.getBearing();
      let angle = target;
      if (Number.isFinite(app.vehicleArrowAngle)) {
        const delta = (((target - app.vehicleArrowAngle) % 360) + 540) % 360 - 180;
        angle = app.vehicleArrowAngle + delta;
      }
      app.vehicleArrowAngle = angle;
      arrow.style.transform = `rotate(${angle.toFixed(2)}deg)`;
    },

    motionAt(now) {
      const samples = app.fixSamples;
      if (!samples?.length) return app.currentFix;
      const serverNow = Date.now() + (app.clockOffset || 0);
      const renderTime = serverNow - (app.renderDelayMs || 0);
      const first = samples[0], last = samples[samples.length - 1];
      if (renderTime <= first.at) return { lng: first.lng, lat: first.lat, bearing: normalizeBearing(first.bearing) };
      const n = samples.length;
      const tangent = (idx, key) => {
        const p = samples[Math.max(0, idx - 1)], q = samples[Math.min(n - 1, idx + 1)];
        return (q[key] - p[key]) / Math.max(1, q.at - p.at); // value per millisecond
      };
      const hermite = (a, b, i, u, key) => {
        const span = Math.max(1, b.at - a.at);
        const m0 = tangent(i, key) * span, m1 = tangent(i + 1, key) * span;
        const u2 = u * u, u3 = u2 * u;
        return (2 * u3 - 3 * u2 + 1) * a[key]
          + (u3 - 2 * u2 + u) * m0
          + (-2 * u3 + 3 * u2) * b[key]
          + (u3 - u2) * m1;
      };
      if (renderTime >= last.at) {
        if (samples.length < 2) return { lng: last.lng, lat: last.lat, bearing: normalizeBearing(last.bearing) };
        const prev = samples[samples.length - 2];
        const extra = Math.min(300, renderTime - last.at);
        const span = Math.max(1, last.at - prev.at);
        const f = extra / span;
        return {
          lng: last.lng + tangent(n - 1, 'lng') * extra,
          lat: last.lat + tangent(n - 1, 'lat') * extra,
          bearing: normalizeBearing(last.bearing + (last.bearing - prev.bearing) * f),
        };
      }
      // Cubic Hermite through Timestamped position samples: position AND
      // velocity are continuous across packet boundaries (like a manual map
      // pan), instead of piecewise-linear velocity steps. This is the final
      // smoothing step requested by the user.
      let i = samples.length - 2;
      while (i > 0 && samples[i].at > renderTime) i--;
      const a = samples[i], b = samples[i + 1];
      const span = Math.max(1, b.at - a.at);
      const u = Math.max(0, Math.min(1, (renderTime - a.at) / span));
      return {
        lng: hermite(a, b, i, u, 'lng'),
        lat: hermite(a, b, i, u, 'lat'),
        bearing: normalizeBearing(a.bearing + (b.bearing - a.bearing) * u),
      };
    },

    applyMotionFrame(ts) {
      app.motionRaf = null;
      if (!app.map || !app.vehicleMarker) return;
      const now = Number.isFinite(ts) ? ts : performance.now();
      if (isHost) {
        // The desktop WebView2 compositor on the secondary monitor can tick at
        // an irregular 80–100 Hz while the panel is 60 Hz. Updating the marker
        // and camera on a steady 60 Hz budget gives even frame pacing; the
        // phone browser (not host) keeps rendering every native rAF.
        const lastRender = app.motionLastRenderTs || now;
        app.motionFrameBudget = Math.min(33, (app.motionFrameBudget || 0) + Math.max(0, now - lastRender));
        app.motionLastRenderTs = now;
        const interval = 1000 / 60;
        if (app.motionFrameBudget + 0.5 < interval) {
          app.motionRaf = requestAnimationFrame(next => this.applyMotionFrame(next));
          return;
        }
        app.motionFrameBudget -= interval;
        if (app.motionFrameBudget > interval) app.motionFrameBudget = 0;
      }
      const fix = this.motionAt(now);
      if (!fix) return;
      // Smooth heading separately from position: ETS2 heading is sampled at a
      // low rate and can be noisy; rotating the whole map with that noise made
      // the screen shake at speed. The same smoothed heading drives both the
      // camera and the arrow, so in heading-up the arrow stays steady.
      const targetBearing = normalizeBearing(Number(fix.bearing) || 0);
      const bdt = Math.max(1, Math.min(80, now - (app.bearingLastTs || now - 16)));
      app.bearingLastTs = now;
      if (!Number.isFinite(app.vehicleBearing)) app.vehicleBearing = targetBearing;
      const bDelta = ((targetBearing - app.vehicleBearing + 540) % 360) - 180;
      const bAlpha = 1 - Math.exp(-bdt / 70);
      app.vehicleBearing = normalizeBearing(app.vehicleBearing + bDelta * bAlpha);
      const prev = app.currentFix;
      app.currentFix = { lng: fix.lng, lat: fix.lat, bearing: app.vehicleBearing };
      this.followFrame({ lng: fix.lng, lat: fix.lat, bearing: app.vehicleBearing }, now);
      app.vehicleMarker.setLngLat([fix.lng, fix.lat]);
      if (!app.vehicleEl?.isConnected) app.vehicleMarker.addTo(app.map);
      this.rotateVehicle();
      renderManeuverCard(app.state?.navigation, app.state?.telemetry);
      const stillMoving = !prev
        || Math.abs(fix.lng - prev.lng) + Math.abs(fix.lat - prev.lat) > 1e-9
        || Math.abs(bDelta) > 0.01;
      if (app.fixSamples.length && stillMoving) {
        app.motionRaf = requestAnimationFrame(next => this.applyMotionFrame(next));
      }
    },

    ensureMotionLoop() {
      if (app.motionRaf) return;
      app.motionRaf = requestAnimationFrame(ts => this.applyMotionFrame(ts));
    },

    // Driving is the only moment the map is redrawn every frame. Drop the
    // render resolution a little and hide secondary POI/label symbols while
    // moving: on a GPU shared with ETS 2 this keeps the heading-up camera at a
    // steady frame rate. Everything is restored at a stop / when paused.
    setDrivingPerformance(enabled) {
      const map = app.map;
      if (!map || app.drivingPerf === enabled) return;
      app.drivingPerf = enabled;
      // Keep the native map resolution while driving: the old 0.8 pixel
      // ratio made the thick route line look jagged/blurry at speed.
      try { map.setPixelRatio(window.devicePixelRatio || 1); } catch { /* ignore */ }
      const secondary = [
        'lowzoom-cities', 'lowzoom-countries', 'country-label-low', 'country-label', 'exit-label',
        'pm-transport-poi-label', 'pm-transport-poi',
        'poi-label-viewpoint', 'poi-label-company', 'poi-parking', 'poi-weigh',
        'poi-viewpoint', 'poi-bus', 'poi-service', 'poi-fuel', 'poi-company',
      ];
      if (enabled) {
        if (!app.hiddenPerfLayers) app.hiddenPerfLayers = {};
        for (const id of secondary) {
          if (!map.getLayer(id)) continue;
          if (!(id in app.hiddenPerfLayers)) app.hiddenPerfLayers[id] = map.getLayoutProperty(id, 'visibility') || 'visible';
          try { map.setLayoutProperty(id, 'visibility', 'none'); } catch { /* ignore */ }
        }
      } else if (app.hiddenPerfLayers) {
        for (const [id, visibility] of Object.entries(app.hiddenPerfLayers)) {
          if (!map.getLayer(id)) continue;
          try { map.setLayoutProperty(id, 'visibility', visibility); } catch { /* ignore */ }
        }
        app.hiddenPerfLayers = null;
      }
    },

    followFrame(fix, ts) {
      const map = app.map, t = app.state?.telemetry, nav = app.state?.navigation;
      if (!map || !app.mapReady || !t?.hasMapPosition) return;
      if (nav?.follow === false) return;
      if (Date.now() < app.suppressFollowUntil) return;
      if (ts < (app.cameraHoldUntil || 0)) return;
      if (typeof map.isMoving === 'function' && map.isMoving()) return;
      const headingUp = this.isHeadingUp(t, nav);
      // Auto-zoom in only while actually driving with heading-up follow. When
      // stopped (north-up) keep the zoom the user chose; this also prevents the
      // camera from creeping to a deeper tile level at rest.
      const curZoom = map.getZoom();
      const targetZoom = headingUp ? MAP_TUNING.headingUpZoom : curZoom;
      const targetBearing = headingUp ? normalizeBearing(fix.bearing) : 0;
      const targetPitch = headingUp ? MAP_TUNING.headingUpPitch : 0;
      const tele = app.state?.telemetry, navState = app.state?.navigation;
      this.setDrivingPerformance(!!tele && tele.live !== false && !tele.paused
        && Number(tele.speedKph) > 15 && navState?.follow !== false);
      const dt = Math.max(1, Math.min(80, ts - (app.motionLastTs || ts - 16)));
      app.motionLastTs = ts;
      // The heading target is already smoothed above; a shorter camera lag
      // keeps the arrow nearly upright in heading-up without adding noise.
      const alpha = 1 - Math.exp(-dt / (headingUp ? 70 : 160));
      const curBearing = map.getBearing();
      const deltaBearing = ((targetBearing - curBearing) % 360 + 540) % 360 - 180;
      const zoom = headingUp ? curZoom + (targetZoom - curZoom) * (1 - Math.exp(-dt / 110)) : curZoom;
      map.jumpTo({
        center: [fix.lng, fix.lat],
        zoom,
        bearing: curBearing + deltaBearing * alpha,
        pitch: map.getPitch() + (targetPitch - map.getPitch()) * alpha,
      });
      app.headingUpApplied = headingUp;
    },

    // Returns true when the fix jumped like a teleport (impossible speed or a huge hop).
    updateVehicle(t) {
      if (!app.map || !t.hasMapPosition) return false;
      this.ensureVehicleMarker();
      if (!app.vehicleMarker) return false;
      const now = Date.now(), perf = performance.now();
      const lng = Number(t.lng), lat = Number(t.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
      let teleported = false;
      const prev = app.vehicleFix;
      if (prev) {
        // Map lng/lat metres are scaled up by the game's LocalScale (19)
        // relative to truck metres. Without this division a normal 80 km/h
        // packet (~100 map metres per 200 ms) looked like a 500 m/s teleport:
        // the tracker reset on every packet and the marker jumped at speed.
        const localScale = Number(t.localScale) > 1 ? Number(t.localScale) : 19;
        const roadMeters = haversineMeters(prev.lng, prev.lat, lng, lat) / localScale;
        const speed = roadMeters / (Math.max(1, now - prev.at) / 1000);
        if (roadMeters > MAP_TUNING.teleportMinMeters
          && (speed > MAP_TUNING.teleportSpeedMps || roadMeters > MAP_TUNING.teleportFarMeters)) teleported = true;
      }
      app.vehicleFix = { lng, lat, at: now };
      const bearing = t.hasBearing && Number.isFinite(Number(t.bearing))
        ? Number(t.bearing)
        : (Number.isFinite(Number(t.heading)) ? Number(t.heading) : 0);
      // Motion timing must use the telemetry timestamp, not WebSocket arrival
      // time. The server stamps updates every 200 ms, while the socket delivers
      // them irregularly (sometimes two in 20 ms); arrival-time velocity spiked
      // to hundreds/thousands of m/s and made the marker jump at speed.
      const serverNow = Date.now() + (app.clockOffset || 0);
      const sampleTime = Number.isFinite(Number(t.updatedAt)) ? Number(t.updatedAt) : serverNow;
      const samples = app.fixSamples || (app.fixSamples = []);
      const last = samples[samples.length - 1];
      const gap = last ? sampleTime - last.at : Infinity;
      // Keep headings unwrapped in the buffer so interpolation never takes the
      // long way across 0°/360°.
      const unwrapped = last ? last.bearing + ((((bearing - last.bearing) % 360) + 540) % 360 - 180) : bearing;
      if (teleported || !app.currentFix || !samples.length || gap > 2000) {
        app.fixSamples = [{ lng, lat, bearing: unwrapped, at: sampleTime }];
        app.tracker = { x: lng, y: lat, vx: 0, vy: 0, at: sampleTime, bearing: unwrapped, bv: 0 };
        app.fixIntervalAvg = 0;
        app.renderDelayMs = 220;
        app.renderPos = null;
        app.currentFix = { lng, lat, bearing };
        app.vehicleBearing = bearing;
        app.bearingLastTs = perf;
        app.motionLastTs = perf;
        app.motion = null;
        app.vehicleMarker.setLngLat([lng, lat]);
        if (!app.vehicleEl.isConnected) app.vehicleMarker.addTo(app.map);
        this.rotateVehicle();
        this.ensureMotionLoop();
        return teleported;
      }
      if (last) {
        const dt = Math.max(1, sampleTime - last.at);
        app.fixIntervalAvg = app.fixIntervalAvg ? app.fixIntervalAvg * 0.8 + dt * 0.2 : dt;
      }
      samples.push({ lng, lat, bearing: unwrapped, at: sampleTime });
      // Alpha-beta tracker: physical velocity is estimated continuously and
      // the position is corrected only by a fraction of each measurement error.
      // Half-step packets no longer kick the arrow, while prediction keeps it
      // at the real position instead of a quarter-second behind.
      const st = app.tracker;
      if (st) {
        const dtS = (sampleTime - st.at) / 1000;
        if (dtS > 0.001) {
          const px = st.x + st.vx * dtS, py = st.y + st.vy * dtS;
          const rx = lng - px, ry = lat - py;
          const alpha = 0.45, beta = 0.12;
          st.x = px + alpha * rx;
          st.y = py + alpha * ry;
          st.vx += (beta / dtS) * rx;
          st.vy += (beta / dtS) * ry;
          // At highway speed the velocity vector gives a smooth, noise-free
          // direction. At city/low speed it lags steering and turns too slowly
          // (the camera appeared to point the wrong way), so use the live game
          // bearing there. The switch is based on real km/h, not map m/s.
          const cosLat = Math.cos(lat * Math.PI / 180);
          const speedKph = Number(app.state?.telemetry?.speedKph) || 0;
          const travel = Math.atan2(st.vx * cosLat, st.vy) * 180 / Math.PI;
          const useTravel = speedKph > 45;
          const bearingTarget = useTravel ? travel : unwrapped;
          const bearingAlpha = useTravel ? 0.4 : 0.65;
          const bearingBeta = useTravel ? 0.08 : 0.15;
          const pb = st.bearing + st.bv * dtS;
          const rb = ((bearingTarget - pb + 540) % 360) - 180;
          st.bearing = pb + bearingAlpha * rb;
          st.bv += (bearingBeta / dtS) * rb;
          st.at = sampleTime;
        }
      }
      while (samples.length > 2 && samples[0].at < sampleTime - 3000) samples.shift();
      if (samples.length > 24) samples.splice(0, samples.length - 24);
      this.ensureMotionLoop();
      return teleported;
    },

    ensureDestinationMarker(place) {
      if (!app.map || !place) return;
      const lng = Number(place.lng), lat = Number(place.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat) || (lng === 0 && lat === 0)) return;
      if (!app.destMarker) {
        const wrapper = document.createElement('div'); wrapper.className = 'destination-marker';
        wrapper.innerHTML = '<span class="destination-pin"><svg><use href="#i-flag"/></svg></span><span class="destination-label"></span>';
        app.destMarker = new maplibregl.Marker({ element: wrapper, anchor: 'bottom' });
      }
      app.destMarker.setLngLat([lng, lat]);
      const label = $('.destination-label', app.destMarker.getElement());
      if (label) label.textContent = place.name || 'Пункт назначения';
      if (!app.destMarker.getElement().isConnected) app.destMarker.addTo(app.map);
    },

    fitRoute(route) {
      if (!app.map || !route?.geometry?.length) return false;
      try {
        const bounds = new maplibregl.LngLatBounds();
        let points = 0;
        for (const coordinate of route.geometry) {
          if (Array.isArray(coordinate) && Number.isFinite(coordinate[0]) && Number.isFinite(coordinate[1])) {
            bounds.extend(coordinate);
            points++;
          }
        }
        if (bounds.isEmpty() || points < 2) return false;
        const mobile = window.matchMedia('(max-width: 880px)').matches;
        app.map.fitBounds(bounds, {
          padding: mobile ? { top: 160, bottom: 220, left: 28, right: 28 } : { top: 100, bottom: 205, left: 126, right: 116 },
          maxZoom: MAP_TUNING.detailMaxZoom, duration: 900, essential: true,
        });
        // fitBounds returns the camera to north-up/flat; a later follow tick re-applies heading-up.
        app.headingUpApplied = false;
        return true;
      } catch (err) { clientLog('fitRoute', { error: String(err) }); return false; }
    },

    // Heading-up is only safe while the local archive has z12+z13 tiles for the truck's area,
    // the live feed is running, follow is on and the truck is actually moving.
    isHeadingUp(t = app.state?.telemetry, stateOrNav = app.state) {
      if (!t || !stateOrNav) return false;
      if (!t.hasMapPosition || !t.hasBearing) return false;
      if (!t.connected || t.live === false) return false;
      if ((Number(t.speedKph) || 0) <= MAP_TUNING.headingUpMinSpeedKph) return false;
      // Accept either the navigation state itself or the whole app state (call sites use both).
      const nav = stateOrNav.navigation || stateOrNav;
      if (nav.follow === false) return false;
      return !!app.detailAvailable;
    },

    followVehicle(force = false, ignoreSetting = false, teleport = false) {
      const map = app.map;
      const t = app.state?.telemetry;
      const s = app.state?.navigation;
      if (!map || !app.mapReady || !t?.hasMapPosition) return false;
      if (!ignoreSetting && s?.follow === false) return false;
      const now = Date.now();
      if (!force && now < app.suppressFollowUntil) return false;
      if (!force && now - app.lastFollowAt < MAP_TUNING.followIntervalMs) return false;
      const headingUp = this.isHeadingUp(t, s);
      // Follow never zooms in at rest. Only heading-up driving raises the zoom
      // to headingUpZoom; a teleport keeps the user's current overview scale.
      // The explicit locate/focus action may zoom to focusZoom, but still not
      // beyond the overview ceiling.
      const zoom = teleport
        ? Math.min(map.getZoom(), MAP_TUNING.headingUpZoom)
        : force
          ? Math.min(Math.max(map.getZoom(), MAP_TUNING.focusZoom), MAP_TUNING.headingUpZoom)
          : headingUp
            ? MAP_TUNING.headingUpZoom
            : map.getZoom();
      const camera = {
        center: [Number(t.lng), Number(t.lat)],
        zoom,
        bearing: headingUp ? normalizeBearing(t.bearing) : 0,
        pitch: headingUp ? MAP_TUNING.headingUpPitch : 0,
      };
      if (teleport) {
        // A teleport must not animate across hundreds of kilometres: snap to the new place at once.
        map.jumpTo(camera);
        app.cameraHoldUntil = 0;
      } else {
        const options = { ...camera, duration: force ? 450 : MAP_TUNING.followDurationMs, essential: true };
        if (!force) options.easing = x => x;
        map.easeTo(options);
        app.cameraHoldUntil = performance.now() + (options.duration || 0) + 30;
      }
      app.lastFollowAt = now;
      app.headingUpApplied = headingUp;
      return true;
    },

    // After a teleport, forget the cached detail verdict for the old location and drop any check
    // still in flight (detailSeq) so the new area is probed immediately.
    resetDetailAfterJump() {
      app.detailKey = '';
      app.lastDetailCheckAt = 0;
      app.detailSeq++;
      app.detailChecking = false;
      app.detailAvailable = !!app.enrichedDetail;
      app.lastFollowAt = 0;
      try { app.map?.setMaxZoom(app.enrichedDetail ? MAP_TUNING.detailMaxZoom : MAP_TUNING.safeMaxZoom); } catch { /* ignore */ }
    },

    updateDetail(lng, lat) {
      if (app.enrichedDetail) return;
      if (!app.pmtilesArchive || app.detailChecking) return;
      const z = 13, n = 8192;
      const x = Math.floor((lng + 180) / 360 * n);
      const r = lat * Math.PI / 180;
      const y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
      const key = x + ':' + y;
      if (key === app.detailKey) return;
      const now = Date.now();
      if (now - app.lastDetailCheckAt < 1500) return;
      app.detailChecking = true;
      app.lastDetailCheckAt = now;
      const seq = ++app.detailSeq;
      (async () => {
        let ok = false;
        try {
          const parent = await app.pmtilesArchive.getZxy(12, x >> 1, y >> 1);
          const tile = await app.pmtilesArchive.getZxy(13, x, y);
          // The archive only stores tiles that have real content (empty areas return nothing).
          // A plain byte threshold was wrong here: normal road-only z13 tiles are 120–400 bytes
          // (2–5 features), so e.g. >400 rejected almost the whole demo route and heading-up never
          // engaged. Presence of both z12 and z13 data is what makes zooming to 15 safe.
          ok = !!(tile?.data?.byteLength > 0 && parent?.data?.byteLength > 0);
        } catch { ok = false; }
        if (seq !== app.detailSeq) return; // stale result for the location we just teleported away from
        app.detailKey = key;
        const changed = ok !== app.detailAvailable;
        app.detailAvailable = ok;
        // z12 is the ceiling: beyond it ETS2's compressed world has almost nothing left to draw.
        if (app.map) app.map.setMaxZoom(ok ? MAP_TUNING.detailMaxZoom : MAP_TUNING.safeMaxZoom);
        if (changed) app.lastFollowAt = 0;
        app.detailChecking = false;
      })();
    },

    onState(skipFit = false) {
      const map = app.map;
      if (!app.mapReady || !map || !app.state) return;
      this.addRouteLayers();
      const s = app.state;
      const t = s.telemetry;
      const now = Date.now();
      let fitted = false;

      // ── 1) Route line, destination pin and (only on an actual route change) auto-fit.
      const nav = s.navigation;
      const route = nav?.active && nav.route?.geometry?.length > 1 ? nav.route : null;
      if (route) {
        this.syncRouteLayer();
        if (nav.destination) this.ensureDestinationMarker(nav.destination);
        else if (app.destMarker) { app.destMarker.remove(); app.destMarker = null; }
        const key = this.routeSignature(route, nav.destination);
        if (key !== app.routeKey) {
          const previousKey = app.routeKey;
          const previousDest = app.routeDestId || '';
          const destId = nav.destination?.id || '';
          const trigger = String(nav.trigger || '');
          app.routeKey = key;
          app.routeDestId = destId;
          // No auto-fit when the route was merely rebuilt in place: after a teleport ("reroute")
          // or a refresh for the same destination while driving, keep the camera on the truck.
          const rebuiltInPlace = previousKey !== '' && (trigger === 'reroute'
            || (destId !== '' && destId === previousDest && this.isHeadingUp(t, s.navigation)));
          if (!skipFit && !rebuiltInPlace) {
            fitted = this.fitRoute(route);
            if (fitted) app.suppressFollowUntil = now + 7000;
          }
        }
      } else if (nav?.status === 'routing' && app.routeKey !== '') {
        // A rebuild (auto-route, manual search or teleport) is briefly active=false with
        // route=null and status="routing". Keep the previous line/destination pin on screen
        // (no flicker) and keep routeKey/routeDestId so the arriving route is still recognised
        // as a rebuild: the camera must not zoom out to the whole route after a teleport.
      } else {
        this.syncRouteLayer();
        if (app.destMarker) { app.destMarker.remove(); app.destMarker = null; }
        app.routeKey = '';
        app.routeDestId = '';
      }

      // ── 2) Truck, detail tiles, follow + heading-up camera.
      let headingUp = false;
      if (t?.hasMapPosition) {
        const teleported = this.updateVehicle(t);
        if (teleported) this.resetDetailAfterJump();
        this.updateDetail(t.lng, t.lat);
        headingUp = this.isHeadingUp(t, s.navigation);
        this.setDrivingPerformance(t.live !== false && !t.paused && Number(t.speedKph) > 15
          && s.navigation?.follow !== false);
        if (!app.centeredOnce) {
          app.centeredOnce = true;
          // An initial route overview (fitted above) is more useful than jumping to the truck.
          if (!fitted) this.followVehicle(true, true);
        } else if (teleported) {
          app.suppressFollowUntil = 0;
          this.followVehicle(true, true, true);
        }
      } else {
        app.vehicleFix = null;
      }
      if (!headingUp && app.headingUpApplied) {
        // Stopped, paused feed, follow off, low-detail area or no fix: smoothly return to north-up + flat.
        app.headingUpApplied = false;
        const motionFollowActive = s.navigation?.follow !== false && Date.now() >= app.suppressFollowUntil;
        if (!motionFollowActive && (Math.abs(map.getBearing()) > 0.2 || Math.abs(map.getPitch()) > 0.2)) {
          map.easeTo({ bearing: 0, pitch: 0, duration: MAP_TUNING.headingResetDurationMs, essential: true });
        }
      }
    },
  };

  // ── Запуск ──────────────────────────────────────────────────────
  async function init() {
    document.body.classList.toggle('host', isHost);
    updateCabinLayout();
    window.addEventListener('resize', updateCabinMetrics);
    if (!accessKey) {
      showFatal('Нужен ключ доступа', 'Откройте RouteDeck по ссылке с QR-кода из окна на компьютере. Ссылка содержит одноразовый локальный ключ и не передаётся в интернет.');
      return;
    }
    safeSet('routeDeckKey', accessKey);
    try {
      const boot = await api('/api/bootstrap');
      app.boot = boot; app.state = boot.state; app.urls = boot.urls;
    } catch (err) {
      showFatal(err.status === 401 ? 'Ссылка устарела' : 'RouteDeck недоступен',
        err.status === 401
          ? 'Ключ доступа изменился. Отсканируйте новый QR-код в окне RouteDeck на компьютере.'
          : 'Проверьте, что приложение RouteDeck запущено на компьютере и телефон находится в той же Wi‑Fi сети. ' + friendlyError(err));
      return;
    }
    try { document.body.classList.toggle('touch-ui', navigator.maxTouchPoints > 0 && !isHost); } catch { /* ignore */ }
    applyTheme(safeGet('routeDeckTheme') || app.boot.theme || 'dark', true);
    bindEvents();
    bindMusicControls();
    renderUrlsUI();
    el.followToggle.setAttribute('aria-checked', String(app.state?.navigation?.follow !== false));
    applyState(app.state, { skipFit: false });
    document.title = 'RouteDeck — карта';
    reveal();
    connectSocket();
    try { await MapCtl.init(); } catch (err) {
      MapCtl.showError('Не удалось запустить карту: ' + friendlyError(err));
      console.error(err);
    }
  }

  setInterval(() => {
    if (app.state?.music) updateMusicProgress(app.state.music);
  }, 500);
  setInterval(pollFallback, 4000);

  // Read-only diagnostics handle for automated tests and WebView DevTools.
  window.__routeDeckDebug = { app, MapCtl, el };

  init().catch(err => {
    console.error(err);
    showFatal('Ошибка запуска интерфейса', err?.message || String(err));
  });
})();
