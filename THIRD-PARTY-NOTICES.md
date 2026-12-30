# RouteDeck — сторонние компоненты и лицензии

RouteDeck не является продуктом SCS Software, Яндекс, RoadBoard, TruckDash, TruckSim Maps, MapLibre или авторов PrismTextureStreamer. Названия и товарные знаки принадлежат их владельцам и используются только для обозначения совместимости.

## Нативный мост (`native\RouteDeckBridge.dll`)

- Основан на **PrismTextureStreamerFB** / **PrismTextureStreamer**, автор Baldywaldy09: https://github.com/Baldywaldy09/PrismTextureStreamer
- В upstream-репозитории на момент сборки нет файла лицензии. Изменённая версия подготовлена для личного использования на машине владельца. Перед публичной раздачей бинарника или исходников получите явное разрешение автора upstream либо замените заимствованные части.
- **MinHook** — Tsuda Kageyu, BSD 2-Clause: https://github.com/TsudaKageyu/minhook
- **Dear ImGui** — Omar Cornut, MIT: https://github.com/ocornut/imgui
- **SCS Telemetry SDK** — заголовки и документация SCS Software; использование регулируется лицензией SCS Software на моддинг/Telemetry SDK.
- Изменения RouteDeck: авто-регистрация экранов, WGC-захват, телеметрия, защитные проверки патчей. Список — `native\REPORT.md`.

## Карта, поиск и маршрутизация (`runtime\map-service`, `data\maps`)

- Модули `roaddeck-map-service.mjs`, `roaddeck-map.mjs`, `route-graph.mjs`, `ets2-projection.mjs`, `city-scale.mjs` — производная работа от **TruckDash / TruckSim Maps**:
  - https://github.com/Nethercap/truck-companion (AGPL-3.0, map-builder)
  - https://github.com/truckermudgeon/maps (GPL-3.0-or-later)
  - Код сайдкара распространяется под **GNU GPL v3.0 or later**; полный текст: `runtime\map-service\LICENSE-GPL-3.0-or-later.txt`.
- Проекция ETS 2 (LCC) и формат графа основаны на TruckSim Maps / TruckDash; см. `research\map\REPORT.md`.
- `data\maps\enriched\roads.pmtiles` (слой `roads`, зум 2–3 и 8–13) и `enriched/pois.geojson`, `cities.geojson`, `countries-lowzoom.geojson`, `water.geojson`, `ferries.geojson` — производные данные, сгенерированные скриптами `research\map-render\tools-vanilla\` и `research\map-style2\tools\` из графа/PMTiles TruckDash и Natural Earth. Слой дорог распространяется под GPL-3.0-or-later; иконки POI и спрайты (`data\maps\vendor\sprite*`, `poi-icons\*`) нарисованы для RouteDeck.
- `data\maps\vendor\basemap\water-fixed.geojson` — исправленная (с переносом области Исландии) производная Natural Earth 10m, public domain; `iceland-land.geojson` — патч суши, построенный по игровым дорогам и городам; `ferries-sea.geojson` — водные отрезки паромных линий, построенные по портам игры; `countries.geojson` — Natural Earth. Все файлы включены в поставку и используются стилем `style-dark.json` / `style-light.json`.
- Данные ванильной карты `data\maps\vector\local_ets2.pmtiles`, `data\maps\local_ets2\*`, `data\maps\pois-local_ets2.json` сгенерированы из установленной на машине игры (Euro Truck Simulator 2 © SCS Software, базовая игра и официальные DLC, без модов) инструментом TruckDash map-builder. Данные не предназначены для перераспространения отдельно от игры.
- Необязательный набор с модами (`rune1-mods`) собирается отдельно из установленного профиля игры и в поставку по умолчанию не входит.
- **MapLibre GL JS** 5.x — BSD-3-Clause, Copyright MapLibre contributors: https://github.com/maplibre/maplibre-gl-js
- **PMTiles** 4.x — BSD-3-Clause, Protomaps: https://github.com/protomaps/PMTiles
- **Open Sans** (глифы PBF для MapLibre) — SIL Open Font License 1.1, Copyright Google LLC; https://fonts.google.com/specimen/Open+Sans
- **Natural Earth** — public domain: https://www.naturalearthdata.com/ (в поставке: `vendor\basemap\water-fixed.geojson`, `countries.geojson`; исходный `water.geojson` оставлен для совместимости).
- Генератор стилей v2 и проверочные скрипты — `research\map-style2\tools`, `research\map-vanilla`, `research\map-render\tools-vanilla`.

## Node.js sidecar (`runtime\node\node.exe`)

- **Node.js** 24.x — MIT, Copyright Node.js contributors; текст: `runtime\node\NODE-LICENSE.txt`.
- Сайдкар слушает только `127.0.0.1` и запускается только из RouteDeck.

## Приложение (`RouteDeck.exe`, `web\`)

- **Microsoft .NET 8** — MIT (среда выполнения включена в self-contained публикацию).
- **Microsoft WebView2 SDK** — лицензия Microsoft (распространяемый компонент); WebView2 Runtime используется из системы.
- **Microsoft Windows SDK projections** (WinRT для SMTC) — лицензия Microsoft.
- **Kestrel / ASP.NET Core** — MIT.
- **MapLibre GL JS**, **PMTiles**, **qrcode-generator** (Kazuhiko Arase, MIT) — в `web\vendor`.
- Шрифты интерфейса — системные (Segoe UI и запасные), без загрузки из сети.
- Иконка и логотип RouteDeck — оригинальные, созданы для проекта.

## Яндекс Музыка

- Интеграция использует **Windows System Media Transport Controls (SMTC)** и официальный сайт/клиент Яндекс Музыки. Код и контент Яндекса не копируются, API-токены не используются, аудио не скачивается и не расшифровывается. Для воспроизведения нужен собственный аккаунт/подписка пользователя. Название «Яндекс Музыка» и логотип «Я» — товарные знаки ООО «Яндекс».

## RoadBoard

- Идея, UX-ориентир и описание поведения: https://www.roadboard.eu/en/ . Исходный код и ресурсы RoadBoard в RouteDeck не копировались. Оригинальный PrismTextureStreamerFB.dll, ранее установленный RoadBoard, сохранён как резервная копия перед установкой нашего моста (они конфликтуют и не могут загружаться одновременно).
