# Vendor-report: MapLibre, PMTiles, proj4, глифы, подложка

Дата: 2026-12-30. Скопировано только в `research/map/vendor` (не в финальный app). Оригиналы в
`%LOCALAPPDATA%\TruckDash` не изменялись. Полные тексты лицензий — в `vendor/THIRD-PARTY-NOTICES.md`.

## 1. Что уже есть в TruckDash и что скопировано

Источник 1: `C:\Users\Blufuf\AppData\Local\TruckDash\webcache\app\vendor`
Источник 2: `C:\Users\Blufuf\AppData\Local\TruckDash\map-builder\1.5.53\resources` (только water/countries)

| Файл/каталог в `research/map/vendor` | Источник | Размер | Назначение | Лицензия |
|---|---|---|---|---|
| `maplibre-gl-5.24.0.js` | webcache/vendor | 1 056 837 Б | рендер карты (WebGL2) | BSD-3-Clause (+ mapbox-gl-js 1.13 BSD-3, glfx MIT, d3-color BSD-3) |
| `maplibre-gl-5.24.0.css` | webcache/vendor | 70 024 Б | стили контролов/попапов | BSD-3-Clause |
| `pmtiles-4.5.0.js` | webcache/vendor | 20 229 Б | чтение PMTiles v3 (UMD, глобал `pmtiles`), протокол для MapLibre | BSD-3-Clause (реализации; спецификация PMTiles — public domain/CC0) |
| `proj4-2.15.0.js` | webcache/vendor | 93 527 Б | проекции (TruckDash использует для x,z↔lng,lat); наш `ets2-projection.mjs` в нём не нуждается | MIT |
| `glyphs-open-sans-omt2/*.pbf` (7 файлов) | webcache/vendor/glyphs-open-sans-omt2 | 360–123 КБ каждый | SDF-глифы Open Sans Regular для подписей; плоская копия как у TruckDash | Open Sans — SIL OFL 1.1; openmaptiles/fonts: «OFL or Apache», проверьте перед распространением |
| `glyphs-open-sans-omt2/Open Sans Regular/*.pbf` | те же файлы, вложенная копия | — | нужна для стандартного `glyphs: "…/{fontstack}/{range}.pbf"` без `transformRequest` | то же |
| `basemap/water.geojson` | map-builder/resources | 794 982 Б | полигоны воды (31 полигон, 20 760 точек, bbox −180…180 / −85.6…90) для `fill` | Natural Earth — public domain |
| `basemap/countries.geojson` | map-builder/resources | 187 739 Б | 88 линий границ (`MultiLineString`) | Natural Earth — public domain |
| `THIRD-PARTY-NOTICES.md` | создан нами | — | лицензии/атрибуция | — |

Итого ~2.9 МБ. Полный `local_ets2.pmtiles` (91 МБ) НЕ копировался (слишком тяжёлый для research); при необходимости копируется
в `data/maps` или отдаётся из исходного каталога (демо-сервер маппит `/local_ets2.pmtiles` на оригинал).

## 2. Как разложить для офлайн-раздачи

```
<web-root>/
  index.html (ваш фронтенд)
  vendor/
    maplibre-gl-5.24.0.js, maplibre-gl-5.24.0.css, pmtiles-4.5.0.js
    glyphs-open-sans-omt2/Open Sans Regular/0-255.pbf ... (7 диапазонов)
    basemap/water.geojson, basemap/countries.geojson   (опционально; относительные пути в стилях)
  map/vector/local_ets2.pmtiles      (или любой URL; подставьте в sources.vec.url)
  style-light.json, style-dark.json  (или встройте в бандл)
```

В стилях `sources.vec.url` = `"pmtiles://__PMTILES_URL__"` — замените на реальный http(s)-URL до `pmtiles.pmtiles`.

Если водная подложка не нужна/недоступна: удалите из стиля источники `water`, `borders` и слои `water-fill`, `country-borders`
(фон зальётся цветом суши). Если глифов нет — удалите `text-field`/symbol-слои или поднимите свои PBF.

## 3. Глифы

- Диапазоны TruckDash: `0-255`, `256-511`, `512-767`, `768-1023`, `1024-1279`, `7680-7935`, `8192-8447`.
  Этого хватает для латиницы, кириллицы, греческого и основной пунктуации. Грузинского, CJK, арабского и т.п. нет.
- TruckDash обходится без вложенных папок через `transformRequest` (`localGlyphs` в `app.js`): перенаправляет запросы
  `https://demotiles.maplibre.org/font/Open Sans Regular/<range>.pbf` на локальные файлы. Мы сделали проще: положили PBF
  в `Open Sans Regular/` и указали в стиле относительный `glyphs: "vendor/glyphs-open-sans-omt2/{fontstack}/{range}.pbf"`.
  Файлы с пробелом в имени запрашиваются как `Open%20Sans%20Regular/…` — статический сервер должен декодировать URL
  (наш `tools/serve-demo.mjs` это делает).
- В финальном приложении шрифт должен быть доступен по пути, который вы укажете в `style.glyphs`; если приложение
  раздаёт статику из другого корня — поправьте путь или используйте `transformRequest`.

## 4. Подложка water/countries (почему отдельно)

В `local_ets2.pmtiles` один слой `ets2` и в нём НЕТ воды/суши/государственных границ — только `mapArea`, `prefab`, дороги,
POI и подписи. TruckDash для «настоящей» подложки тянет `basemap/<variant>.geojson` с R2 (в локальной папке карты его нет).
Мы взяли Natural Earth файлы из ресурсов map-builder:
- `water.geojson` — один `MultiPolygon` (моря + крупные озёра) с координатами WGS84; проверено: точка в Северном море/Атлантике/
  Балтике/Средиземном море внутри, Берлин/Париж/Москва/Лондон снаружи; рисуется `fill` цветом воды под игровыми слоями.
- `countries.geojson` — 88 линий границ; рисуются тонким `line` с прозрачностью, чтобы не спорить с дорогами.

Это данные Natural Earth (public domain), но конкретные файлы взяты из ресурсов TruckDash map-builder (GPL-3.0-or-later);
для финального продукта можно скачать актуальные Natural Earth с naturalearthdata.com (public domain) и приложить свою атрибуцию.

## 5. Лицензионные выводы

- **MapLibre GL JS 5.24.0** — BSD-3-Clause; в шапке JS уже есть `@license 3-Clause BSD`, полный текст — в
  `vendor/THIRD-PARTY-NOTICES.md` и в upstream `LICENSE.txt`. При распространении в бинарной форме нужно воспроизвести
  copyright notice + условия + disclaimer (файл THIRD-PARTY-NOTICES достаточно положить рядом).
- **PMTiles JS 4.5.0** — BSD-3-Clause (реализации; спецификация PMTiles — public domain/CC0). Текст приложен.
- **proj4 2.15.0** — MIT; текст приложен. В нашем рантайме не используется, но полезен фронтенду для обратных преобразований.
- **Open Sans PBF** — сам шрифт Open Sans под OFL-1.1; openmaptiles/fonts указывает «OFL or Apache». PBF-глифы — производная
  шрифта; для публичной раздачи безопаснее скачать шрифт/глифы из официального источника и приложить OFL, либо не использовать
  встроенные глифы и положить свои. В research-демо копии из TruckDash допустимы как минимум для внутренней проверки.
- **Natural Earth** — public domain; атрибуция «Natural Earth» приветствуется, не обязательна.
- **TruckDash / TruckSim Maps** — map-builder 1.5.53: GPL-3.0-or-later (SOURCE.txt, LICENSE); TruckSim Maps navigation: GPL-3.0.
  Данные карты (bins, Cities.json, POIs, PMTiles) — вывод GPL-программы; наш код в `research/map/src` написан после чтения
  GPL-3.0-or-later `webcache/app/app.js`/`pure.js` (форматы, формулы, названия функций) → помечаем как GPL-3.0-or-later-совместимый,
  текст `LICENSE-GPL-3.0-or-later.txt` приложен. Если финальное приложение будет распространяться под другой лицензией,
  юридически безопаснее переписать модуль по этому отчёту (спецификация формата и формул описана в REPORT.md) или включить GPL-совместимую лицензию.
- **Стили и demo.html** — оригинальная работа (палитра вдохновлена общим видом Яндекс Карт, не копия их стиля). Схема слоёв —
  по фактическим атрибутам PMTiles. Можно лицензировать как угодно проекту.

## 6. Рекомендация для финального приложения

1. Установить из npm: `maplibre-gl@5.24.0`, `pmtiles@4.5.0` (и, при желании, `proj4`), а не тащить минифицированные копии из TruckDash:
   так проще обновлять и приложить лицензии.
2. Если нужен офлайн-минимум без npm — скопировать файлы из `research/map/vendor` в статику приложения (уже проверены в demo).
3. Для подписей — `Open Sans Regular` PBF из `vendor/glyphs-open-sans-omt2` или собственный шрифт; не забыть `glyphs` в стиле.
4. Для подложки — `water.geojson`/`countries.geojson` из `vendor/basemap` (или Natural Earth напрямую).
5. Атрибуция на карте (уже прописана в `sources.vec.attribution`): `TruckDash / TruckSim Maps (GPL-3.0-or-later), MapLibre GL JS, PMTiles`.
