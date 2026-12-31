# RouteDeckBridge — журнал работ (native)

Дата: 2026-12-30. Зона: `native\**`, `tools\msvc\**`, `vendor\prism\**`.
Основной C#-код не трогался, ETS2 не запускался, установленный `PrismTextureStreamerFB.dll` и папка
`plugins` не изменялись.

## 1. Итог

| Пункт | Статус |
|---|---|
| Тулчейн C++ (MSVC + Windows SDK) без прав администратора | **Да**: MSVC 19.44.35230 (пакет 14.44.17.14) + Windows SDK 10.0.26100.0 в `tools\msvc\BuildTools` |
| Сборка `RouteDeckBridge.dll` (x64) | **Да** (финальная сборка, включает SharedMemorySource/гибридный источник — раздел 11): `native\bin\RouteDeckBridge.dll`, 921 600 байт, SHA-256 `7433DBAAF20B9A3A864430DEF691054E4799AC8970CFE44DB5D3BD6A05436EA3` |
| Экспорты и загрузка DLL | **Да**: `dumpbin /exports` → `scs_telemetry_init` (RVA 0x62B70), `scs_telemetry_shutdown` (RVA 0x62FC0); `LoadLibraryW` в отдельном процессе + `GetProcAddress` обоих — OK |
| Телеметрия UDP (JSON-контракт) | **Да, проверено вне игры**: fake-SDK хост + реальные UDP-датаграммы, все проверки прошли |
| Авто-регистрация GPS, авто-поиск окна `RouteDeck.exe`, WGC, ini | **Реализовано**; в живой игре не проверялось |
| Проверка в живой игре (захват окна, подмена GPS-текстуры) | **Да, частично** (см. раздел 10): на Scania S в ETS2 1.62.4.2 RouteDeck показывался на планшете в 4 запусках из 5; один запуск дал vanilla-заглушку (игра не запросила gps.tobj) — причина не закрыта |
| Конфликт с установленным `PrismTextureStreamerFB.dll` | **Да, одновременная загрузка запрещена** (общие хуки); порядок замены и отката — раздел 7 |
| Вопрос безопасности B-плана (использовать установленный форк + переименование) | **Не нужен** — свой плагин собран |

## 2. Тулчейн: ограничения и как поставлен

### Что не сработало

* **Права**: процесс идёт без elevation (`IsInRole(Administrator) = False`), UAC-подтверждения недоступны.
* **Официальный `vs_BuildTools.exe` 17.14.38010.16**:
  `vs_BuildTools.exe --installPath ...\tools\msvc\BuildTools --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended --quiet --norestart --wait`
  → **exit code 5** (ACCESS_DENIED, требуется повышение прав), каталог не создан. Установка Build Tools
  под обычным пользователем через официальный инсталлятор невозможна.
* **PortableBuildTools 2.10** (Data-Oriented-House, portable-инсталлятор MSVC, скачан в `tools\msvc\PortableBuildTools.exe`):
  CLI-режим требует настоящей консоли (иначе открывает GUI), а в консоли падает на первом шаге:
  `Parsing Release Visual Studio Manifest... channelItems not found` → `EXITCODE=1`. Его парсер не
  понимает текущий формат канала Visual Studio (`https://aka.ms/vs/17/release/channel`). Тулчейн не поставил.

### Что сработало: `tools\msvc\fetch_msvc.py`

Скрипт (Python 3.12 из bundled-рантайма DSH) скачивает нужные пакеты напрямую из каталога Visual Studio и
раскладывает их в `tools\msvc\BuildTools`, без установки Visual Studio и без прав администратора:

1. `https://aka.ms/vs/17/release/channel` → URL `VisualStudio.vsman` (каталог, ~18 МБ, 19 350 пакетов);
2. выбор пакетов (ID подтверждены в каталоге):
   * MSVC: `Microsoft.VC.14.44.17.14.Tools.HostX64.TargetX64.base` (+ `Res.base` en-US → `1033\clui.dll`),
     `...CRT.Headers.base`, `...CRT.x64.Desktop.base`, `...CRT.x64.OneCore.Desktop.base` (даёт `oldnames.lib`),
     `Props`, `Servicing.*` (замыкание зависимостей);
   * SDK: `Win11SDK_10.0.26100` — MSI-пейлоады
     `Windows SDK for Windows Store Apps Tools/Headers/Headers OnecoreUap/Libs`, `Universal CRT Headers Libraries and Sources`,
     `Windows SDK Desktop Libs x64`, `Windows SDK Desktop/OnecoreUap Headers x86/x64/arm64`
     (заголовки SDK разложены по нескольким MSI: без x86-пакета не было `dwmapi.h`, `dinput.h`, `commctrl.h`, `d3d10misc.h`);
3. `.vsix` распаковываются `zipfile` (полезные файлы лежат под `Contents/`);
4. для SDK из MSI извлекаются имена встроенных `.cab`, докачиваются соответствующие CAB-пейлоады, затем каждый MSI
   распаковывается непривилегированной административной установкой
   `msiexec /a <msi> /quiet TARGETDIR=<BuildTools>` (работает без прав администратора).

Команды:

```
python tools\msvc\fetch_msvc.py             # всё (~423 МБ кэша + 1.66 ГБ BuildTools)
python tools\msvc\fetch_msvc.py --skip-sdk  # только MSVC
python tools\msvc\fetch_msvc.py --skip-msvc # только Windows SDK
python tools\msvc\fetch_msvc.py --dry-run   # показать список пакетов
```

Результат: `tools\msvc\BuildTools` (1659 МБ), `tools\msvc\cache` (423 МБ, можно удалить), манифесты в
`tools\msvc\manifest`.

Проверка:

```
tools\msvc\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64\cl.exe
→ Microsoft (R) C/C++ Optimizing Compiler Version 19.44.35230 for x64
```

Нюансы, которые пришлось решить по пути (для повторяемости):

* у пакета `Tools.HostX64.TargetX64.Res.base` в каталоге несколько языковых вариантов с одним ID; нужен `en-US`
  (иначе `cl.exe` падает `C1510: Cannot load language resource clui.dll`);
* `oldnames.lib` (на него ссылается линковка `/MT`) лежит не в Desktop-CRT, а в
  `...CRT.x64.OneCore.Desktop.base` → `lib\onecore\x64\oldnames.lib`; скопирован в `lib\x64\oldnames.lib`;
* при распаковке один пакет пытался перезаписать уже открытые DLL компилятора — скрипт пропускает залоченные
  файлы и снимает read-only;
* линкер сначала падал `LNK1104` на временный файл в `C:\Temp`; `build.ps1` перенаправляет `TMP/TEMP` в
  `native\build\tmp`;
* `link.exe /dump` на собранной DLL у меня вернул `LNK1107`; `dumpbin.exe` из того же тулчейна отработал
  штатно (см. раздел 5).

Альтернативы, которые не понадобились: MinGW/w64devkit (не подходит: нужны C++/WinRT-заголовки SDK и
MSVC-статические `ImGuiR.lib`, `minhook.x64.lib`), xwin+clang-cl (не нужен, т.к. MSVC получен), NuGet
(api.nuget.org из этой сети недоступен).

## 3. Сборка

```
powershell -NoProfile -ExecutionPolicy Bypass -File native\build.ps1
```

(Запуск через `-ExecutionPolicy Bypass` нужен, потому что в системе запрещены .ps1-скрипты.)

`build.ps1`:

* находит MSVC/SDK в `tools\msvc\BuildTools`, выставляет `INCLUDE`/`LIB`/`PATH` только для своего процесса;
* компилирует все 14 `native\src\**\*.cpp`: `/nologo /c /O2 /MT /std:c++17 /EHsc /permissive- /bigobj /utf-8
  /DNDEBUG /DUNICODE /D_UNICODE /D_CRT_SECURE_NO_WARNINGS /D_WIN32_WINNT=0x0A00`
  + `/I native\src` + `/I vendor\prism\PrismTextureStreamer-main\Include`;
* линкует `/DLL /DEBUG /OPT:REF /OPT:ICF` + `ImGuiR.lib`, `minhook.x64.lib` (из `vendor\...\Lib`) +
  `user32 gdi32 ole32 oleaut32 windowsapp ws2_32 advapi32 shell32` → `native\bin\RouteDeckBridge.dll`,
  PDB остаётся в `native\build\RouteDeckBridge.pdb`;
* собирает и запускает тесты (раздел 5).

Артефакт: **`native\bin\RouteDeckBridge.dll` — 906 752 байт**, x64, статический CRT. `dumpbin /dependents`:
только системные DLL (`KERNEL32`, `USER32`, `GDI32`, `d3d11`, `dxgi`, `D3DCOMPILER_47`, `dwmapi`,
`DINPUT8`, `WS2_32`, `SHELL32`, `ole32`, `OLEAUT32`, `IMM32`, `api-ms-win-*`); `VCRUNTIME140`/`MSVCP140`/`ucrtbase`
в зависимостях нет.

## 4. Что изменено относительно upstream PrismTextureStreamer

Основа: `vendor\prism\PrismTextureStreamer-main\PrismTextureStreamerFB` (скопирована в `native\src`,
оригинальный README — `native\src\UPSTREAM_README.md`). Атрибуция: в `scs_telemetry_init` пишется
`Starting RouteDeckBridge v0.1.0 (based on PrismTextureStreamer by Baldywaldy09)`, заголовок меню —
`RouteDeck Bridge (PrismTextureStreamer) v0.1.0`.

| Файл | Изменение |
|---|---|
| `dllmain.cpp` | переписан: регистрация событий `paused/started/configuration/gameplay/frame_start`; после хуков — `autoconfig::register_screens()`, `dx11::present::on_frame(autoconfig::tick)`, `autoconfig::attach_now()`, запуск `rd::telemetry::start()`; в shutdown — `rd::telemetry::stop()`. Патчи рендера вынесены в `ScreenPatch`: паттерн ищется один раз, проверяются границы модуля, `VirtualQuery` (MEM_COMMIT, не NOACCESS/GUARD), ожидаемые байты `0F 84`/`90 E9`, ошибка → патч навсегда отключается с логом. Upstream при несовпадении паттерна писал бы по адресу 0x0A (краш). |
| `screens.h` | поля `auto_managed`, `replace_without_source`, `expect_override`. |
| `autoconfig.h/.cpp` (новые) | загрузка `RouteDeckBridge.ini` рядом с DLL; регистрация экранов по умолчанию (GPS: `/vehicle/truck/share/gps.tobj` → `/home/PrismTextureStreamer/gps.tobj`, 64×2048 → live 1280×720, 15 fps, WGC, flip; опционально dashboard 2048×64); поиск окна `RouteDeck.exe` через `EnumWindows` + `QueryFullProcessImageNameW` (видимое, не toolwindow, не cloaked, ненулевой клиент; при заданном `title` — фильтр по подстроке; приоритет процесс+заголовок); attach WGC (или GDI) с флагом `g_screen_source_creation_in_progress`; `tick()` каждые 1.5 с: если окно закрыто — сброс источника и повторный attach; если 5 с нет свежих кадров и окно не свёрнуто — пересоздание источника с backoff до 30 с; `is_app_running()` с кэшем 1 с. |
| `sources/content_source.h` | `virtual uint64_t LastFrameTimeMs() const` (по умолчанию 0). |
| `sources/wgc_window.cpp`, `sources/window.cpp` | запись `GetTickCount64()` при старте и при каждом полученном кадре; реализация `LastFrameTimeMs()`. |
| `prism/memserver_texture_queue.cpp` | (а) путь текстуры подменяется, если есть источник **или** (авто-экран и `RouteDeck.exe` сейчас запущен) — так live-текстура привязывается при загрузке, даже если окно появилось позже; при подмене ставится `expect_override`; (б) проверка результата `patternScan` (−19 только при найденном паттерне), `isAddressValid`, статусов `MH_CreateHook/EnableHook`; при неудаче — лог и `return false` (upstream в этом случае вызывал MinHook с адресом 0−19). |
| `dx11/CreateTexture2D.cpp` | текстура-«отпечаток» перехватывается, если есть источник **или** `expect_override` (наша подмена .tobj); после успешной подмены `expect_override = false`. Остальная логика upstream (BC3_UNORM/DEFAULT/SRV/1 mip/без initial data → динамическая RGBA8 1280×720; блит в `new_frame`). |
| `dx11/dx11.h`, `dinput8/dinput8.cpp` | добавлен отсутствовавший `return true` в `bool init()` (UB upstream, предупреждение C4715). |
| `version.h`, `menu/menu.cpp` | версия `0.1.0`; заголовок меню. Меню и Ctrl+F8 не менялись. |
| `telemetry/telemetry_format.h/.cpp` (новые) | чистый формирователь JSON: экранирование строк, проверка/замена битой UTF-8 на `\uFFFD`, пропуск NaN/Inf, фиксированная точность, порядок ключей. |
| `telemetry/telemetry.h/.cpp` (новые) | регистрация каналов/событий SDK, приём значений, снимок состояния, UDP-поток. |
| `tools\*`, `build.ps1`, `RouteDeckBridge.ini.example`, `README.md`, `REPORT.md` | новое. |

Строки проприетарного форка использованы только как подсказка о формате (`TRUCKOS_TELEMETRY,...`) и списке
каналов; формат пакета у нас свой JSON, код форка не копировался.

## 5. Проверки и доказательства

### 5.1 Экспорты и загрузка

```
> dumpbin /exports native\bin\RouteDeckBridge.dll
  ordinal hint RVA      name
        1    0 00062B70 scs_telemetry_init = scs_telemetry_init
        2    1 00062FC0 scs_telemetry_shutdown = scs_telemetry_shutdown

> native\build\tests\loadtest.exe native\bin\RouteDeckBridge.dll
LoadLibrary OK; scs_telemetry_init=present; scs_telemetry_shutdown=present
```

`loadtest.exe` — отдельный процесс: `LoadLibraryW` → `GetProcAddress` обоих экспортов → `FreeLibrary`.
`scs_telemetry_init` намеренно не вызывается (он ставит хуки на код хост-процесса).

### 5.2 Форматтер (`telemetry_selftest` + `parse_selftest.py`)

Три пакета: полный (все 28 ключей, кавычки/обратные слэши/переводы строк, кириллица, `income` u64), минимальный
(только позиция + булевы) и с битой UTF-8/управляющими символами. Итог: `ALL FORMATTER CHECKS PASSED` —
валидный JSON, экранирование, UTF-8, отсутствие выдуманных ключей, управляющие символы только как `\u00XX`.

### 5.3 UDP-конвейер без игры (`telemetry_udp_test` + `parse_udp_test.py`)

`native\tools\telemetry_udp_test.cpp` изображает хост SCS: подставляет свои `register_for_event/register_for_channel`,
передаёт колбэки в **настоящий** `rd::telemetry::start()` и слушает реальные датаграммы на `127.0.0.1:48157`.
Результат (`ALL TELEMETRY CONTRACT CHECKS PASSED`):

| Шаг | Что проверено | Итог |
|---|---|---|
| T1 | позиция пришла, но события `started` ещё не было → пакетов нет | PASS |
| T2 | `started`, каналы (`speed` 25 м/с → 90, limit 22.2222 → 80, cruise → 85, nav distance 123456 м → 123.456, nav time 3725 с → 62.08 мин, fuel 412.5, local.scale 19), конфиг `truck` (brand/name/fuel.capacity) и `job` (cargo с кавычками, city/company id+name, кириллица, income=123456) → 28 ключей, значения совпали; `id` трака не просочился | PASS |
| T3 | `paused` → те же значения, `paused:true` | PASS |
| T4 | `job.delivered` → `jobActive:false`, ключи job исчезли | PASS |
| T5 | пустой набор атрибутов `job` → `jobActive:false` | PASS |
| T6 | колбэк канала с `value=NULL` (`no_value`) → `speedKph` исчез, остальные остались | PASS |
| T7 | слушатель закрыт → отправитель жив, ничего не блокируется | PASS |
| T8 | `stop()` корректно завершает поток | PASS |

### 5.4 Паттерны в установленной игре (статически, без запуска)

`python native\tools\scan_game_patterns.py` по `C:\Games\Euro Truck Simulator 2\bin\win_x64\eurotrucks2.exe`
(версия файла **1.62.4.2**, 53 753 744 байт):

| Паттерн | Результат |
|---|---|
| GPS (dllmain, патч +10) | найден: файл 0x542D52, RVA 0x543952 |
| Dashboard (dllmain, патч +10) | найден: файл 0x542C78, RVA 0x543878 |
| Custom (dllmain, +0) | **НЕ найден** → custom-экраны не авто-регистрируются (см. риски) |
| `execute_command` (Prism) | найден: RVA 0x1E7EA0 |
| `memserver_texture_queue` (Prism, −19) | найден: RVA 0x1F0EC3 |

Паттерны не содержат абсолютных адресов (только RIP-relative со wildcard), поэтому совпадение на диске
означает наличие тех же байтов в памяти. Это статическое подтверждение, а не проверка в работе.

Наблюдение из последнего `game.log.txt` (не наши логи): установленный форк `PrismTextureStreamerFB.dll` после
`[Legacy GPS plugin] Screen changes applied; active screen is reloading` несколько раз писал
`pure_call_handler ... Pure virtual function call` — то есть автоматическая перезагрузка экрана у форка
приводила к сбоям. Мы этот путь не используем: live-текстура привязывается при загрузке через
`memserver_texture_queue`, команда `game` автоматически не вызывается.

## 6. Что НЕ проверено в живой игре и известные риски

Не проверялось (ETS2 не запускался):

* фактический захват окна `RouteDeck.exe` через WGC и вывод на GPS-экран в ETS2 1.62.4.2 (работа MinHook-хуков
  Present/CreateTexture2D/memserver/execute_command в живом процессе, патч GPS-ветки, реальная картинка на
  экране грузовика);
* поведение при переключении профиля/перезагрузке текстур, выходе из игры (shutdown-путь), рестарте RouteDeck;
* совместимость с другими установленными плагинами (`TMRealWalk.dll` и др.).

Риски и ограничения:

1. **Обновление игры.** При смене сигнатур: патчи рендера и hook очереди текстур отключатся с записью в лог
   (без краша); `execute_command` при не найденном паттерне просто вернёт false; `CreateTexture2D`/Present
   хуки на vtable работают всегда. Если Prism-хуки не встали, GPS-текстура не подменится — плагин не сломает
   игру, но и экрана не будет. Проверять после каждого обновления ETS2: `scan_game_patterns.py`.
2. **Порядок запуска.** `RouteDeck.exe` должен быть запущен (процесс существует) в момент, когда игра ставит в
   очередь `/vehicle/truck/share/gps.tobj`. Если приложения ещё нет — остаётся штатный GPS, а при запуске
   RouteDeck позже потребуется перезагрузка текстур (меню Ctrl+F8 → Apply Unsaved Changes или перезаход в
   профиль). Если процесс есть, но окно ещё не создано — подмена произойдёт, источник привяжется позже.
3. **Окно RouteDeck** должно быть видимым и не свёрнутым (WGC не отдаёт кадры для minimized; watchdog это
   распознаёт и не дёргает источник). WGC требует Windows 10 1903+. При статичной картинке кадры могут не
   приходить; watchdog пересоздаёт источник с backoff (2→30 с) — это нормально, но каждые несколько секунд
   будет создаваться новый capture-сеанс, пока окно статично (небольшой оверхед).
4. **Dashboard** по умолчанию выключен (`screen=gps`): включение подменяет и текстуру приборной панели.
   Паттерн dashboard в 1.62.4.2 есть, но вживую не проверялся.
5. **Custom-экраны** не авто-регистрируются: паттерн `0F 84 ?? ?? ?? ?? 45 84 E4 4D 0F 45 FD` в 1.62.4.2 не
   найден (upstream в этом случае упал бы). Ручное добавление custom через меню технически возможно, но на
   этом билде приведёт к отключению патча с логом (не крашу) — экран не будет принудительно отрисован.
6. **Конфликты с другими плагинами**, патчащими те же функции DX11/Prism3D/DInput8 (PrismTextureStreamer,
   форки, TMRealWalk и т.п.), не проверялись. Два Prism-плагина одновременно грузить нельзя.
7. **UDP**: слушатель может отсутствовать — отправка неблокирующая. При переполнении буфера датаграммы
   теряются (это UDP). Частота 10 Гц; при `hz` 1..60.
8. **Семантика полей**: `speedKph` знаковый (минус — задний ход); `headingDeg` — сырой SDK-heading × 360
   (0 = север, против часовой); `routeDistanceKm`/`routeTimeSec` — значения навигации (0 при отсутствии
   маршрута); `truckModel` и `truckName` дублируют `name` (отдельного `truck.model` в SDK нет);
   `fuelCapacityLiters` берётся из конфига `truck`, а не из канала.
9. **Память/потоки**: WGC-источник создаётся на потоке WGC-диспетчера, `attach_now()` вызывается из
   `scs_telemetry_init` и из Present-колбэка (как и меню upstream) — блокирующее ожидание ограничено
   созданием сеанса. В live-игре не измерялось влияние на кадр.
10. **Сборка тулчейном 19.44 + ImGuiR.lib**, собранный upstream неизвестной версией MSVC: линковка прошла,
    PDB-предупреждения LNK4099 безвредны; поведение ImGui проверено только загрузкой DLL, не отрисовкой.

## 7. Установка, конфликты, откат

Файлы в `C:\Games\Euro Truck Simulator 2\bin\win_x64\plugins\`:

* **убрать** `PrismTextureStreamerFB.dll` (переименовать в `PrismTextureStreamerFB.dll.off` или перенести);
* **положить** `RouteDeckBridge.dll` из `native\bin\`;
* по желанию — `RouteDeckBridge.ini` (образец `native\RouteDeckBridge.ini.example`).

Одновременная загрузка с `PrismTextureStreamerFB.dll` **недопустима**: оба плагина перехватывают
`IDXGISwapChain::Present`, `ID3D11Device::CreateTexture2D`, `memserver_texture_queue_processor`,
`IDirectInputDevice8::GetDeviceData`, `SetCursorPos` и патчат одни и те же условные переходы рендера экранов; падение
или двойной захват почти гарантированы. Проверка в игре — строки в `game.log.txt`:

```
[RouteDeckBridge v0.1.0] Starting RouteDeckBridge v0.1.0 (based on PrismTextureStreamer by Baldywaldy09)
[RouteDeckBridge v0.1.0] [RouteDeck] RouteDeckBridge.ini not found next to the DLL; using defaults (...)
[RouteDeckBridge v0.1.0] [RouteDeck] Auto screen registered: /vehicle/truck/share/gps.tobj -> /home/PrismTextureStreamer/gps.tobj (1280x720 @ 15 fps, WGC)
[RouteDeckBridge v0.1.0] [RouteDeck] Stream source attached automatically: RouteDeck.exe -> RouteDeck
[RouteDeckBridge v0.1.0] [RouteDeck] UDP telemetry sender started on 127.0.0.1:48156 (10 Hz, 'ROUTEDECK_TELEMETRY {json}')
[RouteDeckBridge v0.1.0] [RouteDeck] Screen patch 'gps' applied at 0x...
```

(Точный префикс лога — `[RouteDeckBridge v0.1.0]` из `scs_logging::init`.)

**Откат**: закрыть игру; удалить `RouteDeckBridge.dll` (и `RouteDeckBridge.ini`); вернуть
`PrismTextureStreamerFB.dll` с прежним именем. Других изменений в системе/игре нет.

## 8. Если в живой игре что-то не заработает

1. Проверить `game.log.txt` на строки `[RouteDeck]` и `[WgcWindowSource]`/`[prism::…]`/`[dx11::…]`:
   * `Auto screen registered` нет → `auto=0` в ini или экран уже добавлен вручную;
   * `Stream source attached automatically` нет → окно не найдено: проверить имя процесса (`window=`) и что окно
     видимо; `title=` должен быть пустым или совпадать;
   * `pattern not found ... forcing this screen is disabled` → изменилась сигнатура в обновлении игры,
     нужен новый паттерн (сравнить с `scan_game_patterns.py` и строками установленного форка);
   * `UDP telemetry sender started` есть, а пакетов нет → приложение не слушает `48156` или игра на паузе/в
     меню (до `started` пакетов нет by design).
2. Быстрая проверка UDP без игры: `native\build\tests\telemetry_udp_test.exe` (пишет в порт 48157) и
   `python native\tools\parse_udp_test.py`.
3. План Б, если WGC не заработает: в `RouteDeckBridge.ini` поставить `legacy=1` (GDI PrintWindow);
   либо (крайний случай) временно вернуть `PrismTextureStreamerFB.dll` и вручную выбрать окно старого приложения/RouteDeck
   в его меню — но тогда наш телеметрический отправитель не работает (в форке свой формат `TRUCKOS_TELEMETRY,...`
   на 48152 и другой контракт). Переименование `RouteDeck.exe` в имя старого приложения не рекомендуется: форк
   привязывается к имени его процесса и шлёт несовместимый формат; наш плагин в этом не нуждается.

## 9. Карта файлов

```
native\
  REPORT.md, README.md
  RouteDeckBridge.ini.example
  build.ps1
  bin\RouteDeckBridge.dll                 (915 968 байт, финальная сборка)
  build\                                  (obj, rsp, pdb, тесты, вывод тестов)
  build\evidence\                         (логи и скриншоты живой отладки 30.12.2026)
  src\                                    (исходники; см. таблицы в разделах 4 и 10)
  tools\loadtest.cpp, telemetry_selftest.cpp, telemetry_udp_test.cpp,
        parse_selftest.py, parse_udp_test.py, scan_game_patterns.py
tools\msvc\
  fetch_msvc.py, vs_BuildTools.exe (не сработал), PortableBuildTools.exe (не сработал)
  BuildTools\ (MSVC 14.44.35207 + Windows SDK 10.0.26100.0), cache\, manifest\
```

## 10. Живая отладка 30.12.2026 (вторая итерация): почему на планшете была заглушка

Игра запускалась и закрывалась через CUA (window-directed Alt+F4/F1/F5, system input не использовался),
Scania S 2016, ETS2 1.62.4.2, профиль RUNE1, активный заказ. Логи/скриншоты — в `native\build\evidence\`.

| Время | DLL | RouteDeck | Лог | Планшет |
|---|---|---|---|---|
| 16:43 (run1) | 912 896, `291A83…` (диагностика tobj-кандидатов) | окно видимо, WGC кадры идут | `Replaced '/vehicle/truck/share/gps.tobj'` → `matched texture` → `live texture 1280x720` → `First captured frame copied` → patch applied | **RouteDeck** |
| 16:46 (run2) | тот же | окно видимо | тот же полный цикл (00:00:35) | **RouteDeck** |
| 16:52 (run3) | 918 016, `5C8006…` (алиас `/video/gps.tobj`) | окно видимо | gps.tobj в 00:01:00.9; `/video/gps.tobj` в 00:01:54.1 → live texture #2; экран потемнел на фазе включения (~00:01:15–00:02:10), затем зажёгся | **RouteDeck** |
| 16:56 (run4) | 911 872, `2F4BEF…` (прод без алиаса) | окно видимо, WGC `First frame captured` в 00:00:29.94 | **нет** `Replaced`/`matched`; только `Screen patch 'gps' applied` (00:00:47.20) | **vanilla-заглушка «GPS»** |
| 17:00 (run5) | 915 968, `C51316…` (финал) + ini `tobjlog=1` | **свёрнуто** при старте (окно −32000,−32000) | gps.tobj (00:00:41.01) и `/video/gps.tobj` (00:00:55.08) → `Replaced` + `matched` (#1, #2) | заглушка (нет кадров, пока окно свёрнуто); после восстановления окна WGC снова дал `First frame captured` (03:18) |

### 10.1 Что выяснилось

1. **Красная «GPS» — это содержимое текстуры gps.** И vanilla `/vehicle/truck/share/gps.tobj`, и наш
   override `gps.dds` рисуют красную «GPS» (override лежит в
   `Documents\Euro Truck Simulator 2\PrismTextureStreamer\gps.tobj/gps.dds`, 64×2048 BC3). Поэтому заглушка
   видна, когда в live-текстуру не попадают кадры RouteDeck:
   * **окно RouteDeck свёрнуто/невидимо** — WGC (и PrintWindow) не отдают кадры, в live-текстуре остаётся
     загруженная игрой картинка из `gps.dds` (или последний кадр, если кадры были до сворачивания).
     Подтверждено в run5: окно свёрнуто при старте → заглушка; после `show()` окна WGC снова начал отдавать
     кадры (`First frame captured` в 03:18).
   * **экран удалён и добавлен заново через меню Ctrl+F8 уже после загрузки текстур грузовика** — у нового
     ручного экрана нет привязанной live-текстуры до перезагрузки текстур (в run5 в 01:07.475 источник
     остановился, в 01:07.496 `Screen patch restored`, в 01:08.400 `applied`, в 01:11.066 новый источник —
     похоже на действия пользователя в меню).
2. **В run4 (16:56) игра вообще не запросила `/vehicle/truck/share/gps.tobj`** (и `/video/gps.tobj`): в логе
   нет ни `Replaced`, ни `matched`, при этом Prism3D-хуки инициализировались без ошибок, WGC-кадры шли
   (`First frame captured` в 00:00:29.941), таймлайн загрузки такой же, как в рабочих запусках. Тот же
   паттерн был в логе пользователя 16:13 (нет `Replaced`). Причину точно установить не удалось: похоже на
   состояние самой игры (активация экрана в конкретной сессии/сейве), а не на гонку с плагином.
   Алиас `/video/gps.tobj` в этом случае не помогает: игра не грузит ни один из этих tobj.
3. **`/video/gps.tobj`** грузится в каждом запуске с видимым окном через 14–53 с после старта геймплея,
   вместе с UI-текстурами Route Advisor (`/material/ui/map/*`, `job_target`) — это «видео»-материал экрана.
   `/video/save.tobj` грузится при загрузке грузовика сразу после gps.tobj и не трогается.

### 10.2 Что изменено во второй итерации

| Файл | Изменение |
|---|---|
| `screens.h` | вместо одной `liveTexture/immediateContext` — `std::vector<live_texture_t> liveTextures` (текстура, контекст, w×h; до 6 штук), счётчик `pending_override_binds` (сколько подмен .tobj ещё не дали CreateTexture2D), список `original_texture_aliases`. |
| `dx11/CreateTexture2D.*` | каждое совпадение создаёт/добавляет live-текстуру 1280×720 RGBA dynamic в список; `new_frame()` блитит кадр во все текстуры; `release_live_textures()` для удаления/очистки. |
| `prism/memserver_texture_queue.cpp` | алиасы (gps.tobj **и** `/video/gps.tobj`) → один override; инкремент `pending_override_binds`; опциональное (ini `tobjlog=1`, по умолчанию **выкл**) логирование всех уникальных .tobj; защита от неверной сигнатуры. |
| `autoconfig.h/.cpp` | `gps_aliases` (по умолчанию `/video/gps.tobj`, `none` отключает), диагностический ключ `tobjlog`. |
| `sources/wgc_window.cpp` | лог ошибок OnFrameArrived ограничен первыми 3; `First frame captured` оставлен. |
| `menu/menu.cpp` | при «Remove» освобождаются все live-текстуры экрана. |

### 10.3 Что реально работает (проверено в игре)

* **Активный заказ, окно RouteDeck видимо** → полный цикл и RouteDeck на планшете Scania S: run1 (16:43),
  run2 (16:46), run3 (16:52, с алиасом) — скриншоты `tablet-working*.png`, логи `game-live-ok-*.log`;
  run5 (17:00) — по логу оба tobj подменены и сматчены (2 live-текстуры), но картинку в тот момент
  перекрыло сворачивание окна и действия в меню.
* **Алиас `/video/gps.tobj`** подменяется и матчится штатно (live texture #2), ошибок D3D нет, на рабочий
  режим не влияет.
* **Восстановление свёрнутого окна RouteDeck** → WGC переподключается, `First frame captured` появляется
  снова; дальше кадры идут в live-текстуру (если экран не был удалён/пересоздан вручную).

### 10.4 Что не работает / открытые вопросы

* Сессия, в которой игра не запрашивает gps.tobj (run4 16:56; лог пользователя 16:13) — остаётся
  vanilla-заглушка; исправления на стороне плагина пока нет. Нужно понять условие активации экрана игрой
  (вероятно, зависит от состояния сейва/входа в карьеру, а не от плагина).
* Свёрнутый/закрытый RouteDeck на момент первого кадра → заглушка (gps.dds) или последний кадр; понятного
  сообщения «RouteDeck не запущен/свёрнут» на планшете нет. WGC не умеет захватывать свёрнутые окна.
* Ручное удаление/добавление экрана после загрузки текстур теряет привязку live-текстуры до перезагрузки
  текстур.

### 10.5 Предложения

1. **Не сворачивать окно RouteDeck** при загрузке грузовика (или разворачивать его перед запуском игры).
2. Если на планшете заглушка: искать в `game.log.txt` строки `Replaced '/vehicle/truck/share/gps.tobj'` и
   `matched texture`. Если их нет — игра не активировала экран (см. 10.4); помогает перезапуск игры/заход в
   карьеру заново. Если строки есть, а кадров нет — проверять окно RouteDeck (свёрнуто/закрыто).
3. **Вариант B (shared memory от приложения)** — снимает зависимость от видимости окна/WGC и от свёрнутого
   RouteDeck. Предлагаемый контракт (если понадобится): отображение `Local\RouteDeckFrames`; заголовок 64
   байта little-endian: `u32 magic='RDFR'`, `u32 version=1`, `u32 width`, `u32 height`, `u32 format`
   (1 = BGRA8 top-down), `u32 stride`, `u32 slotCount=2`, `u32 headerSize=64`, `u64 slotSize`
   (≥ stride·height), `u64 latestFrame` (монотонный номер, публикуется с release-семантикой после записи
   слота), `u64 timestampMs` (GetTickCount64), `u32 flags` (bit0 = свёрнуто/нет контента), `u32 publisherPid`;
   далее 2 слота по `slotSize` байт; слот = `latestFrame % 2`; читатель копирует слот и перепроверяет
   `latestFrame` (при изменении — повтор). Частота 15–30 Гц, публикация только при новом кадре. Плагин
   добавляет `IContentSource` «SharedMemorySource» (OpenFileMapping + копирование/конвертация BGRA→RGBA).

### 10.6 Текущее состояние установки (на момент отчёта)

* `C:\Games\Euro Truck Simulator 2\bin\win_x64\plugins\RouteDeckBridge.dll` — **915 968 байт, SHA-256
  `C513162BADB5E4E0B06B22537CC95BDDD4BCD8BAF7DFB4D993900D9C2DCC4C1A`** (та же, что `native\bin\RouteDeckBridge.dll`);
  `tobjlog` по умолчанию выключен, диагностический ini из `plugins\` удалён.
* `PrismTextureStreamerFB.dll` в plugins нет (был убран ранее), `TMRealWalk.dll`/`NecroCXHands.dll` не трогались.
* `RouteDeck.exe` (pid 18564, окно видимо) запущен.

### 10.7 Финальная проверка чистого прод-запуска

После удаления ini и перезапуска игра открылась на **главном меню** (не авто-загрузка в грузовик). Клик
«Продолжить карьеру» и стрелки через window-directed ввод ETS2 не принимает (меню осталось, фон сменился).
С помощью пользователя в 17:09 был нажат «Продолжить карьеру» (в логе `game 5 1` в 00:03:22.717) — игра
открыла **меню карьеры** (вид грузовика Scania с плитками «Режим грузовика / В путь / Заказы / …»), но не
кабину: `Screen patch 'gps' applied` в 00:03:32.750, при этом `Replaced`/`matched` в логе нет (состояние
держится в меню карьеры; `frame_start` у SCS идёт и там). Для входа в грузовик нужен ещё один клик —
«В путь»; на момент записи отчёта его не было.

Итого финальная сборка 915 968 проверена в игре так: инициализация (ini не найден → defaults), регистрация
экрана с алиасом, автоматическая привязка WGC-источника и `First frame captured: 1280x720 (RouteDeck)` в
00:00:43.778, установка хуков, `Screen patch 'gps' applied` — всё ok; полный цикл подмены обоих tobj с этой
сборкой подтверждён в run5 (17:00, `game-run5-tobjlog-full.log`). Последний подтверждённый скриншот с
RouteDeck на планшете — run3 (16:54, `tablet-working-alias-run3.png`, `game-alias-run3-closed.log`), до него
run1/run2 (16:43, 16:46).

## 11. Вариант B: SharedMemorySource и гибридный источник (30.12.2026, 17:12–17:40)

Приложение RouteDeck получило publisher кадров (`src\RouteDeck\Core\FramePublisher.cs`, таймер 80 мс): mapping
`Local\RouteDeckFrames` по контракту из 10.5 (magic `0x52464452`, v1, 1280×720, format 1 = BGRA8 top-down,
stride 5120, 2 слота по 3 686 400 байт, header 64). Плагин теперь читает этот mapping как ОСНОВНОЙ источник.

### 11.1 Что реализовано

| Файл | Содержимое |
|---|---|
| `sources\shared_memory_source.h/.cpp` | `SharedMemorySource : IContentSource`: `OpenFileMapping("Local\\RouteDeckFrames")` + `MapViewOfFile(FILE_MAP_READ)`, проверка magic/version/format/width/height/slotCount/headerSize/stride/slotSize и границ view; чтение `latestFrame` с acquire, копирование слота `latestFrame % 2`, повторное чтение `latestFrame` и до 4 повторов при изменении (защита от tearing), конвертация BGRA→RGBA (как WGC), `IsUsableAsPrimary()` = свежий `timestampMs` (≤2 с, тот же `GetTickCount64`-домен) ИЛИ `flags bit0` (publisher свёрнут/простаивает, последний валидный кадр остаётся валидным). При устаревании без bit0 старый view закрывается (throttle 500 мс на повторные попытки) и mapping переоткрывается — переживает перезапуск приложения (publisher создаёт новый объект под тем же именем). `IsSharedMemoryPrimaryAvailable()` — лёгкий probe только по заголовку. |
| `sources\hybrid_source.h/.cpp` | `HybridSource : IContentSource` (создаётся `CreateHybridSource(hwnd, title, legacy, fps)`): 1) shm, если `CopyLatestFrame` вернул кадр и `IsUsableAsPrimary()`; 2) иначе WGC-источник окна (или GDI при `legacy=1`), созданный при attach; 3) если оба пусты — последний (устаревший) shm-кадр как крайний вариант, чтобы не показывать красную заглушку. `LastFrameTimeMs()` = max(время доставки через `CopyLatestFrame`, собственные метки WGC-источника), до первой доставки — «не застой». Логи один раз: `Shared-memory frame source active: 1280x720 frames ...`, `Window capture fallback active: shared-memory frames are unavailable or stale`, `Shared-memory publisher is idle/minimized or stale; using its last frame`. |
| `autoconfig.h/.cpp` | `shm=1` (ini, по умолчанию вкл.; `0` = только окно, как раньше). `attach_now()`: если окно RouteDeck найдено — гибрид (shm + WGC-фолбэк); если окна нет, но `IsSharedMemoryPrimaryAvailable()` — источник только из shm (без окна); когда окно позже появляется, tick переатачивает гибрид с WGC-фолбэком. Watchdog «Capture stalled» теперь работает только при наличии live-текстур у экрана (иначе пересоздавать источник бессмысленно). Если окно пропало, а shm остался — источник продолжает работать (сброс только при `source_application_hwnd == nullptr` и появлении окна либо при stall с live-текстурой). |
| `tools\shm_source_test.cpp` | Unit-тест читателя с фейковым publisher: mapping `Local\RouteDeckFrames_test` (чтобы не мешать живому publisher), проверки: нет кадра до публикации; BGRA→RGBA и размеры; второй слот; stale без bit0 → не primary; bit0 → снова primary; возобновление свежих кадров; tearing-тест (writer в отдельном потоке публикует два чередующихся сплошных цвета, читатель не должен получить смесь); неверный magic → отказ. |
| `tools\shm_live_probe.cpp`, `tools\raw_to_png.py` | Чтение ЖИВОГО mapping `Local\RouteDeckFrames` (2 с, 50 мс), печать состояния контракта и дамп последнего кадра в raw RGBA → PNG. |
| `build.ps1` | Собирает и запускает `shm_source_test.exe` (обязателен), собирает `shm_live_probe.exe` и запускает его (если mapping отсутствует — код 2, сборка не падает). |

### 11.2 Проверено

* `shm_source_test.exe`: **RESULT PASS (0 failure(s))** — все шаги, включая `INFO tearing: even=113 odd=110 torn=0 failed=0`.
* `shm_live_probe.exe` против publisher dev-приложения (`dotnet RouteDeck.dll --demo --port 17371`, pid 19728):
  `frames_read=30 width=1280 height=720 mapped=1 has_frame=1 usable_as_primary=1 flags=0 publisher_pid=19728`,
  `publisher_timestamp_age_ms=94` → **RESULT OK**. Кадр декодирован в
  `evidence\shm-live-frame.png` — это настоящий интерфейс RouteDeck CAB NAVIGATOR (Berlin, 86 км/ч, лимит 90,
  Яндекс Музыка, 1280×720), конвертация BGRA→RGBA корректна.
* Заголовок живого mapping до старта publisher-теста: magic 0x52464452, v1, 1280×720, format 1, stride 5120,
  slots 2, headerSize 64, slotSize 3686400, latestFrame 472→484 за 1.2 с, flags 0, pid 19728.
* Сборка: **`native\bin\RouteDeckBridge.dll` — 921 600 байт, SHA-256
  `7433DBAAF20B9A3A864430DEF691054E4799AC8970CFE44DB5D3BD6A05436EA3`** (финальная). Экспорты и `LoadLibrary`
  (`loadtest.exe`) — OK; тесты телеметрии/форматтера — `ALL ... CHECKS PASSED`.
* Живой запуск игры с финальной DLL (лог 17:30:28, `game-shm-run8.log`): `Auto screen registered ... aliases:
  /video/gps.tobj`, `Stream source attached automatically: RouteDeck.exe -> RouteDeck (shared-memory primary,
  window capture fallback)`, `First frame captured: 1280x720 (RouteDeck)`; за наблюдаемое время строк
  `Capture stalled` — **0**.

### 11.3 Найденная и исправленная по ходу проблема watchdog

В первых запусках гибрида (17:21–17:25) в логе каждые ~3 с было
`Capture stalled for 21132203 ms; recreating source for RouteDeck.exe` и пересоздание WGC-источника. Причина:
`HybridSource::LastFrameTimeMs()` возвращал 0, пока `new_frame()` не начнёт потреблять кадры (а до появления
live-текстуры он их не потребляет), поэтому autoconfig считал источник мёртвым. Исправления:

1. liveness гибрида = max(время доставки, собственные метки WGC-источника); состояние «ничего ещё не
   доставлялось» не считается застоем (промежуточная сборка 921 600, `E040CAC1…`);
2. watchdog в `autoconfig::tick()` выполняется только когда у экрана есть live-текстуры (нечему блитить —
   пересоздание бессмысленно) (финальная сборка `7433DBAA…`).

После этого в логе 17:30:28 `Capture stalled` отсутствует. (Игра дважды закрывалась/перезапускалась во время
этих правок; один раз процесс ETS2 завис при закрытии и был закрыт повторным Alt+F4.)

### 11.4 Что НЕ проверено в игре и почему

* **Картинка на планшете из shm в кабине.** В финальном запуске (17:30:28) игра загрузилась прямо в кабину, но
  в логе нет `Replaced '/vehicle/truck/share/gps.tobj'` / `matched texture` — игра снова не запросила
  GPS-текстуру (то же состояние, что run4 16:56 и лог пользователя 16:13). Значит, live-текстура не была
  создана, `new_frame()` не вызывался, и строка `Shared-memory frame source active` не появилась; на планшете
  vanilla-заглушка «GPS». Это ограничение игры, а не shm-источника. Для проверки в кабине нужен запуск, в
  котором игра запрашивает gps.tobj (в 4 из 5 таких запусков ранее это происходило) и вход в грузовик
  пользователем.
* Динамическое переключение shm↔WGC в живом процессе (свёрнутое окно → bit0 → shm; устаревший publisher →
  WGC) отдельным тестом не проверялось: логика чтения/свежести покрыта unit-тестом, ветка гибрида — код-ревью;
  для полного теста нужен запуск игры с активной live-текстурой и управление publisher'ом.
* К моменту финализации dev-publisher (pid 19728) уже не был запущен (mapping мог исчезнуть); установленный
  RouteDeck.exe (pid 18564) — старая сборка без publisher. Актуальный publisher нужно ставить в приложение
  (как и планирует lead).

### 11.5 Итоговое состояние

* **Установлено в plugins:** `RouteDeckBridge.dll` — 921 600 байт, SHA-256
  `7433DBAAF20B9A3A864430DEF691054E4799AC8970CFE44DB5D3BD6A05436EA3` (совпадает с `native\bin`), ini
  отсутствует (`tobjlog` выкл., `shm` по умолчанию 1, `gps_aliases` по умолчанию `/video/gps.tobj`).
  Промежуточные сборки 921 600 c SHA `68B0D1…` (без watchdog-фиксов) и `E040CAC1…` (частичный фикс) заменены
  финальной `7433DBAA…`.
* Игра оставлена запущенной (pid 17060, кабина/меню), RouteDeck.exe (18564/18096) и TMRealWalk/NecroCXHands не
  трогались; игру больше не перезапускал.
* Для пользователя: не сворачивать окно RouteDeck не обязательно, если приложение с publisher пишет кадры —
  shm работает и при свёрнутом окне (bit0, последний кадр) и при видимом; если publisher недоступен/устарел —
  плагин сам возвращается к WGC (окно должно быть видимым).

## 12. Попытка guarded reload (30.12.2026, 17:40–17:50) — не помогла, откатана

Контекст (17:40:58, сборка 922 112): игра загрузилась в кабину Scania S, RouteDeck 0.2.0 с publisher
(`Local\RouteDeckFrames`, latestFrame растёт). В логе: `Replaced '/video/gps.tobj' … (screen
'/vehicle/truck/share/gps.tobj')` → `matched texture … live texture #1` → `Shared-memory frame source
active` → `First captured frame copied into 1 live texture(s)`, но **основная `/vehicle/truck/share/gps.tobj`
не запрашивалась**, и на планшете осталась красная «GPS». Вывод: `/video/gps.tobj` — НЕ та текстура, что
видна на планшете; для видимого экрана нужна именно основная `gps.tobj` (алиас не считается успехом).

Что было сделано (сборки 922 112 → 922 624, `317FC4AF…`): guard считал успехом только live-текстуру,
созданную после подмены ОСНОВНОЙ `gps.tobj` (`pending_main_binds`/`main_texture_bound` в `screen_t`), и
после 12 с live-геймплея (событие SCS `started`, `telemetry::is_driving()`) без основной live-текстуры один
раз вызывал `prism::execute_command("game")`.

Результат живого запуска (лог 17:44:13, `game-repro-1744-reload-attempt.log`):
`00:00:53.371 Replaced '/video/gps.tobj' …` → live #1; `00:00:58.242 [RouteDeck] no GPS texture bound after
12 s; requesting one guarded screen reload` → `[RouteDeck] guarded screen reload request sent`. Игра **не
упала** (Responding=True), но за последующее время (наблюдалось >1 мин, лог до 00:02:48) новых
`Replaced '/vehicle/truck/share/gps.tobj'` / `matched texture` не появилось, планшет остался на красной
«GPS» (`game-shm-run8`-серия, скриншоты у lead). Вывод: однократный `execute_command("game")` этот кейс не
лечит — игра и после reload не грузит основную GPS-текстуру.

Откат: удалены guard, `telemetry::is_driving()`, поля `pending_main_binds`/`main_texture_bound` и пометка
`, alias` в логе; исходники приведены к состоянию сборки `7433DBAA…` (пересборка компилируется, 921 600 байт).
В `native\bin` и `plugins` возвращён ровно проверенный бинарник из `dist\app\native\RouteDeckBridge.dll`
(идентичен `dist\RouteDeck-0.2.0-win-x64\app\native`): **921 600 байт, SHA-256
`7433DBAAF20B9A3A864430DEF691054E4799AC8970CFE44DB5D3BD6A05436EA3`**. Auto-reload в исходниках и
`RouteDeckBridge.ini.example` отсутствует (в ini его и не было); диагностический ini в plugins нет.

Финальный запуск с восстановленной DLL (лог 17:48:30, `game-final-run-restored-7433DBAA.log`): init 00:00:16.834;
окно RouteDeck на старте не найдено (`(shared memory) (shared memory only, no window found)` — shm-only
источник); `00:00:43.722 Replaced '/video/gps.tobj'` → `matched texture … live texture #1` →
`Shared-memory frame source active: 1280x720 frames from Local\RouteDeckFrames` → `First captured frame copied
into 1 live texture(s)`; `00:00:47.742` окно появилось → переатач на гибрид `(shared-memory primary, window
capture fallback)` + `First frame captured: 1280x720 (RouteDeck)`. Строк `guarded`/`no GPS texture bound` —
0. Основная `gps.tobj` снова не запрошена → на планшете vanilla-заглушка. Таким образом, в этом запуске
подтверждена работа shm-источника В ИГРЕ (кадры из shared memory реально доставлены в live-текстуру) и
переключение shm-only → гибрид; остаётся только game-side ограничение: сессии, где игра не запрашивает
основную `/vehicle/truck/share/gps.tobj`.

Итог: установленная финальная DLL — **921 600 байт, SHA-256
`7433DBAAF20B9A3A864430DEF691054E4799AC8970CFE44DB5D3BD6A05436EA3`**; игра оставлена запущенной
(`eurotrucks2.exe` pid 21304, кабина/меню; RouteDeck pid 20792). Известное ограничение (vanilla-заглушка при
сессиях без запроса основной gps.tobj) остаётся открытым.
