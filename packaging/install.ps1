param(
    [string]$SourceDir = "",
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "Programs\RouteDeck"),
    [string]$GameDir = "",
    [switch]$NoFirewall,
    [switch]$NoLaunch,
    [switch]$NonInteractive,
    [switch]$FirewallOnly
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$ruleName = "RouteDeck (local phone mode)"
$logDir = Join-Path $env:LOCALAPPDATA "RouteDeck"
$logFile = Join-Path $logDir "install.log"

function Write-Step([string]$text, [string]$color = "Gray") {
    try { Write-Host $text -ForegroundColor $color } catch { }
    try {
        New-Item -ItemType Directory -Path $logDir -Force | Out-Null
        Add-Content -LiteralPath $logFile -Value ("{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $text) -Encoding UTF8
    } catch { }
}

function Test-Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Add-RouteDeckFirewallRule([string]$appDir) {
    $exe = Join-Path $appDir "RouteDeck.exe"
    Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
    New-NetFirewallRule -DisplayName $ruleName `
        -Description "RouteDeck local web UI for the phone (TCP 17321-17326). LAN use only." `
        -Direction Inbound -Action Allow -Profile Private,Domain -Protocol TCP -LocalPort "17321-17326" `
        -Program $exe -Enabled True | Out-Null
    Write-Step "Firewall: разрешён входящий TCP 17321-17326 для $exe (профили Private, Domain)." "Green"
}

# --- elevated helper mode (called by the main installer when it needs a firewall rule) ---
if ($FirewallOnly) {
    if (-not (Test-Administrator)) { throw "Для добавления правила брандмауэра нужны права администратора." }
    Add-RouteDeckFirewallRule $InstallDir
    exit 0
}

if (-not $SourceDir) {
    $SourceDir = @(
        (Join-Path $PSScriptRoot "app"),
        $PSScriptRoot
    ) | Where-Object { Test-Path -LiteralPath (Join-Path $_ "RouteDeck.exe") } | Select-Object -First 1
}
if (-not $SourceDir -or -not (Test-Path -LiteralPath (Join-Path $SourceDir "RouteDeck.exe"))) {
    throw "Не найдена папка app с RouteDeck.exe рядом с install.ps1. Распакуйте архив целиком и запустите Install.cmd из его корня."
}
$SourceDir = (Resolve-Path -LiteralPath $SourceDir).Path
$InstallDir = [IO.Path]::GetFullPath($InstallDir)

function Find-Ets2Dir {
    $candidates = New-Object System.Collections.Generic.List[string]
    foreach ($fixed in @("C:\Games\Euro Truck Simulator 2", "C:\Program Files (x86)\Steam\steamapps\common\Euro Truck Simulator 2", "C:\Program Files\Steam\steamapps\common\Euro Truck Simulator 2")) {
        $candidates.Add($fixed)
    }
    foreach ($drive in Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue) {
        if (-not $drive.Root) { continue }
        $candidates.Add((Join-Path $drive.Root "Games\Euro Truck Simulator 2"))
        $candidates.Add((Join-Path $drive.Root "SteamLibrary\steamapps\common\Euro Truck Simulator 2"))
        $candidates.Add((Join-Path $drive.Root "Games\Steam\steamapps\common\Euro Truck Simulator 2"))
    }
    foreach ($steam in @("C:\Program Files (x86)\Steam\steamapps\libraryfolders.vdf", "C:\Program Files\Steam\steamapps\libraryfolders.vdf")) {
        if (Test-Path -LiteralPath $steam) {
            $text = Get-Content -LiteralPath $steam -Raw -ErrorAction SilentlyContinue
            foreach ($m in [regex]::Matches($text, '"path"\s+"([^"]+)"')) {
                $lib = $m.Groups[1].Value.Replace("\\", "\")
                $candidates.Add((Join-Path $lib "steamapps\common\Euro Truck Simulator 2"))
            }
        }
    }
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath (Join-Path $candidate "bin\win_x64\eurotrucks2.exe")) { return (Resolve-Path -LiteralPath $candidate).Path }
    }
    return $null
}

Write-Step "=== RouteDeck: установка ===" "Cyan"
Write-Step "Источник: $SourceDir"
Write-Step "Назначение: $InstallDir"

# Upgrade safety: the app files cannot be replaced while the old copy is running.
Get-Process -Name "RouteDeck" -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Step "Закрываю запущенный RouteDeck (PID $($_.Id))..." "Yellow"
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Milliseconds 400

# The app starts a bundled Node sidecar (runtime\node\node.exe) for the map. If RouteDeck is
# upgraded while it runs, give the sidecar a moment to exit; otherwise Windows keeps
# runtime\map-service and node.exe locked and Remove-Item fails halfway through. Wait for all
# processes started from the old install directory and stop any stragglers.
$deadline = (Get-Date).AddSeconds(6)
do {
    $leftover = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($InstallDir, [System.StringComparison]::OrdinalIgnoreCase)
    })
    foreach ($proc in $leftover) { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue }
    if ($leftover.Count -gt 0) { Start-Sleep -Milliseconds 300 }
} while ($leftover.Count -gt 0 -and (Get-Date) -lt $deadline)

if ((Test-Path -LiteralPath $InstallDir) -and ($SourceDir.TrimEnd('\') -ieq $InstallDir.TrimEnd('\'))) {
    Write-Step "Приложение уже запущено из папки установки; копирование не требуется." "Gray"
} else {
    if (Test-Path -LiteralPath $InstallDir) {
        Remove-Item -LiteralPath $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $InstallDir) {
            Start-Sleep -Milliseconds 500
            try { Remove-Item -LiteralPath $InstallDir -Recurse -Force -ErrorAction Stop }
            catch {
                throw "Не удалось заменить файлы в ${InstallDir}: $($_.Exception.Message). Закройте все процессы RouteDeck/node и повторите установку; уже установленная копия могла остаться неполной."
            }
        }
    }
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    # Copy each top-level item to keep this compatible with older Windows PowerShell.
    Get-ChildItem -LiteralPath $SourceDir -Force | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $InstallDir -Recurse -Force
    }
    Write-Step "Файлы приложения скопированы." "Green"
}

# --- native bridge into ETS2 ---
if (-not $GameDir) { $GameDir = Find-Ets2Dir }
if (-not $GameDir -or -not (Test-Path -LiteralPath (Join-Path $GameDir "bin\win_x64"))) {
    Write-Step "ВНИМАНИЕ: ETS 2 не найдена автоматически. Телефонный режим будет работать, но мост в кабину не установлен." "Yellow"
    Write-Step "Запустите: .\install.ps1 -GameDir 'C:\Games\Euro Truck Simulator 2' (или укажите путь к игре)." "Yellow"
} else {
    $GameDir = (Resolve-Path -LiteralPath $GameDir).Path
    $plugins = Join-Path $GameDir "bin\win_x64\plugins"
    New-Item -ItemType Directory -Path $plugins -Force | Out-Null
    $bridgeSource = Join-Path $SourceDir "native\RouteDeckBridge.dll"
    if (-not (Test-Path -LiteralPath $bridgeSource)) {
        Write-Step "ВНИМАНИЕ: в комплекте нет native\RouteDeckBridge.dll. Навигатор и музыка будут работать, экран в кабине — нет." "Yellow"
    } else {
        $runningGame = Get-Process -Name "eurotrucks2" -ErrorAction SilentlyContinue | Select-Object -First 1
        $targetBridge = Join-Path $plugins "RouteDeckBridge.dll"
        $conflict = Join-Path $plugins "PrismTextureStreamerFB.dll"
        if (Test-Path -LiteralPath $conflict) {
            $backupDir = Join-Path $logDir "backup\game-plugins"
            New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
            $backupName = "PrismTextureStreamerFB.{0}.dll.bak" -f (Get-Date -Format "yyyyMMdd-HHmmss")
            Copy-Item -LiteralPath $conflict -Destination (Join-Path $backupDir $backupName) -Force
            Remove-Item -LiteralPath $conflict -Force -ErrorAction Stop
            Write-Step "Найден несовместимый сторонний GPS-плагин PrismTextureStreamerFB.dll. Он убран из plugins, копия сохранена: $(Join-Path $backupDir $backupName)." "Yellow"
            Write-Step "Два этих плагина нельзя загружать одновременно: у них общие DX11/Prism-хуки." "Yellow"
        }
        $same = $false
        if (Test-Path -LiteralPath $targetBridge) {
            try { $same = (Get-FileHash -LiteralPath $targetBridge -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $bridgeSource -Algorithm SHA256).Hash } catch { $same = $false }
        }
        if ($same) {
            Write-Step "Мост RouteDeckBridge.dll уже актуален в игре (SHA-256 совпадает), копирование не требуется." "Green"
        } elseif ($runningGame) {
            throw "ETS 2 запущена, а установленная версия моста отличается от новой. Закройте игру и запустите установщик ещё раз."
        } else {
            try {
                Copy-Item -LiteralPath $bridgeSource -Destination $targetBridge -Force
                $hash = (Get-FileHash -LiteralPath $targetBridge -Algorithm SHA256).Hash
                Write-Step "Мост RouteDeckBridge.dll установлен в игру: $targetBridge" "Green"
                Write-Step "SHA-256 моста: $hash"
            } catch {
                Write-Step "ВНИМАНИЕ: не удалось скопировать RouteDeckBridge.dll в plugins: $($_.Exception.Message)" "Red"
                Write-Step "Если игра запущена — закройте её и повторите установку. Приложение и телефонный режим установлены." "Yellow"
            }
        }
        $bridgeIniSource = Join-Path $SourceDir "native\RouteDeckBridge.ini"
        $bridgeIniTarget = Join-Path $plugins "RouteDeckBridge.ini"
        if ((Test-Path -LiteralPath $bridgeIniSource) -and -not (Test-Path -LiteralPath $bridgeIniTarget)) {
            try { Copy-Item -LiteralPath $bridgeIniSource -Destination $bridgeIniTarget -Force; Write-Step "Настройки моста по умолчанию установлены в RouteDeckBridge.ini." "Green" } catch { Write-Step "Не удалось скопировать RouteDeckBridge.ini: $($_.Exception.Message)" "Yellow" }
        }
    }
}

# --- firewall: the local server always starts with the app; the phone needs an inbound allow rule ---
if (-not $NoFirewall) {
    if (Test-Administrator) {
        try { Add-RouteDeckFirewallRule $InstallDir }
        catch { Write-Step "ВНИМАНИЕ: не удалось добавить правило брандмауэра: $($_.Exception.Message)" "Yellow" }
    } else {
        Write-Step "Для доступа с телефона нужно разрешить RouteDeck в брандмауэре Windows. Сейчас появится запрос UAC — нажмите «Да»." "Cyan"
        $argLine = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -FirewallOnly -InstallDir "{1}"' -f $PSCommandPath, $InstallDir
        try {
            $p = Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList $argLine -PassThru -Wait -WindowStyle Hidden
            if ($p -and $p.ExitCode -eq 0) { Write-Step "Firewall: правило добавлено." "Green" }
            else { Write-Step "Firewall: правило не добавлено (код $($p.ExitCode))." "Yellow" }
        } catch {
            Write-Step "Брандмауэр: запрос администратора отклонён или не показан. Телефонный режим будет доступен только с этого ПК." "Yellow"
            Write-Step "Чтобы открыть доступ с телефона, запустите Install.cmd ещё раз и разрешите UAC, либо выполните от администратора:" "Yellow"
            Write-Step "  powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -FirewallOnly -InstallDir `"$InstallDir`"" "Yellow"
        }
    }
} else {
    Write-Step "Firewall: шаг пропущен (-NoFirewall)." "Yellow"
}

# --- shortcuts ---
try {
    $shell = New-Object -ComObject WScript.Shell
    $target = Join-Path $InstallDir "RouteDeck.exe"
    $desktop = [Environment]::GetFolderPath("Desktop")
    $menu = [Environment]::GetFolderPath("Programs")
    foreach ($pair in @(@((Join-Path $desktop "RouteDeck.lnk"), "Навигатор и медиацентр для ETS 2"), @((Join-Path $menu "RouteDeck.lnk"), "Навигатор и медиацентр для ETS 2"))) {
        $shortcut = $shell.CreateShortcut($pair[0])
        $shortcut.TargetPath = $target
        $shortcut.WorkingDirectory = $InstallDir
        $shortcut.IconLocation = "$target,0"
        $shortcut.Description = $pair[1]
        $shortcut.Save()
    }
    Write-Step "Ярлыки созданы: рабочий стол и меню «Пуск»." "Green"
} catch {
    Write-Step "ВНИМАНИЕ: не удалось создать ярлыки: $($_.Exception.Message)" "Yellow"
}

try {
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
    @{ InstallDir = $InstallDir; GameDir = $GameDir; InstalledAt = (Get-Date).ToString("o") } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $logDir "install.json") -Encoding UTF8
} catch { }

Write-Step "Готово. Запускайте RouteDeck, затем ETS 2." "Green"
Write-Step "Телефон: вкладка «Настройки» → QR-код; телефон и ПК должны быть в одной сети Wi‑Fi/Ethernet (профиль сети — частная)." "Cyan"

if (-not $NoLaunch) {
    try { Start-Process -FilePath (Join-Path $InstallDir "RouteDeck.exe") -WorkingDirectory $InstallDir | Out-Null }
    catch { Write-Step "ВНИМАНИЕ: не удалось запустить приложение: $($_.Exception.Message)" "Yellow" }
}
if (-not $NonInteractive) {
    Write-Host ""
    Read-Host "Нажмите Enter, чтобы закрыть установщик"
}
