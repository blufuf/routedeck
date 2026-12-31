# RouteDeckBridge — нативный мост для ETS2 (x64)

Плагин для Euro Truck Simulator 2 / American Truck Simulator, который

1. **показывает окно приложения RouteDeck на штатном экране грузовика (GPS)** — плагин сам регистрирует
   GPS-экран, находит окно `RouteDeck.exe`, захватывает его через Windows Graphics Capture (WGC) и
   подменяет текстуру экрана (1280×720, 15 FPS по умолчанию);
2. **отдаёт телеметрию игры по localhost UDP** — `127.0.0.1:48156`, 10 Гц, строка
   `ROUTEDECK_TELEMETRY {json}\n`.

Основано на [PrismTextureStreamer](https://github.com/Baldywaldy09/PrismTextureStreamer) (Baldywaldy09,
папка `vendor\prism\PrismTextureStreamer-main`). Оригинальный README сохранён в
[`src/UPSTREAM_README.md`](src/UPSTREAM_README.md). Проприетарные сторонние форки не копировались: из
установленной `PrismTextureStreamerFB.dll` были изучены только строки (формат пакета, имена каналов,
поведение логов), сам код моста написан заново.

## Состав

| Путь | Что это |
|---|---|
| `bin\RouteDeckBridge.dll` | готовый плагин (x64, Release, статический CRT) |
| `src\` | исходники: upstream Prism + новые `autoconfig.*`, `telemetry\*`, правки в `dllmain.cpp` и др. |
| `build.ps1` | сборка и прогон тестов переносимым MSVC |
| `RouteDeckBridge.ini.example` | необязательный конфиг (копируется рядом с DLL как `RouteDeckBridge.ini`) |
| `tools\` | тесты: `telemetry_selftest.cpp`, `telemetry_udp_test.cpp`, `loadtest.cpp`, Python-валидаторы, скан паттернов игры |
| `REPORT.md` | журнал: как ставился тулчейн, что проверено, риски, установка/откат |

## Установка

1. Закрыть игру.
2. **Убрать существующий `PrismTextureStreamerFB.dll`** из `C:\Games\Euro Truck Simulator 2\bin\win_x64\plugins\`
   (переименовать в `PrismTextureStreamerFB.dll.off` или перенести в другую папку). Оба плагина патчат одни
   и те же функции — одновременно их грузить нельзя.
3. Скопировать `bin\RouteDeckBridge.dll` в `...\bin\win_x64\plugins\`.
4. (необязательно) скопировать `RouteDeckBridge.ini.example` туда же как `RouteDeckBridge.ini` и поправить.
5. Запустить `RouteDeck.exe` (окно должно быть видимым, не свёрнутым), затем игру. В `game.log.txt` должны
   появиться строки с префиксом `[RouteDeckBridge v0.1.0]`: `Auto screen registered: ...`, `Stream source
   attached automatically: ...`, `UDP telemetry sender started on 127.0.0.1:48156 (10 Hz, ...)`.

**Откат:** закрыть игру, удалить `RouteDeckBridge.dll` (и ini), вернуть `PrismTextureStreamerFB.dll` на место.

## Конфигурация (RouteDeckBridge.ini рядом с DLL, всё необязательно)

| Ключ | По умолчанию | Смысл |
|---|---|---|
| `window` | `RouteDeck.exe` | имя процесса, чьё окно захватывать |
| `title` | (пусто) | доп. фильтр по подстроке заголовка; пусто = только по процессу |
| `screen` | `gps` | `gps`, `gps,dashboard` или `none` |
| `gps_aliases` | `/video/gps.tobj` | доп. `.tobj`, ведущие на тот же live-экран (через запятую); `none` отключает. `/video/gps.tobj` — «видео»/дежурный материал планшета Scania S |
| `width` / `height` | `1280` / `720` | размер live-текстуры экрана |
| `fps` | `15` | частота для legacy-захвата (WGC отдаёт кадры по изменению) |
| `flip` | `1` | вертикальный переворот кадра |
| `legacy` | `0` | `0` = WGC, `1` = GDI PrintWindow |
| `shm` | `1` | `1` = кадры RouteDeck из shared memory `Local\RouteDeckFrames` — основной источник (работает и при свёрнутом/невидимом окне), WGC/GDI — автоматический fallback; `0` = только захват окна |
| `telemetry` | `1` | вкл/выкл UDP-отправитель |
| `host` / `port` | `127.0.0.1` / `48156` | адрес приложения |
| `hz` | `10` | частота пакетов (1..60) |
| `reconnect` | `5` | сек. без свежих кадров → пересоздать источник; `0` = выкл |
| `auto` | `1` | `0` = не регистрировать экраны и не привязывать окно автоматически |
| `tobjlog` | `0` | только для диагностики: `1` = писать в лог все уникальные `.tobj`, которые грузит игра |

Меню upstream по **Ctrl+F8** сохранено (добавить/убрать экран, выбрать источник вручную, Apply Changes).

> Важно: для захвата окно RouteDeck должно быть **видимым (не свёрнутым)**. WGC не отдаёт кадры для
> свёрнутого окна — на планшете в это время остаётся красная картинка «GPS» из `gps.dds` (или последний
> кадр, если он уже был снят до сворачивания). После восстановления окна захват возобновляется сам.
> Если экран вручную удалить в меню Ctrl+F8 и добавить заново после загрузки текстур грузовика, привязка
> live-текстуры теряется до перезагрузки текстур. Подробности и открытые случаи — в [REPORT.md](REPORT.md),
> раздел 10.
>
> **Shared memory (вариант B).** Если RouteDeck публикует кадры в `Local\RouteDeckFrames` (см. контракт в
> REPORT.md, раздел 10.5/11), плагин использует их как основной источник: в `game.log.txt` появляется
> `Shared-memory frame source active: 1280x720 ...`, а окно RouteDeck может быть свёрнуто/невидимо
> (publisher ставит flags bit0 и сохраняет последний валидный кадр). Если mapping отсутствует или кадры
> устарели (>2 с без bit0) — `Window capture fallback active` и плагин автоматически возвращается к WGC.
> Если окна RouteDeck нет вовсе, но shm публикуется — источник всё равно привязывается (только shm).

## Телеметрия

UDP-датаграмма на `127.0.0.1:48156`:

```
ROUTEDECK_TELEMETRY {"x":1234.568,"y":12.500,"z":-9876.543,"headingDeg":123.46,"speedKph":83.42,"limitKph":90.00,"cruiseKph":85.00,"routeDistanceKm":123.457,"routeTimeMin":62.08,"routeTimeSec":3725.0,"fuelLiters":412.34,"fuelCapacityLiters":700.00,"localScale":19.00000,"truckMake":"Volvo","truckModel":"FH 2012","truckName":"FH 2012","jobActive":true,"cargo":"Cargo","sourceCity":"Berlin","sourceCityId":"berlin","sourceCompany":"Tradeaux","sourceCompanyId":"tradeaux","destCity":"Dresden","destCityId":"dresden","destCompany":"LKW","destCompanyId":"lkw","income":123456,"paused":false}
```

* Ключ присутствует, только если соответствующий канал/атрибут SDK сейчас доступен; `jobActive` и `paused`
  присутствуют всегда.
* Пакеты не отправляются, пока игра не прислала событие `started` (игрок за рулём) и нет позиции. На паузе
  (меню) отправляются последние значения с `"paused":true`. Нули вместо координат не отправляются.
* Отправка неблокирующая (`sendto` на non-blocking UDP-сокете); отсутствие слушателя игре не мешает.

| Ключ | Источник в SCS SDK | Примечание |
|---|---|---|
| `x`,`y`,`z` | канал `truck.world.placement` → `dplacement.position` | мировые координаты, метры |
| `headingDeg` | то же, `orientation.heading` | сырой heading SDK: доля оборота × 360; 0 = север, против часовой |
| `speedKph` | канал `truck.speed` (м/с) × 3.6 | знаковый: минус = задний ход |
| `limitKph` | `truck.navigation.speed.limit` (м/с) × 3.6 | 0, если ограничения нет |
| `cruiseKph` | `truck.cruise_control` (м/с) × 3.6 | 0, если круиз выключен |
| `routeDistanceKm` | `truck.navigation.distance` (м) / 1000 | |
| `routeTimeMin`, `routeTimeSec` | `truck.navigation.time` (с) | одно значение, два представления |
| `fuelLiters` | `truck.fuel.amount` | литры |
| `fuelCapacityLiters` | конфигурация `truck`, атрибут `fuel.capacity` | канала с таким именем нет, берётся из конфига |
| `localScale` | `local.scale` | масштаб карты/времени |
| `truckMake` | конфиг `truck`, атрибут `brand` | напр. `Volvo` |
| `truckModel`, `truckName` | конфиг `truck`, атрибут `name` | отдельных `truck.model` в SDK нет — оба из `name` |
| `jobActive` | конфиг `job` (непустой набор атрибутов) / события `job.cancelled`, `job.delivered` | |
| `cargo` | конфиг `job`, атрибут `cargo` | отображаемое имя груза |
| `sourceCity`, `sourceCityId`, `sourceCompany`, `sourceCompanyId` | конфиг `job`: `source.city`, `source.city.id`, `source.company`, `source.company.id` | у special transport компаний нет — ключей не будет |
| `destCity`, `destCityId`, `destCompany`, `destCompanyId` | конфиг `job`: `destination.*` | ключи `sourceCompanyId`/`destCompanyId` — сверх списка контракта |
| `income` | конфиг `job`, атрибут `income` | целое (u64) |
| `paused` | события `paused` / `started` | |

Чего в SDK нет и поэтому не отправляется: отдельного канала «job active», `truck.model`, канала топливного бака
(только конфиг `fuel.capacity`), имён груза/городов на других языках, чем даёт игра.

## Сборка

```
powershell -NoProfile -ExecutionPolicy Bypass -File native\build.ps1
```

Требуется переносимый тулчейн в `tools\msvc\BuildTools` (MSVC 14.44 + Windows SDK 10.0.26100.0). Он ставится
без прав администратора скриптом:

```
python tools\msvc\fetch_msvc.py            # MSVC + Windows SDK в tools\msvc\BuildTools
python tools\msvc\fetch_msvc.py --skip-sdk # только MSVC
```

`build.ps1` компилирует все `src\**\*.cpp` одним вызовом `cl.exe` с флагами
`/O2 /MT /std:c++17 /EHsc /permissive- /bigobj /utf-8`, линкует `bin\RouteDeckBridge.dll`, затем собирает и запускает тесты. Для сборки не нужны
Visual Studio, MSBuild или права администратора.

## Проверка

```
native\build\tests\loadtest.exe native\bin\RouteDeckBridge.dll   # LoadLibrary + GetProcAddress экспортов
python native\tools\parse_selftest.py                           # JSON-форматтер
python native\tools\parse_udp_test.py                           # UDP-конвейер с fake-SDK хостом (порт 48157)
python native\tools\scan_game_patterns.py                       # паттерны в eurotrucks2.exe (1.62.4.2)
dumpbin /exports native\bin\RouteDeckBridge.dll                 # scs_telemetry_init / scs_telemetry_shutdown
```

Результаты и ограничения — в [`REPORT.md`](REPORT.md).
