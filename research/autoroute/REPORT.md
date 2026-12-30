# Авто-маршрут по активному заказу ETS2 и перестройка после телепорта — отчёт

Зона: `src\RouteDeck\**` (C#), `runtime\map-service\roaddeck-map.mjs`,
`runtime\map-service\roaddeck-map-service.mjs`, `research\autoroute\**`.
`web\**`, `data\maps\**`, `native\**`, установленное приложение и плагин не менялись,
игра не перезапускалась. Тестовые экземпляры запускались только на портах 17343/17344
и были остановлены скриптом.

Итог: **сборка Release успешна (0 ошибок), 17 unit/HTTP-тестов и 34 e2e-проверки прошли**
(повторяемо, см. «Как воспроизвести»). Реальный ETS2 с живым мостом не проверялся —
телеметрия подавалась UDP-пакетами в точном формате моста (`ROUTEDECK_TELEMETRY {json}`).

---

## 1. Что сделано

### 1.1. Сайдкар: разрешение пункта назначения заказа

**`RoadDeckMap.resolveJobDestination({ cityId, cityName, company, companyId })`**
(`roaddeck-map.mjs`, строки ~274–375) → `Place | null`; в результат добавляется
`resolvedBy: "company" | "city"`.

Порядок разрешения:

1. Город: по `cityId` (exact token, затем нормализованный token, затем Name/Native/Token,
   русские экзонимы, затем поиск только среди городов); если не найден — по `cityName`.
   Поддерживаются `city:duisburg`, `DUISBURG`, `Duisburg`, `Gdańsk`, `Гданьск`,
   `Frankfurt am Main` → `frankfurt`.
2. Компания в этом городе (сравнение по `cityToken`):
   - сначала `companyId` (SCS `destination_company_id`) **только с кодами** компании
     (`code` / `companyCode`);
   - затем `company` (имя из телеметрии) с `name` / `code` / `companyCode` / `company`;
   - нормализация: lower-case, снятие диакритики (NFD, `ё→е`), любые пробелы/пунктуация
     схлопываются; второй проход игнорирует пробелы (`ITC C` = `ITCC`).
   - если в городе несколько депо одной компании — выбирается ближайшее к центру города,
     затем по порядку каталога (детерминированно).
3. Если компании в городе нет — сам город (`city:<token>`).
4. Если каталог городов не знает `cityId`, но в POI есть компании с таким `cityToken` —
   компания всё равно ищется по этому токену.
5. Иначе `null`.

**`GET /job-destination`** (`roaddeck-map-service.mjs`, ~строка 290) —
`?cityId=&company=&cityName=&companyId=` (алиасы `destCityId`, `destCompany`, `destCity`,
`destCompanyId`). Ответ 200 — `Place` (контракт `/place` + `resolvedBy`, `code`,
`cityToken`, ...). Все параметры пустые → **400** `{"error":"at least one of cityId, ..."}`
Не найдено → **404** `{"error":"job destination not found on the map (cityId=..., ...)"}`.
Другой метод → 405. `/search` и `/place` не менялись.

Важные находки на реальных данных (`data\maps\local_ets2`):

- В Duisburg компания `ITCC` лежит в POI как **`company:355` «Liebherr» с кодом `itcc`**
  (`x=-14058, z=-8318`). Поэтому `company` из телеметрии сравнивается и с кодом: запрос
  `cityId=duisburg&company=ITCC` (без `companyId`) уже даёт `company:355`.
- В Берлине есть `Sanbuilders [sanbuild_win]` (`company:82`) и `HOCHTIEF [sanbuilders]`
  (`company:109`). Если `companyId=sanbuilders` сравнивать с именами, выбирается не тот
  бренд — поэтому `companyId` матчится только по кодам (есть регрессионный тест).
- `Tradeaux` в Берлине на этой карте нет (код `tradeaux` — это `Kuehne + Nagel International`
  в других городах), поэтому демо-заказ «Гданьск → Берлин / Tradeaux» разрешается в
  **`city:berlin`** (резервный вариант «город»), как и требует задача.
- Мост уже отправляет `destCompanyId` (см. `native\src\telemetry\telemetry_format.cpp`),
  но `TelemetryService` его не читал. Теперь читается (см. ниже), и при наличии
  `destination_company_id` именно он определяет компанию.

### 1.2. C#: IRouter и реализация

- `IRouter.ResolveJobDestinationAsync(JobState job, CancellationToken ct)` (`Core\Routing.cs:14`).
- `UnavailableRouter` → `null`; `LocalRouter` → делегирование; `NodeMapClient` →
  `GET /job-destination?cityId=...&company=...&cityName=...&companyId=...`
  (`NodeMapClient.cs:258`). 404/400 → `null` + предупреждение в лог, остальные ошибки —
  исключение с текстом `error` из сайдкара. Если все четыре поля пусты, HTTP не делается.
- `JobState.DestCompanyId` (новое опциональное поле, `Models.cs:16`) парсится из
  `destCompanyId` / `destinationCompanyId` (`TelemetryService.cs:276`). Копируется в `Clone()`.
- `Place`: добавлены опциональные `Code`, `CityToken`, `ResolvedBy` (`Models.cs:92–97`),
  чтобы они доходили до `navigation.destination` (иначе `NodeMapClient` их терял).
- `NavigationState`: добавлены опциональные `Source` (`manual` | `job`), `Trigger`
  (`manual` | `job` | `reroute`), `JobKey`, `Origin` (`[x, z]` игровых метров, откуда
  считался маршрут) (`Models.cs:132–139`). Существующие поля и JSON-контракт не менялись.

### 1.3. NavigationService: логика (Core\Routing.cs)

- **Ключ заказа** `JobKeyOf(job)`: `sourceCityId|destCityId|cargo|destCompanyId|destCompany|
  sourceCity|destCity` (id — lower-case, trim). `null` для неактивного заказа.
- **Авто-маршрут** (`TryAutoRouteForJobAsync`): при каждом тике монитора читается снимок
  телеметрии; если ключ активного заказа изменился и не подавлен — разрешается пункт
  назначения и строится маршрут от текущей позиции (`source="job"`, `trigger="job"`).
  Ключ запоминается **до** запроса к сайдкару → не более одного запуска на заказ; на каждом
  200/500-мс тике повторно не запускается.
- **Ручной выбор** (`POST /api/route` → `SetDestinationAsync`): `source="manual"`,
  `trigger="manual"`. Авто-маршрут для того же ключа заказа его не перезаписывает
  (ключ уже обработан). Новый/изменённый заказ снова строит авто-маршрут — в том числе
  поверх ручного (по требованию «при смене заказа новый авто-маршрут снова должен
  построиться»).
- **Отмена** (`POST /api/route/cancel` → `Cancel()`): если заказ активен, его ключ
  запоминается в `suppressedJobKey`; для этого ключа авто-маршрут не создаётся, пока ключ
  не изменится. Когда заказ становится неактивным, ключ и подавление сбрасываются (тот же
  заказ, взятый заново, маршрутизируется). Действующий активный маршрут при завершении
  заказа сам не отменяется.
- **Телепорт** (`CheckTeleportAsync`): между тиками монитора (500 мс) сравниваются
  `X/Z` из телеметрии; скачок **> 500 мировых метров** при активном маршруте (или пока
  маршрут строится) → запоминается новая позиция как последняя и ставится дебаунс
  **1,5 с**. По истечении — перестройка к тому же `destination` от **свежей** позиции
  (`trigger="reroute"`, `source` сохраняется: `job`/`manual`). Один скачок — одна
  перестройка; повторного срабатывания нет, т.к. новая позиция уже отмечена последней;
  при новом скачке дебаунс перезапускается на новой позиции. Пауза игры не мешает:
  используется последний снимок телеметрии с `HasPosition`. Если во время дебаунса
  маршрут отменён/ошибка — перестройка не запускается. Если старт нового маршрута
  (новый заказ/ручной выбор/reroute) пришёлся на скачок, стартовая позиция сразу
  записывается как последняя — лишней перестройки нет.
- **Потокобезопасность/асинхронность**: общий `_gate`; каждый запрос маршрута
  отменяет предыдущий `_routeCts` и получает номер `_seq`; результат/ошибка старого
  запроса игнорируется, если `_seq` уже изменился (ручной выбор, отмена, новый заказ).
  Построение маршрута идёт вне блокировки; предусловия «нет позиции / карта недоступна»
  дают прежние тексты ошибок.
- `Follow` сохраняется во всех новых состояниях (авто, reroute, ошибки, `routing`).
  Во время перестройки состояние: `active=false`, `status="routing"`, затем `active=true`,
  `status="ready"`, новый `route` — фронтенд видит обычное обновление состояния/WS.

### 1.4. AppHost: фоновый монитор

`AppHost.StartAsync` (`AppHost.cs:90–91`) после старта телеметрии/демо запускает
`NavigationMonitorAsync` на `CancellationTokenSource`, связанном с токеном запуска:
сразу первый тик, затем каждые **500 мс** (`NavigationMonitorIntervalMs`) вызывается
`Navigation.MonitorTickAsync(ct)`. Ошибки логируются и не роняют цикл. В
`DisposeAsync` монитор отменяется и ожидается (до 2 с), затем `Navigation.Dispose()`
отменяет незавершённое построение; после этого останавливаются сервер/сайдкар.

### 1.5. Дев-опция `--telemetry-port`

Добавлена опциональная CLI-опция `--telemetry-port <port>` (`LaunchOptions.TelemetryPort`,
`TelemetryService.TelemetryPort`, по умолчанию **48156** как раньше; `server.telemetryPort`
в `/api/state` отражает фактический порт). Причина: во время тестов **запущенный
установленный RouteDeck (PID 18564, `%LOCALAPPDATA%\Programs\RouteDeck`) уже держит
127.0.0.1:48156 и 48152**, поэтому не-демо экземпляр не может забиндить 48156 и пишет
`UDP-порт 48156 недоступен (AddressAlreadyInUse)`. Опция позволяет запускать дев-экземпляр
рядом с установленным и тестировать UDP-путь (в e2e использован порт 48166; пакеты
отправлялись туда же). На поведение по умолчанию опция не влияет.

---

## 2. Как проверено

Окружение сборки: `tools\dotnet\dotnet.exe build src\RouteDeck\RouteDeck.csproj -c Release`
с `DOTNET_CLI_HOME=tools\dotnet-home`, `NUGET_PACKAGES=tools\nuget-packages`,
`DOTNET_ROOT=tools\dotnet`, `TEMP/TMP/APPDATA` — локальные (иначе первый запуск dotnet
падает на `C:\Users\Blufuf\.dotnet` / `C:\Temp\MSBuildTemp`). Всё это инкапсулировано в
`research\autoroute\build-and-test.ps1`.

- Сборка: **успешно, 0 ошибок**; предупреждения только прежние (MSB3277 WindowsBase,
  WFAC010 app.manifest; при инкрементальной сборке — одно WFAC010).
- `research\autoroute\resolver.test.mjs` (node:test, реальный `data\maps` + HTTP к
  реальному сайдкару на эфемерном порту): **17/17 pass** — кейсы Duisburg/ITCC,
  разборчивость `companyId` vs имя (Берлин), регистр/пробелы/диакритика, `city:`-префикс,
  экзонимы, fallback на город, отсутствие компании, 400/404/405, неизменность `/place`.
  Вывод: `resolver-test-output.txt`.
- `research\autoroute\e2e-autoroute.mjs` (сам запускает `RouteDeck.exe --server-only` на
  17343/17344, сам останавливает; читает `/api/state`, `/api/log` не нужен — считает
  строки `Маршрут построен (` и `Телепорт:` в `logs\route-deck.log`): **34/34 pass**.
  Вывод: `e2e-output.txt` / `build-and-test-output.txt`, логи: `e2e-demo-log.txt`,
  `e2e-live-log.txt`.

Ключевые результаты e2e (последний прогон):

| Проверка | Результат |
|---|---|
| (a) demo, активный заказ «Гданьск → Берлин» без ручного POST | `active=true`, `destination=city:berlin` «Berlin», `source=job`, `trigger=job`, `jobKey=||Электрооборудование||Tradeaux|Гданьск|Берлин`; маршрут 523,3 км, 1094 точки |
| (a) отсутствие повторных построений при неизменном заказе | счётчик построений 1 → 1 за 2,6 с |
| (b) ручной `POST /api/route` (Дрезден) | `source=manual`, `trigger=manual`, `destination=city:dresden`; за 2,6 с не перезаписан, построений 2 → 2 |
| (c) `POST /api/route/cancel` для текущего заказа | `active=false`, `destination=null`; за 2,6 с маршрут не вернулся, построений 2 → 2 |
| (d) live, UDP: Франкфурт → Дуйсбург, `destCompany=ITCC`, `destCompanyId=itcc` | авто-маршрут: `destination=company:355` «Liebherr» (`resolvedBy=company`, `code=itcc`), `source=job`, `origin=[-6983.7, 1597.0]`, 262,0 км; `telemetry.job.destCompanyId=itcc` |
| (d) неизменный заказ/позиция | построений 1 → 1 за 2,6 с |
| (d) телепорт ~20,2 км (`paused:true`) | через 1,98 с после скачка `trigger=reroute`, `source=job`, тот же `destination`/`jobKey`; старт новой геометрии `[14.0737, 49.9409]`, 707,5 км (было `[8.3880, 50.2650]`, 262,0 км); построений 1 → 2 |
| (d) отсутствие зацикливания после телепорта | построений 2 → 2 за 3,2 с; строка «Телепорт: позиция изменилась…» одна |
| смена заказа (Берлин/`HOCHTIEF`, `companyId=sanbuilders`) | новый авто-маршрут `company:109` «HOCHTIEF», `company:82` «Sanbuilders» не выбран; +1 построение |
| отмена для текущего заказа (live) | за 2,6 с не вернулся; построений без изменений |
| новый ключ заказа после отмены (Кёльн/ITCC) | авто-маршрут `company:341` «ITCC» · Köln построен снова |
| ручной маршрут (live) | `source=manual`; за 2,4 с не перезаписан |
| телепорт при ручном маршруте | `trigger=reroute`, `source=manual`, `destination=city:dresden` сохранён, новая геометрия (476,3 км), +1 построение; за 3,2 с больше нет |
| телепорт + смена заказа одним пакетом | один авто-маршрут от новой позиции (Дрезден, 152,3 км), `trigger=job`; за 3,2 с лишнего reroute нет |

Выдержка из лога live-прогона (`e2e-live-log.txt`):

```
[INF] Маршрут построен (job/job): «Liebherr» · Duisburg, 262,0 км, из [-6983,7, 1597,0].
[INF] Телепорт: позиция изменилась на 20224 м; перестроение маршрута через 1,5 с.
[INF] Телепорт: перестраиваю маршрут из [13016,3, 4597,0] к «Liebherr».
[INF] Маршрут построен (job/reroute): «Liebherr» · Duisburg, 707,5 км, из [13016,3, 4597,0].
[INF] Маршрут построен (job/job): «HOCHTIEF» · Berlin, 339,6 км, из [13016,3, 4597,0].
[INF] Маршрут построен (job/job): «ITCC» · Köln, 611,7 км, из [13016,3, 4597,0].
[INF] Маршрут построен (manual/manual): «Dresden» · Dresden, 147,3 км, из [13016,3, 4597,0].
[INF] Телепорт: позиция изменилась на 20224 м; перестроение маршрута через 1,5 с.
[INF] Телепорт: перестраиваю маршрут из [-6983,7, 1597,0] к «Dresden».
[INF] Маршрут построен (manual/reroute): «Dresden» · Dresden, 476,3 км, из [-6983,7, 1597,0].
[INF] Маршрут построен (job/job): «Dresden» · Dresden, 152,3 км, из [18016,3, -3403,0].
```

После тестов: запущен только установленный RouteDeck (PID 18564); тестовых процессов
на 17343/17344/48166 не осталось; установленное приложение и игра не трогались.

---

## 3. Ограничения и риски

1. **Живая игра не проверялась.** Проверен весь путь на синтетических UDP-пакетах в
   формате моста и на реальном сайдкаре/карте; поведение на настоящем ETS2 (момент
   появления заказа, реальные координаты, пауза при загрузке) не воспроизводилось.
2. **Версия установленного моста.** В исходниках моста `destCompanyId` уже отправляется,
   но если у пользователя установлен старый DLL без него, резолвер всё равно работает по
   `destCompany` (имя/код) — для ITCC это сработает (совпадение с кодом `itcc`); для
   компаний, чьё имя в игре и в POI-каталоге различаются и код не передан, останется
   город. После публикации нужен актуальный плагин для максимальной точности.
3. **Название компании в UI может отличаться от игрового.** POI-каталог использует
   брендовые имена (`Liebherr` для `itcc`, `Kuehne + Nagel International` для `tradeaux`),
   поэтому карточка покажет «Liebherr», а не «ITCC». Это осознанно: выбран реальный POI
   компании-получателя.
4. **Несколько депо одной компании в городе** — выбирается ближайшее к центру города, а
   не конкретное депо из заказа (SCS-телеметрия не даёт позицию депо). Маршрут строится
   к этой компании, а не к произвольной точке города — точность выше, чем у города.
5. **Демо-заказ** «Tradeaux/Berlin» на этой карте не имеет компании в Берлине → пункт
   назначения `city:berlin` (центр города). Это ожидаемый fallback, а не ошибка.
6. **Порог телепорта 500 мировых метров**, дебаунс 1,5 с, тик монитора 500 мс. Сильная
   потеря пакетов/долгий лаг тоже может выглядеть как скачок — перестройка в таком случае
   безвредна. Позиция во время дебаунса продолжает обновляться: перестройка идёт от
   последней точки. Если маршрут строится дольше 1,5 с, первый reroute придёт после
   завершения текущего построения (ключ/seq не дают затереть более новый запрос).
7. **Обработки устойчивого ухода с маршрута нет** (опциональный пункт задачи) — только
   авто-заказ и телепорт.
8. **Если пункт назначения не разрешён** (404/400: нет города/компании в карте) —
   авто-маршрут не строится, ключ заказа считается обработанным, повторно для этого
   ключа запросы не идут (в лог пишется предупреждение с городом/компанией/id). При
   изменении ключа заказа или после перезапуска — новая попытка. Транзиентная ошибка
   сайдкара (5xx/таймаут) также не повторяется до смены ключа — при необходимости можно
   добавить retry с backoff.
9. **Заказ завершён (job inactive)** — внутренние ключи сбрасываются, но активный маршрут
   не отменяется автоматически (пользователь может нажать «Завершить маршрут»; тогда
   отмена подавит только текущий ключ, а новый заказ снова построится).
10. **Ручной маршрут** имеет приоритет над авто для текущего ключа заказа, но новый ключ
    заказа заменяет ручной маршрут авто-маршрутом (как требует задача). Телепорт
    перестраивает и ручной, и авто-маршрут, сохраняя пункт назначения и `source`.
11. **`--telemetry-port`** — только для дев-запуска рядом с установленным приложением;
    мост шлёт пакеты на 48156, поэтому без смены порта моста (или закрытия установленного
    экземпляра) параллельный дев-экземпляр живую телеметрию не получит. Это прежнее
    ограничение, не регрессия.
12. **Сайдкар для публикации**: изменённые `.mjs` лежат в `runtime\map-service` и
    копируются в вывод сборки; при публикации лид должен пересобрать проект (в
    `dist\app` / установленном приложении остаются старые копии до публикации).

---

## 4. Изменённые и новые файлы

| Файл | Что изменено |
|---|---|
| `runtime\map-service\roaddeck-map.mjs` | `normalizeLooseKey`, `normalizeCityToken`, `_cityByNormToken`, `_findCityForJob`, `_findCompanyInCityToken`, `resolveJobDestination` |
| `runtime\map-service\roaddeck-map-service.mjs` | `GET /job-destination`, документация в шапке, список путей для 405 |
| `src\RouteDeck\Core\Models.cs` | `JobState.DestCompanyId`; `NavigationState.Source/Trigger/JobKey/Origin`; `Place.Code/CityToken/ResolvedBy`; `Clone` обновлён |
| `src\RouteDeck\Core\TelemetryService.cs` | разбор `destCompanyId`/`destinationCompanyId`; `TelemetryPort` (ctor/параметр, default 48156) |
| `src\RouteDeck\Core\Routing.cs` | `IRouter.ResolveJobDestinationAsync`; `UnavailableRouter`; новый `NavigationService` (авто-заказ, ручной приоритет, отмена/подавление, телепорт+дебаунс, seq/CTS, `IDisposable`, расширенный `Clone`) |
| `src\RouteDeck\Core\NodeMapClient.cs` | `ResolveJobDestinationAsync` (HTTP к `/job-destination`) |
| `src\RouteDeck\Core\LocalRouter.cs` | делегирование `ResolveJobDestinationAsync` |
| `src\RouteDeck\Core\AppPaths.cs` | `LaunchOptions.TelemetryPort`, разбор `--telemetry-port` |
| `src\RouteDeck\AppHost.cs` | фоновый монитор 500 мс + остановка в `DisposeAsync`; передача `TelemetryPort`; `ServerInfo.TelemetryPort` |
| `research\autoroute\resolver.test.mjs` | новый: 17 unit/HTTP-тестов |
| `research\autoroute\e2e-autoroute.mjs` | новый: 34 e2e-проверки (demo + live UDP) |
| `research\autoroute\build-and-test.ps1` | новый: сборка с локальным окружением + оба набора тестов |
| `research\autoroute\REPORT.md` | этот отчёт |
| `research\autoroute\e2e-output.txt`, `resolver-test-output.txt`, `build-and-test-output.txt`, `e2e-live-log.txt`, `e2e-demo-log.txt` | вывод/логи последних прогонов |
| `research\autoroute\_before\*` | копии 8 исходных файлов до правок (для сравнения, т.к. в папке нет git) |

## 5. Как воспроизвести

```powershell
cd C:\Users\Blufuf\Documents\deepseek-harness\default-workspace\roaddeck

# сборка + 17 unit/HTTP + 34 e2e (сам поднимает и гасит тестовые серверы)
powershell -NoProfile -ExecutionPolicy Bypass -File research\autoroute\build-and-test.ps1

# по отдельности:
.\vendor\node\node.exe --test research\autoroute\resolver.test.mjs
.\vendor\node\node.exe research\autoroute\e2e-autoroute.mjs
```

Для ручного запуска дев-сервера (не-демо, рядом с установленным):

```powershell
tools\dotnet\dotnet.exe build src\RouteDeck\RouteDeck.csproj -c Release
src\RouteDeck\bin\Release\net8.0-windows10.0.19041.0\RouteDeck.exe --server-only `
  --port 17343 --data-dir tests\autoroute-state\manual --maps-dir data\maps `
  --telemetry-port 48166   # без опции — 48156, если порт свободен
# токен и порт — в tests\autoroute-state\manual\server.port; состояние — GET /api/state?k=<token>
```
