param([string]$ExePath = (Join-Path $env:LOCALAPPDATA "Programs\RouteDeck\RouteDeck.exe"))

$ErrorActionPreference = "Stop"
$ruleName = "RouteDeck (local phone mode)"
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    Write-Host "Запрашиваю права администратора для добавления правила брандмауэра (только для частных сетей)..." -ForegroundColor Cyan
    $argLine = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -ExePath "{1}"' -f $PSCommandPath, $ExePath
    $p = Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList $argLine -PassThru -Wait
    if ($p -and $p.ExitCode -ne 0) { Write-Host "Правило не добавлено (код $($p.ExitCode))." -ForegroundColor Yellow }
    exit $p.ExitCode
}

if (-not (Test-Path -LiteralPath $ExePath)) {
    throw "RouteDeck.exe не найден: $ExePath. Сначала установите RouteDeck."
}
$ExePath = (Resolve-Path -LiteralPath $ExePath).Path
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName $ruleName -Description "RouteDeck local web UI for the phone (TCP 17321-17326). LAN use only." -Direction Inbound -Action Allow -Profile Private,Domain -Protocol TCP -LocalPort "17321-17326" -Program $ExePath -Enabled True | Out-Null
Write-Host "Готово: доступ с телефона разрешён для $ExePath (частные и доменные сети, TCP 17321-17326)." -ForegroundColor Green
Start-Sleep -Seconds 2
