# RouteDeck — подготовка Git/GitHub

Дата: 2026-12-30 (Europe/Moscow). Исполнитель: агент `git-prep`.
Всё, что можно было сделать без аккаунта GitHub, сделано: портативные Git и GitHub CLI
установлены в `tools\`, репозиторий инициализирован локально, правила `.gitignore` /
`.gitattributes` созданы, первый коммит текущих исходников сделан. Remote не подключён,
push не выполнялся, авторизация не выполнялась.

## 1. Коротко

| Что | Результат |
|---|---|
| Git | `tools\git\cmd\git.exe`, **git version 2.56.1.windows.2** (MinGit, v2.56.1.windows.2) |
| GitHub CLI | `tools\gh\gh.exe`, **gh version 2.108.0** (не авторизован) |
| Git LFS | в MinGit отсутствует (`git lfs version` → `git: 'lfs' is not a git command`) |
| `.gitignore` | создан в корне |
| `.gitattributes` | создан в корне |
| Локальный репозиторий | `roaddeck\.git`, ветка `main` |
| Первый коммит | `5571fe7d5834e8a2c8d7034a77c801d50819eae1` — `Initial import: RouteDeck 0.2.0 sources, docs and repository policy` |
| Remote / push | не настроены / не выполнялись |
| Размер проекта | ≈ 6.84 ГиБ (7.0 ГБ) |
| В Git (первый коммит) | **927 файлов, 22.72 МиБ** (без истории; см. раздел 4) |

Глобальный `PATH`, системные установщики, права администратора и глобальный git-конфиг
не использовались. Всё лежит внутри `roaddeck\tools\`.

## 2. Портативные инструменты

### Git for Windows (MinGit)

- Источник: <https://github.com/git-for-windows/git/releases/tag/v2.56.1.windows.2>
- Asset: `MinGit-2.56.1.2-64-bit.zip` (50.2 МБ)
- SHA-256: `E9A9CAD9BE796C049D2BF709AADB728D85615011675B8E0C67548BDA66F30D28`
  (совпал с `digest` из GitHub API)
- Распакован в `tools\git\`; проверка: `tools\git\cmd\git.exe --version` →
  `git version 2.56.1.windows.2`.
- Системный установщик не запускался, PATH не менялся, admin-права не нужны.

### GitHub CLI

- Источник: <https://github.com/cli/cli/releases/tag/v2.108.0>
- Asset: `gh_2.108.0_windows_amd64.zip` (14.7 МБ)
- SHA-256: `FBF16C540C4C167FD0B55DA15E52CD62EE47A36BDB54E3092583699EFF301EF7`
  (совпал с `digest` из GitHub API)
- Распакован в `tools\gh\gh.exe` (+ `tools\gh\LICENSE`);
  проверка: `tools\gh\gh.exe --version` → `gh version 2.108.0 (2026-12-16)`.
- Не авторизован, `gh auth login` не запускался.

### Как пользоваться без изменения PATH

В каждом новом окне PowerShell (из корня `roaddeck`):

```powershell
$git = "$PWD\tools\git\cmd\git.exe"
$gh  = "$PWD\tools\gh\gh.exe"
& $git --version
& $gh --version
```

Либо только для текущей сессии:

```powershell
$env:Path = "$PWD\tools\git\cmd;$PWD\tools\gh;$env:Path"
```

`tools\git`, `tools\gh` и остальное содержимое `tools\` намеренно игнорируются Git.

### Git LFS

MinGit не содержит `git-lfs`. Если выбран вариант с LFS (раздел 5), `git-lfs.exe` нужно
скачать отдельно с <https://github.com/git-lfs/git-lfs/releases> и положить, например, в
`tools\git-lfs\`, затем выполнить `tools\git-lfs\git-lfs.exe install --local`.
По умолчанию LFS не используется — крупные данные публикуются через GitHub Releases.

## 3. Политика репозитория

Проект весит ≈ 6.84 ГиБ, но Git-репозиторию нужны только исходники, отчёты и небольшие
скрипты. Всё остальное — воспроизводимые артефакты, их место в Releases (или LFS).

### 3.1. Что отслеживается (попадает в Git)

- `src\RouteDeck\` — C#-исходники, `.csproj`, manifest, `Core`, `Music`, `Web` (без `bin`/`obj`).
- `web\` — HTML/CSS/JS и vendored MapLibre/PMTiles/QR (~1.3 МБ, нужны для запуска).
- `runtime\map-service\` — Node-сайдкар и его GPL-лицензия.
- `native\src\`, `native\tools\`, `native\build.ps1`, `native\README.md`, `native\REPORT.md`,
  `native\RouteDeckBridge.ini.example` (без `native\bin` и `native\build`).
- `packaging\` — `Install.cmd`, `install.ps1`, `AllowPhone.*`, `Uninstall.*`.
- `README.md`, `THIRD-PARTY-NOTICES.md`, `NuGet.config`, `docs\` (14 скриншотов, ~2.2 МБ).
- `research\` — отчёты `REPORT.md`, небольшие скрипты, спецификации и исходники:
  `autoroute`, `map`, `map-render`, `map-style2` (specs/styles/tools), `map-vanilla`
  (REPORT, скрипты, `truckdash-src`), `music` (REPORT, скрипты, `.cs`/`.csproj`),
  `roads-qa` (небольшие скрипты). Скриншоты/логи/`work`/`backup`/profiles — нет.
- `tests\` — только скрипты верхнего уровня: `*.mjs`, `*.ps1`, `*.md`
  (`cdp-*.mjs`, `ux-*.mjs`, `make-icon.ps1`). Состояние и профили браузеров — нет.
- `vendor\prism\PrismTextureStreamer-main\` — upstream-исходники и `Include\` (нужны
  `native\build.ps1`), **кроме** предсобранных `Lib\*.lib`.
- `vendor\trucksim-maps\maps-main\` — upstream-исходники (12.1 МБ; их собственный
  `.gitignore` продолжает действовать).
- `vendor\node\NODE-LICENSE.txt`, `tools\dotnet-install.ps1` (лицензия и bootstrap-скрипт).
- `assets\app.ico`, корневые `.gitignore`, `.gitattributes`, этот отчёт.

### 3.2. Что игнорируется

| Путь | Размер | Причина / куда девать |
|---|---:|---|
| `dist\` (сборки 0.1.0/0.2.0, `dist\app`, `.zip`, `.sha256`) | 1.71 ГБ | релизные артефакты → GitHub Releases |
| `data\maps`, `data\maps-vanilla` | 122.6 + 110.6 МБ | данные карты → Releases (или LFS, раздел 5) |
| `tools\*` (dotnet, msvc, nuget-packages, tmp, git, gh) | 3.22 ГБ | скачиваемые тулчейны; восстанавливаются скриптами |
| `research\map-vanilla\work`, `backup`, `shots`, `logs` | ~813+34+3+2 МБ | рабочие артефакты исследования |
| `research\**\shots`, `logs`, `backup`, `_before`, `.local`, `.packages`, `bin`, `obj`, `edge-profile*` | — | доказательства, кэши, профили, сборки |
| `tests\*` кроме скриптов верхнего уровня | ~407 МБ | dist-копии, профили Edge/WebView2, логи, `config.json`, скриншоты |
| `native\build`, `native\bin` | ~48 МБ | объектники, PDB, evidence-логи/скриншоты, DLL |
| `src\**\bin`, `src\**\obj` | ~231 МБ | сборка .NET |
| `vendor\node\*` кроме `NODE-LICENSE.txt` | 88.7 МБ | `node.exe` — бинарник |
| `vendor\nuget\` | 99.1 МБ | `.nupkg` (восстанавливаются `dotnet restore`) |
| `vendor\*.zip` | 7 МБ | архивы upstream (исходники уже распакованы) |
| `vendor\prism\**\Lib\*.lib` | 15.1 МБ | предсобранные библиотеки; для `native\build.ps1` не нужны |
| `*.zip`, `*.7z`, `*.rar`, `*.exe`, `*.dll`, `*.pdb`, `*.lib`, `*.nupkg`, `*.msi`, `*.pmtiles`, `*.bin` | — | защита от случайного добавления бинарников |
| `*.log`, `*.pid`, `*.port`, `*.tmp`, `*.temp`, `Thumbs.db`, `.DS_Store` | — | логи и локальное состояние |
| `config.json`, `.env`, `.env.*` (кроме `.env.example`), `*.pem`, `*.key`, `*.pfx`, `*.p12`, `*.user`, `*.suo` | — | секреты и пользовательская конфигурация |
| `.vs\`, `.idea\`, `.vscode\`, `node_modules\`, `*.tsbuildinfo` | — | IDE/зависимости |

Важно:

- В `tests\**\config.json` лежит локальный API-токен RouteDeck (например,
  `tests\state\config.json`). Эти файлы **не** попали в индекс; проверка `git grep` по
  staged-файлам не нашла токен ни в одном из них.
- В `vendor\trucksim-maps\...\.env` только публичные dev-URL для Vite, но по общей
  политике `.env*` они тоже игнорируются. При необходимости их можно restore из upstream.
- `*.sha256` не игнорируются глобально, но лежат внутри `dist\`, поэтому не коммитятся.
  Их стоит прикладывать к Release рядом с zip.
- Если понадобится добавить фикстуры в `tests\`, придётся расширить whitelist
  (`/tests/*` + `!/tests/...`) или положить фикстуру в `research\`.

## 4. Локальный репозиторий и первый коммит

- Инициализирован в `roaddeck\.git`, ветка `main`.
- Локальная (только для этого репозитория) конфигурация:

  ```text
  user.name   = RouteDeck
  user.email  = local@routedeck.invalid
  core.autocrlf = false      # переводы строк заданы .gitattributes
  core.longpaths = true
  core.quotepath = false
  ```

- Первый коммит: `5571fe7d5834e8a2c8d7034a77c801d50819eae1`
  (`Initial import: RouteDeck 0.2.0 sources, docs and repository policy`),
  дата `2026-12-30 20:29:24 +0300`, ветка `main`. В коммите **927 файлов**,
  суммарный размер blob-объектов **22.72 МиБ** (23 828 533 байта); файлов > 8 МиБ нет,
  крупнейший — `vendor/trucksim-maps/maps-main/packages/clis/generator/resources/ne_10m_populated_places_simple.geojson`
  (7.28 МиБ).
- Автор коммита — `RouteDeck <local@routedeck.invalid>` (не привязан к GitHub-аккаунту).
  Перед дальнейшей работой пользователю стоит задать своё имя/email локально:

  ```powershell
  & $git config user.name  "Имя Фамилия"
  & $git config user.email "you@example.com"   # или GitHub noreply-адрес
  ```

  При желании первый коммит можно переатрибутировать:
  `& $git commit --amend --reset-author --no-edit` (изменит хэш; делать до push).
- Remote не добавлялся. На момент коммита всё отслеживаемое вошло в него. Сразу после
  коммита лид продолжил работу, и `git status --short` показал незакоммиченные правки
  (`M web/app.js`, `M research/map-render/tools-vanilla/build-roads.mjs`,
  `M research/map-style2/tools/build-styles.mjs`). Это ожидаемо: они не входили в
  снимок и коммитятся следующим обычным `git add -A` / `git commit` (крупные артефакты
  уже игнорируются). Сам отчёт после коммита дополнен отдельным небольшим коммитом
  с фактическими цифрами.

Рабочий цикл:

```powershell
& $git status --short
& $git add -A
& $git diff --cached --stat
& $git commit -m "feat(map): ..."
```

## 5. Большие файлы: Releases или Git LFS

### 5.1. Рекомендуемый вариант — GitHub Releases

Обычный Git не должен хранить файлы > 100 МБ (жёсткий лимит push) и вообще плохо
переносит большие бинарники. GitHub Releases дают до 2 ГиБ на asset, к ним можно
приложить контрольные суммы. Предлагаемый релиз `v0.2.0`:

| Asset | Откуда | Размер |
|---|---|---:|
| `RouteDeck-0.2.0-win-x64.zip` | `dist\` | 231.2 МБ |
| `RouteDeck-0.2.0-win-x64.zip.sha256` | `dist\` | <1 КБ |
| `RouteDeck-0.1.0-win-x64.zip` + `.sha256` | `dist\` (опционально) | 184.7 МБ |
| `RouteDeck-0.2.0-data-maps.zip` | упаковать `data\maps` | ~123 МБ до сжатия |
| `RouteDeck-0.2.0-map-source.zip` | `data\maps-vanilla` (опционально, для пересборки карты) | ~111 МБ до сжатия |
| `RouteDeck-0.2.0-native-evidence.zip` | `native\build\evidence` (опционально, для аудита) | 26.4 МБ |

Команды (после авторизации, из корня; `dist` уже в `.gitignore`, поэтому добавление
архивов в `dist` ничего не закоммитит):

```powershell
& $gh release create v0.2.0 dist\RouteDeck-0.2.0-win-x64.zip dist\RouteDeck-0.2.0-win-x64.zip.sha256 `
  --title "RouteDeck 0.2.0" --notes-file docs\release-0.2.0.md

Compress-Archive -Path data\maps -DestinationPath dist\RouteDeck-0.2.0-data-maps.zip
& $gh release upload v0.2.0 dist\RouteDeck-0.2.0-data-maps.zip

Compress-Archive -Path data\maps-vanilla -DestinationPath dist\RouteDeck-0.2.0-map-source.zip
& $gh release upload v0.2.0 dist\RouteDeck-0.2.0-map-source.zip
```

(Файл `docs\release-0.2.0.md` пока не создан — заметки можно передать через
`--notes "..."` или создать файл заранее. Это задача пользователя/лида.)

Потом в README для пользователей надо описать: скачать `RouteDeck-0.2.0-data-maps.zip`
и распаковать содержимое в `data\maps`. Без этого исходники без данных карты не запустятся
«из коробки» — это осознанный компромисс в пользу лёгкого репозитория.
`data\maps-vanilla` — исходный набор для скриптов пересборки карты; без него не
пересобрать карту, но приложению он не нужен.

Тяжёлые research-артефакты (`research\map-vanilla\work` ~775 МБ, profiles, shots)
в Git не идут; при желании их можно заархивировать и приложить к Release или хранить
вне GitHub. Для публикации обычно достаточно отчётов, которые уже в репозитории.

### 5.2. Опционально — Git LFS

Git LFS имеет смысл, только если данные карты должны версионироваться вместе с кодом.
У бесплатного GitHub-аккаунта ограничены квота хранилища и трафик (порядка 1 ГиБ
хранилища и 1 ГиБ трафика в месяц; актуальные условия — в документации GitHub), а
`data\maps` + `data\maps-vanilla` — уже ~233 МБ, и каждая новая ревизия добавляет
объём. Поэтому по умолчанию выбран Releases.

Если всё же нужен LFS:

1. Скачать `git-lfs` отдельно (в MinGit его нет) и выполнить `git lfs install --local`.
2. Убрать `/data/` из `.gitignore` (или заменить на `/data/*` + точечные исключения).
3. Отследить нужные типы:

   ```powershell
   git lfs track "data/maps/**/*.pmtiles" "data/maps/**/*.bin"
   git add .gitattributes data/maps
   git commit -m "chore(data): store map tiles with Git LFS"
   ```

4. Убедиться, что `.gitattributes` содержит `filter=lfs diff=lfs merge=lfs -text` для
   этих шаблонов (файл создаётся `git lfs track` автоматически), и только потом пушить.

Файлы > 100 МБ (zip-релизы) в LFS тоже лучше не класть — для них Release-архивы удобнее.
Если в будущем понадобится LFS, `.gitignore` и `.gitattributes` придётся согласованно
изменить; текущие правила исходят из варианта «Releases».

## 6. Ветки, теги, коммиты

- `main` — стабильная ветка, с неё делаются релизы; защитить в настройках GitHub
  (запрет force-push, при желании PR-ревью).
- Рабочие ветки: `feat/<тема>` (например, `feat/installer`), `fix/<тема>`,
  `research/<тема>`, `docs/<тема>`. Слияние — через Pull Request (по желанию можно
  fast-forward/merge-коммитом).
- Теги — аннотированные, SemVer: `v0.2.0`, `v0.2.1`, `v0.3.0`. Тег ставится на коммит,
  который затем получает GitHub Release с ассетами:

  ```powershell
  & $git tag -a v0.2.0 -m "RouteDeck 0.2.0"
  & $git push origin main --follow-tags
  ```

  (Обычный `git push` теги не отправляет.)
- Сообщения коммитов — Conventional Commits: `feat(map): ...`, `fix(bridge): ...`,
  `docs: ...`, `chore(git): ...`. Коммиты небольшие и по смыслу.
- Длинные строки/переводы строк: `.gitattributes` нормализует текст в LF в репозитории;
  `.cmd`/`.bat`/`.ps1`/`.sln`/`.vcxproj` в рабочей копии — CRLF; бинарники помечены
  `binary`. Локально `core.autocrlf=false`, чтобы не было двойных конвертаций.

## 7. Подключение remote и авторизация

Агент не может и не должен входить в аккаунт пользователя. Нужно от пользователя:

1. **Логин GitHub** (или владелец организации) и **имя репозитория** — предлагается
   `routedeck`. Нужно решить: **публичный или приватный**.
2. **Авторизация** — один из вариантов:
   - предпочтительно: пользователь сам выполняет в своём терминале
     `& $gh auth login --web --git-protocol https` (откроется браузер / код устройства),
     затем `& $gh auth setup-git`;
   - либо создаёт пустой репозиторий в веб-интерфейсе GitHub и при push вводит логин
     и **Personal Access Token** вместо пароля (классический PAT со scope `repo` или
     fine-grained token с доступом Contents: Read and write; для публичного репо можно
     `public_repo`). **Токен не присылать в чат** — вводить только в окне Git/браузера.
   - SSH-ключ — тоже вариант, если он у пользователя уже настроен (`git@github.com:...`).
   - Владелец организации: при создании репозитория в организации может потребоваться
     SSO-авторизация токена.

После входа — создать репозиторий и отправить код (из корня `roaddeck`):

```powershell
# Вариант A: gh создаёт репозиторий и добавляет remote
& $gh repo create <владелец>/routedeck --private --source . --remote origin --push

# Вариант B: репозиторий уже создан вручную в веб-интерфейсе
& $git remote add origin https://github.com/<владелец>/routedeck.git
& $git push -u origin main
& $git push origin v0.2.0
& $gh release create v0.2.0 dist\RouteDeck-0.2.0-win-x64.zip `
  dist\RouteDeck-0.2.0-win-x64.zip.sha256 --title "RouteDeck 0.2.0" --notes "RouteDeck 0.2.0"
```

Проверка:

```powershell
& $git remote -v
& $git status -sb
& $gh auth status
& $gh repo view <владелец>/routedeck --web
```

Безопасность: PAT/пароль не хранить в файлах репозитория, не коммитить `.env`,
`config.json`, не печатать токен в логах. Если токен случайно попал в чат/коммит —
отозвать его в GitHub. `config.json` и `.env*` уже в `.gitignore`.

## 8. Что не трогал и что учесть другим агентам

- Каталог `installer\` (агент `installer-prep`) на момент подготовки отсутствовал; я его
  не создавал и не менял. Когда он появится, его исходники (скрипты, `.csproj`, шаблоны)
  — обычные исходники, их нужно коммитить; установочные `.exe`/`.msi` и прочие
  сборки автоматически игнорируются по расширениям и должны публиковаться в Releases.
  Если внутри `installer\` появятся промежуточные сборки — добавить в `.gitignore`
  точечные правила по месту.
- `data\`, `dist\`, `src\**\bin|obj`, `native\build`, `native\bin`, `tools\*` не удалялись
  и не изменялись (кроме добавления `tools\git`, `tools\gh` и временных загрузок
  `tools\tmp\git-prep`, которые не отслеживаются).
- Рабочие файлы лида в `data\maps`/`research` не изменялись. Если во время подготовки
  появились новые небольшие исходники/скрипты (например, `research\roads-qa\jump-shot.ps1`),
  они попадут в коммит как есть; артефакты этих каталогов отсекаются правилами.

## 9. Проверки (факты)

- `git add -A` до добавления отчёта: **926 файлов**, **22.71 МиБ**; с отчётом —
  927 файлов. Итог первого коммита `5571fe7`: **927 файлов, 22.72 МиБ**
  (23 828 533 байта). Файлов > 1 МБ всего три: `ne_10m_populated_places_simple.geojson`
  (7.28 МБ, upstream-ресурс генератора), `web/vendor/maplibre-gl.js` (1.01 МБ),
  `research/map/vendor/maplibre-gl-5.24.0.js` (1.01 МБ). Файлов > 8 МБ нет.
- В индексе нет имён, подходящих под `config.json`, `.env*`, `*.log`, `*.pid`, `*.port`,
  `*.zip`, `*.7z`, `*.exe`, `*.dll`, `*.pdb`, `*.nupkg`, `*.pmtiles`, `*.bin`, `*.lib`.
- `git grep --cached` по шаблонам `ghp_…`, `github_pat_…`, `AKIA…`, `-----BEGIN … PRIVATE KEY-----`,
  `xox…` — совпадений нет. Присваивания `password/secret/api_key/access_token` в
  research/tests-скриптах — совпадений нет. Локальный токен из `tests\state\config.json`
  не встречается ни в одном staged-файле (сам файл игнорируется).
- `git check-ignore -v` подтвердил игнор ключевых путей (примеры):
  `data/maps/manifest.json` ← `/data/`, `dist/app/RouteDeck.exe` ← `/dist/`,
  `tools/dotnet/dotnet.exe` ← `/tools/*`, `tools/git/cmd/git.exe` ← `/tools/*`,
  `vendor/node/node.exe` ← `*.exe`, `vendor/prism-upstream.zip` ← `*.zip`,
  `research/map-vanilla/work/...` ← `/research/**/work/`,
  `research/roads-qa/edge-profile` ← `/research/**/edge-profile*/`,
  `tests/state/config.json` ← `/tests/*`, `native/build/...` ← `/native/build/`.
- `git check-ignore` для исходников (`src/RouteDeck/Program.cs`, `web/app.js`,
  `runtime/map-service/...`, `native/src/dllmain.cpp`, `packaging/install.ps1`,
  `tests/cdp-probe.mjs`, `research/.../REPORT.md`, `docs/screenshot-*.png`,
  `vendor/prism/.../Include/...`, `vendor/trucksim-maps/maps-main/LICENSE`,
  `tools/dotnet-install.ps1`) — «не игнорируется».
- `git lfs version` → `git: 'lfs' is not a git command` (LFS не установлен).
- Remote не настроен, `git push` не выполнялся, `gh auth` не выполнялся.

## 10. Чек-лист пользователя

1. [ ] Решить: репозиторий `routedeck` публичный или приватный; владелец/организация.
2. [ ] Выполнить `& $gh auth login --web --git-protocol https` (или подготовить PAT для
       ввода при push; не присылать его в чат).
3. [ ] Создать репозиторий: `& $gh repo create <владелец>/routedeck --private --source . --remote origin --push`
       либо вручную + `git remote add origin ...` + `git push -u origin main`.
4. [ ] Проверить, что в GitHub нет `data/`, `dist/`, `tools/`, `config.json`, логов.
5. [ ] Создать Release `v0.2.0` и загрузить `RouteDeck-0.2.0-win-x64.zip` (+ `.sha256`)
       и `RouteDeck-0.2.0-data-maps.zip` (см. команды в разделе 5.1).
6. [ ] Опционально: задать своё `user.name`/`user.email` в локальном конфиге и
       переатрибутировать первый коммит до push.
7. [ ] Добавить в README инструкцию «скачать data-архив из Releases и распаковать в
       `data\maps`».

---

**Итог для лида:** Git — `tools\git\cmd\git.exe` (2.56.1.windows.2), gh —
`tools\gh\gh.exe` (2.108.0, не авторизован). `.gitignore` и `.gitattributes` готовы в
корне. Локальный репозиторий `main` с первым коммитом создан; remote/push/auth не
выполнялись. От пользователя нужны: владелец/имя/видимость репозитория и вход в GitHub
(через `gh auth login --web` или PAT при push). Большие данные — в GitHub Releases
(рекомендуется) или, опционально, в Git LFS.

---

## 11. Публикация 0.3.0 и автообновление (2026-12-31)

Раздел выше описывает состояние на 2026-12-30; с тех пор всё выполнено:

- GitHub CLI авторизован как **blufuf**; конфигурация хранится в `tools\gh-config`
  (`GH_CONFIG_DIR`), потому что `%APPDATA%\GitHub CLI` недоступен для записи.
- Создан публичный репозиторий **https://github.com/blufuf/routedeck**, remote `origin`
  подключён, ветка `main` запушена.
- Коммиты: `5571fe7` (initial import 0.2.0), `90b67e6` (docs(git)),
  `30f4314` (`feat: RouteDeck 0.3.0 with stable cabin screen and self-update`).
- Тег **v0.3.0** соответствует коммиту `30f4314`; GitHub Release
  **RouteDeck 0.3.0** опубликован как latest: https://github.com/blufuf/routedeck/releases/tag/v0.3.0
- Ассеты релиза:
  - `RouteDeck-win-x64.zip` — плоское дерево приложения для автообновления,
    191 528 961 байт, SHA-256 `600e77ee4077eada57c475e9aac042355dbb5f6e7b9347ec3bc775ae6bbc1008`;
  - `RouteDeck-0.3.0-win-x64.zip` — установочный архив с папкой `app`, `Install.cmd` и
    упаковкой, 203 634 385 байт, SHA-256 `84f56f73552053fcfa2436a28e2e3665564f20057705ea0bfd54b08f6b8892ce`;
  - у каждого архива рядом лежит `.sha256`;
  - исторические сборки `RouteDeck-0.1.0-win-x64.zip` (193 635 623 байта) и
    `RouteDeck-0.2.0-win-x64.zip` (242 400 490 байт) вынесены в отдельный prerelease
    `v0.2.0` (https://github.com/blufuf/routedeck/releases/tag/v0.2.0) вместе со
    своими `.sha256`; автообновление берёт только стабильный `RouteDeck-win-x64.zip`
    из последнего релиза.
- В приложение добавлен `Core\UpdateService.cs`: проверка `releases/latest`,
  загрузка стабильного ассета, проверка контрольной суммы, PowerShell-скрипт
  `updates\apply-update-<tag>.ps1`, ожидание PID, распаковка `tar.exe -xf` поверх папки
  установки и перезапуск. Автопроверка — через 3,5 с после старта, вручную — кнопкой в
  «Настройках». `AppHost.SyncBundledPlugin()` обновляет `RouteDeckBridge.dll` в папке игры,
  если он изменился (при запущенной игре копирование откладывается).
- Проверка обновления выполнена вживую: установлена тестовая сборка `0.2.9` (тот же код,
  временный override версии), она нашла `v0.3.0`, скачала 191 528 961 байт, подтвердила
  SHA-256, установила архив и перезапустилась как `0.3.0`. Журнал установщика:
  `waiting for RouteDeck PID` → `extracting` → `files extracted, starting RouteDeck` → `done`.
  После обновления `/api/health` вернул `version: 0.3.0`.
- README переписан как короткая публичная витрина приложения: технические разделы,
  локальные пути и детали реализации убраны. Для витрины подготовлены обезличенные
  скриншоты в `docs\showcase` — в мини-плеере и на странице музыки трек заменён
  нейтральной заглушкой.

### Как выпускать следующие версии

1. Поднять версию в `src\RouteDeck\RouteDeck.csproj` (`Version`, `InformationalVersion`),
   `src\RouteDeck\Core\Models.cs` и заголовке README.
2. Закоммитить и запушить изменения в `main`.
3. Собрать self-contained publish в `dist\app`, синхронизировать `web`, `runtime\map-service`,
   `native\RouteDeckBridge.dll`, `native\RouteDeckBridge.ini` и `data\maps`.
4. Собрать установщик Inno Setup `dist\RouteDeck-Setup-<версия>.exe`
   (`packaging\installer\RouteDeck.iss`) и `dist\RouteDeck-win-x64.zip` для автообновления,
   создать `.sha256` для обоих файлов.
5. Создать тег `v<версия>`, запушить его и выполнить
   `gh release create v<версия> ... --latest` с четырьмя ассетами: установщиком,
   его `.sha256`, zip автообновления и его `.sha256`.

Скрипт с теми же шагами: `scripts\release.ps1 -Version <версия>` (нужен установленный Inno Setup 6.7+).
Для проверки артефактов без публикации: `scripts\release.ps1 -Version <версия> -StageOnly`.

---

## 12. RouteDeck 0.4.0: установщик и чистая установка (2026-12-31)

- Из интерфейса, README, THIRD-PARTY-NOTICES, native-документации и упаковочных скриптов
  убраны все упоминания стороннего GPS-проекта; поиск по отслеживаемым файлам пуст.
  В «Настройках» вместо ссылки на сторонний проект теперь короткий текст о локальных данных;
  подсказка про экран в кабине переписана без технических деталей.
- Версия поднята до **0.4.0**. Коммит `5e0d499` (после rebase на пользовательское
  исправление README `96d1018`), тег **v0.4.0**.
- Установщик: `packaging\installer\RouteDeck.iss` (Inno Setup 6.7.3), мастер на русском,
  тёмная тема `modern dark polar`, фирменные изображения `packaging\installer\assets`
  (сгенерированы вручную, 1192×864 фон, 404×772 боковая панель, иконка `.ico`).
  Мастер сам находит ETS 2, копирует `RouteDeckBridge.dll` и `RouteDeckBridge.ini` в plugins,
  создаёт ярлыки и (по отмеченной задаче) запускает `AllowPhone.ps1` для правила брандмауэра.
- Сборка и публикация:
  `scripts\release.ps1 -Version 0.4.0 -StageOnly` → установщик
  `dist\RouteDeck-Setup-0.4.0.exe` (151 464 347 байт, SHA-256
  `1412afbd10ed705e6e0bf8c78c8a833b8a62440cbc6fc959d471a7d82355c98d`) и
  `dist\RouteDeck-win-x64.zip` (191 541 605 байт, SHA-256
  `a9fd818098bfb1c03975205a14d22a61e1d44d6ba83f749d00283eeb8f90902d`).
  GitHub Release **RouteDeck 0.4.0** опубликован как latest с этими четырьмя ассетами.
- Проверено: silent-установка из `C:\Temp` (вне рабочей папки), `UNINSTALL_EXIT=0`,
  установленная версия `0.4.0`, плагин и ini в папке игры, ярлыки и ключ реестра;
  приложение запускается, `/api/health` возвращает `0.4.0`, «Настройки» показывают новые
  тексты без упоминаний стороннего проекта. Штатный uninstaller удалил приложение, плагин, ini, ярлыки и запись
  Uninstall; оставшиеся `%LOCALAPPDATA%\RouteDeck` и пустой ключ реестра удалены вручную.
- После проверки установленная копия полностью удалена с компьютера: нет
  `%LOCALAPPDATA%\Programs\RouteDeck`, `%LOCALAPPDATA%\RouteDeck`, ярлыков, плагина,
  `Documents\Euro Truck Simulator 2\RouteDeckBridge`, ключа `HKCU\Software\RouteDeck`
  и процессов RouteDeck. Правило брандмауэра `RouteDeck (local phone mode)` оставлено
  (для его удаления нужны права администратора); новый установщик обновит его при установке.

---

## 13. RouteDeck 0.4.1: исправленная подсказка (2026-12-31)

- Из «Настроек» убрана ручная инструкция про `Ctrl + F8`. Теперь карточка называется
  «ЭКРАН В ГРУЗОВИКЕ» и содержит одну фразу: «Экран в кабине подключается автоматически.
  Запустите RouteDeck, затем Euro Truck Simulator 2.» Кэш веб-файлов обновлён до `v=20261231-10`.
- Версия поднята до **0.4.1**, коммит `6c04949`, тег **v0.4.1**, GitHub Release `v0.4.1`
  опубликован как latest:
  - `RouteDeck-Setup-0.4.1.exe` — 151 460 382 байта, SHA-256
    `df43afec4ec23fc12163d6ca2f50b19581b8c10e11342cb37905c70fae8bb23c`;
  - `RouteDeck-win-x64.zip` — 191 541 536 байт, SHA-256
    `a3beab19509bd63ac827f89e606a3841159838e61cdd8c4bdb1a50df280d4e98`;
  - у обоих файлов есть `.sha256`.
- Проверено: silent-установка `0.4.1` из `C:\Temp` прошла, в установленном `web\index.html`
  новая подсказка без `Ctrl + F8`; приложение запустилось и `/api/health` вернул `0.4.1`.
  Штатное удаление выполнено, после него вручную удалены `%LOCALAPPDATA%\RouteDeck` и пустой
  ключ реестра. Установленных файлов, плагина, ярлыков и процессов RouteDeck снова нет.

---

## 14. RouteDeck 0.4.2: чистая карта и проверка облачного обновления (2026-12-31)

- Из нижней части карты удалена подпись «Карта ETS 2 · TruckSim Maps · MapLibre»
  (`#mapAttribution`) и её CSS-правила. Кэш веб-файлов обновлён до `v=20261231-11`.
- Версия поднята до **0.4.2**, коммит `c1c215d`, тег **v0.4.2**, GitHub Release `v0.4.2`
  опубликован как latest:
  - `RouteDeck-Setup-0.4.2.exe` — 151 468 116 байт, SHA-256
    `9da9160b258fc40581ac1278d669762b93b84832b348645b4a8ec9663b8b5660`;
  - `RouteDeck-win-x64.zip` — 191 541 429 байт, SHA-256
    `b8d38549cbbaac269806ec810254f13a68f846600edc77f2f74cce50afa70440`;
  - у обоих файлов есть `.sha256`.
- В отличие от 0.4.0/0.4.1, установленная на компьютере пользователя копия **не удалялась**:
  намеренно оставлена RouteDeck 0.4.1 для проверки штатного облачного обновления до 0.4.2
  через GitHub Releases.

---

## 15. RouteDeck 0.4.3: фирменное окно обновления (2026-12-31)

- Системный `MessageBox` заменён на собственное окно `src\RouteDeck\UpdateDialog.cs`:
  тёмная карточка с логотипом, версии «установлена → доступна», кнопки «Обновить»/«Позже».
  Во время загрузки окно превращается в прогресс-карточку: вращающаяся дуга вокруг логотипа,
  анимированная полоса с бликом, проценты и объём в МБ, кнопка «Отмена» (или Esc).
  Есть отдельные состояния «Проверяем обновление…», «Запускаем установку…», ошибки с
  «Повторить» и завершения «Почти готово».
- `UpdateService.DownloadAsync` теперь читает поток блоками и сообщает
  `UpdateDownloadProgress`; при отмене/ошибке удаляет `.part`. `AppForm` запускает загрузку
  по событию окна, показывает стадии и закрывает приложение только после передачи управления
  установщику.
- Коммиты `898abba` (окно и прогресс) и `639bfd2` (исправление оранжевых артефактов на
  скруглённых кнопках). Тег **v0.4.3**, GitHub Release `v0.4.3` опубликован как latest:
  - `RouteDeck-Setup-0.4.3.exe` — 151 473 820 байт, SHA-256
    `64f029e54352acbda74cbefde3934e883d0584bc59ee982c29cff7321762108d`;
  - `RouteDeck-win-x64.zip` — 191 554 421 байт, SHA-256
    `6b3e2c6189f3b4269fa96a6117709e30bb99c69c1319e122a92390b2e6ee9a12`.
- Внешний вид проверен через отдельный тестовый WinForms-хостинг: сняты экраны подтверждения,
  прогресса и завершения; оранжевые кромки кнопок после правки убраны. Приложение собирается
  без ошибок; установленная у пользователя копия **0.4.2 не удалялась и не изменялась**.
- Важно про проверку облачного обновления: код окна уже внутри установленной версии, поэтому
  обновление 0.4.2 → 0.4.3 ещё использует старый системный диалог. Новое окно появится при
  следующем обновлении (0.4.3 → 0.4.4+). Для немедленного просмотра можно установить 0.4.3
  установщиком.

---

## 16. RouteDeck 0.4.4: подпись автора (2026-12-31)

- В подвале «Настроек» рядом со строкой о локальных данных добавлена английская подпись
  **Designed & developed by Blufushka**; имя выделено акцентным цветом (`--accent`).
  Та же строка добавлена в подвал README. Кэш веб-файлов обновлён до `v=20261231-12`.
- Версия поднята до **0.4.4**, коммит `03a9047`, тег **v0.4.4**, GitHub Release `v0.4.4`
  опубликован как latest:
  - `RouteDeck-Setup-0.4.4.exe` — 151 473 987 байт, SHA-256
    `24bfe2dc93b52eb319462890148377e6794d03e44813a539f459437f56dff486`;
  - `RouteDeck-win-x64.zip` — 191 554 493 байт, SHA-256
    `b530d81ab969979c99b068948f4d1f187c2872fecef8e0c6b3335b11ec893e12`;
  - у обоих файлов есть `.sha256`.
- Установленная у пользователя копия **0.4.3** не удалялась и не изменялась. Она уже содержит
  новое окно обновления, поэтому проверка обновлений из 0.4.3 до 0.4.4 позволяет увидеть
  фирменное окно с анимацией вживую.

---

## 17. RouteDeck 0.4.5: ложные повороты на стыках развязок (2026-12-31)

- На маршруте к Napoli найден ложный шаг «Поверните налево» (узел 111335, вершина 598):
  маршрут переходил между двумя разными prefab-кусками развязки (prefab 1 → prefab 2),
  а все исходящие ветви узла принадлежали одному следующему prefab 2. Это внутренний стык
  развязки, а не выбор дороги; при этом короткое prefab-ребро давало низкую скорость
  и превращало шаг в «поворот».
- В `detectJunctionManeuvers` (`runtime/map-service/route-graph.mjs`) добавлен пропуск
  манёвра на таком стыке: если входящее и исходящее ребра принадлежат разным ненулевым
  prefab-цветам и все альтернативные исходящие ветви имеют тот же prefab, что и выбранная,
  узел не считается поворотом/съездом. Добавлен тест `prefab seam: no turn/exit...`;
  все 29 тестов `research/nav-fix/steps.test.mjs` проходят.
- Реальный маршрут к Napoli пересчитан изолированным сайдкаром: 15 шагов → 14, шаг
  `idx=598 «Поверните налево»` исчез; реальные съезды и финальный поворот сохранены.
- Версия **0.4.5**, коммит `8f67af0`, тег **v0.4.5**, GitHub Release `v0.4.5` опубликован
  как latest:
  - `RouteDeck-Setup-0.4.5.exe` — 151 475 754 байта, SHA-256
    `0b84c88e6fd5c96a00b9fa37346578eb4e37a01c6c072585a526be0be326af3b`;
  - `RouteDeck-win-x64.zip` — 191 554 748 байт, SHA-256
    `5e595b782c3597a09788608236a7b2d0e648d76a7d1377533cae5c18ac132ac8`.
- При диагностике заглушки GPS пересобирался экспериментальный плагин с повторной
  установкой хука, но в рабочем запуске игра использовала проверенный DLL `3CC55167…`
  (перезапуск игры снял временную проблему). Экспериментальный DLL не выпускался,
  все копии плагина возвращены к `3CC55167…`; `tobjlog=0`. Установленная у пользователя
  0.4.4 не удалялась; исправление маршрутов доставляется обновлением приложения 0.4.5.

---

## 18. RouteDeck 0.4.6: возвращённые съезды, BETA и форма багрепорта (2026-12-31)

- Уточнение к 0.4.5: правило пропуска prefab-стыков оказалось слишком широким и на
  развязке перед пользователем убрало **настоящий** съезд (узел 36046, вершина 899).
  Теперь на стыке prefab-кусков манёвр пропускается только если широкая геометрия
  отображаемого маршрута (окно ±5 вершин) почти прямая (`<10°`). Если маршрут реально
  уходит на съезд, он остаётся; для входа через prefab-стык короткое ребро не считается
  признаком «медленной дороги», поэтому это именно `exit`, а не `turn`.
- Для живого маршрута к Napoli проверено: шаг `idx=899 exit-right` («Держитесь правее,
  съезд») появился, ложный `idx=598 left` остался удалён. В `steps.test.mjs` добавлен
  тест на настоящий съезд через prefab-стык; всего **30 тестов**, все проходят.
- В верхней панели рядом с названием RouteDeck добавлен бейдж **BETA** (золотистая
  капсула). В «Настройках» появилась кнопка **«Сообщить о баге»** (только в оконном
  режиме; на телефоне строка скрыта).
- Новое окно `src\RouteDeck\BugReportDialog.cs` в том же тёмном стиле: поле «Что случилось?»,
  автоматические `game.log` (из Documents игры) и `route-deck.log` (из логов RouteDeck)
  с размерами/датами, кнопка «Добавить файл…» для своих вложений. При отправке создаётся
  ZIP в `%LOCALAPPDATA%\RouteDeck\reports\RouteDeck-bug-<дата>.zip` (report.txt + логи +
  вложения), открывается предзаполненное обращение GitHub Issues и Проводник с выделенным
  ZIP. GitHub не принимает анонимную загрузку вложений через API, поэтому ZIP нужно
  перетащить в открытое обращение — окно сообщает об этом. Отправка идёт в GitHub Issues
  проекта `blufuf/routedeck`.
- Коммиты `6670109` (съезды) и `0cff879` (BETA + форма). Версия **0.4.6**, тег **v0.4.6**,
  GitHub Release `v0.4.6` опубликован как latest:
  - `RouteDeck-Setup-0.4.6.exe` — 151 478 504 байта, SHA-256
    `679f996bb6cb41413476524fb5e5e02e01e97bdea19acd8787e226fba756f51d`;
  - `RouteDeck-win-x64.zip` — 191 563 011 байт, SHA-256
    `65db8261ca501990b03a44cd419a6f436eb49c7d705546c62b079c5542dd27e1`.
- Окно багрепорта проверено в отдельном WinForms-хостинге: видны поля, чекбоксы,
  кнопки, размеры/даты логов; пустое описание корректно блокируется с подсказкой.
  Установленная у пользователя 0.4.4 не удалялась и не изменялась.

---

## 19. RouteDeck 0.4.7: багрепорты на почту вместо GitHub (2026-12-31)

- По просьбе пользователя отправка багрепортов больше не требует GitHub-аккаунта и
  ручного переноса ZIP. Окно `BugReportDialog` теперь по кнопке «Отправить» упаковывает
  `report.txt`, выбранные логи (`game.log`, `route-deck.log`) и дополнительные файлы
  в ZIP и отправляет письмо через SMTP Яндекса на `routedeck-ets2-sup@yandex.ru`.
- Добавлен `src\RouteDeck\Core\BugReportMailer.cs` — минимальный SMTP-клиент поверх
  `TcpClient` + `SslStream` (порт 465, EHLO, AUTH LOGIN, DATA, MIME multipart/mixed).
  Внешних почтовых пакетов нет. Адрес, логин и пароль приложения лежат в
  `packaging\BugReport.private.json` (в `.gitignore`), пример —
  `packaging\BugReport.sample.json`; `scripts\release.ps1` копирует приватный файл
  в `dist\app\bugreport.json`, откуда он попадает в установщик и автообновление.
- Проверка SMTP-клиента: локальный mock-сервер принял EHLO/AUTH/MAIL/RCPT/DATA;
  собранное письмо разобрано Python `email`: 3 MIME-части, текст и ZIP-вложение
  декодируются. Реальный вход в `smtp.yandex.ru` с выданным паролем приложения
  на момент проверки вернул `535 5.7.8 This user does not have access rights to this
  service`; пользователь сообщил, что Яндекс обещал активацию пароля через 2–3 часа.
  Поэтому реальная отправка письма на Яндекс ещё требует повторной проверки после
  активации; в интерфейсе ошибка 535 показывается понятным текстом.
- Коммиты `09978d2` (SMTP-отправка) и `1fa312f` (понятная ошибка 535), версия **0.4.7**,
  тег **v0.4.7**, GitHub Release `v0.4.7` опубликован как latest:
  - `RouteDeck-Setup-0.4.7.exe` — 151 496 313 байт, SHA-256
    `98d8dd44d0f4db2a543aeac51785a08a6b6be8b9bf65813604da2026a44c4628`;
  - `RouteDeck-win-x64.zip` — 191 568 556 байт, SHA-256
    `2fb23311fac345cfbcedb5b66f02a7a1681d52fe23ecc990d7c13eee16db222d`.
- Установленная у пользователя копия **0.4.4** не удалялась и не изменялась.

---

## 20. RouteDeck 0.4.8: окно «последняя версия» в стиле приложения (2026-12-31)

- Три системных `MessageBox` в проверке обновлений заменены на `src\RouteDeck\NoticeDialog.cs`:
  тёмная карточка с логотипом, статусным бейджем (галочка / i / !), заголовком, текстом и
  кнопкой «Понятно». Работает для «Установлена последняя версия», «Доступно обновление»
  (запуск не из установленной папки) и ошибок проверки. Стандартный `MessageBox` в
  обновлениях больше не используется.
- Внешний вид проверен отдельным WinForms-хостингом: окно 520×300, тёмная карточка,
  зелёная галочка, читаемый текст, кнопка «Понятно».
- Коммит `b606886`, версия **0.4.8**, тег **v0.4.8**, GitHub Release `v0.4.8` опубликован
  как latest:
  - `RouteDeck-Setup-0.4.8.exe` — 151 483 895 байт, SHA-256
    `dc3ee2d77feeb4c65216d2a86d2c8263c6e4dd10ef5e9cfcae827db0f424edb8`;
  - `RouteDeck-win-x64.zip` — 191 571 463 байт, SHA-256
    `0ce55ff0e6834e188b35bf64e6d53d85e699bc6dedad215c735fcbe20371c3ba`.
- Загрузка релиза через `gh release create` зависла после загрузки `.sha256` (draft с двумя
  маленькими ассетами). Процесс был остановлен; большие файлы загружены отдельными
  `gh release upload`, после чего draft опубликован через `gh release edit --draft=false`.
- Проверка SMTP на 20:48: порты 465/587 снова доступны, но `smtp.yandex.ru` всё ещё
  отвечает `Login denied` на выданный пароль приложения (идёт заявленный Яндексом интервал
  активации 2–3 часа). Реальное письмо с логами пока не отправлено; после активации нужно
  повторить тест. Письмо и вложения проверялись локальным mock-сервером.

---

## 21. RouteDeck 0.4.9: окно обновления не поверх всех, сворачивается; быстрый архив (2026-12-31)

- `UpdateDialog`: снят `TopMost`, включён `ShowInTaskbar`, добавлена кнопка «—» рядом с «✕»
  (`WindowState = FormWindowState.Minimized`). Окно больше не перекрывает другие программы,
  его можно свернуть и вернуть из панели задач. `NoticeDialog` также переведён на
  `TopMost = false`.
- Внешний вид обновлённого окна проверен отдельным WinForms-хостингом: 580×380, кнопки
  «—» и «✕» в заголовке, кнопки «Позже» и «Обновить» на месте.
- `scripts\release.ps1`: по умолчанию собирает `dist\RouteDeck-win-x64.zip` как лёгкий
  app-layer архив из `RouteDeck.exe`, `RouteDeck.dll`, `RouteDeck.deps.json`,
  `RouteDeck.runtimeconfig.json`, `bugreport.json`, `web`, `assets`, `runtimes`, `native`
  и `runtime\map-service` — только изменяемые файлы приложения. Большие неизменные
  `runtime\node`, `data`, .NET runtime и остальные корневые зависимости остаются на месте;
  обновлятор просто распаковывает архив поверх каталога установки. Флаг `-FullUpdate`
  возвращает полный архив. Установщик `.exe` всегда содержит полную копию.
- Проверка архива 0.4.9: 38 записей, `tar -xf` проходит, SHA-256 `RouteDeck.dll` внутри
  архива совпадает с `dist\app\RouteDeck.dll`, контрольная сумма `.sha256` совпадает.
  Размер архива автообновления — **1 047 680 байт** вместо ~191,5 МБ у 0.4.8.
- Коммит `ca8d038`, версия **0.4.9**, тег **v0.4.9**, GitHub Release `v0.4.9` опубликован
  как latest (draft создан без ассетов, файлы загружены по одному, затем
  `--draft=false --latest`):
  - `RouteDeck-Setup-0.4.9.exe` — 151 482 740 байт, SHA-256
    `3ba7020edc3c1669e381562ee561ba3f0d11a6c34d8b05f277ed570e84961531`;
  - `RouteDeck-win-x64.zip` — 1 047 680 байт, SHA-256
    `209068ef733d1f3e9eb8c340821c4fde1512512aff40e6fdb8ea8d4c3db8825d`.
- Фоновая SMTP-проверка на 21:21 была остановлена по просьбе пользователя полностью удалить
  установленную RouteDeck; тестовое письмо не отправлялось. Пользователь выбрал удаление
  только установленной версии и её следов (без рабочей папки проекта). Удалены программа
  0.4.8, `%LOCALAPPDATA%\RouteDeck`, плагин из игры, ярлыки, ключи
  `HKCU\Software\RouteDeck` и uninstall-запись, дамп падения, старый установщик 0.4.0
  из «Загрузок» и ссылка в «Недавних». Правило брандмауэра `RouteDeck (local phone mode)`
  осталось: для его удаления нужны права администратора. Исходники и рабочая папка
  проекта не удалялись.

---

## 22. RouteDeck 0.4.10: установщик меньше на 24,6 МБ; шаг телефона без окна PowerShell (2026-12-31)

- Анализ размера 0.4.9: `dist\app` — 394,6 МБ. Внутри: `data\maps` — 108,0 МБ
  (векторные тайлы, графы маршрутов), `runtime\node\node.exe` — 88,5 МБ, корневые файлы
  .NET/WindowsDesktop/ASP.NET Core — 195,7 МБ. В сжатом виде по оценке XZ: карта ~63,8 МБ,
  Node ~22,2 МБ, .NET/ASP.NET ~56,6 МБ; установщик 0.4.9 — 151 482 740 байт.
- `scripts\release.ps1` после `dotnet publish` удаляет неиспользуемые компоненты runtime:
  WPF/WinForms designer (`Presentation*.dll`, `ReachFramework`, `System.Printing`,
  `WindowsBase`, `WindowsFormsIntegration`, `wpfgfx`, `DWriteForwarder`, `PenImc`,
  `D3DCompiler`, `System.Xaml`, `System.Windows.Forms.Design*`, `Microsoft.Web.WebView2.Wpf`),
  62 неиспользуемых файла ASP.NET Core (MVC, Razor, Components, SignalR, Identity,
  DataProtection, IIS/HttpSys, Quic-транспорт и др.), XML-документацию и `RouteDeck.pdb`.
  Всего удаляется **63,1 МБ** исходных файлов; `dist\app` уменьшается до 331,5 МБ. В
  приложении остаются только реально загружаемые библиотеки (проверено трассировкой
  `AssemblyLoad` при запуске UI и API: 24 сборки `Microsoft.AspNetCore.*`, WinForms и
  WebView2 WinForms; WPF не загружается).
- Сжатие установщика по умолчанию переключено на `lzma2/ultra64` (и в `release.ps1`,
  и в `RouteDeck.iss`). Проверка pruned-сборки: приложение 0.4.9/0.4.10 запускается,
  карта отрисовывается, `/api/health`, `/api/bootstrap`, `/api/state`, `/api/nav/follow`,
  `/api/network/refresh` отвечают 200; финальная 0.4.10 отдаёт `version=0.4.10`, `ok=True`,
  индекс UI — 200. Установленная у пользователя копия не создавалась.
- **0.4.10**: `RouteDeck-Setup-0.4.10.exe` — **126 870 709 байт** (~127 МБ, ~121 МиБ),
  SHA-256 `25bef3be85b3def60ae4f3db80134280e4d3c5e0f1d263b42558023d1899c4aa`;
  `RouteDeck-win-x64.zip` — 1 047 691 байт, SHA-256
  `49c85feb8beaf937570f403f75c0b370c7546eef9cdcbf1a3482fee5ed5d1980`.
  Экономия установщика против 0.4.9 — 24,6 МБ (~16%). Меньше ~50 МБ без выноса карты и
  Node в отдельную загрузку не получить: это уже не «вес кода», а обязательные данные и
  движки; онлайн-разбиение уменьшит начальный файл, но не общий объём загрузки.
- Шаг «Доступ с телефона»: `packaging\AllowPhone.ps1` больше не пишет в консоль и не
  делает `Start-Sleep`; дочерний повышенный PowerShell запускается с
  `-Verb RunAs -WindowStyle Hidden -NonInteractive` (и сам скрипт тоже с
  `-WindowStyle Hidden`). Отмена UAC перехватывается и завершает шаг с кодом 0 — установка
  продолжается без доступа с телефона. В `[Run]` установщика передаются
  `-NoProfile -NonInteractive -WindowStyle Hidden`, флаги `runhidden runasoriginaluser`.
  Проверено: скрытый родительский и дочерний процессы создают `MainWindowHandle=0`,
  маркер выполнения записан; окна PowerShell нет. Остаётся только системный запрос UAC
  (его подтверждение автоматически не тестировалось). Inno не принимает флаги
  `waituntilterminated`/`ignoreerrors` у `[Run]` — они убраны, сборка проходит.
- Коммиты `00660f1` (pruning + compression + AllowPhone/iss), `d11be8b`/`3e31a55` (флаги
  Inno) и `a3f3e7e` (окончательные regex pruning), тег **v0.4.10**, GitHub Release
  `v0.4.10` опубликован как latest через draft + поштучную загрузку ассетов.
- Тестовые процессы остановлены, временные копии `tools\tmp\prune-*`, `appdata-*`,
  `LoadTrace`, дампы `RouteDeck.exe.*.dmp`/`MailerTest.exe.*.dmp` удалены. Пользователь
  собирается скачать 0.4.10 заново; в его системе остаётся только старое правило
  брандмауэра (удалится/пересоздастся при установке с галочкой телефона).

---

## 23. RouteDeck 0.4.11–0.4.12: живой экран GPS (не заглушка и не первый кадр) и возврат маршрута (2026-12-31)

- Пользователь установил 0.4.10 заново, зашёл в игру — в кабине осталась ванильная
  красная заглушка «GPS». По логам: `RouteDeckBridge.dll` загрузился, телеметрия
  работала (`ETS 2 · LIVE`), WGC захватил первый кадр, `Screen patch 'gps' applied`,
  но не было `replaced GPS texture`, `redirected`, fingerprint match. Причина:
  перенаправление очереди материалов может не сработать, а fallback по FNV-хэшу
  первого мипа не совпал (`pInitialData`/хэш дали `fp=0`). `CreateTexture2D` при этом
  видел ванильные текстуры главного GPS (`256x256 BC1_SRGB mips9 array1`) и
  `/video/gps.tobj` (`512x512 BGRA_SRGB array1`). В 0.4.11 (коммит `dcda1fb`) в
  `native\src\dx11\CreateTexture2D.cpp` добавлен fallback по точному дескриптору
  этих двух GPS-текстур (с логом `descriptor fallback`), а в `texture_route.cpp`
  логируются первые вызовы процессора очереди после инициализации и пути
  `gps/video/tablet`. В `dcda1fb` также вошла версия 0.4.11.
- **Ошибка во время диагностики:** запуск `unins000.exe /?` в 0.4.10 фактически
  запустил штатный деинсталлятор, который при работающем процессе удалил ini плагина,
  реестр, ярлыки и большую часть файлов установленной 0.4.10 (процесс продолжал
  работать из памяти). Установка восстановлена через elevated-установку 0.4.11
  (`/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS="desktopicon,firewall"`), затем
  обновлена до 0.4.12. Плагин в игре после 0.4.12: SHA-256
  `84C0C00418DFC7003C3186DC0BC89C39E0C6BA80F3B593CF469FF156C016873B`.
- После 0.4.11 заглушки уже не было, но картинка в кабине **застыла на первом кадре**:
  в `game.log` был `first WGC frame written ...`, но дальнейших обновлений текстуры
  не было; при этом `new_frame`/watchdog не логировали ошибок, а окно RouteDeck
  находилось на втором мониторе (`x=-1305`) или за полноэкранной игрой. Вывод:
  WGC-захват окна ненадёжен в этой конфигурации (особенно fullscreen/второй монитор),
  поэтому нельзя делать его единственным источником кадров.
- В 0.4.12 (коммит `a1c94af`):
  - `AppForm.InitializeWebViewAsync` запускает `FramePublisher` (shared memory
    `Local\RouteDeckFrames`) по умолчанию; `ROUTEDECK_SHARED_FRAMES=0` оставлен только
    как отладочный откат. `Core\FramePublisher.cs` теперь масштабирует/letterbox-ит
    кадр в 1280×720 при изменении размера окна вместо остановки публикации.
  - `native\src\autoconfig.cpp` всегда создаёт `HybridSource` (shared memory —
    первичный источник, WGC/GDI — fallback), даже если в старом ini стоит `shm=0`;
    `packaging\RouteDeckBridge.ini` теперь `shm=1`. В live-игре подтверждено:
    `Shared-memory frame source active: 1280x720 frames from Local\RouteDeckFrames`,
    в `game.log` пропали простои; независимый probe header mapping показал
    `latestFrame 194 → 203` за 1 с (≈9 fps), а на скриншоте кабины отображается
    живая карта RouteDeck с текущей позицией и синей линией маршрута вместо
    европейского первого кадра/заглушки.
  - `src\RouteDeck\Core\Routing.cs`: устранён баг авто-маршрута, из-за которого после
    временной ошибки `Сервис карты не отвечает: ... (127.0.0.1:56892)` ключ заказа
    помечался обработанным и маршрут больше не строился. Теперь при transient-ошибке
    `_jobKey` сбрасывается и повтор идёт через `AutoRouteRetryDelayMs=3000`; ручной
    маршрут и отмена по-прежнему подавляют авто-маршрут для текущего заказа.
    Проверка: после перезапуска RouteDeck (обычным способом, через ярлык) лог:
    `Маршрут построен (job/job): «Spinelli» · Parma, 141,7 км`; `/api/state` показывает
    `navigation.status=ready, source=job, route=True`.
- Наблюдение по стенду: RouteDeck, запущенный из диагностической оболочки, получал
  `WSAEADDRNOTAVAIL` на исходящие HTTP (и GitHub, и `127.0.0.1`), хотя сам node-сервер
  отвечал `curl`. Перезапуск через Explorer/ярлык сразу восстановил и внешний, и
  локальный HTTP. Это не дефект приложения, но ретрай маршрута оставлен как защита от
  реальных временных сбоев.
- Артефакты 0.4.12: `RouteDeck-Setup-0.4.12.exe` — 126 865 916 байт, SHA-256
  `8c21cee3fd3db4e4d09dc8f4c97fc26f82e8106338d6c5a5ffc3650c3599a2d8`; `RouteDeck-win-x64.zip`
  — 1 048 204 байта, SHA-256 `eca01970db5213ab05f0e017ef314729d19a645c5ac222140450624e8388b2f1`.
  Тег `v0.4.12`, GitHub Release `v0.4.12` опубликован как latest. Неопубликованный
  draft/tag `v0.4.11` удалены, чтобы не плодить релизы.
- Установленная у пользователя копия обновлена до **0.4.12** и запущена обычным
  способом; игра запущена, экран в кабине и маршрут проверены вживую. Установщик
  0.4.12 собран с тем же pruning/ultra64, что и 0.4.10.

---

## 24. Исправление регрессии 0.4.12 в 0.4.13: причина зависания — лишние live-текстуры (2026-12-31)

- **0.4.12 была выпущена ошибочно.** После её установки пользователь сообщил: экран
  в кабине снова застыл на первом кадре, появились верхняя панель RouteDeck и серая
  рамка. Разбор живых логов и дампа shared-memory кадра (`tools\tmp\current-shm.png`):
  - `FramePublisher` отдаёт **JPEG-снимок всего WebView2 1280×720**, включая веб-шапку
    `RouteDeck BETA`, кнопки окна и без чёрной рамки. WGC-источник до этого обрезал
    верхние 54 px, вырезал прозрачные поля и рисовал 8-px чёрную рамку, поэтому старый
    вид в кабине был без панели и без серой каймы. Включение shared memory по умолчанию
    в 0.4.12 и было причиной «верхней панели» и «серой рамки».
  - Главная причина зависания — **не** WGC: в `CreateTexture2D.cpp` fallback по
    дескриптору `256×256 BC1 mips9 array1` / `512×512 BGRA array1` из 0.4.11 заменял
    **все** повторяющиеся текстуры с такими параметрами. В `game.log` после 33–37 с
    пошло много `replaced GPS texture with live ... (#6)` без новых кандидатов; при
    лимите `kMaxLiveTexturesPerScreen=6` старейшая live-текстура удалялась из
    `liveTextures`, переставала обновляться `new_frame()`, а игра продолжала
    показывать именно её — отсюда «первый кадр» и отсутствие реакции на движение.
    `replaced=89`, `first WGC frame written=1`, при этом `latestFrame` shared memory
    рос (≈9 fps), то есть источник кадров был жив.
  - Маршрут в 0.4.12 уже восстановился после перезапуска RouteDeck через Explorer
    (`Маршрут построен (job/job): «Spinelli» · Parma, 141,7 км`, state
    `status=ready, route=True`), но пользователь видел застывшую кабину и не считал
    исправление принятым. `WSAEADDRNOTAVAIL` у процесса, запущенного из
    диагностической оболочки, — артефакт стенда, не приложения.
- **0.4.13 (в работе):**
  - `native\src\dx11\CreateTexture2D.cpp`: `kMaxLiveTexturesPerScreen` увеличен с 6
    до 12; descriptor fallback теперь только для первых `main`-кандидатов `n<=3` и
    первых `video`-кандидатов `n<=2`; дальнейшие похожие текстуры не подменяются
    (`ignored extra lookalike`), а routed placeholder 64×2048 продолжает работать
    через очередь материалов. Так прекращается churn live-текстур и сохраняется
    поддержка случаев, когда игра не запросила GPS через очередь.
  - `AppForm` возвращается к проверенному WGC-захвату по умолчанию
    (`ROUTEDECK_SHARED_FRAMES=1` — только отладочный opt-in); `autoconfig.cpp/.h` и
    `packaging\RouteDeckBridge.ini` возвращены к `shm=0`/WGC-only; прежняя обрезка
    шапки, удаление серых полей и чёрная рамка снова делает WGC. Исправление
    маршрута из 0.4.12 (`Routing.cs`) остаётся.
  - Версия поднята до **0.4.13**, README/установщик/`Models.cs` обновлены, заметки
    `dist\release\notes-0.4.13.md`. Сборка, установка и живая проверка (план: сначала
    убедиться, что в `game.log` число подмен ограничено, верхняя панель/рамка
    отсутствуют, карта в кабине двигается дольше 10 секунд) — результаты дописаны
  ниже после проверки. **0.4.12 остаётся в истории GitHub как ошибочный релиз;
    0.4.13 должен стать latest.**

---

## 25. Итог: проверенная сборка выпущена как 0.4.11, локальная установка удалена (2026-12-31)

- Пользователь проверил установленную локально исправленную сборку (код коммита `9593f21`
  с временной версией `0.4.13`) и подтвердил: **«хорошо, она работает»** — экран в кабине
  живой, без панели/рамки, маршрут на месте. По его просьбе эта же проверенная сборка
  переименована в **0.4.11** и выпущена как следующая после 0.4.10; коммит переименования
  `b9ba614` (`chore: label verified cabin-screen fix as 0.4.11 for release`), исходный
  фикс — `9593f21`.
- Итог исправлений, вошедших в выпущенную 0.4.11: (1) `CreateTexture2D.cpp`:
  descriptor fallback только для первых 3 main- и 2 video-кандидатов, лимит live-текстур
  увеличен с 6 до 12 — устранён churn, из-за которого отображаемая текстура выпадала из
  обновления; (2) `AppForm`/`autoconfig` возвращены к проверенному WGC-захвату по
  умолчанию (`shm=0`), поэтому кадр снова обрезается без веб-шапки и получает чёрную
  рамку; (3) сохранён повтор авто-маршрута через 3 с (`Routing.cs`).
- **GitHub:** временный ошибочный релиз `v0.4.12` и его тег удалены; черновой `v0.4.11`
  удалён ранее. Итоговый релиз **v0.4.11** опубликован как latest (draft + поштучная
  загрузка ассетов):
  - `RouteDeck-Setup-0.4.11.exe` — 126 861 556 байт, SHA-256
    `3fba93a90947e410690e53166f6a244c342e125963458ff89e8fab237598f9e2`;
  - `RouteDeck-win-x64.zip` — 1 048 360 байт, SHA-256
    `abb7337bdf2f80020ebf4868ee4306a75aac3b88f3dcbf8220756e48cd192962`.
  Финальные файлы пересобраны официальным `scripts\release.ps1 -Version 0.4.11 -StageOnly`
  из коммита `b9ba614`; плагин в релизе — SHA-256
  `798E7813665552E611E5FF88D3A676376AD23E8BAB2CA11E32A8AA010EE2E220`, версия приложения
  `0.4.11.0`.
- После публикации локальная установленная копия полностью удалена по просьбе
  пользователя (он скачает релиз сам): остановлены RouteDeck/ETS 2, выполнен
  `unins000.exe /VERYSILENT`, удалены `%LOCALAPPDATA%\Programs\RouteDeck`,
  `%LOCALAPPDATA%\RouteDeck`, `Documents\Euro Truck Simulator 2\RouteDeckBridge`,
  `RouteDeckBridge.dll/.ini` из игры, ярлыки, ключ `HKCU\Software\RouteDeck`,
  uninstall-запись, дампы `RouteDeck.exe.*.dmp` и правило брандмауэра
  `RouteDeck (local phone mode)`. Проверено: процессов нет, этих путей нет, firewall
  `No rules match`. Рабочая папка проекта/исходники не затрагивались.

---

## 26. Замена релиза 0.4.11: багрепорты через IPv4 и подсказка про VPN (2026-12-31)

- Пользователь сообщил, что из окна «Сообщить о баге» отправка падает с
  `Попытка установить соединение была безуспешной...` (в логе
  `2026-12-31 22:17:44 WRN Не удалось отправить отчёт о баге: ...`). SMTP-пароль
  при этом был исправен: он был активирован после включения IMAP в настройках Яндекс
  Почты (`Настройки → Почтовые программы`; в браузере включён доступ и нажата
  «Сохранить доступ»). Тест `smtplib`/IPv4 TCP проходил, а стандартный
  `new TcpClient()` в .NET получал `WSAEADDRNOTAVAIL`/таймаут из-за dual-mode
  IPv6-сокета. Пользователь также подтвердил, что у него был включён VPN.
- Исправление (`src\RouteDeck\Core\BugReportMailer.cs`): SMTP-соединение создаётся
  с `new TcpClient(AddressFamily.InterNetwork)`. Проверено реальным почтовым клиентом
  RouteDeck (`MailProbe` с тем же `BugReportMailer.cs` и боевым `bugreport.json`):
  `REAL_MAILER_OK` за 0,6 с, затем ещё два раза подряд `REAL_MAILER_OK`. После установки
  0.4.12 в реальном окне RouteDeck нажатие «Отправить» дало `Отчёт отправлен. Спасибо!`
  (лог: `Отчёт о баге отправлен на ...`).
- `src\RouteDeck\BugReportDialog.cs`: при сетевой ошибке (SocketException/IOException
  или сообщение о соединении/отклике/адресе) вместо длинного технического текста
  показывается: «Не удалось подключиться к почтовому серверу. Проверьте, не включён ли
  у вас VPN — он может блокировать отправку. Попробуйте отключить VPN и отправить отчёт
  ещё раз.»; для 535 осталось сообщение о пароле/IMAP/SMTP. Высота окна увеличена
  640→700 px, область статуса 36→82 px, чтобы подсказка не обрезалась.
- По просьбе пользователя существующий релиз **0.4.11 заменён** этой же версией, а не
  выпущен как новый номер: старый release/tag `v0.4.11` удалены, коммит `24056ef`
  (`fix: send bug reports over IPv4 and suggest checking VPN on network errors`) и новый
  тег `v0.4.11` опубликованы как latest. Итоговые ассеты:
  - `RouteDeck-Setup-0.4.11.exe` — 126 854 689 байт, SHA-256
    `4261952ff79136a08feba93346d5c5aea401a89fff12a0f23ef2c5baba60548a`;
  - `RouteDeck-win-x64.zip` — 1 048 686 байт, SHA-256
    `44517fe7cc37d8d19bfc59f84239f34d493b73c0be052198de30121299d84588`.
  Версия установленной сборки при этом остаётся 0.4.11; на GitHub latest — v0.4.11.
