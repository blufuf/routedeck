param(
    [string]$InstallDir = "",
    [string]$GameDir = "",
    [switch]$RemoveUserData,
    [switch]$RestoreLegacyPrism,
    [switch]$FirewallOnly,
    [switch]$NonInteractive
)

$ErrorActionPreference = "Continue"
$ruleName = "RouteDeck (local phone mode)"
$stateDir = Join-Path $env:LOCALAPPDATA "RouteDeck"
$stateFile = Join-Path $stateDir "install.json"

function Test-Administrator {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if ($FirewallOnly) {
    if (-not (Test-Administrator)) { throw "Нужны права администратора." }
    Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
    Write-Host "Firewall: правило RouteDeck удалено." -ForegroundColor Green
    exit 0
}

if (-not $InstallDir) {
    $InstallDir = Join-Path $env:LOCALAPPDATA "Programs\RouteDeck"
    if (Test-Path -LiteralPath $stateFile) {
        try { $saved = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json; if ($saved.InstallDir) { $InstallDir = [string]$saved.InstallDir }; if (-not $GameDir -and $saved.GameDir) { $GameDir = [string]$saved.GameDir } } catch { }
    }
}
if (-not $GameDir) {
    foreach ($c in @("C:\Games\Euro Truck Simulator 2", "C:\Program Files (x86)\Steam\steamapps\common\Euro Truck Simulator 2")) {
        if (Test-Path -LiteralPath (Join-Path $c "bin\win_x64")) { $GameDir = $c; break }
    }
}

Write-Host "=== RouteDeck: удаление ===" -ForegroundColor Cyan
Write-Host "Папка приложения: $InstallDir"
Write-Host "Папка игры: $GameDir"

Get-Process -Name "RouteDeck" -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 400

# Firewall rule requires elevation.
if (-not (Test-Administrator)) {
    try {
        $argLine = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -FirewallOnly' -f $PSCommandPath
        Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList $argLine -Wait -WindowStyle Hidden | Out-Null
    } catch { Write-Host "Не удалось удалить правило брандмауэра (нужны права администратора)." -ForegroundColor Yellow }
} else {
    Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
}

foreach ($shortcut in @(
    (Join-Path ([Environment]::GetFolderPath("Desktop")) "RouteDeck.lnk"),
    (Join-Path ([Environment]::GetFolderPath("Programs")) "RouteDeck.lnk")
)) {
    if (Test-Path -LiteralPath $shortcut) { Remove-Item -LiteralPath $shortcut -Force -ErrorAction SilentlyContinue }
}

if ($GameDir) {
    $plugins = Join-Path $GameDir "bin\win_x64\plugins"
    $bridge = Join-Path $plugins "RouteDeckBridge.dll"
    if (Test-Path -LiteralPath $bridge) {
        try { Remove-Item -LiteralPath $bridge -Force -ErrorAction Stop; Write-Host "Мост удалён из plugins." -ForegroundColor Green }
        catch { Write-Host "Не удалось удалить RouteDeckBridge.dll (закройте ETS 2): $($_.Exception.Message)" -ForegroundColor Yellow }
    }
    foreach ($bridgeFile in @("RouteDeckBridge.ini")) {
        $p = Join-Path $plugins $bridgeFile
        if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue }
    }
    if ($RestoreLegacyPrism) {
        $backupDir = Join-Path $stateDir "backup\game-plugins"
        if (Test-Path -LiteralPath $backupDir) {
            $latest = Get-ChildItem -LiteralPath $backupDir -Filter "PrismTextureStreamerFB.*.dll.bak" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
            if ($latest) {
                Copy-Item -LiteralPath $latest.FullName -Destination (Join-Path $plugins "PrismTextureStreamerFB.dll") -Force
                Write-Host "Восстановлен прежний PrismTextureStreamerFB.dll из $($latest.FullName)." -ForegroundColor Green
            }
        }
    }
}

if ((Test-Path -LiteralPath $InstallDir) -and ($InstallDir -match "(?i)\\Programs\\RouteDeck$")) {
    Remove-Item -LiteralPath $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "Папка приложения удалена." -ForegroundColor Green
} else {
    Write-Host "Папка приложения не удалена автоматически (нестандартный путь): $InstallDir" -ForegroundColor Yellow
}

if ($RemoveUserData) {
    if (Test-Path -LiteralPath $stateDir) { Remove-Item -LiteralPath $stateDir -Recurse -Force -ErrorAction SilentlyContinue }
    Write-Host "Настройки, журналы и резервные копии удалены." -ForegroundColor Green
} else {
    Write-Host "Настройки и журналы сохранены в $stateDir (добавьте -RemoveUserData, чтобы удалить их)." -ForegroundColor Gray
}

if (-not $NonInteractive) { Read-Host "Нажмите Enter, чтобы закрыть" | Out-Null }
