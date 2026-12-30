# Builds RouteDeck (Release) with the repository-pinned .NET SDK and runs the automatic
# routing tests. Everything the SDK writes (CLI home, TEMP, APPDATA) stays under
# research\autoroute\.local; NuGet packages are reused from tools\nuget-packages.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File research\autoroute\build-and-test.ps1
#
# The e2e script starts its own server-only instances on ports 17343 (demo) / 17344 (live
# telemetry on UDP 48166 via --telemetry-port) and cleans them up afterwards. It never uses
# port 17321 or the installed app's UDP 48156.
param(
    [switch]$SkipBuild,
    [switch]$SkipUnit,
    [switch]$SkipE2E
)
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$root = Split-Path (Split-Path $here -Parent) -Parent
$node = Join-Path $root "vendor\node\node.exe"
$dotnet = Join-Path $root "tools\dotnet\dotnet.exe"
$local = Join-Path $here ".local"
foreach ($dir in @("dotnet-home", "temp", "appdata")) {
    New-Item -ItemType Directory -Force -Path (Join-Path $local $dir) | Out-Null
}
$env:DOTNET_CLI_HOME = Join-Path $local "dotnet-home"
$env:DOTNET_ROOT = Join-Path $root "tools\dotnet"
$env:NUGET_PACKAGES = Join-Path $root "tools\nuget-packages"
$env:TEMP = Join-Path $local "temp"
$env:TMP = $env:TEMP
$env:APPDATA = Join-Path $local "appdata"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = "1"
$env:DOTNET_NOLOGO = "1"
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = "1"

if (-not $SkipBuild) {
    & $dotnet build (Join-Path $root "src\RouteDeck\RouteDeck.csproj") -c Release -v minimal
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
if (-not $SkipUnit) {
    & $node --test (Join-Path $here "resolver.test.mjs")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
if (-not $SkipE2E) {
    & $node (Join-Path $here "e2e-autoroute.mjs")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
exit 0
