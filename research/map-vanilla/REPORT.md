# Ванильная карта ETS 2 и стиль v2 — итог

## Что сделано

Ванильная карта собрана заново из установленной ETS 2 1.62.4.2 **без модов** (пустой `mods.txt` в рабочей папке парсера). Старый модовый набор сохранён отдельно как необязательный пакет `rune1-mods`; по умолчанию приложение теперь использует ванильные данные.

## Конвейер

1. Парсер TruckDash map-builder: `research\map-vanilla\work\parser` (27 файлов, ~510 МБ; `logs\parser-vanilla-stdout.log`).
2. Генератор: `node <map-builder>\bin\generator.mjs map -m europe -i work\parser -o work\vec -t geojson` → `work\vec\ets2.geojson` (~111 МБ, 40 с).
3. PMTiles: `node <map-builder>\bin\tiles.mjs work\vec\ets2.geojson ets2 work\vector\local_ets2.pmtiles` → 50 923 690 байт, 156 012 тайлов, z4–13.
4. `build_meta.py` (Python 3.12): граф, города, дорожные названия, POI, манифест.
5. `research\map-render\tools-vanilla`: `build-water.mjs`, `build-pois.mjs`, `build-lowzoom.mjs`, `build-roads.mjs`.
6. Стиль v2: `research\map-style2\tools\build-styles.mjs`; водные/исландские/паромные файлы — `build-water-fixed.mjs`, `build-iceland-land.mjs`, `build-ferries-sea.mjs`.

Ванильные данные лежат в `data\maps-vanilla`; затем они скопированы в `data\maps` как основные.

## Проверенные цифры

- Города: **388**; граф: **206 744 узла / 260 873 ребра** (`route-graph-local_ets2-v3.bin`, 12 061 988 байт).
- `enriched\roads.pmtiles`: 35 668 407 байт; 244 095 выбранных рёбер, 914 582 точки; тайлы z2–3 и z8–13.
- POI: **9 003** — 1 899 компаний, 1 893 АЗС, 4 090 парковок/отдыха, 332 сервиса, 238 гаражей, 145 дилеров, 46 весовых, 137 достопримечательностей, 223 автовокзала.
- Стиль: **42 слоя**, **10 источников** (`vec`, `detail`, `detailLow`, `water`, `icelandLand`, `borders`, `pois`, `cities`, `countries`, `ferries`); `metadata["roaddeck:maxzoom"] = 11`, `enrichedDetail = true`.
- Маршруты: Берлин → Париж **1174,6 км**; Гданьск → Берлин **523,3 км**. Поиск «Омск» в ванильной карте возвращает 0 результатов.
- UI, демо-режим: поиск «Paris» → выбор → маршрут Гданьск → Париж **1596 км**, 22 ч 48 мин (оценка RouteDeck).

## Проверка в приложении

- Опубликованная сборка `dist\app` (397,3 МБ) запущена как `--server-only`; headless Edge: карта загрузилась, 11 источников, зум от 2 до 11, ошибок консоли/карты нет.
- Скриншоты: `research\map-vanilla\shots\` — Европа z4, Бельгия z8/z10, Дижон, Исландия z7/z8, Франкфурт z11, Амстердам z11 (POI), маршрут до Парижа. Копии для README — в `docs\`.
- POI на z11 после правки минзумов: Амстердам — 4 parking, 1 fuel, 4 company, 4 company-label, 2 service; автобус и подписи компаний видны.
- **Переключение карты проверено в установленном приложении** (настоящее окно WebView2): клик «Карта профиля с модами» → сохранение `MapPack=rune1-mods` → `Application.Restart()` → новый процесс загрузил модовый граф (321 504 узла, 401 909 рёбер) и показал «RUNE1 · с модами». Обратный клик «Ванильная карта» вернул ванильную карту. Установленная копия после проверки оставлена на ванильной карте.

## Важные поправки после отчёта стиля

Стиль v2 рекомендует `maxZoom = 11`, но в исходных слоях `poi-parking`/`poi-weigh` имели minzoom 12, а `poi-bus`, `pm-transport-poi-label`, `poi-label-company` — 11.5. При максимальном зуме 11 они были бы недоступны. В `research\map-style2\tools\build-styles.mjs` и в обоих итоговых `style-*.json` эти минзумы снижены до **11**. После перегенерации и публикации проверено, что слои реально отрисовываются на z11.

## Обязательные файлы в `data\maps`

- `style-dark.json`, `style-light.json`
- `vector\local_ets2.pmtiles` (слой `ets2`)
- `local_ets2\*` (граф v3 и вспомогательные `-lanes.bin`, `-prefabs.bin`, `-times.bin`, `Cities.json`, `road-names.json`)
- `enriched\roads.pmtiles`, `enriched\roads.meta.json`, `enriched\pois.geojson`, `enriched\cities.geojson`, `enriched\countries-lowzoom.geojson`, `enriched\water.geojson`, `enriched\ferries.geojson`
- `vendor\basemap\water-fixed.geojson`, `iceland-land.geojson`, `ferries-sea.geojson`, `countries.geojson` (без первых трёх стиль даст 404)
- `vendor\glyphs-open-sans-omt2\**`, `vendor\sprite*`, `vendor\poi-icons\**`
- `pois-local_ets2.json`, `manifest.json`

## Ограничения

- Вода/берег — Natural Earth 10m с патчем Исландии; у части портовых городов вне Исландии крупная линия берега может не совпадать с игровой (наследие исходных данных).
- В части районов на z10–11 геометрия беднее, чем ожидается; это свойство игры, а не рендера. z12+ отключён.
- Файлы `vendor\basemap\water-fixed.geojson`, `iceland-land.geojson`, `ferries-sea.geojson` пересобирать при изменении соответствующих данных игры; `iceland-land.geojson` зависит от ванильных дорог/городов Исландии.
