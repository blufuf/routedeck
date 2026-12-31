# display-roads — отчёт (эксперимент roads-display и итоговый стиль)

Дата: 2026-12-30. Автор: subagent `display-roads`. Зона: `research/display-roads/**`,
`research/map-style2/tools/build-styles.mjs`, `data/maps/style-{dark,light}.json`,
новые экспериментальные файлы `data/maps[-vanilla]/enriched/roads-display.*`.
`web/app.js`, C#, `dist`, установленное приложение и игра не изменялись; publish/install не запускались.

## 1. Итог (TL;DR)

- **Вариант A (prefab-дороги из `prefabDescriptions.mapPoints` без parallelification) реализован, собран и проверен на скриншотах — и ОТКЛОНЁН.**
  Он убирает «звезду» из lane-строк, но на её месте появляются Y-развилки/«стрелки», обрубки и внутренние
  хорды кольца; на Флоренции (IKEA z12, Costruzione) выглядит хуже, чем `vec`. В стиль не интегрирован.
- **Принято решение лида: стиль остаётся на `vec`** (`pm-road-casing`/`pm-road`, слой `ets2`, filter `type=road`),
  но источник `vec` ограничен **`maxzoom: 11`**. Аудит map-audit показал, что app z11 ≡ игровой z12 и геометрия
  `vec` там совпадает с игрой 1:1; z12-тайлы `vec` разреженные/грубые, поэтому z12/z13 теперь **overzoom'ят z11**.
- Толщина увеличена по цифрам лида: `ROAD_W`: z8 5.0, z9 5.8, z10 6.6, z11 7.6, z12 8.6, z13 9.6;
  casing extra: z8 1.2, z10 1.5, z11 1.65, z12 1.8, z13 2.0 (вместо прежних 2.55/2.9/3.25/3.6/4.0/4.4 и 1.0/1.12/1.22/1.32/1.42).
  На финальном стиле круговые на app z11 выглядят чистыми толстыми «бубликами»; на z12 (overzoom) IKEA-кольцо чистое,
  у Costruzione остаётся лёгкая решётка из lane-строк `vec` (см. §5).
- Экспериментальный `roads-display.pmtiles` (28.52 МБ, 59 415 тайлов, z4–12, слой `roads`) оставлен только как
  исследовательский артефакт; **стиль на него не ссылается**, его можно удалить без влияния на приложение.
- Новые созданные/изменённые файлы и размеры — в §4, скриншоты — в §6.

## 2. Что выяснено про данные (важное для будущих попыток)

1. **GeoJSON prefab-строки = ровно рёбра `mapPoints` (без искажения масштаба).** Проверено поштучно на
   круговом `dlc_it_136` (инстанс `77a6ed9b1e60006`, IKEA Firenze): все 19 строк `…road0…road18` совпали
   с рёбрами mapPoints (0→22, 0→21, 2→15, 2→16, 1→19, 1→20, 25→27, 25→26, 16→6, 6→3→12→7, 6→24→21, 6→11→5→10→14→4,
   7→8→13→9→18, 26→7, 7→23→22, 27→9, 9→4→14→10, 15→10, 20→18). Трансформ `toMapPosition`
   (anchor = `prefab.nodeUids[0]`, угол = `node.rotation − desc.nodes[originNodeIndex].rotation`) даёт эти же координаты.
   «Звезда» — не ошибка координат/масштаба, а следствие отрисовки **всех** mapPoint-рёбер одинаковой толщиной 4 px:
   внешнее кольцо (offset=1, r≈20.5 игр. ед.) + дуги offset=0 (r≈27–33) + Y-развилки подъездов читаются как лепестки.
2. Игровая карта, по-видимому, рисует те же mapPoints, но с широкими штрихами (в эталоне 1920×1080 локальные
   дороги ~10–14 px, круговое — толстый «бублик» ~15 px), поэтому у неё кольцо и Y-дуги сливаются, а тёмный
   «треугольник» между полосами остаётся только на съездах. Тонкие 4-px штрихи этого слияния не дают.
3. Внешний генератор (default `ets2.geojson`): 65 340 обычных дорог + 81 915 prefab-строк + 38 558 prefab-полигонов.
   Полный `vec-skip` (`research/map-audit/tmp/vec-skip/ets2.geojson`, `--skipCoalescing`): 134 794 обычных (много
   дублей/плеч) + 129 642 prefab-строки, т.е. + V-junction префабы и полные концы строк (по аудиту: 2 059 V-префабов /
   3 826 строк и 2 041 обрезанный конец).
4. Все prefab-описания (3 173) имеют road-mapPoints; 324 описания (3 420 инстансов) имеют только изолированные
   road-точки без road-рёбер (депо/мосты/парковки — генератор тоже не даёт для них строк, геометрии дорог нет).
   71 160 инстансов дают 241 413 рёбер → 5 088 локальных цепочек → 120 092 цепочки в мире.

## 3. Эксперимент «variant A»: что собрано и что показали сравнения

Сборщик: `research/display-roads/tools/build-roads-display.mjs`
(обычные дороги из `work/vec/ets2.geojson` без `prefab` + prefab-дороги из `prefabDescriptions.mapPoints`
всех инстансов `europe-prefabs.json` с трансформом выше; цепочки по рёбрам, один MultiLineString-фичер на инстанс;
слой MVT `roads`, extent 4096, gzip; свойства `k` 0 обычная / 1 prefab, `rt` код roadType; z4–12, z13 overzoom).

Сборка (`research/display-roads/build.log`):
- 65 339 обычных фич + 71 160 prefab-фич (120 092 цепочки) = **136 499 фич**, z4–12, 59 415 тайлов.
- **28.52 МБ**, SHA-256 `2D8787164AE4C4C63543F19F281E8CF4F481DE4C9C87B2EFAF7FFD74B7711A31`.
- Файлы: `data/maps-vanilla/enriched/roads-display.pmtiles` (+ `.meta.json`), копии в `data/maps/enriched/`.
- V-junction и обрезанные концы покрываются автоматически: слой строится из описаний префабов, а не из GeoJSON
  prefab-строк. 3 420 инстансов с «депо»-описаниями без road-рёбер дорог не имеют вовсе.

Сравнение на Флоренции (скриншоты 1280×720, MapLibre z12, центр [11.240373, 43.809204]; эталон — `research/reference/game-firenze.png`):
- `shots/firenze-z12-dark.png` и `shots/firenze-ikea-rb-z12-dark.png` — вариант A: у IKEA-кольца видны
  «стрелка»/треугольные лепестки Y-развилок и хорда внутри кольца; у Costruzione — крест/решётка;
  `shots/cmp-new-top.png` vs `shots/cmp-old-top.png` — на северном съезде A даёт большой «наконечник стрелы»
  из Y-ветвей вместо слитого широкого съезда.
- Для сравнения рядом снят старый `vec` в тех же условиях: `shots/firenze-z12-vec-old-dark-veccompare-dark.png`.
  `vec` при той же ширине визуально ближе к игре (лепестки кольца сливаются лучше).
- Пробовалась и доработка «для roundabout-префабов оставлять только кольцо + кратчайшие подъезды к нему» (BFS) —
  не успела/не пошла в сборку: лид остановил работу после просмотра A-скриншотов (**вариант отклонён**).
- Также подтверждено: в A-слое дороги не пропадали — визуальные «обрубки/кресты» это те же mapPoint-рёбра
  (Y-развилки префабов), но без сливающей ширины; для стиля это неприемлемо.

## 4. Принятое решение и изменения файлов

Итоговый стиль (сгенерирован `research/map-style2/tools/build-styles.mjs` → `data/maps/style-{dark,light}.json`):
- 30 слоёв, 10 источников: `vec, detail, detailLow, water, icelandLand, borders, pois, cities, countries, ferries`.
- `sources.vec.maxzoom = 11` (было 12). `pm-road-casing` / `pm-road` — снова `source: vec`, `source-layer: ets2`,
  `filter: ['==', ['get', 'type'], 'road']`, minzoom 4, maxzoom 15; при zoom ≥ 12 MapLibre overzoom'ит z11-тайлы.
  `displayRoads`/`roads-display` в стиле **не упоминаются**.
- `ROAD_W` = `[2,1.1, 3,1.25, 4,1.9, 5,2.6, 6,3.3, 7,4.1, 8,5.0, 9,5.8, 10,6.6, 11,7.6, 12,8.6, 13,9.6]`.
- `ROAD_CASING_EXTRA` = `[2,0.58, 4,0.8, 6,1.0, 8,1.2, 10,1.5, 11,1.65, 12,1.8, 13,2.0]`.
- z2–3 detail-слои не тронуты; прочие источники/слои стиля не тронуты.
- Метаданные: `roaddeck:roadSource = vec`, `roaddeck:roadSourceMaxzoom = 11`, `roaddeck:roadBaseZoom` описывает
  native z4–11 + overzoom z12/z13, notes фиксируют причину (аудит: app z11 ≡ игровой z12; z12-тайлы vec грубые)
  и факт отклонения roads-display.

Файлы:
| Файл | Статус | Размер / SHA-256 |
|---|---|---|
| `research/map-style2/tools/build-styles.mjs` | изменён (vec maxzoom 11, ширины, комментарии/метаданные, displayRoads удалён из стиля) | — |
| `data/maps/style-dark.json` | перегенерирован | SHA-256 `895533861CB3955362FCE46039971115F6A326CEED779C9A9F0A7676B25F0DC8` |
| `data/maps/style-light.json` | перегенерирован | SHA-256 `837C4D70989B10D000E8D5A425ACE69E7FF5867CC4C168DF54A3706CB550E155` |
| `research/display-roads/tools/build-roads-display.mjs` | создан (эксперимент A) | — |
| `data/maps-vanilla/enriched/roads-display.pmtiles` (+ `.meta.json`) | создан (эксперимент, в стиле НЕ используется) | 28.52 МБ, SHA-256 `2D8787…1A31` |
| `data/maps/enriched/roads-display.pmtiles` (+ `.meta.json`) | копия эксперимента | 28.52 МБ |
| `research/display-roads/tools/*.mjs`, `crop.py`, `measure.py` | вспомогательные скрипты разведки/проверки | — |
| `research/display-roads/specs/*.json`, `shots/**`, `*.log` | спеки съёмки и скриншоты | — |
| `research/map-style2/styles/veccompare-dark.json` | создан для сравнения vec-vs-A (только research) | — |
| `research/map-audit/tmp/vec-skip/ets2.geojson` | не изменялся, только читался (аудит) | — |

## 5. Что осталось несовпадающим / ограничения

- **V-junction префабы (2 059 префабов / 3 826 строк) и 2 041 обрезанный конец prefab-строк** по-прежнему отсутствуют
  в `vec` (собран из default `ets2.geojson`). В roads-display они покрыты, но слой отклонён; чтобы вернуть их в
  итоговую карту, нужно пересобрать `vec` PMTiles из `research/map-audit/tmp/vec-skip/ets2.geojson` (или отдельный
  слой V-дорог) — вне зоны этого субагента, делает лид/сборщик архива.
- На app **z12/z13** (overzoom z11) у Costruzione остаётся лёгкая «решётка» из lane-строк `vec`; на app **z11**
  (≡ игровой z12) круговые — чистые толстые кольца. Это компромисс принятого решения `vec z11-overzoom`.
- Толщина маршрутной линии (~6 px на z11) — зона `web/app.js` (агент nav-fix); здесь не менялась.
- Скриншоты Роттердама/Берлина/Мюнхена в `shots/` снимались для экспериментального слоя A; после отката стиля
  они не являются эталоном финального вида (финальные проверки — Флоренция в `shots/final/`).
- Экспериментальные `roads-display.*` можно удалить (`data/maps/enriched/`, `data/maps-vanilla/enriched/`) —
  стиль от них не зависит.

## 6. Скриншоты и проверка

Финальный стиль (vec, source maxzoom 11, увеличенная толщина), `shots/final/`:
- `final-firenze-z12-dark.png` — mapErrors 0, console 0, layers 30, probe pm-road 62 / pm-road-casing 62.
- `final-firenze-z11-dark.png` — круговые без лепестков (app z11 ≡ игровой z12).
- `final-firenze-ikea-rb-z12-dark.png` — IKEA-кольцо чистое (толстый «бублик»).
- `final-firenze-z12-light.png` — light-тема.
- `shots/final/report.json`, `shoot-final.log` — ready/error-статусы.

Эксперимент A (отклонён), для истории, `shots/`:
- `firenze-z12-dark.png`, `firenze-ikea-rb-z12-dark.png`, `firenze-z11-dark.png`, `firenze-z13-dark.png`, `firenze-z12-light.png`
- `rotterdam-z12-dark.png`, `berlin-z12-dark.png`, `munich-z12-dark.png`
- `firenze-z12-vec-old-dark-veccompare-dark.png`, `cmp-new-top.png`, `cmp-old-top.png`
- `ref-game-*.png`, `ref-app-*.png`, `ref-audit-*.png` — вырезки эталонов/аудита для разбора.

Воспроизведение сборки эксперимента: `node research/display-roads/tools/build-roads-display.mjs`
(нужен Node 24, запуск с `--max-old-space-size=8192`). Стиль: `node research/map-style2/tools/build-styles.mjs`.
Сервер/скриншоты (для проверки, уникальные порты): `node research/map-style2/tools/serve.mjs --port 17480`,
`node research/map-style2/tools/shoot.mjs --spec <spec.json> --out <dir> --base http://127.0.0.1:17480`.
Тестовый сервер и headless-Edge после проверки остановлены; фоновых задач не осталось.
