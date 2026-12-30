# RoadDeck map style — map-style2: отчёт

Дата: 2026-12-30. Автор: subagent `map-style2`. Зона: стили, спрайты/статические файлы в `data/maps/vendor/basemap/**`, `data/maps/enriched/water.geojson` и `ferries.geojson`, `research/map-style2/**` и обёртка старого генератора `research/map-render/tools/build-styles.mjs`. `web/**`, C#/native, `data/maps-vanilla/**`, `runtime/map-service/**`, установленное приложение и игра не изменялись; тяжёлые сборщики не запускались.

## 1. Итог (TL;DR)

- Оба стиля перегенерированы: `data/maps/style-dark.json`, `data/maps/style-light.json` — **42 слоя, 10 источников**, 37.4 КБ каждый.
- Дороги: **`vec` (PMTiles) — полная базовая сеть на z4–12, `detail` (route-graph) — уточняющий слой классов поверх с z8 и единственный слой дорог с z13**. Дополнительно `detailLow` (тот же `roads.pmtiles` с `maxzoom: 3`, overzoom z4–7) даёт жёлтые магистрали там, где `vec` потерял `roadType` (Бельгия/Нидерланды на z7+).
- Исландия исправлена: вода перенесена на игровое положение острова + добавлен патч суши по игровым дорогам/городам. В финальных кадрах z6–z8 Исландия — суша с дорогами, 14 городов и подписи `ICELAND`.
- Синие пунктирные линии через сушу убраны: `ferry/train` из `vec` не рисуются; ферри берутся из `vendor/basemap/ferries-sea.geojson` (обрезка по воде), только z<7.
- POI/иконки сохранены (15 420 объектов в `enriched/pois.geojson` без изменений); исправлен порядок отрисовки «подпись → иконка», иначе подписи компаний съедали иконки. На z12 в Амстердаме рендерятся 2 компании, 1 сервис, 1 автобусная станция и 1 подпись компании.
- Проверка: **20/20 финальных скриншотов `ready`, `mapErrors = 0`, `consoleProblems = 0`** (см. `shots/report.json`, `shots/shoot.log`).

## 2. Диагноз: что было не так

### 2.1. Дороги
Аудит архивов (`tools/audit-archives.mjs`, `tools/scan-region.mjs`, `tools/inspect-tile.mjs`):

| Что | Числа |
|---|---|
| `vec`, Брюссель 3×3, z8 | freeway 272, divided 100, local 1453 |
| `vec`, тайл 130/85 (Брюссель), z8 | **318 дорог, все `roadType=local`** |
| `vec`, Бельгия 3×3, z7 | **только local = 2902** (freeway/divided отсутствуют) |
| `vec`, Брюссель 3×3, z11 / z12 / z13 | local 51 / 14 / 5 (сеть почти исчезает) |
| `detail`, Брюссель 3×3, z8 | c3 452, c2 3366, **c1 нет** (архив z8 хранит только c≥2) |
| `detail`, Брюссель 3×3, z9 / z10 / z11 | c1 1319 + c2 1313 + c3 70 / c1 394 + c2 397 / c1 93 + c2 106 |

Выводы:
1. Старый стиль на z8+ рисовал только `detail`. На z8 в нём физически нет локальных `c1`-связок, поэтому жёлтые магистрали рвались, а в разрывах торчали тонкие серые/тёмные соединители (`c1` появляется только с z9, но и там рисуется тёмным `#46515f` на `#1b222b` — почти невидим).
2. «Только `vec`» на z4–11 не выход: с z7 в Бельгии/Нидерландах `roadType` у всех дорог = `local` → сеть полная, но вся серая (нет иерархии), а к z11–12 `vec` сам становится пустым (Брюссель z12 — 14 фич на 3×3).
3. Комбинация «`vec` под `detail`» заполняет разрывы геометрией `vec`, а `detail` возвращает классы. В местах, где классификация `vec` цела (Германия, Франция), слои совпадают по геометрии, поэтому дублей-«трёхполосок» на z8–11 практически нет (на z11 во Франкфурте видна аккуратная двойная/тройная линия магистрали — см. `shots/compare/frankfurt-z11-before-A-final.png`).
4. z12 в густо застроенных местах (Брюссель) пуст в **обоих** архивах — это свойство игровых данных. Поэтому рекомендуемый максимум — **11**.

### 2.2. Исландия целиком в воде
Natural Earth 10m хранит океан полигоном с островом-дыркой в **реальном** положении Исландии (bbox дырки −25.10…−14.36, 63.32…66.72). Игра же размещает Исландию существенно южнее и западнее: Рейкьявик в игре `−14.79, 61.18` (реальный `−21.90, 64.15`), Акюрейри `−12.44, 62.38` (реальный `−18.09, 65.68`). Точка Рейкьявика попадала внутрь внешнего кольца океана и не попадала ни в одну дырку → `water-fill` заливал весь остров. Проверка `tools/cities-in-water.mjs`: из 931 города в воде оказались 68, в т.ч. **14 всех городов Исландии**.

### 2.3. Синие пунктирные линии через сушу
`tools/query-rendered.mjs` на старом стиле в Бельгии z8: слой `ferry-line` возвращал 11 фич, **все `type=train`, name `Calais, FR – Карпинск, RU`** — модовый «поездной» линк из `vec`, который шёл пунктиром через Бельгию, Германию и Россию. Плюс `enriched/ferries.geojson` (85 пар портов из `pois.ferries`) — прямые линии, режущие сушу (например, `1.626,50.506 → 61.654,54.406`). Старый слой `ferry-line` рисовал и `ferry`, и `train` из `vec` без ограничения по зуму.

### 2.4. POI: иконки съедались подписями
В старом порядке слоёв `poi-company` (иконка) рисовался раньше `poi-label-company` (текст). MapLibre отдаёт приоритет размещения более поздним слоям: подпись компании (бокс рядом с иконкой) выигрывала коллизию, и иконка не показывалась. Проверено `queryRenderedFeatures`: при старом порядке в Амстердаме z12 `poi-company = 0`, при порядке «подписи → иконки» и `text-offset 2.0` → `poi-company = 2, poi-service = 1, poi-bus = 1, poi-label-company = 1`.

## 3. Что сделано

### 3.1. Дороги (итоговый стек слоёв)
- `detail-z23-casing-3` / `detail-z23-3` — `detail` c3, z2–3 (нативно; ниже z4 других дорог нет).
- `pm-road-{local,divided,freeway}-casing` + `pm-road-{local,divided,freeway}` — `vec`, z4–12 (overzoom), casing: local с z6. Порядок: сначала все casing (local→divided→freeway), затем fills (local→divided→freeway).
- `detail-c3-overzoom-casing` / `detail-c3-overzoom` — `detailLow` (тот же `roads.pmtiles`, `maxzoom: 3`), z4–7: жёлтые магистрали там, где `vec` потерял класс (Бенeлюкс z7).
- `detail-road-casing-{1,2,3}` (z 9.5 / 8 / 8) и `detail-road-{1,2,3}` (z 9 / 8 / 8) — `detail` поверх `vec`, c1 локальным тёплым цветом, c2 «divided», c3 «freeway»; с z13 `vec` скрыт, остаётся `detail`.
- Палитра (dark): freeway `#f3a83b` / casing `#2e1f0c`; divided `#ddb55c` / `#2c2515`; local `#a39b8e` (тёплый, не холодно-серый) / `#0c1116`. Light: `#ffad2c`, `#ffd160`, `#fdfbf6` с тёплым casing. Земля dark `#1a212a`, вода `#0f3f64`, вода заметнее; light земля `#eef0f2`, вода `#a6cfee`.

### 3.2. Вода / Исландия
- `tools/build-water-fixed.mjs` (читает `vendor/basemap/water.geojson`): находит дырку океана с реальным Рейкьявиком, удаляет её, тем же кольцом (640 точек, детальный контур NE) через **thin-plate spline по 14 городам** переносит на игровое положение (смещение ~10 км в море, чтобы города были на суше); клип по широтам −80…84 как раньше. Результат: `data/maps/vendor/basemap/water-fixed.geojson` (370 КБ) и копия `data/maps/enriched/water.geojson` (на случай старого пути). 31 полигон, 227 дырок.
- Города в воде: **68 → 56**; из исландских остались `keflavik`, `patreksfjord` (их закрывает патч ниже). Остальные 54 — портовые города по всему миру, где грубая береговая линия NE не совпадает с игровой (Kiel, Riga, Palermo, Tromsø, Баку и др.) — для них патча нет (вне задачи, см. ограничения).
- `tools/build-iceland-land.mjs` → `data/maps/vendor/basemap/iceland-land.geojson`: объединение дисков радиуса **9 км** вокруг всех вершин дорог Исландии из `vec` z8+z10 (16 678 точек, включая 14 городов), растеризация 0.01°, трассировка контура, Douglas–Peucker + 3×Chaikin, 3 полигона, 3 827 вершин, 70 КБ. Слой `iceland-land` рисуется сразу после `water-fill` цветом земли. Он гарантированно закрывает все дороги/города Исландии, включая `keflavik` и `patreksfjord`, и спасает даже если `water` подменят на исходный NE.
- Вода для стиля: `__MAPS__/vendor/basemap/water-fixed.geojson` (не `enriched/water.geojson`).

### 3.3. Ферри и границы
- `tools/build-ferries-sea.mjs`: ресемплинг линий `ferries.geojson` с шагом 0.004°, обрезка по воде (`water-fixed.geojson`), склейка водных участков, Douglas–Peucker; 85 исходных линий → **140 водных отрезков**; пишет `data/maps/enriched/ferries.geojson` и **`data/maps/vendor/basemap/ferries-sea.geojson`** (19 КБ; стиль использует vendor-копию). Линия `Calais–Карпинск` и все сухопутные участки исчезли.
- Слой `ferry-line`: источник `ferries` (GeoJSON), только **z1.5–6.99**, тонкий синий пунктир `[2.2, 2.6]`, opacity 0.4–0.55. `ferry/train` из `vec` не рисуются вообще. На z8+ ферри отсутствуют.
- `country-borders`: тонкие нейтральные линии (dark `#3f4a5c`, light `#b6b4cc`), толщина 0.35→1.15 px, без синевы/пунктира.

### 3.4. POI, подписи, прочий шум
- Порядок: `pm-transport-poi-label`, `poi-label-viewpoint`, `poi-label-company` (текст, `text-offset 2.0`, `text-padding 1.5`) → иконки `poi-parking`, `poi-weigh`, `poi-viewpoint`, `poi-bus`, `poi-service`, `poi-fuel`, `poi-company`, `pm-transport-poi`.
- Минзумы (шум вниз): parking 12, weigh 12, viewpoint 10.5, bus 11.5, service 11, fuel 10, company 10.5, company-label 11.5, transport 10 (label 11.5), exit-label 11.
- Подписи: города z4+ (размер 10.5→18.5), страны-водяные знаки z8–15 opacity 0.2–0.26, страны из `vec` z4–8, низкие страны/города z<4. Отступы/хало не дают сливаться с дорогами.
- `map-area` (0.35→0.75) и `prefab` (0→0.9) приглушены; на z12 префабы видны вокруг POI.

## 4. Обязательные файлы в `data/maps` (для финальной сборки)

Стили (обязательно):
- `data/maps/style-dark.json`
- `data/maps/style-light.json`

Новые статические файлы (обязательно, лежат в `vendor/basemap`, не зависят от `data/maps-vanilla`):
- `data/maps/vendor/basemap/water-fixed.geojson` — исправленная вода (источник `water`).
- `data/maps/vendor/basemap/iceland-land.geojson` — патч суши Исландии (источник `icelandLand`).
- `data/maps/vendor/basemap/ferries-sea.geojson` — морские ферри (источник `ferries`).
- существующие без изменений: `vendor/basemap/countries.geojson`, `vendor/sprite.json|png`, `vendor/sprite@2x.json|png`, `vendor/glyphs-open-sans-omt2/**`, `vendor/poi-icons/**`.

Данные (подставляет лид из ванильного набора; должны сохранить имена/структуру):
- `data/maps/vector/local_ets2.pmtiles` — источник `vec` (layer `ets2`, z4–13, поля `type`, `roadType`, ...). Для z2–3 дороги берутся из `detail`, для z4+ — из `vec`.
- `data/maps/enriched/roads.pmtiles` — источник `detail` (layer `roads`, поле `c`=1|2|3; обязательно наличие тайлов z2–3 (c3) и z8–13; z4–7 отсутствуют намеренно). **Без него сломается `detailLow`/`detail` и жёлтые магистрали на z7–13.**
- `data/maps/enriched/pois.geojson` (15 420 объектов), `cities.geojson`, `countries-lowzoom.geojson` — без изменений.
- `data/maps/local_ets2/Cities.json` — нужен только для генерации `iceland-land` (не для фронта).

Дополнительно обновлены (стиль их больше не читает, но пусть будут согласованы): `data/maps/enriched/water.geojson` (копия water-fixed), `data/maps/enriched/ferries.geojson` (обрезанные ферри).

## 5. Источники стиля и metadata

Источники (10): `vec` (vector pmtiles `pmtiles://__PMTILES_URL__`), `detail` (vector `pmtiles://__MAPS__/enriched/roads.pmtiles`), `detailLow` (тот же URL, `maxzoom: 3`), `water`, `icelandLand`, `borders`, `pois`, `cities`, `countries`, `ferries` (все geojson с `__MAPS__/vendor/...` или `__MAPS__/enriched/...`). Новые имена источников — `detailLow`, `icelandLand`; резолвер `web/app.js` уже разрешает любой source.data/url, менять его не требуется, если он не перечисляет источники явно.

`metadata` (одинаково в обеих темах):
```json
{
  "roaddeck:theme": "dark|light",
  "roaddeck:minzoom": 2,
  "roaddeck:maxzoom": 11,
  "roaddeck:maxzoomStyle": 13,
  "roaddeck:pmtilesMinzoom": 4,
  "roaddeck:source-layer": "ets2",
  "roaddeck:roadSource": "mixed",
  "roaddeck:roadBase": "vec",
  "roaddeck:roadBaseZoom": "4-12",
  "roaddeck:detailOverlayMinzoom": 8,
  "roaddeck:detailSoloFromZoom": 13,
  "roaddeck:detailC3OverzoomZoom": "2-3 native, 4-7 overzoomed from z3, 8+ native",
  "roaddeck:enrichedDetail": true
}
```

## 6. Рекомендации для JS (front)

1. **`maxZoom` = 11** (metadata `roaddeck:maxzoom`). Сейчас `web/app.js` берёт `enrichedDetail ? 12 : 11`; стиль оставляет `detail` (и `detailLow`) в источниках, поэтому `enrichedDetail` остаётся `true` и текущий код поставит 12. Нужно либо прочитать `metadata['roaddeck:maxzoom']` (рекомендуется), либо поменять `MAP_TUNING.detailMaxZoom` на 11. Причина: z12 в Брюсселе пуст в обоих архивах (5 КБ скриншот), z12 во Франкфурте — одна магистраль. Стиль технически работает до z13 (`maxzoomStyle: 13`), но z12+ — «на свой риск».
2. **`minZoom` = 2** — без изменений (`roaddeck:minzoom: 2`). На z2–3 дороги из `detail` c3, вода/границы/подписи низких зумов.
3. **`enrichedDetail`** — можно оставить старую эвристику (источник с `enriched/roads.pmtiles` присутствует) или читать `metadata['roaddeck:enrichedDetail']` (= true). 3D-режим продолжает работать, `detail` используется на z8+.
4. **`roadSource` = `"mixed"`**, `roadBase: "vec"` — для информации/логики. Если решите включать 3D только при наличии `detail`, условие: `sources.detail && sources.detailLow`.
5. **Порядок слоёв/символов не менять**: текст POI должен идти в стиле ДО иконок (иначе иконки снова скроются). Если фронт клонирует слои/добавляет свои — сохраняйте относительный порядок.
6. **`water`**: если где-то в фронте/сервисе жёстко прописан `/maps/enriched/water.geojson` — работает (файл обновлён), но стиль читает `vendor/basemap/water-fixed.geojson`. При сборке установщика обязательно включить `data/maps/vendor/basemap/*` целиком (water-fixed, iceland-land, ferries-sea, countries).
7. **После подмены данных на ванильные**:
   - `vec` — z4–13, `type=road` с `roadType`; `detail` — z2–3 и z8–13 (c3 обязателен на z2–3; если его не будет — `detailLow`/z2–3 просто пустые, стиль не падает).
   - `iceland-land.geojson` и `water-fixed.geojson` не зависят от модов (Исландия — ванильный регион); их можно не пересобирать. При желании: `node tools/build-water-fixed.mjs --outKm 12`, `node tools/build-iceland-land.mjs`, `node tools/build-ferries-sea.mjs` (последний — если обновился `enriched/ferries.geojson`).
   - Стиль не зависит от модовых регионов (Россия/Казахстан): слои рисуют только то, что есть в переданных `vec`/`detail`.

## 7. Скриншоты

Финальные 20 (1280×720 и 390×844, dark/light) — `research/map-style2/shots/`:
`europe-z4-dark.png`, `europe-z4-light.png`, `belgium-z8-dark.png`, `belgium-z8-light.png`, `belgium-z10-dark.png`, `belgium-z10-light.png`, `germany-z8-dark.png`, `germany-z10-dark.png`, `dijon-z8-dark.png`, `dijon-z8-light.png`, `dijon-z10-dark.png`, `iceland-z6-dark.png`, `iceland-z7-dark.png`, `iceland-z7-light.png`, `iceland-z8-dark.png`, `frankfurt-z11-dark.png`, `frankfurt-z11-light.png`, `amsterdam-z11-dark.png`, `belgium-z9-dark-mobile.png`, `iceland-z7-light-mobile.png`.

Сравнения «до / только vec / итог» — `research/map-style2/shots/compare/`:
- `belgium-z8-before-A-final.png` — видно рвань старого `detail` на z8 и заполнение разрывов в финале.
- `belgium-z10-before-A-final.png`, `dijon-z8-before-A-final.png`, `dijon-z10-before-A-final.png`, `frankfurt-z11-before-A-final.png`.
- `europe-z4-before-final.png` — ферри/палитра до/после.
- `iceland-z7-before-final.png` — «было: синий остров» / «стало: суша, дороги, города, ICELAND».
- `iceland-z6-z7-final.png`.

Эксперименты (варианты baseline / vec / detail / mixed8–12, z11/z12) — `shots/experiments/**`; там же `shoot.log`/`report.json`.

## 8. Проверка и метрики

`shots/report.json`: 20/20 `ready=true`, `mapErrors` суммарно 0, `consoleProblems` суммарно 0, у всех 42 слоя. `tools/validate-styles.mjs`: дублей id нет, все источники/иконки существуют, geojson-файлы на диске есть.

`queryRenderedFeatures` (финальный стиль, dark):
- Бельгия z8: `pm-road-local` 751, `pm-road-freeway` 97, `detail-road-3` 140, `detail-road-2` 1917, **`ferry-line` 0** (синих пунктиров через сушу нет).
- Диджон z8: `pm-road-freeway` 172, `pm-road-local` 85, `detail-road-3` 360, `detail-road-2` 266.
- Германия (Рур) z10: `pm-road-freeway` 71, `pm-road-divided` 38, `pm-road-local` 41, `detail-road-3` 288, `detail-road-2` 83, `detail-road-1` 251.
- Франкфурт z11: `pm-road-freeway` 21, `pm-road-divided` 6, `pm-road-local` 8, `detail-road-3` 49, `detail-road-2` 8, `detail-road-1` 66.
- Исландия z7: `iceland-land` 4 фичи, `city-label` 5, `pm-road-local` 521, `ferry-line` 0.
- Амстердам z12: `poi-company` 2, `poi-service` 1, `poi-bus` 1, `poi-label-company` 1. Отдельный тест z13 по точке АЗС (4.401,52.426): `poi-fuel` 1, `poi-parking` 2.

Проверка данных: `cities-in-water.mjs` — 56 городов в воде (было 68), исландских 2 (keflavik, patreksfjord) — оба внутри `iceland-land` (патч строится из всех 14 городов с радиусом 9 км); `iceland-coverage.mjs` z8 — 8.5% вершин дорог Исландии вне NE-дырки (в основном Вестфьорды), все они покрыты патчем суши.

## 9. Ограничения

1. **Плотность данных на z11–12** — свойство игры/архивов; стиль не может добавить дороги. Брюссель z12 пуст в обоих архивах, Франкфурт z12 — одна магистраль; поэтому maxZoom 11.
2. **`vec` теряет `roadType` в Бенeлюксе с z7** (все local). Иерархия там держится на `detail`/`detailLow`; на z8 `detail` не содержит c1-связок, поэтому отдельные короткие участки развязок остаются тёплого локального цвета (соединители), но разрывов больше нет — под ними геометрия `vec`.
3. **Тонкие соединители на развязках** (класс local/c1 в данных) сохранены — это реальные съезды; теперь они тёплого цвета и не выглядят «серыми вставками». Полностью убрать их можно только пересборкой `detail` с классификацией рамп как c3/c2 (вне зоны этой задачи).
4. **Прочие берега**: 54 портовых города в воде из-за грубой NE-линии; общий сдвиг берегов не исправлялся (только Исландия). `iceland-land` — сглаженный «блоб» радиуса 9 км вокруг игровых дорог + TPS-контур; в Вестфьордах контур стилизован, не точная береговая линия.
5. **`detailLow`**: тайлы `detail` z2–3 крупные (~0.9 МБ gzip каждый, ~43 тыс. c3-фич на тайл) — при первом показе z4–7 возможна небольшая задержка; кэшируются браузером. Если в ванильной пересборке `detail` не будет z2–3 — слой просто пустой (не ошибка), z2–3 останутся без дорог.
6. **`iceland-land`** пересобирать при изменении ванильных дорог Исландии (`build-iceland-land.mjs`); сейчас построен по текущим данным.
7. **Шрифты** — только `Open Sans Regular` (Latin+Cyrillic), без жирного; номеров/названий дорог в данных нет (щитков нет).
8. **Дубли линий на z12** там, где есть и `vec`, и `detail` (например, две полосы `vec` + осевая `detail`); при maxZoom 11 не видны. На z8–11 в основном совпадают (одна поверх другой).

## 10. Команды (Node 24 из `%LOCALAPPDATA%\TruckDash\map-builder\1.5.53\node.exe`, Python с Pillow для монтажей)

```powershell
cd roaddeck\research\map-style2
node tools\build-water-fixed.mjs --outKm 12     # -> data/maps/vendor/basemap/water-fixed.geojson + enriched/water.geojson
node tools\build-iceland-land.mjs               # -> data/maps/vendor/basemap/iceland-land.geojson
node tools\build-ferries-sea.mjs                # -> vendor/basemap/ferries-sea.geojson + enriched/ferries.geojson
node tools\build-styles.mjs                     # -> data/maps/style-dark.json, style-light.json
node tools\make-final-spec.mjs                  # -> specs/final.json
node tools\serve.mjs --port 17361               # демо-сервер (НЕ 17321)
node tools\shoot.mjs --spec specs\final.json --out shots --base http://127.0.0.1:17361
node tools\validate-styles.mjs
python tools\make-montages.py
```

Старый `research/map-render/tools/build-styles.mjs` теперь обёртка, импортирующая новый генератор (не перезаписывает стили старым вариантом). Демо для проверки: `http://127.0.0.1:17361/demo.html?theme=dark&center=4.2,50.85&zoom=8&ui=0` (опционально `&style=<имя из styles/>` для экспериментов).

## 11. Изменённые/новые файлы

- `data/maps/style-dark.json`, `data/maps/style-light.json` — новые стили (42 слоя).
- `data/maps/vendor/basemap/water-fixed.geojson`, `data/maps/vendor/basemap/iceland-land.geojson`, `data/maps/vendor/basemap/ferries-sea.geojson` — новые статические данные.
- `data/maps/enriched/water.geojson`, `data/maps/enriched/ferries.geojson` — обновлены (стилем не используются, но согласованы).
- `research/map-style2/**` — новый генератор стилей, инструменты, демо, спецификации, скриншоты, отчёт.
- `research/map-render/tools/build-styles.mjs` — заменён обёрткой на новый генератор.
- Не изменялись: `web/**`, C#/native, `data/maps-vanilla/**`, `runtime/map-service/**`, `data/maps/enriched/{pois,cities,countries-lowzoom}.geojson`, `pois-local_ets2.json`, `local_ets2/**`, `vendor/{sprite*,poi-icons,glyphs-open-sans-omt2}`, `research/map/vendor/**`.
