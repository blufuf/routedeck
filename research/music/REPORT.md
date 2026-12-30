# Яндекс Музыка в RoadDeck: исследование, прототипы и рекомендация

Дата проверки: 30.12.2026. Зона изменений: только `research\music\**`; основной код и чужие папки не изменялись.

## 1. Короткий вывод

**Рекомендуемый вариант — A (гибрид A + B):**

1. **Установленное официальное приложение Яндекс Музыки** работает как единственный источник воспроизведения, авторизации, подписки и звука. RoadDeck читает его состояние и отправляет команды через **Windows SMTC** (`Windows.Media.Control`).
2. **Полноценный веб-плеер** `https://music.yandex.ru/` открывается по кнопке в **отдельном top-level окне/вкладке WebView2** (`MusicWindow` в проекте уже делает это). Это не iframe: сайт запрещает встраивание в чужие страницы через CSP `frame-ancestors 'self'`.
3. Наружу (в телефонный веб-интерфейс) отдаются только **метаданные и команды**. Аудио, cookies и токены Яндекса через сервер RoadDeck не проходят.

**Вариант B** (сделать встроенный веб-плеер основным, а SMTC использовать для управления им) технически возможен и сайт в WebView2 загружается, но он **не проверен на реальном воспроизведении**: для этого нужны вход в аккаунт и подписка, а я не логинился. Не подтверждено, что веб-плеер в WebView2 вообще зарегистрирует SMTC-сессию и с каким AUMID. Поэтому B — дополнение для просмотра/поиска, а не гарантированный основной канал управления.

**Не использовать:** неофициальные API Яндекс Музыки, извлечение токенов, парсинг `ynison`/внутренних запросов, обход DRM/подписки, скрытый DOM-скрипт для кнопок и громкости. Это нестабильно, нарушает условия сервиса и создаёт риск утечки аккаунта.

Главная практическая находка: установленная Яндекс Музыка отдаёт в SMTC **`SourceAppUserModelId = "Яндекс Музыка.exe"`** (кириллица с `.exe`), поэтому фильтр только по подстроке `"yandex"` её не находит. В сервисе матчер по умолчанию уже исправлен: `["yandex", "Яндекс Музыка"]`.

## 2. Проверенное окружение

| Компонент | Факт |
|---|---|
| ОС | Windows 10 Pro 22H2, 10.0.19045, x64 |
| .NET SDK | 8.0.428, runtime 8.0.34 (локальный `roaddeck\tools\dotnet`) |
| WebView2 Runtime | 159.0.4402.78 (Evergreen, установлен в системе) |
| WebView2 SDK | NuGet `Microsoft.Web.WebView2` 1.0.4078.44 |
| Установленная Яндекс Музыка | 5.133.2.8587…, Electron; `%LOCALAPPDATA%\Programs\YandexMusic\Яндекс Музыка.exe` |
| Установщик в Downloads | `Yandex_Music_x64_5.129.0.exe` (версия отличается от установленной 5.133.2) |
| Доступ к сайту | `https://music.yandex.ru/` и `https://music.yandex.com/` отвечают HTTP 200 |
| Доступ к NuGet | `api.nuget.org` из лаборатории недоступен; `globalcdn.nuget.org` работает. Нужные пакеты закэшированы в `research\music\.packages` |

### Важно про запуск приложения

К началу работы Яндекс Музыка **уже была запущена**: основной процесс PID 1688, старт 30.12.2026 13:23:14, окно «Яндекс Музыка — собираем музыку для вас». Поэтому я:

- не запускал второй экземпляр и **не закрывал существующий** (он не мой);
- не входил в аккаунт, не открывал QR-коды, не вводил пароли/коды;
- не проверял статус аккаунта/подписки — он не нужен для чтения SMTC, но определяет, что именно можно играть.

SMTC-сессия существовала и без моих действий, с загруженным треком на паузе. Запуск приложения без консоли в принципе возможен через `Start-Process ...Яндекс Музыка.exe` (в ярлыке есть аргумент `--disable-features=AudioServiceOutOfProcess`), но авторизация и выбор трека всё равно ручные. В этом тесте холодный запуск не проверялся.

Во время финальной проверки (после 14:37) Яндекс Музыка была закрыта не мной — вероятно, пользователем или другим агентом. На момент последней проверки процессов `Яндекс Музыка` нет, `SmtcProbe --list` показывает `SMTC sessions: 0`, а сервис корректно отдаёт `available=false`, `status=unavailable`. Это также подтверждает поведение при отсутствии сессии, но не является полноценным тестом закрытия приложения из работающего состояния.

## 3. SMTC: что доступно из .NET 8 и что проверено

### 3.1. Точная конфигурация проекта

Проверенная рабочая конфигурация — `RoadDeck.Music.csproj` и `RoadDeck.Music\YandexMusicService.cs`:

```xml
<PropertyGroup>
  <TargetFramework>net8.0-windows10.0.19041.0</TargetFramework>
  <SupportedOSPlatformVersion>10.0.19041.0</SupportedOSPlatformVersion>
  <WindowsSdkPackageVersion>10.0.19041.56</WindowsSdkPackageVersion>
  <Nullable>enable</Nullable>
  <ImplicitUsings>enable</ImplicitUsings>
</PropertyGroup>
```

- **Отдельный `PackageReference` для SMTC не нужен.** `.NET SDK 8.0.428` при Windows-TFM сам подключает targeting pack `Microsoft.Windows.SDK.NET.Ref` версии `10.0.19041.56` (CsWinRT-проекция `Windows.*`, включая `Windows.Media.Control`). Именно этот пакет, а не legacy `Microsoft.Windows.SDK.Contracts`, нужен для `net8.0-windows10.0.19041.0`.
- `Microsoft.Windows.SDK.Contracts` для .NET 8 не требуется и не использовался. Отдельный CsWinRT-пакет тоже не нужен.
- Пакет `Microsoft.Windows.SDK.NET.Ref` — обычный NuGet targeting pack; если его нет в кэше/фиде, restore упадёт. В лаборатории он скачан с `globalcdn.nuget.org` и лежит в `.packages\microsoft.windows.sdk.net.ref.10.0.19041.56.nupkg`. Для основного проекта нужно либо добавить `research\music\.packages` в `RestoreSources`, либо скопировать `.nupkg` в `vendor\nuget`.
- Сборка под 8.0.428: **0 предупреждений, 0 ошибок**.

### 3.2. API, которым пользуется сервис

Источник — официальная WinRT-проекция, установленная в составе targeting pack:

| Задача | API |
|---|---|
| Получить менеджер | `GlobalSystemMediaTransportControlsSessionManager.RequestAsync()` |
| Все сессии / текущая | `GetSessions()`, `GetCurrentSession()` |
| Идентификатор приложения | `session.SourceAppUserModelId` |
| Статус/доступные команды | `session.GetPlaybackInfo()` → `PlaybackStatus`, `Controls` |
| Таймлайн | `session.GetTimelineProperties()` → `StartTime`, `EndTime`, `Position`, `MinSeekTime`, `MaxSeekTime`, `LastUpdatedTime` |
| Метаданные | `await session.TryGetMediaPropertiesAsync()` → `Title`, `Artist`, `AlbumTitle`, `Thumbnail` |
| Обложка | `Thumbnail.OpenReadAsync()`, затем `DataReader` из `Windows.Storage.Streams` |
| Play/Pause | `TryTogglePlayPauseAsync()`, `TryPlayAsync()`, `TryPauseAsync()` |
| Next/Previous | `TrySkipNextAsync()`, `TrySkipPreviousAsync()` |
| Перемотка | `TryChangePlaybackPositionAsync(long positionTicks)` |
| События | у сессии: `MediaPropertiesChanged`, `PlaybackInfoChanged`, `TimelinePropertiesChanged`; у менеджера: `SessionsChanged`, `CurrentSessionChanged` |

Транспортные `Try...` (Play/Pause/Skip/Seek) возвращают `IAsyncOperation<bool>`; `false` означает отказ/неподдерживаемую команду. `TryGetMediaPropertiesAsync` возвращает `IAsyncOperation<...MediaProperties>`. Исключения WinRT сервис перехватывает и отражает в `MusicSnapshot.Error`.

### 3.3. Живые данные, снятые с установленной Яндекс Музыки

Сырой лог: [`logs/01-smtc-list-before.txt`](logs/01-smtc-list-before.txt), [`logs/03-smtc-snapshot-yandex.txt`](logs/03-smtc-snapshot-yandex.txt), [`logs/04-smtc-snapshot-yandex.jsonlog.txt`](logs/04-smtc-snapshot-yandex.jsonlog.txt).

| Поле | Наблюдение |
|---|---|
| `SourceAppUserModelId` | `Яндекс Музыка.exe` |
| Статус | `Paused` |
| `Title` / `Artist` / `AlbumTitle` | `Забыть` / `mightymason` / пустая строка |
| `PlaybackType` | `Music` |
| Длительность | 101091 мс (1:41.091) |
| Позиция | 982 мс (на паузе; не «плывёт») |
| Обложка | 37622 байта, PNG, 150×150; сохранена в [`logs/artwork/cover-5d2141bc016696b8.png`](logs/artwork/cover-5d2141bc016696b8.png) |
| `Controls` на паузе | `IsPlayEnabled=True`, `IsPauseEnabled=False`, `IsPlayPauseToggleEnabled=True`, `IsNextEnabled=True`, `IsPreviousEnabled=True`, `IsPlaybackPositionEnabled=True` |
| Медиа-события | сервис подписан на `MediaPropertiesChanged`/`PlaybackInfoChanged`/`TimelinePropertiesChanged` и дополнительно опрашивает SMTC каждые 750 мс; в живом прогоне наблюдались события при старте/остановке, а смена `paused → playing → paused` подтверждена по снимкам после Play/Pause |

Пример события из [`logs/05-smtc-watch-4s.txt`](logs/05-smtc-watch-4s.txt):

```text
EVENT nowPlayingChanged: 14:15:58.646 paused | "Забыть" — "mightymason" | 982/101091 ms | available=True | art=37622B
EVENT snapshotChanged:    14:15:59.303 paused | "Забыть" — "mightymason" | 982/101091 ms | available=True | art=37622B
```

На паузе `SnapshotChanged` приходит на каждый тик, но `NowPlayingChanged`/`StateChanged` — только при значимом изменении. После `StopAsync` сервис отправляет финальное состояние `unavailable`.

### 3.4. Команды: что реально проверено

Все команды отправлялись через `SmtcProbe --command ...`, то есть через тот же `YandexMusicService`, который рекомендуется для интеграции.

| Команда | Результат | Доказательство |
|---|---|---|
| `PauseAsync()` на уже стоящей паузе | `true`, состояние не изменилось | [`logs/06-command-pause-noop.txt`](logs/06-command-pause-noop.txt) |
| `PlayAsync()` | `true`, статус стал `playing`, позиция пошла вперёд (982 → 1314 мс за ~0.35 с) | [`logs/07-command-play.txt`](logs/07-command-play.txt) |
| `PauseAsync()` после Play | `true`, статус вернулся в `paused` | [`logs/08-command-pause-restore.txt`](logs/08-command-pause-restore.txt) |
| `SeekAsync(982 ms)` на паузе | `true`, позиция вернулась к исходной 982 мс | первый контролируемый прогон; его сырой лог `logs/10` позже был перезаписан поздним прогоном (см. §9) |
| Итоговое состояние контролируемого прогона | `paused`, `Забыть`, 982 мс — исходное состояние восстановлено | [`logs/11-smtc-final-state.txt`](logs/11-smtc-final-state.txt) |

Я сознательно **не отправлял Next/Previous** в активном пользовательском плеере: это изменило бы очередь/текущий трек, а надёжно вернуть прежний элемент очереди через SMTC нельзя. Методы `NextAsync()`/`PreviousAsync()` реализованы и скомпилированы как обёртки над `TrySkipNextAsync()`/`TrySkipPreviousAsync()`; флаги `CanNext`/`CanPrevious` от приложения были `true`. Это единственные команды из ТЗ, не проверенные в рантайме.

`PlayAsync` на ~0.5 секунды включил звук, затем я поставил паузу и восстановил позицию перемоткой. Никаких других действий с аккаунтом/плейлистами не было. Уже после этих контролируемых тестов, во время финальной сборки/регрессии, в плеере параллельно заиграл другой трек («No Limit»); нюанс с логами 10 и 12 описан в §9.

### 3.5. Таймлайн и экстраполяция позиции

`TimelineProperties.Position` «заморожен» на моменте `LastUpdatedTime` и сам по себе не тикает. Сервис считает:

```text
position = Position + (Now - LastUpdatedTime)   // только если PlaybackStatus == Playing
position = clamp(position, StartTime, EndTime)
displayPosition = position - StartTime
durationMs = EndTime - StartTime
```

Затем в снимок пишется `PositionUpdatedAt = сейчас` (Unix ms), а браузер продолжает двигать прогресс локально между опросами (это уже делает `updateMusicProgress` в основном UI). Для перемотки `SeekAsync(position)` прибавляет `StartTime` сессии и зажимает значение в допустимый диапазон `MinSeekTime..MaxSeekTime`. На живом треке это дало точное возвращение к 982 мс.

### 3.6. Громкость

**Через SMTC громкость менять нельзя.** В API `GlobalSystemMediaTransportControlsSession`/`...PlaybackInfo` нет ни `Volume`, ни `SetVolume`; есть только транспорт, seek, shuffle/repeat/rate и информационные поля. Значит:

- **громкость конкретно Яндекс Музыки** штатным задокументированным API не регулируется;
- можно было бы менять **общую громкость устройства** через Core Audio (`IAudioEndpointVolume`) — это отдельная подсистема, не SMTC и не Яндекс; затронет все звуки, включая ETS2;
- per-app громкость Windows Volume Mixer доступна только через недокументированные интерфейсы — не рекомендую;
- у WebView2-контроллера есть только `IsMuted` (mute), но не уровень громкости; инжектить JS в `<audio>` чужого сайта — хрупко и не нужно.

**Вывод:** слайдер громкости Яндекс Музыки в UI не делать. Если очень нужен «общий звук» — это отдельная функция «Громкость системы» с явной подписью и предупреждением. Регулировка остаётся в самом приложении/веб-плеере и системном микшере.

### 3.7. Сессии и матчинг

Сервис ищет сессии по `SourceAppUserModelId`:

- по умолчанию: подстрока `yandex` **или** `Яндекс Музыка` без учёта регистра;
- можно передать свой `YandexMusicOptions.SessionMatcher` / `AppIdContains`, если появится ещё один AUMID (например, у встроенного плеера);
- если сессий несколько, выбирается играющая; иначе — совпадающая с `GetCurrentSession()`, иначе первая;
- при закрытии приложения Windows убирает сессию, `SessionsChanged`/опрос переводят состояние в `unavailable`; приложение снова появилось — сервис подхватывает сессию без перезапуска RoadDeck.

Сценарий «закрыть/открыть Яндекс Музыку» вживую не проверялся, чтобы не закрывать чужой запущенный экземпляр. Логика написана на события менеджера + периодический опрос и покрыта обработкой ошибок.

## 4. Официальный веб-плеер в WebView2

### 4.1. Прототип и результат

Прототип: [`WebView2Probe\Program.cs`](WebView2Probe/Program.cs) (WinForms, `net8.0-windows`, x64, `Microsoft.Web.WebView2` 1.0.4078.44, отдельный профиль `.local\webview2-profile`). Никакого входа, cookies, localStorage и заголовков запросов он не читает и не логирует.

Запуск:

```powershell
$dotnet = "C:\...\roaddeck\tools\dotnet\dotnet.exe"
$dll    = "C:\...\roaddeck\research\music\WebView2Probe\bin\Release\net8.0-windows\WebView2Probe.dll"
Start-Process -FilePath $dotnet -WorkingDirectory "C:\...\roaddeck\research\music" -Wait -ArgumentList @(
  $dll, '--url','https://music.yandex.ru/',
  '--out','logs\webview2\music-yandex-ru.json',
  '--screenshot','logs\webview2\music-yandex-ru.png',
  '--wait','10'
)
```

Результат последнего прогона (лог [`logs/webview2/music-yandex-ru.json`](logs/webview2/music-yandex-ru.json), скриншот [`logs/webview2/music-yandex-ru.png`](logs/webview2/music-yandex-ru.png)):

- навигация `https://music.yandex.ru/` успешна, главный документ — **HTTP 200**;
- итоговый хост `music.yandex.ru`, `document.title = "Яндекс Музыка — собираем музыку и подкасты для вас"`, `readyState = complete`, `lang = ru-RU`;
- браузер WebView2: `159.0.4402.78`, UA `... Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0`;
- чистый профиль не авторизован: на странице виден анонимный лендинг и кнопка **«Войти и слушать без ограничений»**; сам сайт и его рекламный баннер/промо являются частью официальной страницы;
- проверка входа, QR, captcha, собственно воспроизведения и сохранения сессии **не выполнялась** — я не логинился.

![Официальный лендинг Яндекс Музыки в WebView2, чистый профиль](logs/webview2/music-yandex-ru.png)

### 4.2. Ограничения веб-плеера

| Ограничение | Факт / следствие |
|---|---|
| Iframe | В ответе сайта `Content-Security-Policy: ... frame-ancestors 'self'` (полный заголовок — [`logs/13-music-http-headers.txt`](logs/13-music-http-headers.txt)). Вставить `music.yandex.ru` в `<iframe>` внутрь локальной веб-страницы RoadDeck нельзя. Нужен отдельный top-level WebView2-контроллер/окно (как `MusicWindow`) либо внешний браузер. |
| Вход | У WebView2-профиля свои cookies, он не наследует сессию ни Edge, ни установленного Яндекс Музыки. Пользователю нужен ручной вход в открытом окне. Логин может потребовать captcha/QR/подтверждение; это не проверено. |
| Воспроизведение | Не проверено: без входа/подписки плеер не запускался. Аудио должно идти только через официальный сайт, никаких токенов/потоков мы не извлекаем. |
| Кодеки | Проба `canPlayType` в WebView2: MP3, AAC (`mp4a.40.2`), Opus/WebM, Ogg/Vorbis, H.264 — `"probably"`; HLS — `"maybe"`; `MediaSource.isTypeSupported` для AAC и MP3 — `true`. Для Chromium/Edge это ожидаемо. |
| EME/DRM | `requestMediaKeySystemAccess` с аудио-конфигурацией `mp4a.40.2`, `SW_SECURE_CRYPTO` вернул `available` для Widevine и PlayReady, `unavailable:NotSupportedError` для ClearKey. Это только проверка доступности key-system, **не доказательство**, что Яндекс использует EME или что конкретный трек играет. |
| Автоплей | Не проверялся. Chromium требует пользовательского жеста для старта звука; политика автоплея зависит от версии и настроек, обходить её не следует. |
| Реклама/промо | Официальный сайт показывает промо-оверлеи и рекламные баннеры (в первом прогоне был оверлей Яндекс Плюса, в следующих — лендинг с баннером). Это не наша страница; подавлять её скриптами — ломкий вариант. |
| Runtime | Нужен установленный Evergreen WebView2 Runtime (на тестовой машине 159.0.4402.78). Для поставки стоит проверять наличие и предлагать установить Evergreen Bootstrapper; упаковывать Fixed Version в RoadDeck не требуется. |
| Зависимость SDK | `Microsoft.Web.WebView2` 1.0.4078.44 в этом пакете подтягивает и WPF-сборку даже для WinForms; отсюда безобидное MSB3277 (конфликт WindowsBase 4.0/5.0) в основном проекте. В прототипе предупреждение переведено в сообщение; на работу WinForms/WebView2 оно не влияет. |

`MusicWindow.cs` в основном проекте уже реализует правильную схему: отдельный WebView2-профиль, `EnsureCoreWebView2Async`, top-level `Navigate("https://music.yandex.ru/")`, перенаправление `NewWindowRequested` в тот же view для доменов Яндекса и во внешний браузер для остальных. Менять его архитектуру не требуется.

## 5. Сравнение вариантов

| Критерий | A: SMTC + отдельное окно официального веб-плеера (рекомендуется) | B: встроенный веб-плеер как основной + SMTC для управления | C: только открыть сайт в системном браузере / только медиа-клавиши |
|---|---|---|---|
| Метаданные и обложка | Да, проверено: title/artist/album/duration/position/thumbnail | Зависит от того, зарегистрирует ли веб-плеер SMTC-сессию; **не проверено**. Без SMTC — только DOM-скрейпинг, он отклонён | Нет метаданных в RoadDeck |
| Play/Pause/Next/Prev/Seek | Да, через SMTC; Play/Pause/Seek проверены вживую | Только если есть SMTC-сессия; иначе пришлось бы кликать DOM | Нет интеграции (только внешние медиа-клавиши ОС) |
| Авторизация/подписка/оплата | В официальном приложении пользователя; ничего не меняем | Нужно логиниться в отдельном WebView2-профиле; возможны captcha/QR; не проверено | Пользователь сам в браузере |
| Офлайн | Да, если официальное приложение это умеет | Нет (веб-плеер требует сеть) | Нет |
| Звук/DRM/кодеки | Полностью на стороне официального клиента | На стороне WebView2; кодеки есть, EME-доступ есть, реальное аудио не проверено | На стороне браузера |
| Риск поломки | Низкий/средний: зависит от SMTC в Electron-приложении, но это публичный контракт ОС | Средний/высокий: зависит от сайта, логина, политик встраивания, сессий | Низкий, но функциональный минимум |
| Телефон | Полноценно: состояние и команды через локальный сервер | Только если SMTC работает для встроенного плеера | Нет |
| Громкость | Нет per-app; только системная отдельно | Та же проблема | — |

**Итог:** A. Встроенный веб-плеер оставить как дополнительное официальное окно «Открыть плеер» (B-часть уже есть в `MusicWindow`/`/api/player/open`). Если в будущем понадобится управлять именно встроенным плеером, сначала нужно на живом залогиненном профиле проверить, появляется ли его сессия в SMTC и какой у неё AUMID; до этого строить на этом основной сценарий нельзя.

## 6. Контракт для сервера RoadDeck

Основной проект уже имеет `RouteDeck.Core.IMusicService`, `MusicState` и конечные точки `/api/media`, `/api/artwork`, `/api/player/open`. Ниже — контракт, под который сделан адаптер; он не требует новых URL.

### 6.1. Состояние

`AppState.music` (camelCase в JSON; существующие поля `MusicState`):

```json
{
  "available": true,
  "isPlaying": false,
  "title": "Забыть",
  "artist": "mightymason",
  "album": "",
  "durationMs": 101091,
  "positionMs": 982,
  "positionUpdatedAt": 1798629335130,
  "sourceApp": "Яндекс Музыка.exe",
  "sourceLabel": "Яндекс Музыка",
  "isYandex": true,
  "artworkVersion": "5d2141bc016696b8c0d371071ed73e4a227981a0b4343d262b43211db1557a82",
  "artworkUrl": "/api/artwork",
  "canNext": true,
  "canPrevious": true,
  "canPlayPause": true,
  "error": null
}
```

Семантика:

- `available` — найдена сессия Яндекса и состояние прочитано; `isPlaying` — только `PlaybackStatus.Playing`.
- `positionUpdatedAt` — Unix ms, на который вычислена `positionMs`; пока `isPlaying`, клиент добавляет прошедшее время и зажимает в `[0, durationMs]`. Если `durationMs == 0`, прогресс не рисуется.
- `artworkUrl` — относительный путь `/api/artwork` (без токена); клиент добавляет `?k=<token>&v=<artworkVersion>`, как уже делает `withKey` в основном UI. `artworkVersion` — SHA-256 обложки в hex, служит cache-buster. Байты отдаёт существующий `GET /api/artwork`.
- `sourceApp` — реальный AUMID (`Яндекс Музыка.exe`), `sourceLabel` — «Яндекс Музыка», `isYandex` — `true`; для не-Яндекс сессий ничего не подменяем (сервис их не выбирает).
- `canNext`/`canPrevious`/`canPlayPause` — флаги `PlaybackControls`; `false` не гарантирует, что команда не сработает, но UI может их использовать для дизейбла.
- `error` — `null` в норме; строка при ошибке доступа/чтения или при отклонённой команде. В существующем `WebServer` `ok = string.IsNullOrEmpty(music.Error)`.
- **`status`**: сервисный снимок `MusicSnapshot` содержит нормализованный `status` (`playing`, `paused`, `stopped`, `opened`, `changing`, `closed`, `unavailable`, `error`), но в текущей `RouteDeck.Core.MusicState` такого поля ещё нет. Рекомендую добавить `public string Status { get; set; } = "unavailable";` и маппить `Status = s.Status`; это аддитивно и не ломает текущий UI. Адаптер в этой поставке скомпилирован с текущей `MusicState` без `status`.

`source` у `MusicSnapshot` — фиксированное `"yandex-music"`; в существующем `MusicState` эту роль играют `sourceApp`/`sourceLabel`.

### 6.2. Команды

`POST /api/media?k=<token>` (уже есть; авторизация через `k`, `X-RouteDeck-Key` или Bearer):

```json
{ "action": "toggle" }
{ "action": "play" }
{ "action": "pause" }
{ "action": "next" }
{ "action": "previous" }
{ "action": "seek", "positionMs": 30000 }
```

Ответ:

```json
{ "ok": true, "music": { "...": "тот же объект MusicState после команды" } }
```

- `toggle` → `PlayPauseAsync()`, `play` → `PlayAsync()`, `pause` → `PauseAsync()`, `next` → `NextAsync()`, `previous` → `PreviousAsync()`, `seek` → `SeekAsync(TimeSpan.FromMilliseconds(positionMs))`.
- Если команда отклонена/сессии нет — HTTP по-прежнему 200, но `ok=false` и `music.error` содержит понятное сообщение; UI уже показывает `music.error` тостом. Неизвестное действие валидируется в `WebServer` и даёт 400.
- После успешной команды адаптер до ~700 мс опрашивает состояние, чтобы вернуть в ответе уже изменившийся статус/позицию. Если приложение отвечает дольше, следующий WebSocket-кадр всё равно догонит.
- `seek` в пределах таймлайна; сервис сам зажимает значение. Для `seek` без `positionMs` адаптер вернёт ошибку.

### 6.3. Обложка и открытие плеера

- `GET /api/artwork?k=<token>` → `image/png` или `image/jpeg` из `MusicSnapshot.ArtworkBytes` (существующий endpoint уже отдаёт bytes + Content-Type). Кэширование — `private, max-age=600`; в сервисе кэш обложки в памяти по ключу `title|artist|album`, максимум 4 МиБ.
- `POST /api/player/open?k=<token>`, тело `{}` → `MusicWindow` (top-level WebView2, `https://music.yandex.ru/`); если UI не запущен, существующий fallback откроет системный браузер.
- Состояние доставляется существующим `/ws?k=<token>` в конверте `{type:"state", data: AppState}` (рассылка каждые ~200 мс) и `GET /api/state`; отдельный SSE/эндпоинт не нужен.
- **Громкости в контракте нет** — см. §3.6.

## 7. Архитектура и интеграция

```text
Официальное приложение Яндекс Музыка (звук, вход, подписка, офлайн)
                  │  Windows SMTC
                  ▼
roaddeck\research\music\RoadDeck.Music\YandexMusicService
   • polling 750 мс + события SMTC
   • метаданные/таймлайн/обложка/статус/флаги
   • Try*-команды, без сети и без токенов
                  │  IMusicService (адаптер SmtcMusicService)
                  ▼
RouteDeck.AppHost → WebServer (/api/media, /api/artwork, /ws) → браузер/телефон
                  │
                  └─ MusicWindow (WebView2) → https://music.yandex.ru/  [официальный сайт]
```

### Что уже готово в `research\music`

| Файл | Назначение |
|---|---|
| [`RoadDeck.Music\YandexMusicService.cs`](RoadDeck.Music/YandexMusicService.cs) | Рабочий класс-сервис SMTC. События `NowPlayingChanged`, `StateChanged`, `SnapshotChanged`; методы `StartAsync`, `GetSnapshotAsync`, `RefreshAsync`, `PlayPauseAsync`, `PlayAsync`, `PauseAsync`, `NextAsync`, `PreviousAsync`, `SeekAsync(TimeSpan)`, `StopAsync`, `DisposeAsync`. Поля снимка: `Available`, `IsPlaying`, `Status`, `Title`, `Artist`, `Album`, `DurationMs`, `PositionMs`, `PositionUpdatedAt`, `Source`, `SourceApp`, `SourceLabel`, `IsYandex`, `CanPlayPause`, `CanNext`, `CanPrevious`, `ArtworkBytes`/`ArtworkMime`/`ArtworkVersion`/`ArtworkDataUrl`, `Error`, `CapturedAt`. |
| [`RoadDeck.Music\MusicContracts.cs`](RoadDeck.Music/MusicContracts.cs) | `MusicSnapshot`, `MusicStatuses`, `YandexMusicOptions`. `ArtworkBytes` исключён из прямого JSON (`[JsonIgnore]`), `ArtworkDataUrl` — удобный data URL; для API рекомендуется URL `/api/artwork`, а не base64 в каждом кадре. |
| [`RoadDeck.Music\RoadDeck.Music.csproj`](RoadDeck.Music/RoadDeck.Music.csproj) | Точная проверенная Windows-TFM конфигурация. |
| [`Integration\SmtcMusicService.cs`](Integration/SmtcMusicService.cs) | Drop-in реализация текущего `RouteDeck.Core.IMusicService` (`Snapshot()`, `ExecuteAsync(action, positionMs)`, `GetArtworkAsync()`). Сама запускает сервис в фоне из конструктора (потому что `MusicFactory.Create` синхронный), маппит `MusicState`, ставит `ArtworkUrl="/api/artwork"`, возвращает `Error` при отказе команды. |
| [`SmtcProbe\Program.cs`](SmtcProbe/Program.cs) | Консольный прототип: `--list`, снимок, `--json`, `--watch`, `--command`, `--out`, `--artwork-dir`. |
| [`WebView2Probe\Program.cs`](WebView2Probe/Program.cs) | WinForms-прототип загрузки сайта, снятия скриншота и проверки кодеков/EME. |
| [`AdapterSmoke\Program.cs`](AdapterSmoke/Program.cs) | Smoke-тест адаптера; проект компилирует адаптер с **настоящими** `src\RouteDeck\Core\MusicContracts.cs` и `Models.cs` (ссылка, без их изменения). |

### Шаги в основном проекте (не выполнялись мной)

1. В `src\RouteDeck\RouteDeck.csproj` поменять TFM и добавить свойства:

   ```xml
   <TargetFramework>net8.0-windows10.0.19041.0</TargetFramework>
   <SupportedOSPlatformVersion>10.0.19041.0</SupportedOSPlatformVersion>
   <WindowsSdkPackageVersion>10.0.19041.56</WindowsSdkPackageVersion>
   ```

   и обеспечить доступность `Microsoft.Windows.SDK.NET.Ref` 10.0.19041.56 в `RestoreSources` (например, добавить `..\..\research\music\.packages` или скопировать `.nupkg` в `vendor\nuget`). **Новый `PackageReference` для SMTC не нужен.** Существующий `Microsoft.Web.WebView2` 1.0.4078.44 остаётся.
2. Скопировать `RoadDeck.Music\YandexMusicService.cs` и `MusicContracts.cs` в основной проект (namespace `RoadDeck.Music`) либо подключить `ProjectReference` на `research\music\RoadDeck.Music\RoadDeck.Music.csproj` (для продакшена лучше скопировать файлы).
3. Скопировать `Integration\SmtcMusicService.cs` в `src\RouteDeck\Core\` (namespace `RouteDeck.Core`, нужен `using RoadDeck.Music;`).
4. В `MusicFactory.Create(...)` вернуть `new SmtcMusicService()` вместо `new NullMusicService()`. `AppHost` уже вызывает `Music.DisposeAsync()` и `Music.Snapshot()`, менять его API не нужно.
5. При желании добавить `Status` в `MusicState` и маппинг в адаптере (см. §6.1).
6. Проверить на живом приложении: `dotnet build` с Windows SDK; запустить RoadDeck; в Яндекс Музыке поставить трек; `GET /api/state` — `music.available=true`, title/artist/artwork; `POST /api/media {"action":"toggle"}`; `/api/artwork`; закрыть/открыть Яндекс Музыку; несколько сессий (если пользуетесь встроенным окном).

Текущий `src` на момент отчёта ещё не содержит `SmtcMusicService` и имеет TFM `net8.0-windows`; это работа интегратора, не моя зона.

## 8. Запуск прототипов

Все команды — из `roaddeck\research\music`. В этой лаборатории политика выполнения PowerShell запрещает `.ps1`, поэтому использовался `-ExecutionPolicy Bypass`. Скрипт сборки сам задаёт локальные `DOTNET_CLI_HOME`, `NUGET_PACKAGES`, `TEMP`, `APPDATA` внутри `research\music\.local` и использует `tools\dotnet\dotnet.exe` + офлайн-фид `.packages` через `NuGet.Config`.

```powershell
cd C:\Users\Blufuf\Documents\deepseek-harness\default-workspace\roaddeck\research\music

# сборка (первый запуск также делает restore из .packages)
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 SmtcProbe\SmtcProbe.csproj
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 WebView2Probe\WebView2Probe.csproj
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 AdapterSmoke\AdapterSmoke.csproj

$root   = Resolve-Path ..\..
$dotnet = Join-Path $root "tools\dotnet\dotnet.exe"
$smtc   = Join-Path $PWD "SmtcProbe\bin\Release\net8.0-windows10.0.19041.0\SmtcProbe.dll"

# SMTC
& $dotnet $smtc --list
& $dotnet $smtc
& $dotnet $smtc --json --artwork-dir logs\artwork
& $dotnet $smtc --watch 5
& $dotnet $smtc --command toggle
& $dotnet $smtc --command seek --position-ms 30000

# адаптер
& $dotnet (Join-Path $PWD "AdapterSmoke\bin\Release\net8.0-windows10.0.19041.0\AdapterSmoke.dll")

# WebView2 (WinExe, поэтому Start-Process -Wait)
$wv = Join-Path $PWD "WebView2Probe\bin\Release\net8.0-windows\WebView2Probe.dll"
Start-Process -FilePath $dotnet -WorkingDirectory $PWD -Wait -ArgumentList @(
  $wv, '--url','https://music.yandex.ru/',
  '--out','logs\webview2\music-yandex-ru.json',
  '--screenshot','logs\webview2\music-yandex-ru.png',
  '--wait','10','--nav-timeout','45','--hard-timeout','100'
)
```

**Почему через `dotnet <dll>`, а не `SmtcProbe.exe`:** apphost, сгенерированный SDK, ищет глобальный .NET runtime и в этой лаборатории его не находит (`You must install .NET`). Проект использует локальный runtime из `tools\dotnet`; запуск через `tools\dotnet\dotnet.exe <dll>` работает без установки в систему.

`SmtcProbe --command ...` печатает состояние до/после, ждёт 1.5 с, затем выводит `final_status`. Коды возврата: `0` — успех/сессия найдена, `2` — сессии нет или команда отклонена, `1` — исключение. `--watch` показывает события `nowPlayingChanged`/`stateChanged`/`snapshotChanged`.

## 9. Логи и доказательства

| Файл | Что подтверждает |
|---|---|
| [`logs/01-smtc-list-before.txt`](logs/01-smtc-list-before.txt) | Полный список SMTC-сессий: AUMID `Яндекс Музыка.exe`, Paused, title/artist, доступные контролы, таймлайн. |
| [`logs/03-smtc-snapshot-yandex.txt`](logs/03-smtc-snapshot-yandex.txt) | Снимок через `YandexMusicService`: 37622 B PNG, version, can-флаги. |
| [`logs/04-smtc-snapshot-yandex.jsonlog.txt`](logs/04-smtc-snapshot-yandex.jsonlog.txt) | Тот же снимок в JSON. |
| [`logs/05-smtc-watch-4s.txt`](logs/05-smtc-watch-4s.txt) | События сервиса и финальный `unavailable` при остановке. |
| [`logs/06-command-pause-noop.txt`](logs/06-command-pause-noop.txt) | `pause` на паузе → `result=True`, без изменений. |
| [`logs/07-command-play.txt`](logs/07-command-play.txt) | `play` → `playing`, позиция экстраполируется. |
| [`logs/08-command-pause-restore.txt`](logs/08-command-pause-restore.txt) | `pause` → `paused`. |
| [`logs/10-late-seek-concurrent-playback.txt`](logs/10-late-seek-concurrent-playback.txt) | **Поздний прогон** во время уже игравшего трека «No Limit»: `seek` вернул `True`, позиция изменилась (14.5→1.7 с). Не относится к исходному контролируемому тесту на паузе. |
| [`logs/11-smtc-final-state.txt`](logs/11-smtc-final-state.txt) | Итог первого контролируемого прогона: `paused`, «Забыть», 982 мс — восстановлено. |
| [`logs/12-adapter-smoke.txt`](logs/12-adapter-smoke.txt) | **Поздний smoke-тест адаптера** с настоящим `IMusicService`: `Available=true`, `/api/artwork`; `pause` в этот момент реально остановил игравший трек. Первый запуск на паузе (no-op) тоже прошёл, но его лог был перезаписан. В этом позднем прогоне после `pause` обложка пропала (`artwork=none`, `ArtworkVersion=""`) — см. риск 11. |
| [`logs/13-music-http-headers.txt`](logs/13-music-http-headers.txt) | HTTP 200 для `.ru`/`.com`, CSP `frame-ancestors 'self'`. |
| [`logs/webview2/music-yandex-ru.json`](logs/webview2/music-yandex-ru.json) | Загрузка сайта в WebView2, UA, заголовок, кодеки/EME, события навигации; без cookies/токенов. |
| [`logs/webview2/music-yandex-ru.png`](logs/webview2/music-yandex-ru.png) | Скриншот анонимного официального лендинга; личных данных и QR нет. |
| [`logs/artwork/cover-5d2141bc016696b8.png`](logs/artwork/cover-5d2141bc016696b8.png) | Пример обложки, полученной SMTC (150×150 PNG). |

В логах нет паролей, cookies, заголовков авторизации, QR-кодов и локальных путей к аккаунту. Название трека/исполнитель — публичные метаданные текущего трека в тестовой сессии.

**Примечание о конкурентном доступе.** Во время финальной регрессии (после завершения контролируемых Play→Pause→Seek на «Забыть») в Яндекс Музыке параллельно заиграл трек «No Limit» — видимо, кто-то из команды/пользователь начал слушать музыку. Мой финальный smoke-тест адаптера в этот момент отправил `pause` и на несколько секунд остановил воспроизведение; затем состояние снова стало `playing` (последняя проверка — позиция ~60 с). Поэтому файлы `logs/10-late-seek-concurrent-playback.txt` и `logs/12-adapter-smoke.txt` относятся к позднему, а не к исходному контролируемому прогону. В `AdapterSmoke\Program.cs` теперь команда `pause` пропускается, если сессия играет; после этого я не отправлял команд, меняющих воспроизведение. Чуть позже Яндекс Музыка была закрыта не мной — текущая сессия отсутствует.

## 10. Лицензии, законность, безопасность

- **Только публичные интерфейсы:** Windows SMTC (ОС) и официальный сайт/приложение Яндекс Музыки. Сервис не делает HTTP-запросов к Яндексу, не читает токены, cookies, конфиги аккаунта, не скачивает аудио, не обходит DRM и не управляет подпиской.
- **Звук** идёт только через официальный клиент/сайт; для веб-плеера пользователь сам входит в свой аккаунт. Отсутствие подписки означает только то, что официальный клиент/сайт сам ограничит воспроизведение; RoadDeck это не обходит.
- **Пакеты:** `Microsoft.Windows.SDK.NET.Ref` и `Microsoft.Web.WebView2` используются по лицензиям Microsoft (Windows SDK / WebView2 SDK); исходники и лицензии — в составе пакетов. Код прототипов написан для RoadDeck.
- **Контент Яндекса:** метаданные и обложки отображаются в личном интерфейсе пользователя; не выкладывать их как отдельный публичный сервис и не распространять контент Яндекса. Условия использования Яндекс Музыки применяются к использованию сайта/приложения.
- **Cookies WebView2** находятся в отдельном профиле `MusicProfileDir` (`%LOCALAPPDATA%\RoadDeck\WebView2Music`). Его нужно считать чувствительным: не логировать, не синхронизировать, не позволять читать из телефонного API, ограничить правами пользователя. В прототипе профиль лежит в `research\music\.local\webview2-profile` и после теста удаляется.
- **Локальный API** уже защищён ключом (`k`/заголовок/Bearer). Не отдавайте `/api/artwork` и `/ws` без авторизации; телефонный интерфейс не должен получать cookies/токены.
- **Скрипты в MusicWindow:** основной код уже ограничивает `NewWindowRequested` доменами Яндекса/Ястатик; рекомендую сохранять allowlist и в будущем не добавлять инъекцию JS в страницу для обхода логина/DRM/рекламы.

## 11. Риски и что осталось непроверенным

1. **Next/Previous не проверены вживую** — из-за риска изменить очередь пользователя. Код и флаги контролов готовы; перед релизом стоит проверить на тестовом аккаунте/плейлисте.
2. **Вход и воспроизведение в WebView2 не проверены.** Лендинг открывается, но Passport может блокировать встроенный браузер/captcha, а подписка и доступность треков зависят от аккаунта. Для варианта A это не блокер: основной плеер — установленное приложение.
3. **SMTC-сессия встроенного веб-плеера не подтверждена.** Если понадобится управлять именно им, сначала проверьте `SmtcProbe --list` при игре из `MusicWindow` на залогиненном профиле; если AUMID не содержит `yandex`/`Яндекс Музыка`, добавьте его в `YandexMusicOptions`.
4. **Не проверены холодный старт и закрытие Яндекс Музыки.** Логика `SessionsChanged` + опроса к этому готова, но живой тест не проводился, чтобы не трогать работающее приложение пользователя.
5. **Альбом может быть пустым** (`AlbumTitle` для этого Electron-приложения пришёл пустым). UI должен корректно скрывать пустую строку; для названия/исполнителя также нужен fallback.
6. **Громкость per-app недоступна** штатными средствами. Не обещать слайдер громкости в UI.
7. **Зависимость от версии Electron/Яндекс Музыки.** SMTC в Chromium-приложении — публичный механизм, но будущие версии могут изменить набор полей/команд. Нужна деградация до `unavailable` без падения RoadDeck (уже предусмотрено).
8. **Сетевой/офлайн restore.** В этой среде `api.nuget.org` недоступен; для сборки нужен Windows SDK targeting pack в локальном фиде. На машине пользователя при обычном интернете restore с nuget.org сработает и без локального пакета. Для воспроизводимой лабораторной сборки используйте `.packages`/`NuGet.Config`.
9. **Минимальная ОС.** Windows-TFM 10.0.19041.0 требует Windows 10 2004+; проверено на Windows 10 19045, не проверялось на 19041 и Windows 11.
10. **Политики Яндекса и сайта могут измениться.** Официальный сайт может добавить новые проверки входа, рекламу, закрыть iframe (уже закрыт) или изменить регистрацию медиа-сессий. Поэтому основной канал — установленный клиент и SMTC, а не парсинг сайта.
11. **Обложка при смене статуса.** В позднем прогоне [`logs/12-adapter-smoke.txt`](logs/12-adapter-smoke.txt) сразу после `pause` SMTC вернул `Thumbnail=null`, и `artwork` стал пустым. В сервис добавлено правило: для того же трека сохранять последнюю обложку, если `Thumbnail` временно отсутствует; для нового трека кэш сбрасывается. Этот фикс собран, но **не перепроверен в рантайме**: Яндекс Музыка была закрыта до повторного теста паузы. Нужно проверить, что обложка больше не мигает/не исчезает при Play→Pause.

## 12. Мини-пример использования сервиса

```csharp
using RoadDeck.Music;

await using var music = new YandexMusicService();
music.NowPlayingChanged += (_, s) =>
    Console.WriteLine($"Now: {s.Title} — {s.Artist}; status={s.Status}");
music.StateChanged += (_, s) =>
    Console.WriteLine($"State: available={s.Available}, art={s.ArtworkVersion[..Math.Min(8, s.ArtworkVersion.Length)]}");

await music.StartAsync();                 // запрос SMTC + первичное чтение + polling
var snapshot = await music.GetSnapshotAsync();

if (snapshot.Available)
{
    // байты обложки и готовый data URL (для API лучше отдать байты через /api/artwork)
    byte[]? artwork = snapshot.ArtworkBytes;
    string dataUrl = snapshot.ArtworkDataUrl;

    bool paused = await music.PlayPauseAsync();
    bool sought = await music.SeekAsync(TimeSpan.FromSeconds(30));
    bool next = await music.NextAsync();
}
```

Для интеграции в существующий сервер используйте не этот пример напрямую, а [`Integration\SmtcMusicService.cs`](Integration/SmtcMusicService.cs) — он уже реализует `IMusicService` и возвращает `MusicState`, который ждёт текущий `WebServer`.

## 13. Ссылки

- Windows SMTC для .NET: `Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager` / `...Session` (локальная документация в `Microsoft.Windows.SDK.NET.xml`).
- WebView2: <https://learn.microsoft.com/microsoft-edge/webview2/>.
- Яндекс Музыка: <https://music.yandex.ru/>.
- `Microsoft.Windows.SDK.NET.Ref` targeting pack: <https://aka.ms/WinSDKProjectURL>; лицензия: <https://aka.ms/WinSDKLicenseURL>.
- WebView2 SDK package: NuGet `Microsoft.Web.WebView2` 1.0.4078.44 (локальная копия в `.packages` и `vendor\nuget`).
