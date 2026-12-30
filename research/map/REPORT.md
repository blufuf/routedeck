# RoadDeck — карта и маршрутизация ETS2 по локальной карте TruckDash

Дата: 2026-12-30. Рабочая папка: `roaddeck/research/map`.
Карта-источник: `%LOCALAPPDATA%\TruckDash\maps\ets2-d781b9adc913` (variant `local_ets2`, 931 город, 79 модов).
Ничего вне `roaddeck/research/map` не изменялось; установленный TruckDash не тронут.

## 1. Коротко: что работает

- **Формат route-graph v3 расшифрован** (`TDRG` v3, 18 120 564 байт) и прочитан без внешних зависимостей:
  321 504 узла, 401 909 рёбер, 634 588 промежуточных точек, 609 673 направленных дуги, 5 567 компонент
  (giant = 310 786 узлов). Проверено: сумма разделов = длине файла, число компонент совпадает с `nComp` из заголовка.
- **Работает A\* по графу** (fastest / shortest) с реальной геометрией дорог; маршруты Берлин→Париж, Москва→СПб,
  Мадрид→Стамбул, Лондон→Абердин, Хельсинки→Рига (с паромом) строятся за 7–50 мс после загрузки (~140–190 мс).
- **Работает поиск**: города (931), компании (3370), объекты (11 507), достопримечательности (135), автовокзалы/остановки.
  Есть русские экзонимы для основных городов (Берлин→Berlin и т.п.), поиск нечувствителен к регистру и диакритике.
- **Готов Node-сайдкар** `src/roaddeck-map-service.mjs`: HTTP JSON API на 127.0.0.1 (`/health`, `/search`, `/place`, `/route`),
  порт 0 + печать фактического порта, контракт `Place` / `RouteResult` с русскими инструкциями.
- **Готовы стили** `style-light.json` / `style-dark.json` (MapLibre v8, source-layer `ets2`, 18 слоёв, локальные глифы,
  подложка water/countries) — проверены рендером в headless Edge: `test/demo-light.png`, `test/demo-dark.png`.
- **Проверена демо-точка** `x=2180, z=-5340`: Германия, 2.2 км (в игровых world-метрах) от центра Эрфурта; маршруты строятся.

## 2. Файлы

```
research/map/
  REPORT.md                     этот отчёт
  vendor-report.md              отчёт по вендорам и лицензиям
  style-light.json              стиль MapLibre (Яндекс-подобная светлая тема)
  style-dark.json               стиль MapLibre (тёмная тема)
  demo.html                     демо-страница (MapLibre + pmtiles + маршрут)
  LICENSE-GPL-3.0-or-later.txt  текст GPL-3.0 (TruckDash/TruckSim Maps)
  vendor/                       копии maplibre 5.24.0, pmtiles 4.5.0, proj4 2.15.0, глифы, basemap water/countries
  src/
    ets2-projection.mjs         x,z <-> lng,lat (чистая математика LCC + UK-хак), без зависимостей
    route-graph.mjs             декодер TDRG v2/v3, TDTS/TDPF/TDLN, CSR, A*, геометрия, шаги
    city-scale.mjs              игровой масштаб расстояний (×19 / ×3 по areas)
    roaddeck-map.mjs            фасад: поиск, Place, route(), nearestCity()
    roaddeck-map-service.mjs    HTTP-сайдкар (loopback)
    cli.mjs                     CLI: info / search / route
    selftest.mjs                автотест (17 проверок)
  tools/                        разведочные скрипты (PMTiles probe, make-styles, serve-demo, cdp-shot, ...)
  test/                         результаты проверок, demo-route.json, скриншоты, примеры ответов
```

## 3. Быстрый старт

Node 24 из TruckDash (ничего ставить не нужно):

```powershell
$node = "$env:LOCALAPPDATA\TruckDash\map-builder\1.5.53\node.exe"
cd roaddeck\research\map

# автотест (17 проверок, ~0.5 с)
& $node src\selftest.mjs

# CLI
& $node src\cli.mjs info
& $node src\cli.mjs search "Берлин" --limit 5
& $node src\cli.mjs route "Берлин" "Париж"
& $node src\cli.mjs route --from "2180,-5340" --to "Berlin"

# HTTP-сайдкар (порт 0 = выбрать свободный; фактический порт печатается JSON-строкой в stdout)
& $node src\roaddeck-map-service.mjs --port 0
# -> {"event":"listening","service":"roaddeck-map","version":"1.0.0","host":"127.0.0.1","port":53174,"url":"http://127.0.0.1:53174","pid":...,"nodes":321504,"edges":401909,"loadMs":171}
```

Опции сайдкара: `--port N` (или env `ROADDECK_MAP_PORT` / `PORT`), `--data <каталог карты>` (или env `ROADDECK_MAP_DATA`;
по умолчанию `%LOCALAPPDATA%\TruckDash\maps\ets2-d781b9adc913`), `--port-file <файл>` (записать порт в файл).
Слушает только `127.0.0.1`; логи — в stderr, stdout — одна строка `listening`.

### Интеграция с C# (рекомендуемый путь)

1. Запустить процесс: `...\node.exe <путь>\src\roaddeck-map-service.mjs --port 0` с `WorkingDirectory = research\map`.
2. Прочитать первую строку stdout, распарсить JSON, взять `url` (или `port`). `loadMs` ~150–200 мс.
3. Проксировать запросы:
   - `GET {url}/health`
   - `GET {url}/search?q=...&limit=20`
   - `GET {url}/place?id=city:berlin`
   - `POST {url}/route` `{ "fromX":2180, "fromZ":-5340, "toX":8897.6, "toZ":-11127.3 }`
4. При остановке приложения — `Kill()` процесса (или SIGTERM). Сервис без состояния, перезапуск безопасен.
   C#-порт кода не делался: сайдкар выбран как более быстрый и надёжный путь (см. §11).

## 4. Координаты и масштабы

### 4.1 x,z ↔ lng,lat

- Телеметрия ETS2: `position.x` — восток+, `position.z` — **юг+** (север отрицательный), метры game-world.
- `route-graph` узлы и `Cities.json` (`X`,`Y`, где `Y` = z) — **те же самые координаты**. Никакого `localScale`/домножения
  для позиции не требуется: TruckDash подставляет `[data.position.x, data.position.z]` прямо в роутер.
  `localScale` в исходниках TruckDash/TruckSim Maps не встречается.
- В lng/lat: проекция ETS2 LCC (R=6370997, lat1=37, lat2=65, lat0=50, lon0=15, offset=[16660,4150],
  factor=[-0.000171570875, 0.0001729241463]) + UK-хак (0.75 для секторов `floor(x/4000)<=-8 && floor(z/4000)<=-2`,
  кроме сектора -8/-2; Calais [-31100,-5500]).
- Готовые функции: `src/ets2-projection.mjs` → `ets2ToLngLat(x, z) -> [lng, lat]`, `ets2FromLngLat(lng, lat) -> [x, z]`,
  `ets2InGb(x, z)`. Сверено с вендорным proj4 на 20 000 точках: max Δlng/Δlat < 5e-14°, обратно < 3e-10 м.
- Пример: Берлин (8897.59, -11127.29) → (12.717315, 52.680327); Москва (87335.74, -41793.96) → (37.9131, 56.1272).

**Важно про визуальное смещение:** карта в lng/lat нарисована в ~19× масштабе относительно game-world метров
(1 world-метр ≈ 19 реальных метров на карте). Поэтому снап к ближайшему узлу в 259 world-м — это ~5 км на карте;
для городов: 148 м (Берлин) ≈ 2.8 км. Это нормально и так же работает TruckDash: маркер ставится в спроецированную
точку телеметрии, а линия маршрута начинается в ближайшем узле графа (см. `snappedStart`).

### 4.2 Два вида метров

| Величина | Что это | Пример Берлин→Париж |
|---|---|---|
| `distanceMeters` в `route()` (сырое) | world-метры, сумма весов рёбер графа | 65 521.7 м |
| `gameDistanceMeters` | метры в масштабе игры: world-метр ×19 вне городов и ×3 внутри прямоугольников `areas` из `pois-local_ets2.json` (+30 м запас), выборка каждые ~50 м. Это то, что показывает GPS игры в км | 1 174 640.5 м = 1174.64 км |
| `gameLandMeters` | то же без паромов/поездов | 1 174 640.5 м |
| `ferryGameMeters` | паромные сегменты в игровом масштабе (×19) | 0 (для Хельсинки→Рига 76 626.7 м) |
| `timeSeconds` | **модельное** время графа: `edgeS` (целые сек) + `edgeT/10`; median скорости рёбер 60 км/ч в world-метрах; для Берлин→Париж 3179 с = 0.88 ч. **Не реальное время рейса!** | 3179 с |
| `etaSeconds` (в `route()`), `durationSeconds` (в HTTP) | эвристика для UI: `gameLandMeters / (avgSpeedKmh/3.6)`; по умолчанию 70 км/ч; в HTTP дополнительно паромы `ferryGameMeters/(ferrySpeedKmh/3.6)` (35 км/ч) + 1200 с ожидания за каждый паромный сегмент | 60 410 с ≈ 16.78 ч |

В исходниках TruckDash `gameKmOf()` использует ту же схему ×19/×3 (`distanceScale()`: ETS2 = 19, `CITY_SCALE = 3`,
`CITY_MARGIN_M = 30`, `CITY_GAP_M = 0`); время из графа TruckDash тоже не считает реальным ETA, когда есть данные GPS игры.

## 5. Формат route-graph (TDRG)

Заголовок 24 байта: `magic 'TDRG'` (BE uint32 `0x54445247`), `u32 version` (2 или 3, LE), `u32 nNodes`, `u32 nEdges`,
`u32 nMidPts`, `u32 nComp`. Далее секции, каждая выровнена на 4 байта:

| # | Секция | Тип | Кол-во | Примечание |
|---|---|---|---|---|
| 1 | nodeXY (дециметры) | Int32 | n×2 | x,z / 10 → метры |
| 2 | edgeA | Uint32 | ne | начало |
| 3 | edgeB | Uint32 | ne | конец |
| 4 | edgeDm | Uint32 | ne | длина / 10 → метры |
| 5 | edgeS | Uint16 | ne | секунды (целые) |
| 6 | edgeF | Uint8 | ne | bit0 = ferry/train, bit1 = one-way (только a→b), иначе двустороннее |
| 7 | midOff | Uint32 | ne+1 | смещения промежуточных точек |
| 8 | midDelta | Int32 | nMid×2 | дельты x,z в дециметрах (накопительно) |
| v3 | degree | Uint8 | n | (в файле; мы пересчитываем) |
| v3 | componentId | Int32 | n | (в файле; пересчитываем) |
| v3 | componentSize | Uint32 | nComp | (в файле; пересчитываем) |
| v3 | shiftA, shiftB | Int8 | ne×2 | сдвиг геометрии в пол-метрах (для отрисовки по полосе); не используется |
| v3 | edgeG | Uint8 | ne (если осталось ≥ ne байт) | DLC-guard на ребро; не фильтруем |

Вспомогательные файлы (все начинаются с 16-байтового заголовка: magic BE, version u32 LE, nNodes, nEdges):
- `route-graph-<variant>-times.bin` — `TDTS` v1, Int8[ne] десятые доли секунды (обычно отрицательные поправки к округлённому `edgeS`).
- `route-graph-<variant>-prefabs.bin` — `TDPF` v1, Uint8[ne] цвет prefab (0 = улица/паром); далее секции `TDRB` (ротонды) и `TDSG` (светофоры).
- `route-graph-<variant>-lanes.bin` — `TDLN` v1: `u32 keys[n]`, `u8 lanes/mask/turn[n]` (с паддингом), `u8 arrows[8n]`, n = u32 на offset 16.
- `route-graph-<variant>.bin` (v2) — тот же базовый формат без shift/degree/edgeG; грузится как fallback, если нет `-v3.bin`.
- `road-names.json` = `[]` — названий дорог нет.

Наш загрузчик читает v3 (предпочтительно), v2 (fallback), times, prefabs, lanes; `edgeG` сохраняется, но DLC-фильтр не применяется (см. ограничения).

## 6. Маршрутизация: как устроено

- Строится CSR направленной смежности: для каждого ребра a→b всегда, и b→a если не установлен bit1 (one-way).
- Узлы снапаются к ближайшему узлу «реальной» компоненты (размер ≥ 300 узлов; как `MIN_REAL_COMPONENT_NODES` в TruckDash).
  Если start и end в разных компонентах, конечный узел переносится в компоненту старта (`snappedToStartComponent = true`).
- A\* по узлам, бинарная куча; стоимость:
  - `fastest`: `(edgeS + edgeT/10) + edgeM * 0.001`;
  - `shortest`: `edgeM + (edgeS + edgeT/10) * 4`;
  - эвристика: евклидово расстояние / 90 км/ч (для fastest) либо `d * (1 + 4/90)` (для shortest).
- Геометрия: узел → промежуточные точки `midDelta` ребра (в нужном направлении) → узел; каждая точка получает `lng/lat`.
- `steps` (базовые): `depart`; повороты в узлах со степенью ≥ 3 при |Δкурса| ≥ 22° (slight/turn/sharp/uturn, left/right);
  `arrive`. Без названий дорог и без полосной навигации. На паромах повороты не анонсируются.
- `timeSeconds` — сумма `edgeS + edgeT/10` по рёбрам маршрута; **не реальный ETA** (см. §4.2).

Проверенные маршруты (`src/selftest.mjs`, 17/17 PASS; Node 24, ~0.5 с):

| Маршрут | game-км | world-км | точек / рёбер | ETA (70 км/ч) | снап start/end, world-м |
|---|---|---|---|---|---|
| Берлин → Париж | 1174.6 | 65.5 | 1812 / 620 | 16.78 ч | 148 / 62 |
| Москва → Санкт-Петербург | 747.2 | 39.4 | 760 / 296 | 10.67 ч | 388 / 432 |
| Мадрид → Стамбул | 3642.0 | 200.4 | 5510 / 1997 | 52.03 ч | 333 / 751 |
| Лондон → Абердин | 1150.5 | 60.9 | 1350 / 284 | 16.44 ч | 581 / 634 |
| Хельсинки → Рига (паром 76.6 game-км) | 386.8 | 28.7 | 929 / 359 | 4.43 ч (в route без парома; HTTP duration ~6.95 ч с паромом) | 142 / 531 |
| demo (2180,-5340) → Берлин | 256.9 | 13.5 | 352 / — | 3.67 ч | 259 / 148 |

## 7. Контракт HTTP API

### Place (результат `/search` и `/place`)

```json
{
  "id": "city:berlin", "name": "Berlin", "city": "Berlin", "kind": "city",
  "subtitle": "Город · Германия", "x": 8897.59, "z": -11127.29,
  "lng": 12.717315, "lat": 52.680327, "icon": "city", "company": null,
  "token": "berlin", "asciiName": "Berlin", "nativeName": "Berlin", "country": "Германия", "countryCode": "germany"
}
```

`kind`: `city | company | facility | viewpoint | busStation | busStop`.
`icon`: `city | company | fuel | parking | dealer | service | garage | weigh | viewpoint | bus | poi` (строковый ключ для UI-иконок;
картинок/спрайтов в локальном pmtiles нет — свои иконки сопоставляйте по `icon`/`code`).
`company`: имя компании для `kind=company`, иначе `null`. `code`/`companyCode` — код компании/объекта из данных игры.
`subtitle` — готовая русская подпись для второй строки.
Поиск: `GET /search?q=...&limit=20` (1..100), возвращает массив `Place`; пустой `q` → `[]`.
`GET /place?id=...` → `Place` или 404.

### RouteResult (`POST /route`)

Пример тела: `{ "fromX": 8897.6, "fromZ": -11127.3, "toX": -31427.5, "toZ": 6366.1, "profile": "fastest" }`.
Необязательные поля: `profile` (`fastest`|`shortest`), `avgSpeedKmh` (70), `ferrySpeedKmh` (35), `ferryWaitSeconds` (1200),
`fromName`, `toName` (для `roadSummary`).

```json
{
  "geometry": [[12.67751, 52.69105], [12.68145, 52.70117], "..."],
  "distanceMeters": 1174640.47,          // ИГРОВЫЕ метры для показа (1174.64 км); = сырое gameDistanceMeters
  "durationSeconds": 60410,              // реалистичная оценка: 16.78 ч (70 км/ч, без паромов)
  "distanceKm": 1174.64,
  "bounds": [[1.93168, 48.73014], [12.92705, 52.78961]],   // [[minLng,minLat],[maxLng,maxLat]] для map.fitBounds
  "center": [7.42936, 50.75988],
  "steps": [
    { "instruction": "Начало маршрута. Двигайтесь вперёд", "maneuver": "depart", "distanceMeters": 0, "at": [12.67751, 52.69105], "type": "depart", "direction": null, "angleDeg": 0, "index": 0, "node": 12241 },
    { "instruction": "Поверните налево", "maneuver": "left", "distanceMeters": 22511, "at": [12.92705, 52.75550], "..." : "..." },
    { "instruction": "Вы прибыли в пункт назначения", "maneuver": "arrive", "distanceMeters": 1692, "at": [1.93168, 48.82990], "..." : "..." }
  ],
  "roadSummary": "Берлин → Париж",
  "fromCity": "Berlin", "toCity": "Paris",
  "raw": {
    "worldDistanceMeters": 65521.7, "geometryMeters": 65615.0,
    "gameDistanceMeters": 1174640.47, "gameKm": 1174.64, "gameLandMeters": 1174640.47,
    "ferryMeters": 0, "ferryGameMeters": 0,
    "graphTimeSeconds": 3179.1, "graphTimeHours": 0.883, "graphModelSpeedKmh": 74.2,
    "avgSpeedKmh": 70, "ferrySpeedKmh": 35, "ferryWaitSeconds": 1200, "ferryLegs": 0, "etaSeconds": 60410, "profile": "fastest"
  },
  "snappedStart": { "node": 12241, "x": 8764.2, "z": -11192.2, "distanceMeters": 148.3 },
  "snappedEnd": { "node": 59852, "x": -31398.6, "z": 6421.2, "distanceMeters": 62.2 },
  "snappedToStartComponent": false, "pointCount": 1812, "edgeCount": 620
}
```

- `geometry` — `[lng,lat]` для MapLibre (GeoJSON LineString coordinates).
- `distanceMeters` — **игровые метры** (километры для UI = `/1000`); сырые world-метры — в `raw.worldDistanceMeters`.
- `durationSeconds` — оценка, не данные игры; для паромов добавляется время хода (35 км/ч) и 20 мин ожидания за сегмент.
- `steps[].distanceMeters` — игровые метры от предыдущей манёвр-точки до этой (для `depart` = 0); `steps[].at` = `[lng,lat]`.
- `maneuver`: `depart | left | right | slight-left | slight-right | sharp-left | sharp-right | uturn | arrive`.
- `roadSummary` — «Откуда → Куда» по ближайшим городам (в пределах 40 км) либо по `fromName`/`toName`; список дорог/номеров
  трасс недоступен (в данных нет названий). `fromCity`/`toCity` — отдельно.
- Ошибки: 400 — неверные параметры/JSON; 404 — место не найдено / маршрут не найден; 405; 413; 500.

## 8. PMTiles и стиль

`local_ets2.pmtiles`: PMTiles v3, MVT, zoom 4–13, 343 329 тайлов, internal/tile compression gzip, bounds lon −178.65…174.995,
lat 35.015…78.993, центр (−1.8276, 57.0039). Внутри **один векторный слой**:

```
source-layer: "ets2"   (не "roads", не "ets2_roads")
fields: type (road|city|country|exit|prefab|mapArea|poi|ferry|train),
        roadType (local|divided|freeway|unknown — применять только при type==road),
        name, poiType (facility|road|viewpoint|landmark|company|ferry|train|...), poiName, sprite,
        color (mapArea 0..3), dlcGuard, hidden, secret, zIndex, scaleRank, capital
```

Особенности данных: тайлы разреженные; часть тайлов z12/z13 отсутствует или содержит только freeway (нет данных) — это не ошибка.
В самом PMTiles **нет** воды/суши/границ — только игровые объекты (mapArea, prefab, дороги, POI, подписи). Для Яндекс-подобной
подложки стили используют отдельные GeoJSON-источники `water` и `borders` (Natural Earth, лежат в `vendor/basemap/`). Без них
фон просто залит цветом суши.

Подключение:

```js
maplibregl.addProtocol('pmtiles', new pmtiles.Protocol().tile);
const style = await (await fetch('style-dark.json')).json();
style.sources.vec.url = 'pmtiles://' + location.origin + '/map/vector/local_ets2.pmtiles'; // заменить placeholder
const map = new maplibregl.Map({ container: 'map', style, center: [15, 50], zoom: 5 });
```

Стили (`style-light.json`, `style-dark.json`, генерируются `tools/make-styles.mjs`):
- `sources.vec.url` = `pmtiles://__PMTILES_URL__` — **замените на реальный URL**;
- `sources.water` / `sources.borders` = относительные `vendor/basemap/water.geojson`, `.../countries.geojson`
  (если положить `vendor/` рядом со страницей; иначе уберите эти два источника и слои `water-fill`, `country-borders`);
- `glyphs` = `vendor/glyphs-open-sans-omt2/{fontstack}/{range}.pbf`; в `vendor/glyphs-open-sans-omt2/Open Sans Regular/`
  лежат 7 PBF-диапазонов (0-255, 256-511, 512-767, 768-1023, 1024-1279, 7680-7935, 8192-8447). Используется `text-font: ["Open Sans Regular"]`.
  Для языков вне этих диапазонов (например, грузинского) глифов нет — не рисуйте такие подписи или добавьте диапазоны.
- Слои по порядку: `background`, `water-fill`, `country-borders`, `map-area` (fill по `type=mapArea`, цвет по `color` 0..3),
  `prefab`, `ferry-line` (`type` in ferry/train, пунктир), `road-*-casing` ×3, `road-local/divided/freeway`
  (фильтр `type=road && roadType in [...]`; `unknown` идёт с local; casing шире заливки), `poi-dot`, `poi-label`, `exit-label`,
  `city-dot`, `country-label`, `city-label`.
- Палитра (light): суша `#f3efe6`, вода `#a9d3ee`, границы `#cfc7b8`, mapArea `#e9e5db/#f1eee6/#dcd7cc/#cfe0b8`,
  дороги: local `#ffffff` (обводка `#d5cfc2`), divided `#f8e6b8` (`#d8bf86`), freeway `#f4c552` (`#c9993e`), ferry `#3f86c9`,
  города: точки `#4a4a4a` с белой обводкой, текст `#2b2b2b` с белым halo, страны `#7c7568`, POI: company `#d95f4b`,
  facility `#2e8b57`, landmark `#d98e2b`, viewpoint `#2f8fb5`.
- Палитра (dark): суша `#1e2228`, вода `#16344d`, границы `#39404a`, mapArea `#2b3038/#343a43/#22262c/#2c4032`,
  дороги: local `#3d434d` (обводка `#101216`), divided `#6b6048` (`#2a2418`), freeway `#c8973f` (`#3a2c12`), ferry `#4a8cc4`,
  города: точки `#e8eaed` с обводкой `#1e2228`, текст `#f0f2f5` с halo `#111418`, страны `#8b93a1`, POI: company `#e5735f`,
  facility `#4fae78`, landmark `#e0a24a`, viewpoint `#58a8c9`.
- Ширины дорог — `interpolate(linear, zoom)` от z5 до z17 (local 0.3→9 px, divided 0.38→14, freeway 0.48→18), обводка +0.45…+3 px.
- Проверка: `node tools/serve-demo.mjs --port 8791` → `http://127.0.0.1:8791/demo.html?theme=dark|light`
  (демо-сервер отдаёт PMTiles по `/local_ets2.pmtiles` с HTTP Range из `%LOCALAPPDATA%\TruckDash\maps\ets2-d781b9adc913\vector\local_ets2.pmtiles`).
  Headless Edge (CDP, реальное ожидание загрузки): обе темы загрузились за ~1.8 с, без ошибок в консоли; скриншоты
  `test/demo-light.png`, `test/demo-dark.png` (там же виден маршрут demo→Берлин). Изначальный `--virtual-time-budget` скриншот
  не дожидался сети — для проверки используйте `tools/cdp-shot.mjs` или обычный браузер.

## 9. Демо-точка симулятора: x=2180, z=−5340

- lng/lat = **10.84137, 51.60476** (Германия, между Эрфуртом, Магдебургом и Лейпцигом; в world-масштабе).
- Ближайший город по `Cities.json`: **Erfurt** — 2.17 world-км (≈41 игровых км по прямой, если считать ×19);
  далее Magdeburg 3.9, Leipzig 4.8, Kassel 6.5, Hannover 7.1, Dresden 8.9, Berlin 8.9 world-км.
- Ближайший узел графа: #3365 в (2172.3, −5081.5), 259 world-м, компонента 310 786 узлов. Точка валидна для маршрутизации.
- Маршруты из неё (fastest, ETA 70 км/ч, без паромов):

| Цель | game-км | world-км | ETA | точек | снап end, world-м |
|---|---|---|---|---|---|
| Erfurt | 45.5 | 3.3 | 0.65 ч | 129 | 222 |
| Leipzig | 89.0 | 5.2 | 1.27 ч | 157 | 30 |
| Dresden | 153.5 | 10.1 | 2.19 ч | 288 | 373 |
| Nürnberg | 241.3 | 14.5 | 3.45 ч | 523 | 75 |
| Berlin | 256.9 | 13.5 | 3.67 ч | 352 | 148 |
| Prague | 360.0 | 19.4 | 5.14 ч | 458 | 155 |
| München | 458.7 | 24.6 | 6.55 ч | 767 | 10 |
| Warszawa | 747.2 | 40.6 | 10.67 ч | 772 | 67 |

Рекомендация: **точку можно оставить**; для демо-маршрута «из текущего положения» хорошо подходит Берлин (256.9 игровых км,
352 точки, ~3.7 ч) или Лейпциг/Эрфурт для короткого демо. Если хочется, чтобы старт совпал с узлом дороги точно, используйте
(2172.3, −5081.5) — но и с 2180, −5340 маршрут строится (снап 259 world-м; на проекции это ~4.9 км, см. §4.1).

## 10. Лицензии

Подробно — `vendor-report.md` и `vendor/THIRD-PARTY-NOTICES.md`.
Кратко: MapLibre GL JS 5.24.0 — BSD-3-Clause; PMTiles JS 4.5.0 — BSD-3-Clause; proj4 2.15.0 — MIT; глифы Open Sans
(OpenMapTiles) — OFL-1.1 (проверьте условия распространения PBF); Natural Earth (water/countries) — public domain;
TruckDash map-builder — GPL-3.0-or-later; TruckSim Maps — GPL-3.0. Наш код в `research/map/src` написан после чтения
GPL-3.0-or-later фронтенда TruckDash — считайте его GPL-3.0-or-later-совместимым (текст лицензии приложен).
Для финального приложения лучше брать `maplibre-gl@5.24.0`, `pmtiles@4.5.0`, `proj4` из npm и положить их LICENSE рядом.

## 11. Ограничения и что не сделано

- **C#-порт не делался**: выбран Node-сайдкар (по договорённости с лидом — «самый быстрый надёжный путь»). Форматы/формулы
  в отчёте достаточны для будущего порта; C#-библиотека может повторно использовать идеи `route-graph.mjs`.
- **Старт без учёта курса.** Узел старта — просто ближайший узел реальной компоненты. В TruckDash при движении используется
  `startArcForHeading` (старт с дуги по курсу), иначе на разделённой трассе можно попасть на встречное направление и получить
  крюк до разворота. Для MVP это допустимо; при необходимости портировать `startArcForHeading`/`arcsNearPoint`.
- **A\* по узлам, не по дугам.** TruckDash использует A\* по дугам с запретом U-turn и prefab-логикой; у нас узел-уровень
  (коротчайший путь не повторяет узлы, но нет явных запретов разворота на тупиках/внутри prefab и нет prefab-ротондочной логики).
  На тестовых маршрутах результаты адекватные; для сложных развязок возможны отличия от GPS игры.
- **DLC-фильтр не применяется** (`edgeG` читается, но игнорируется): маршрут может пройти по контенту мода/DLC, которого нет у пользователя.
- **Нет названий дорог/номеров трасс** (`road-names.json` пуст) → `roadSummary` только «Город → Город», `steps` без названий улиц.
- **Нет lane guidance/светофоров** в шагах, хотя TDLN/TDPF/TDSG читаются.
- **Время**: `timeSeconds` — модель графа; `durationSeconds`/`etaSeconds` — эвристика (70 км/ч, 35 км/ч паром + 20 мин ожидания),
  не из игры. При наличии GPS-данных игры используйте их для ETA.
- **Паромы**: паромный сегмент — одно ребро (длинная прямая, напр. Хельсинки→Таллин ~4 км world), флаг `ferry` у точки прибытия;
  в шагах паромные повороты не анонсируются.
- **PMTiles**: нет спрайтов/иконок; часть тайлов z12/z13 разрежена; вода/границы — отдельные GeoJSON, не часть архива;
  стили содержат placeholder для URL PMTiles. Стиль не тестировался в реальном Chromium/WebView приложения, только headless Edge
  (рендер подтверждён скриншотами).
- **Поиск**: только по локальным данным (города/POI); нет поиска по адресам/улицам; русские экзонимы — только для списка в `RU_EXONYMS`.
  Для городов без `Native` русское название не находится (напр., «Берлин» работает через алиас, «Киев» — не проверялся, т.к. в Cities.json
  такой город не найден под этим именем).
- **Производительность**: линейный поиск ближайшего узла O(n) на каждый маршрут; при сотнях запросов/с стоит добавить сетку/KD-дерево.
  Для одного пользователя (10–50 мс на маршрут) достаточно.
- **Данные**: карта собрана с 79 модами; аддоны и моды могли изменить географию; координаты и магистрали соответствуют этому
  конкретному fingerprint `d781b9adc913`. При пересборке карты перезапустите сайдкар с новой папкой.

## 12. Команды проверки (сводка)

```powershell
$node = "$env:LOCALAPPDATA\TruckDash\map-builder\1.5.53\node.exe"
cd roaddeck\research\map

& $node src\selftest.mjs                       # 17/17 PASS
& $node src\cli.mjs info                       # статистика графа
& $node src\cli.mjs route "Берлин" "Париж"     # 1174.6 км, 16.78 ч ETA, 1812 точек
& $node src\cli.mjs route --from "2180,-5340" --to "Berlin"   # 256.9 км, 3.67 ч, 352 точки

# сайдкар + проверка HTTP (PowerShell)
$bp = Start-Process $node -ArgumentList 'src\roaddeck-map-service.mjs','--port','0' -WorkingDirectory (Get-Location) -RedirectStandardOutput test\svc.out -RedirectStandardError test\svc.err -PassThru -WindowStyle Hidden
Start-Sleep -Milliseconds 800
$line = Get-Content test\svc.out -TotalCount 1 | ConvertFrom-Json
Invoke-RestMethod "$($line.url)/health"
Invoke-RestMethod "$($line.url)/search?q=Берлин&limit=5"
Invoke-RestMethod "$($line.url)/place?id=city:berlin"
Invoke-RestMethod "$($line.url)/route" -Method Post -ContentType 'application/json' -Body '{"fromX":2180,"fromZ":-5340,"toX":8897.6,"toZ":-11127.3}'
Stop-Process -Id $bp.Id -Force

# демо-карты (headless Edge или обычный браузер)
& $node tools\serve-demo.mjs --port 8791
# открыть http://127.0.0.1:8791/demo.html?theme=dark  (светлая тема: ?theme=light)
```

Фактические результаты этих проверок лежат в `test/` (`route-response.json`, `demo-route.json`, `demo-dark.png`, `demo-light.png`).
