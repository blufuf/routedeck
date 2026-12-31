param([string]$ExePath = (Join-Path $env:LOCALAPPDATA "Programs\RouteDeck\RouteDeck.exe"))

$ErrorActionPreference = "Stop"
$ruleName = "RouteDeck (local phone mode)"
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    # The installer launches this helper hidden. The elevated child must be
    # hidden too: the user should only see the standard Windows UAC prompt.
    $argLine = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -ExePath "{1}"' -f $PSCommandPath, $ExePath
    try {
        $p = Start-Process -FilePath "powershell.exe" -Verb RunAs -WindowStyle Hidden -ArgumentList $argLine -PassThru -Wait -ErrorAction Stop
    } catch {
        # UAC was cancelled. Phone access is optional, so finish the install quietly.
        exit 0
    }
    if ($p) { exit $p.ExitCode }
    exit 0
}

if (-not (Test-Path -LiteralPath $ExePath)) {
    throw "RouteDeck.exe не найден: $ExePath. Сначала установите RouteDeck."
}
$ExePath = (Resolve-Path -LiteralPath $ExePath).Path
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName $ruleName -Description "RouteDeck local web UI for the phone (TCP 17321-17326). LAN use only." -Direction Inbound -Action Allow -Profile Private,Domain -Protocol TCP -LocalPort "17321-17326" -Program $ExePath -Enabled True | Out-Null
