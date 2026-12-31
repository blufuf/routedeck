// High-level facade for RoadDeck: loads a local TruckDash ETS2 map and exposes
//   search(query, {limit})                -> Place[] (cities + POIs, contract fields + extras)
//   getPlace(id)                         -> Place | null
//   route(fromX, fromZ, toX, toZ, opts)  -> road route (geometry, distance, time, steps)
//   nearestCity(x, z)
// Coordinates: x = game x (east+), z = game z (north is negative!) in metres.
import fs from 'node:fs';
import path from 'node:path';
import { RouteGraph } from './route-graph.mjs';
import { ets2ToLngLat } from './ets2-projection.mjs';
import { CityScale } from './city-scale.mjs';

export const DEFAULT_VARIANT = 'local_ets2';
export const DEFAULT_MAP_DIR = process.env.ROADDECK_MAP_DATA ||
  path.join(process.env.LOCALAPPDATA || process.env.HOME || '.', 'TruckDash', 'maps', 'ets2-d781b9adc913');

// code -> Russian display name, English search alias, icon key
export const FACILITY_INFO = {
  g: { ru: 'АЗС', en: 'Fuel station', icon: 'fuel' },
  p: { ru: 'Зона отдыха', en: 'Parking rest area', icon: 'parking' },
  d: { ru: 'Дилер грузовиков', en: 'Truck dealer', icon: 'dealer' },
  s: { ru: 'СТО', en: 'Service station', icon: 'service' },
  r: { ru: 'Гараж', en: 'Garage', icon: 'garage' },
  w: { ru: 'Весовой контроль', en: 'Weigh station', icon: 'weigh' },
  c: { ru: 'Зона отдыха', en: 'Rest area', icon: 'parking' },
  a: { ru: 'Точка атласа', en: 'Atlas point', icon: 'viewpoint' },
  b: { ru: 'Автовокзал', en: 'Bus terminal', icon: 'bus' },
};

export const COUNTRY_RU = {
  albania: 'Албания', austria: 'Австрия', azerbaijan: 'Азербайджан', belarus: 'Беларусь', belgium: 'Бельгия',
  bosnia: 'Босния и Герцеговина', bulgaria: 'Болгария', croatia: 'Хорватия', czech: 'Чехия', denmark: 'Дания',
  estonia: 'Эстония', finland: 'Финляндия', france: 'Франция', germany: 'Германия', greece: 'Греция',
  hungary: 'Венгрия', iceland: 'Исландия', italy: 'Италия', kazakhstan: 'Казахстан', kosovo: 'Косово',
  latvia: 'Латвия', lithuania: 'Литва', luxembourg: 'Люксембург', macedonia: 'Северная Македония',
  montenegro: 'Черногория', netherlands: 'Нидерланды', norway: 'Норвегия', poland: 'Польша',
  portugal: 'Португалия', romania: 'Румыния', russia: 'Россия', serbia: 'Сербия', slovakia: 'Словакия',
  slovenia: 'Словения', spain: 'Испания', sweden: 'Швеция', switzerland: 'Швейцария', turkey: 'Турция',
  turkmenistan: 'Туркменистан', uk: 'Великобритания', uzbekistan: 'Узбекистан',
};

// Russian exonyms -> city Token (token is one of the city search keys).
// Game data only has English/Native names, so "Берлин" needs this alias.
export const RU_EXONYMS = {
  'берлин': 'berlin', 'париж': 'paris', 'лондон': 'london', 'мадрид': 'madrid', 'рим': 'roma', 'вена': 'wien',
  'прага': 'prague', 'варшава': 'warszawa', 'брюссель': 'brussel', 'лиссабон': 'lisboa', 'афины': 'athens',
  'будапешт': 'budapest', 'бухарест': 'bucuresti', 'софия': 'sofia', 'цюрих': 'zurich', 'женева': 'geneve',
  'мюнхен': 'munchen', 'кельн': 'koln', 'кёльн': 'koln', 'франкфурт': 'frankfurt', 'гамбург': 'hamburg',
  'дрезден': 'dresden', 'лейпциг': 'leipzig', 'нюрнберг': 'nurnberg', 'штутгарт': 'stuttgart', 'дортмунд': 'dortmund',
  'дюссельдорф': 'dusseldorf', 'бремен': 'bremen', 'ганновер': 'hannover', 'кассель': 'kassel', 'эрфурт': 'erfurt',
  'магдебург': 'magdeburg', 'росток': 'rostock', 'киль': 'kiel', 'осло': 'oslo', 'стокгольм': 'stockholm',
  'хельсинки': 'helsinki', 'таллин': 'tallinn', 'вильнюс': 'vilnius', 'рига': 'riga', 'минск': 'minsk',
  'стамбул': 'istanbul', 'барселона': 'barcelona', 'валенсия': 'valencia', 'севилья': 'sevilla', 'милан': 'milano',
  'венеция': 'venezia', 'неаполь': 'napoli', 'турин': 'torino', 'флоренция': 'firenze', 'марсель': 'marseille',
  'лион': 'lyon', 'тулуза': 'toulouse', 'бордо': 'bordeaux', 'нант': 'nantes', 'лилль': 'lille', 'ницца': 'nice',
  'страсбург': 'strasbourg', 'братислава': 'bratislava', 'любляна': 'ljubljana', 'загреб': 'zagreb', 'сараево': 'sarajevo',
  'скопье': 'skopje', 'тирана': 'tirana', 'копенгаген': 'kobenhavn', 'амстердам': 'amsterdam', 'антверпен': 'antwerp',
  'роттердам': 'rotterdam', 'берн': 'bern', 'зальцбург': 'salzburg', 'инсбрук': 'innsbruck', 'грац': 'graz', 'линц': 'linz',
  'болонья': 'bologna', 'верона': 'verona', 'бари': 'bari', 'краков': 'krakow', 'гданьск': 'gdansk', 'щецин': 'szczecin',
  'белград': 'beograd', 'сплит': 'split', 'риека': 'rijeka', 'констанца': 'constanta', 'варна': 'varna', 'бургас': 'burgas',
  'измир': 'izmir', 'анталья': 'antalya', 'аланья': 'alanya', 'самсун': 'samsun', 'трабзон': 'trabzon', 'брно': 'brno',
  'острава': 'ostrava', 'дебрецен': 'debrecen', 'сегед': 'szeged', 'печ': 'pecs', 'дьёр': 'gyor', 'клуж': 'cluj_napoca',
  'тимишоара': 'timisoara', 'яссы': 'iasi', 'крайова': 'craiova', 'брашов': 'brasov', 'пловдив': 'plovdiv', 'русе': 'ruse',
  'клайпеда': 'klaipeda', 'каунас': 'kaunas', 'шауляй': 'siauliai', 'паневежис': 'panevezys', 'тарту': 'tartu', 'пярну': 'parnu',
  'турку': 'turku', 'тампере': 'tampere', 'лахти': 'lahti', 'коувола': 'kouvola', 'котка': 'kotka', 'вааса': 'vaasa', 'оулу': 'oulu',
  'рованиеми': 'rovaniemi', 'лулео': 'lulea', 'умео': 'umea', 'сундсвалль': 'sundsvall', 'евле': 'gavle', 'уппсала': 'uppsala',
  'вестерос': 'vasteras', 'эребру': 'orebro', 'линчёпинг': 'linkoping', 'йёнчёпинг': 'jonkoping', 'гётеборг': 'goteborg',
  'мальмё': 'malmo', 'хельсингборг': 'helsingborg', 'карлскруна': 'karlskrona', 'кальмар': 'kalmar', 'вакшё': 'vaxjo',
  'хальмстад': 'halmstad', 'ольборг': 'aalborg', 'орхус': 'aarhus', 'оденсе': 'odense', 'эсбьерг': 'esbjerg', 'кольдинг': 'kolding',
  'хорсенс': 'horsens', 'раннерс': 'randers', 'хиртсхальс': 'hirtshals', 'фредериксхавн': 'frederikshavn', 'гедсер': 'gedser',
  'брест': 'brest', 'ренн': 'rennes', 'ле-ман': 'lemans', 'дижон': 'dijon', 'мец': 'metz', 'реймс': 'reims', 'гавр': 'lehavre',
  'кале': 'calais', 'люксембург': 'luxembourg', 'генуя': 'genova', 'парма': 'parma', 'ливорно': 'livorno', 'таранто': 'taranto',
  'катандзаро': 'catanzaro', 'палермо': 'palermo', 'катания': 'catania', 'мессина': 'messina', 'сассари': 'sassari', 'кальяри': 'cagliari',
  'аяччо': 'ajaccio', 'бастия': 'bastia', 'кальви': 'calvi',
};

export function normalizeSearchText(s) {
  return String(s == null ? '' : s).toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/ё/g, 'е').trim();
}

// Job data (SCS telemetry) and our map data use slightly different spellings:
//   "ITCC" vs code "itcc", "Liebherr" vs "LIEBHERR", "Gdańsk" vs "gdansk",
//   "Frankfurt am Main" vs token "frankfurt_am_main". The helpers below normalize
//   both sides so comparisons do not depend on case, whitespace, punctuation or diacritics.

/** Letters/digits only (spaces collapsed) — used for company/city display-name matching. */
export function normalizeLooseKey(s) {
  return normalizeSearchText(s)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** City id/token normalization: "Frankfurt am Main" -> "frankfurt_am_main". */
export function normalizeCityToken(s) {
  return normalizeSearchText(s).trim()
    .replace(/[\s\-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
}

function prettyToken(token) {
  return String(token || '').split(/[_\-]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export class RoadDeckMap {
  constructor(opts = {}) {
    this.dataDir = opts.dataDir || DEFAULT_MAP_DIR;
    this.variant = opts.variant || DEFAULT_VARIANT;
    const localDir = path.join(this.dataDir, this.variant);
    this.routesDir = fs.existsSync(localDir) ? localDir : this.dataDir; // dataDir may already be ".../local_ets2"
    this.graph = RouteGraph.load(this.routesDir, opts.prefix || `route-graph-${this.variant}`);
    this.cities = [];
    this.pois = null;
    this.areas = [];
    this.cityScale = new CityScale([]);
    this._entries = [];
    this._byId = new Map();
    this._loadCities();
    this._cityByNormToken = new Map();
    for (const c of this.cities) {
      const key = normalizeCityToken(c.token);
      if (key) this._cityByNormToken.set(key, c);
    }
    this._loadPois();
    this._buildIndex();
  }

  _readJson(file) {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  }

  _loadCities() {
    const raw = this._readJson(path.join(this.routesDir, 'Cities.json')) || [];
    this.cities = raw.map((c) => {
      const ll = ets2ToLngLat(c.X, c.Y);
      return {
        id: `city:${c.Token}`, kind: 'city', name: c.Native || c.Name, city: c.Native || c.Name,
        subtitle: 'Город', icon: 'city', company: null,
        asciiName: c.Name, nativeName: c.Native || c.Name, token: c.Token, x: c.X, z: c.Y, lng: ll[0], lat: ll[1],
        country: null, countryCode: null, _keys: [c.Name, c.Native, c.Token],
      };
    });
    this._cityByToken = new Map(this.cities.map(c => [c.token, c]));
  }

  _loadPois() {
    const root = this._readJson(path.join(this.dataDir, `pois-${this.variant}.json`));
    this.pois = root;
    if (!root) return;
    this.areas = Array.isArray(root.areas) ? root.areas : [];
    this.cityScale = new CityScale(this.areas);
    this._poiCities = root.cities || {};
    const cityLabel = (token) => this._cityByToken.get(token)?.name || this._poiCities[token] || prettyToken(token) || null;

    // enrich cities with country (pois.countries is keyed by the city token)
    for (const c of this.cities) {
      const cc = root.countries ? root.countries[c.token] : null;
      c.countryCode = cc || null;
      c.country = cc ? (COUNTRY_RU[cc] || prettyToken(cc)) : null;
      c.subtitle = c.country ? `Город · ${c.country}` : 'Город';
    }

    const add = (e, extraKeys = []) => {
      const ll = ets2ToLngLat(e.x, e.z);
      e.lng = ll[0]; e.lat = ll[1];
      e._keys = [e.name, e.city, e.subtitle, ...extraKeys].filter(Boolean);
      this._entries.push(e);
    };
    for (const c of this.cities) this._entries.push(c);

    (root.companies || []).forEach((c, i) => {
      const [x, z, code, name, cityToken] = c;
      const city = cityLabel(cityToken);
      add({ id: `company:${i}`, kind: 'company', name, city, cityToken, code, companyCode: code, company: name, icon: 'company', subtitle: city ? `Компания · ${city}` : 'Компания', x, z }, [cityToken, code]);
    });
    (root.facilities || []).forEach((f, i) => {
      const [x, z, code] = f;
      const info = FACILITY_INFO[code] || { ru: `Объект (${code})`, en: 'Facility', icon: 'poi' };
      add({ id: `facility:${i}`, kind: 'facility', name: info.ru, city: null, code, icon: info.icon, company: null, subtitle: info.ru, x, z }, [info.en, code]);
    });
    for (const [token, v] of Object.entries(root.viewpoints || {})) {
      const [x, z, name] = v;
      add({ id: `viewpoint:${token}`, kind: 'viewpoint', name: name || prettyToken(token), city: null, token, icon: 'viewpoint', company: null, subtitle: 'Достопримечательность', x, z }, [token]);
    }
    for (const [token, v] of Object.entries(root.busStations || {})) {
      const x = v[0], z = v[1];
      add({ id: `busStation:${token}`, kind: 'busStation', name: `Автовокзал: ${prettyToken(token)}`, city: cityLabel(token), token, icon: 'bus', company: null, subtitle: 'Автовокзал', x, z }, [token]);
    }
    for (const [token, v] of Object.entries(root.busTouristStops || {})) {
      const x = v[0], z = v[1];
      add({ id: `busStop:${token}`, kind: 'busStop', name: `Остановка: ${prettyToken(token)}`, city: cityLabel(token), token, icon: 'bus', company: null, subtitle: 'Туристическая остановка', x, z }, [token]);
    }
  }

  _buildIndex() {
    for (const e of this._entries) {
      e._nkeys = Array.from(new Set((e._keys || []).map(normalizeSearchText).filter(Boolean)));
      this._byId.set(e.id, e);
    }
  }

  /** Public Place contract {id,name,city,kind,subtitle,x,z,lng,lat,icon,company} + extras. */
  placeOf(e) {
    if (!e) return null;
    const out = {
      id: e.id, name: e.name, city: e.city ?? null, kind: e.kind, subtitle: e.subtitle ?? '',
      x: e.x, z: e.z, lng: e.lng, lat: e.lat, icon: e.icon ?? e.kind, company: e.company ?? null,
    };
    for (const k of ['token', 'asciiName', 'nativeName', 'code', 'companyCode', 'cityToken', 'country', 'countryCode']) {
      if (e[k] != null) out[k] = e[k];
    }
    return out;
  }

  getPlace(id) {
    return this.placeOf(this._byId.get(String(id)) || null);
  }

  /**
   * Search cities, companies, facilities, viewpoints, bus stops.
   * Ranking: exact > prefix > word-prefix > substring; cities win ties.
   */
  search(query, { limit = 20 } = {}) {
    const q = normalizeSearchText(query);
    if (!q) return [];
    const aliases = [q];
    const ex = RU_EXONYMS[q];
    if (ex) aliases.push(normalizeSearchText(ex));
    const KIND_ORDER = { city: 0, company: 1, viewpoint: 2, facility: 3, busStation: 4, busStop: 5 };
    const scored = [];
    for (const e of this._entries) {
      let best = Infinity;
      for (const s of e._nkeys) {
        if (!s) continue;
        for (const qq of aliases) {
          let sc;
          if (s === qq) sc = 0;
          else if (s.startsWith(qq)) sc = 1;
          else {
            const idx = s.indexOf(qq);
            if (idx < 0) continue;
            sc = /[\s,\-_/(.]/.test(s[idx - 1]) ? 2 : 3;
          }
          sc += Math.min(1, (s.length - qq.length) / 100) * 0.5;
          if (e.kind !== 'city') sc += 0.25;
          if (sc < best) best = sc;
        }
      }
      if (best < Infinity) scored.push([best, KIND_ORDER[e.kind] ?? 9, e]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2].name.length - b[2].name.length || a[2].name.localeCompare(b[2].name));
    return scored.slice(0, limit).map(([, , e]) => this.placeOf(e));
  }

  /** Resolve a city by Name / Native / Token (case-insensitive, diacritics-insensitive). */
  city(nameOrToken) {
    const q = normalizeSearchText(nameOrToken);
    const exact = this.cities.find(c => c._keys.some(k => normalizeSearchText(k) === q));
    if (exact) return exact;
    const s = this.search(nameOrToken, { limit: 1 })[0];
    return s && s.kind === 'city' ? this._cityByToken.get(s.token) || null : null;
  }

  nearestCity(x, z, { maxDistanceMeters = Infinity } = {}) {
    let best = null, bestD = Infinity;
    for (const c of this.cities) {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bestD) { bestD = d; best = c; }
    }
    if (bestD > maxDistanceMeters) return null;
    return { ...this.placeOf(best), distanceMeters: bestD };
  }

  /** Internal: find a city from a job city id/token or display name. */
  _findCityForJob(raw) {
    const id = String(raw == null ? '' : raw).trim();
    if (!id) return null;
    const bare = id.replace(/^city:/i, '').trim();
    if (!bare) return null;
    // 1. exact token (case-insensitive), 2. normalized token (spaces/hyphens/diacritics)
    const direct = this._cityByToken.get(bare) || this._cityByToken.get(bare.toLowerCase());
    if (direct) return direct;
    const token = normalizeCityToken(bare);
    const byToken = token ? this._cityByNormToken.get(token) : null;
    if (byToken) return byToken;
    // 3. display/native name or token, e.g. "Frankfurt am Main", "Гданьск"
    const q = normalizeLooseKey(bare);
    if (!q) return null;
    const exact = this.cities.find(c => c._keys.some(k => normalizeLooseKey(k) === q));
    if (exact) return exact;
    const ex = RU_EXONYMS[q];
    if (ex) {
      const viaExonym = this._cityByNormToken.get(normalizeCityToken(ex));
      if (viaExonym) return viaExonym;
    }
    // 4. fuzzy search restricted to cities
    const found = this.search(bare, { limit: 8 }).find(p => p.kind === 'city');
    return found ? (this._cityByNormToken.get(normalizeCityToken(found.token)) || this._cityByToken.get(found.token) || null) : null;
  }

  /**
   * Internal: find a company inside one city. `company` may be its display name, its code
   * ("itcc", "itcc_scrap") or its companyCode. Exact normalized match first; then a match
   * that ignores spaces ("ITC C" == "ITCC"). Several depots of the same company in the city
   * are disambiguated by distance to the city centre, then by catalogue order.
   */
  _findCompanyInCityToken(token, companyRaw, city = null, { codeOnly = false } = {}) {
    const q = normalizeLooseKey(companyRaw);
    if (!q || !token) return null;
    const compact = q.replace(/ /g, '');
    const pool = [];
    for (const e of this._entries) {
      if (e.kind !== 'company') continue;
      if (normalizeCityToken(e.cityToken || '') !== token) continue;
      pool.push(e);
    }
    if (!pool.length) return null;
    // companyId (SCS destination_company_id) is an internal id: compare it with the map's
    // company codes only. A display-name lookup may also hit codes because SCS telemetry
    // reports names like "ITCC" while the POI entry is named "Liebherr" with code "itcc".
    const keysOf = (e) => (codeOnly ? [e.code, e.companyCode] : [e.name, e.code, e.companyCode, e.company])
      .filter(Boolean).map(normalizeLooseKey).filter(Boolean);
    let matches = pool.filter(e => keysOf(e).includes(q));
    if (!matches.length && compact) matches = pool.filter(e => keysOf(e).some(k => k.replace(/ /g, '') === compact));
    if (!matches.length) return null;
    const idNum = (e) => { const n = Number(String(e.id).split(':')[1]); return Number.isFinite(n) ? n : 0; };
    matches.sort((a, b) => {
      if (city) {
        const da = Math.hypot((a.x - city.x) || 0, (a.z - city.z) || 0);
        const db = Math.hypot((b.x - city.x) || 0, (b.z - city.z) || 0);
        if (da !== db) return da - db;
      }
      return idNum(a) - idNum(b);
    });
    return matches[0];
  }

  /**
   * Resolve the destination of an active ETS2 job to a Place on the map.
   *
   * opts: { cityId?, cityName?, company?, companyId? }
   *   cityId    — SCS destination_city_id / our token ("duisburg", "city:duisburg", "frankfurt")
   *   cityName  — display name ("Duisburg", "Гданьск", "Frankfurt am Main")
   *   company   — destination_company from telemetry ("ITCC") or company code
   *   companyId — SCS destination_company_id ("itcc"); preferred when present
   *
   * Order: a company in the destination city (by companyId, then by name/code) -> the
   * destination city itself -> null. `resolvedBy` on the result is "company" or "city".
   */
  resolveJobDestination({ cityId, cityName, company, companyId } = {}) {
    const city = this._findCityForJob(cityId) || this._findCityForJob(cityName);
    const nameQuery = String(company == null ? '' : company).trim();
    const idQuery = String(companyId == null ? '' : companyId).trim();
    if (city) {
      const token = normalizeCityToken(city.token);
      let match = idQuery ? this._findCompanyInCityToken(token, idQuery, city, { codeOnly: true }) : null;
      if (!match && nameQuery) match = this._findCompanyInCityToken(token, nameQuery, city);
      if (match) return { ...this.placeOf(match), resolvedBy: 'company' };
      return { ...this.placeOf(city), resolvedBy: 'city' };
    }
    // The city catalogue has no such city, but the POI file may still carry companies under
    // this city token (custom maps, new DLC). Try them before giving up.
    const rawToken = String(cityId == null ? '' : cityId).trim().replace(/^city:/i, '');
    const token = normalizeCityToken(rawToken);
    if (token) {
      const tries = [];
      if (idQuery) tries.push([idQuery, true]);
      if (nameQuery) tries.push([nameQuery, false]);
      for (const [q, codeOnly] of tries) {
        const match = this._findCompanyInCityToken(token, q, null, { codeOnly });
        if (match) return { ...this.placeOf(match), resolvedBy: 'company' };
      }
    }
    return null;
  }

  /**
   * Build a road route. from/to are game coordinates (x east+, z south+).
   * opts: { profile: 'fastest' | 'shortest', avgSpeedKmh?: number }
   * Returns route with:
   *   points[]      {x, z, lng, lat, node|null, edge|null, ferry}
   *   polyline[]    [lng, lat] for MapLibre
   *   edges[]       edge indices (into the .bin)
   *   steps[]       depart / real graph junctions & forks (turn / sharp / exit) / roundabouts
   *                 (type 'roundabout' + exitNumber) / arrive. Single-road bends are never steps.
   *                 {index (geometry vertex of the junction), type, direction, angleDeg, exitNumber?, ...}
   *   distanceMeters        world metres (sum of graph edge weights)
   *   geometryMeters        sum of point-to-point distances (should be ~equal)
   *   gameDistanceMeters    world metres * 19 outside / * 3 inside city rectangles (+30 m)
   *   gameLandMeters        game metres excluding ferry/train segments
   *   timeSeconds           sum of edgeS + edgeT/10 (graph model time, NOT real ETA)
   *   etaSeconds            heuristic: gameLandMeters / avgSpeedKmh (default 70); ferry time not included
   */
  route(fromX, fromZ, toX, toZ, opts = {}) {
    for (const [n, v] of [['fromX', fromX], ['fromZ', fromZ], ['toX', toX], ['toZ', toZ]]) {
      if (!Number.isFinite(v)) throw new TypeError(`${n} must be a finite number`);
    }
    const r = this.graph.route(fromX, fromZ, toX, toZ, opts);
    if (!r) return null;
    r.gameDistanceMeters = this.cityScale.distance(r.points);
    r.ferryGameMeters = this.cityScale.ferryDistance(r.points);
    r.gameLandMeters = Math.max(0, r.gameDistanceMeters - r.ferryGameMeters);
    r.gameKm = +(r.gameDistanceMeters / 1000).toFixed(2);
    r.timeHours = +(r.timeSeconds / 3600).toFixed(3);
    const avgSpeedKmh = Number.isFinite(opts.avgSpeedKmh) && opts.avgSpeedKmh > 0 ? opts.avgSpeedKmh : 70;
    r.avgSpeedKmh = avgSpeedKmh;
    r.etaSeconds = Math.round(r.gameLandMeters / (avgSpeedKmh / 3.6));
    r.etaHours = +(r.etaSeconds / 3600).toFixed(2);
    return r;
  }

  /** Convenience: route between two search results / city objects / city names. */
  routeBetween(from, to, opts = {}) {
    const a = typeof from === 'string' ? this.city(from) : from;
    const b = typeof to === 'string' ? this.city(to) : to;
    if (!a || !b) throw new Error(`unknown place: ${!a ? from : to}`);
    return this.route(a.x, a.z, b.x, b.z, opts);
  }
}
