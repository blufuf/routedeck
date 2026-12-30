# RouteDeck · карта: стили, полная дорожная сеть, POI/иконки (map-render)

Итог работы зоны `map-render` (исследование + данные карты). Код фронтенда (`web/**`), C# и
`runtime/map-service/**` не изменялись. Все новые стили/данные лежат в `data/maps/**` и готовы к
использованию текущим `web/app.js` после правки `fetchStyle` от map-ux (она уже влита, см. §2).

## Что получилось (кратко)

| Проблема пользователя | Решение | Где |
|---|---|---|
| Нет суши/воды/стран/границ | Подключены Natural Earth (`water`, `borders`), вода обрезана по широте от полюсов (иначе артефакты на z2); `mapArea`, `prefab`, города, страны, границы, подписи с halo в обеих темах | `style-dark.json`, `style-light.json`, `enriched/water.geojson` |
| Дороги «жёлтые/серые, узкие», две параллельные линии с провалами | Новый PMTiles из route-graph (`roads.pmtiles`, 52 МБ): 376 279 рёбер одной линией (парные односторонние полосы сведены в одну), все промежуточные точки; классы дорог по скорости графа; толщины/обводки/цвета как в Яндекс.Картах; PMTiles-дороги только z4–7, граф — z8–13+ | `enriched/roads.pmtiles`, слои `detail-road-*`/`pm-road-*` |
| Пусто при отдалении (< z4) | z2–3: магистрали из графа + вода/границы/страны/города/паромы из GeoJSON; мировой обзор чистый; `metadata["roaddeck:minzoom"]=2` | см. §5 |
| Значки компаний/АЗС/СТО/гаражей/дилеров/зон отдыха/достопримечательностей | 15 420 POI в GeoJSON + 13 SVG-иконок в спрайте + слои с collision и приоритетами | `enriched/pois.geojson`, `vendor/sprite*` |
| Подписи дорог | **Данных нет** (`road-names.json` = `[]`, у `road` в PMTiles нет `name`, в графе названий нет) — не выдумывал; города/страны/POI подписаны | см. §7 |

## 1. Новые/изменённые файлы

```
data/maps/style-dark.json            38 слоёв, 14.3 КБ  (генерируется)
data/maps/style-light.json           38 слоёв, 14.3 КБ
data/maps/enriched/roads.pmtiles     52.0 МБ, PMTiles v3, MVT, слой "roads", z2–3, 8–13
data/maps/enriched/roads.meta.json   статистика сборки (числа, правила зумов, bbox)
data/maps/enriched/pois.geojson      15 420 точек (компании/удобства/достопримечательности/автовокзалы)
data/maps/enriched/cities.geojson    931 город (точные координаты, name/rank/capital/token)
data/maps/enriched/countries-lowzoom.geojson  40 подписей стран (из PMTiles z4)
data/maps/enriched/ferries.geojson   85 паромных линий (z<4)
data/maps/enriched/water.geojson     Natural Earth water, обрезан по широте [−80°, 84°], 362 КБ
data/maps/vendor/sprite.json|png|@2x.json|@2x.png   13 иконок (40×40)
data/maps/vendor/poi-icons/*.svg     исходники иконок (13 SVG)
research/map-render/REPORT.md        этот отчёт
research/map-render/demo.html        демо-страница (повторяет fix() из web/app.js)
research/map-render/shots/*.png      26 скриншотов + report.json (см. §8)
research/map-render/tools/*.mjs      сборка/проверка/скриншоты (см. §10)
research/map-render/build-roads.log, shoot.log   логи последних прогонов
```

Старые `research/map/style-*.json` и `research/map/tools/make-styles.mjs` **не трогал** (вне зоны).
Актуальные стили — только `data/maps/style-*.json`; их генератор — `research/map-render/tools/build-styles.mjs`.

## 2. Как стиль подключается (токены путей и что уже сделано во фронте)

`web/app.js` (`MapCtl.fetchStyle`) уже (map-ux, проверено на моём стиле) прогоняет через `fix()`
`source.url`, `source.tiles`, `source.data`, `glyphs`, `sprite` (строка/массив/объект), поддерживает
`__PMTILES_URL__`, `__PMTILES__`, `__MAPS__/…` → `origin + /maps/…`, `vendor/…`, `/maps/…`. Поэтому стиль
переносим и не зависит от порта.

| Source | Тип | URL в стиле | Данные |
|---|---|---|---|
| `vec` | vector (pmtiles) | `pmtiles://__PMTILES_URL__` | штатный `data/maps/vector/local_ets2.pmtiles` (z4–13, слой `ets2`) |
| `detail` | vector (pmtiles) | `pmtiles://__MAPS__/enriched/roads.pmtiles` | новый архив дорог (слой `roads`, поле `c`) |
| `water` | geojson | `__MAPS__/enriched/water.geojson` | Natural Earth, обрезанная по широте |
| `borders` | geojson | `__MAPS__/vendor/basemap/countries.geojson` | Natural Earth границы |
| `pois` | geojson | `__MAPS__/enriched/pois.geojson` | компании/удобства/достопримечательности/автовокзалы |
| `cities` | geojson | `__MAPS__/enriched/cities.geojson` | все 931 город |
| `countries` | geojson | `__MAPS__/enriched/countries-lowzoom.geojson` | 40 подписей стран |
| `ferries` | geojson | `__MAPS__/enriched/ferries.geojson` | 85 паромных линий |

Прочее: `sprite: "__MAPS__/vendor/sprite"` (файлы `sprite.json`, `sprite.png`, `sprite@2x.*`),
`glyphs: "__MAPS__/vendor/glyphs-open-sans-omt2/{fontstack}/{range}.pbf"` (шрифт `Open Sans Regular`),
`metadata`: `roaddeck:theme`, `roaddeck:minzoom: 2`, `roaddeck:pmtilesMinzoom: 4`, `roaddeck:notes`.
`metadata.roaddeck:minzoom` уже читается фронтом: `map.minZoom` = 2 (без ключа был бы 4).
`map-ux` также ограничил `maxZoom` карты до 12 (11 в safe-режиме), follow-зум ~11.2 — это правильно, см. §9.

**Новых правок JS для работы стиля не требуется.** Если `fetchStyle` будут менять снова — сохранить:
`source.data` через `fix()`, `sprite` через `fix()`, `pmtiles://__MAPS__/…` (протокол PMTiles сам разбирает
`pmtiles://<archive>/{z}/{x}/{y}`), и не удалять `raw.metadata`.

## 3. Слои стиля (38, снизу вверх)

`background` · `water-fill` · `water-outline` · `map-area` · `prefab` · `lowzoom-ferries` (z<4) ·
`ferry-line` (z≥4) · `country-borders` ·
`pm-road-{freeway,divided,local}-casing` + `pm-road-{freeway,divided,local}` (**maxzoom 8**, только z4–7) ·
`detail-road-casing-{3,2,1}` + `detail-road-{3,2,1}` (**minzoom 8**, z8–13+) ·
`lowzoom-cities` (z1.8–4) · `lowzoom-countries` (z1.5–4) · `city-dot` (z4+) · `country-label-low` (z8–15,
водяной знак) · `exit-label` (z10+) · `city-label` (z4+) · `country-label` (vec, z4–8) ·
`pm-transport-poi`, `pm-transport-poi-label` (паромы/поезда из PMTiles, z9+/z11+) ·
`poi-parking` (z11+) · `poi-weigh` (z11+) · `poi-viewpoint` (z9+) · `poi-bus` (z10+) ·
`poi-service` (СТО/гараж/дилер, z10+) · `poi-fuel` (z9+) · `poi-company` (z9+) ·
`poi-label-viewpoint` (z9.5+) · `poi-label-company` (z11+).

Палитра (кратко):
- light: суша `#edf0f3`, вода `#a6cfee` (берег `#86b9e0`), границы `#b0abcb`, локальные `#fbfcfe`/`#b6c2d1`,
  primary `#ffd257`/`#c7962f` (60 км/ч), trunk `#ffb43a`/`#c08421` (90 км/ч), паром `#3f86c9`,
  города `#1e2733` с белым halo, страны `#6f7685`.
- dark: суша `#1b222b`, вода `#0d3a5c` (берег `#1f5c89`), границы `#4d5874`, локальные `#46515f`/`#0a0e13`,
  primary `#d6b05e`/`#2a2212`, trunk `#e9a83e`/`#35260e`, паром `#4b9be0`, города `#f2f5f9` с тёмным halo,
  страны `#9aa6ba`.

Толщины (px, `interpolate linear zoom`): trunk 1.5@z8 → 2.2@10 → 4.0@12 → 5.8@13 → 10@15; primary
1.45 → 1.75 → 2.6 → 3.65 → 6.2; local 0.8 → 1.1 → 1.65 → 2.34 → 3.9. Обводка добавляет 0.4@8, 0.55@10,
1.05@12, 1.35@13, 1.9@15. Обводка primary/local включается с z8.5/z9.5 (на тонких линиях z8 она давала
«пунктир»). PMTiles-дороги z4–7: freeway 0.52→1.3, divided 0.44→1.08, local 0.34→0.74 + обводка 0.36→0.78.

Порядок символов: в MapLibre приоритет размещения у слоёв, нарисованных **позже**; поэтому
`country-label`/`lowzoom-countries` стоят после городских подписей (иначе города «съедали» все страны),
а `country-label-low` — до них (водяной знак не должен вытеснять города).

## 4. Дорожная сеть из route-graph — `enriched/roads.pmtiles`

Сборка: `node tools/build-roads.mjs` (~35 с). Источник — `local_ets2/route-graph-local_ets2-v3.bin` +
`-times.bin`, проекция `ets2ToLngLat` (Ламберта, как в TruckDash).

- 401 909 рёбер графа; 85 паромов/поездов исключены (рисуются слоем `ferry-line`); **376 279** рёбер
  отобрано: на каждую неупорядоченную пару узлов — одно ребро с более богатой геометрией. 25 521 пара
  встречных односторонних рёбер (две полосы одной дороги) свёрнута в **одну линию** — это убирает
  «две жёлтые параллельные линии». Никакие сегменты не выбрасываются по длине у рисуемых классов
  (раньше фильтр по длине давал разрывы).
- Геометрия: узел A + все промежуточные точки (`midOff`/`midXY`) + узел B; 1 349 267 точек.
- Класс `c` выводится из времени графа: `speed = edgeM / (edgeS + edgeT/10) * 3.6`; `c=3` при ≥80 км/ч,
  `c=2` при ≥55, иначе `c=1`. Итог: c1=179 656, c2=123 862, c3=72 761.
- Шум скорости на коротких рёбрах сглажен: короткие рёбра (<120 world-м) объединяются в цепочки
  (неориентированная связность!); цепочка ≤600 м и ≤16 рёбер получает вторую по старшинству категорию
  среди примыкающих «якорных» рёбер (≥120 м). Обновлено 26 044 ребра; крупные компоненты коротких
  рёбер (городские сети) не трогаются — иначе центр города залился бы оранжевым. Это убрало
  белые/тёмные «вставки» между оранжевыми кусками магистралей (классовые «провалы»).
- Тайлы: MVT 2.1, extent 4096, buffer 96 ед., simplify 0.55 ед. (Дуглас–Пекер), gzip; клиппинг
  Лианга–Барски с буфером; **PMTiles v3** (свой writer, `lib/pmtiles-writer.mjs`; проверен vendored
  `pmtiles-4.5.0.js`: `getZxy` возвращает байт-в-байт исходный MVT — `tools/selftest-libs.mjs`).
  Листовые директории по 3000 записей, clustered.
- Правила зумов: z2–3 только `c=3` (магистрали; PMTiles ниже z4 пуст), z8 — `c≥2`, z9–13 — все.
  z4–7 не строятся: там дороги рисует штатный PMTiles (с его `roadType`).

| z | тайлов | фич | gzip, МБ |
|---|---|---|---|
| 2 | 4 | 53 116 | 0.31 |
| 3 | 9 | 64 834 | 0.42 |
| 8 | 1 235 | 200 430 | 2.67 |
| 9 | 3 644 | 387 393 | 5.28 |
| 10 | 9 461 | 398 506 | 6.47 |
| 11 | 22 884 | 421 974 | 8.31 |
| 12 | 52 015 | 468 406 | 11.21 |
| 13 | 115 429 | 562 467 | 16.36 |

Итого 204 681 тайл, 52.0 МБ. Загрузка — через протокол PMTiles (HTTP Range к `/maps/enriched/roads.pmtiles`);
C#-сервер отдаёт `/maps` с `ServeUnknownFileTypes` и поддержкой Range. В демо карта готова за 1.4–2.2 с
(headless Edge, SwiftShader).

## 5. Низкие зумы (z < 4) и «исчезновение» карты

- `water.geojson`: Natural Earth water (1 MultiPolygon, 31 полигон, 20 760 точек) обрезан по широте
  [−80°, 84°] (`tools/build-water.mjs`). Причина: глобальное кольцо океана доходило до ±90°, и
  geojson-vt давал огромные прямоугольные артефакты в мировом обзоре z2/z2.5. После обрезки — чисто
  (см. `shots/minzoom-z2-*.png`, `extra-minzoom-z25/3-dark.png`).
- `cities.geojson`: все **931** город из `Cities.json` (точные координаты, имя `Native || Name`, `token`),
  `rank`/`capital` взяты из городских фич PMTiles z4 и сопоставлены по имени **931/931**. Города
  рисуются из этого источника на всех зумах (`lowzoom-cities` z1.8–4, `city-dot`/`city-label` z4+);
  штатные city-слои `vec` не используются (в PMTiles города появляются только с «своего» зума, из-за чего
  z8–9 были пустыми). Сортировка подписей по `rank` (столицы — чуть выше).
- `countries-lowzoom.geojson`: 40 стран из PMTiles z4 (подписи z1.5–4); z4–8 — `vec` country-label;
  z8+ — `country-label-low` (полупрозрачный водяной знак). Названия стран — как в данных (встречается
  «Азербайджан» кириллицей рядом с английскими).
- `ferries.geojson`: 85 паромных линий из `pois-local_ets2.json` для z<4 (в PMTiles их нет до z4);
  с z4 — `ferry-line` из PMTiles.
- Дороги: z2–3 — магистрали `c=3` из графа (`detail`), z4–7 — `vec`.
- `metadata["roaddeck:minzoom"] = 2` → фронт ставит `minZoom=2`; на z2 карта — чистый мировой обзор
  (суша/вода/страны/города/паромы/магистрали), а не пустой фон.

## 6. POI, компании, спрайты

`enriched/pois.geojson` (`tools/build-pois.mjs`) — Point-фичи, свойства:
`kind` (`company|facility|viewpoint|busStation`), `icon` (id спрайта), `name` (компании, достопримечательности),
`code` (код компании/удобства), `city`, `token`, `prio` (меньше = важнее).

| kind | кол-во | icon | minzoom слоя |
|---|---|---|---|
| company | 3 370 | `company` | 9 (подпись с 11) |
| facility g (АЗС) | 3 289 | `fuel` | 9 |
| facility p (зона отдыха) | 6 811 | `parking` | 11 |
| facility s (СТО) | 686 | `service` | 10 |
| facility r (гараж) | 411 | `garage` | 10 |
| facility d (дилер) | 246 | `dealer` | 10 |
| facility w (весовой контроль) | 64 | `weigh` | 11 |
| viewpoint | 135 | `viewpoint` | 9 (подпись с 9.5) |
| busStation | 408 | `bus` | 10 |

Иконки: `company`, `fuel`, `parking`, `service`, `garage`, `dealer`, `weigh`, `viewpoint`, `ferry`, `train`,
`bus`, `landmark`, `poi` — цветной круг 40×40 с белым глифом, `sprite.json`/`sprite.png` (+`@2x`).
Слои: `icon-allow-overlap: false`, `icon-padding` 1.5–2, `symbol-sort-key` по `prio`; parking/weigh
рисуются первыми (низший приоритет), АЗС/компании — последними (высший). Подписи компаний и
достопримечательностей — отдельными symbol-слоями с `text-optional: true` (иконка остаётся, если
подпись не влезла). Дополнительно из PMTiles — только паромы/поезда (их нет в pois-json): слои
`pm-transport-poi*`.

«Активные» компании/POI: данные статичны; чтобы показать только активные, фронт может фильтровать слои,
например `map.setFilter('poi-company', ['all', ['==', ['get','kind'],'company'], ['in', ['get','code'], ['literal', activeCodes]]])`
или по `token` (город). Спрайт уже содержит все нужные иконки, `icon-image` = `['get','icon']`.

## 7. Подписи и названия дорог

- **Названий дорог и номеров трасс в данных нет**: `local_ets2/road-names.json` = `[]`; в PMTiles
  у фич `type=road` нет свойства `name` (проверено на z12/z13 Франкфурта — ключа `name` в тайле нет);
  в route-graph названий нет. Поэтому symbol-слоя с названиями/щитками дорог нет — ничего не
  выдумывалось. Если появится источник названий, слой добавляется в `build-styles.mjs` без правок JS.
- Подписаны: города (931, все зумы, halo 1.6, размер 10.5@4 → 18.5@15), страны (z<4 GeoJSON, z4–8
  PMTiles, z8+ водяной знак), компании (z≥11), достопримечательности (z≥9.5), номера съездов
  (`type=exit` из PMTiles, z≥10, там где есть данные), паромы/поезда (PMTiles, z≥11).

## 8. Скриншоты и проверка

Демо-сервер: `node tools/serve.mjs --port 17351` (отдельный порт, установленное приложение на 17321 не
затрагивается), раздаёт `/maps` = реальную `data/maps`, `/libs` = `research/map/vendor`.
Скриншоты: `node tools/shoot.mjs` (headless Edge через CDP, ждёт `map idle`; `shots/report.json`).
Координаты в шотах — **игровые** (в проекции ETS2 Франкфурт `8.40,50.26`, Гданьск `18.369,54.497`,
Берлин `12.717,52.68`, а не реальные координаты).

| файл (в `shots/`) | вид | размер |
|---|---|---|
| `europe-z4-dark.png` / `europe-z4-light.png` | Европа, z4, 1280×720 | 550/536 КБ |
| `germany-z8-dark.png` / `germany-z8-light.png` | Центральная Германия (Эрфурт–Лейпциг), z8 | 124/115 КБ |
| `frankfurt-z13-dark.png` / `frankfurt-z13-light.png` | Франкфурт (игровой), z13 | 27/27 КБ — см. §9 |
| `gdansk-z13-dark.png` / `gdansk-z13-light.png` | Гданьск, z13 | 7/7 КБ — см. §9 |
| `minzoom-z2-dark.png` / `minzoom-z2-light.png` | мир, z2 (minzoom) | 195/191 КБ |
| `extra-frankfurt-z10/z11/z12/z15-dark.png`, `extra-gdansk-z10/z11/z12-dark.png` | рабочие городские зумы и z13+ для сравнения | 12–81 КБ |
| `extra-berlin-z10-light.png`, `extra-boundary-z8-berlin-dark.png`, `extra-minzoom-z25/z3-dark.png` | доп. проверки | 90–282 КБ |
| `mobile-europe-dark-mobile.png`, `mobile-frankfurt-{dark,light}-mobile.png`, `mobile-gdansk-light-mobile.png`, `mobile-ui-dark-mobile.png` | 390×844 | 5–247 КБ |

Проверка (итоговый прогон, 26/26): все `ready`, `mapErrors = 0`, `consoleProblems = 0` (включая
favicon/HTTP-ошибки), слой-стиль загружается (38 слоёв), все источники резолвятся в `origin/maps/...`
(`shots/report.json`). `tools/selftest-libs.mjs` — round-trip MVT/PMTiles и Hilbert-id против vendored
pmtiles — проходит. map-ux независимо проверил стиль в приложении: все источники `loaded`, ошибок сети нет.

## 9. Известные ограничения (важно)

1. **z13+ почти пуст — это свойство данных, а не рендера.** Мир ETS2 сжат (~×19 по сравнению с
   реальными метрами), поэтому вьюпорт z13 покрывает ≈0.4 world-км. Замеры по графу: у токена Гданьска
   в окне ±200×115 world-м **0 рёбер** (ближайшая середина ребра в 245 world-м ≈ 4.7 км реальных), в
   ±400×230 — 12, в ±800×450 — 34, в ±1600×900 — 165. Штатный PMTiles z13 в Гданьске содержит 3 фичи
   (prefab, ferry), во Франкфурте — 5 line-фич; z12 — 2–36 фич. Наш граф рисует всё, что в нём есть,
   без разрывов, но в центре города на z13 это 0–4 линии. Рабочие «городские» зумы — **z9.5–11.5**
   (`extra-gdansk-z10`, `extra-frankfurt-z10/z11`). map-ux уже ограничил `maxZoom` до 12 (safe 11) и
   follow-зум ~11.2 — это правильное решение; `maxZoom=15` включать не нужно, пока данные не станут
   плотнее. Стиль корректен и на z13–15 (просто мало фич).
2. Класс дороги в графе отсутствует: `c` — эвристика по скорости (80/55 км/ч) + сглаживание коротких
   цепочек; возможны отличия от `roadType` в PMTiles (на z4–7 используется именно он). На светлой теме
   короткие участки класса `c=1` между оранжевыми выглядят как белые вставки-«перемычки» — это дороги
   класса local, а не дыры (после сглаживания большинство таких вставок устранено; остались реальные
   короткие съезды/тупики).
3. z8: локальные дороги (c=1) намеренно скрыты (иначе мелкий шум); показываются с z9.
4. Вода — Natural Earth 10m: на высоких зумах береговая линия грубая, рек нет. `mapArea`/`prefab`/
   `exit`-подписи берутся из PMTiles и на z12–13 разрежены (в Гданьске z13 их нет).
5. Названий дорог/номеров нет (см. §7); подписи стран — в разнобое языков из исходных данных.
6. Шрифт только `Open Sans Regular` (диапазоны Latin + Cyrillic); жирного начертания нет.
7. Размер: `roads.pmtiles` 52 МБ (итого `data/maps` ≈ 165 МБ). Архив — один файл, но при упаковке
   установленного приложения новые файлы `data/maps/enriched/*` и `data/maps/vendor/sprite*`,
   `vendor/poi-icons/` должны попасть в `MapsDir` (иначе `detail`/POI/спрайт дадут 404).
8. Лицензии: иконки — собственные (SVG/PNG в репозитории); дороги — производная от route-graph
   TruckDash/TruckSim Maps (GPL-3.0-or-later), атрибуция в source `detail`; вода/границы — Natural Earth
   (public domain); шрифты — Open Sans (OFL-1.1, см. `research/map/vendor-report.md`).

## 10. Что нужно от лида / фронта

- **Обязательное:** ничего сверх уже влитой правки `fetchStyle` (см. §2). Проверить, что в
  установленное приложение/пакет попадают новые файлы из `data/maps` (список в §1/§9.7).
- **Рекомендации:** оставить `maxZoom` карты ≤12 (уже сделано map-ux), не возвращать 15; при желании
  убрать из сборки старые `research/map/style-*.json` или перегенерировать их новым генератором —
  актуальные стили лежат в `data/maps/`.
- Если понадобится фильтр «только активные компании» — API свойств описан в §6, JS-правок не нужно.

## 11. Команды (Node из `%LOCALAPPDATA%\TruckDash\map-builder\1.5.53\node.exe`)

```powershell
cd roaddeck\research\map-render
node tools/selftest-libs.mjs                    # round-trip MVT/PMTiles + Hilbert ids
node tools/build-roads.mjs                      # -> data/maps/enriched/roads.pmtiles (+ meta)
node tools/build-pois.mjs                       # -> pois.geojson, ferries.geojson
node tools/build-lowzoom.mjs                    # -> cities.geojson, countries-lowzoom.geojson
node tools/build-water.mjs                      # -> water.geojson (lat -80..84)
node tools/build-sprites.mjs                    # -> data/maps/vendor/sprite* (нужен Edge)
node tools/build-styles.mjs                     # -> data/maps/style-dark.json, style-light.json
node tools/serve.mjs --port 17351               # демо-сервер: /demo.html?theme=dark|light&center=lng,lat&zoom=z
node tools/shoot.mjs                            # 26 скриншотов -> shots/, отчёт shots/report.json
node tools/inspect-archive.mjs data-maps\enriched\roads.pmtiles 13/4287/2768   # отладка тайлов
```

Демо: `http://127.0.0.1:17351/demo.html?theme=dark&center=8.40,50.26&zoom=10&ui=1` (HUD внизу слева;
`ui=0` — чистый холст).
