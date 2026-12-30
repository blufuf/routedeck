param(
    [Parameter(Position = 0)]
    [string]$Project = "SmtcProbe\SmtcProbe.csproj",
    [switch]$DebugBuild,
    [switch]$NoRestore
)

# Builds a prototype project with the repository-pinned SDK and an offline
# NuGet feed. Everything the script writes (CLI home, package cache, TEMP,
# APPDATA for NuGet) stays under research\music\.local.
$ErrorActionPreference = "Stop"
$music = $PSScriptRoot
$root = Split-Path (Split-Path $music -Parent) -Parent
$dotnet = Join-Path $root "tools\dotnet\dotnet.exe"
$local = Join-Path $music ".local"
foreach ($dir in @("dotnet-home", "nuget-packages", "temp", "appdata")) {
    New-Item -ItemType Directory -Force -Path (Join-Path $local $dir) | Out-Null
}

$env:DOTNET_CLI_HOME = Join-Path $local "dotnet-home"
$env:NUGET_PACKAGES = Join-Path $local "nuget-packages"
$env:TEMP = Join-Path $local "temp"
$env:TMP = $env:TEMP
$env:APPDATA = Join-Path $local "appdata"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = "1"
$env:DOTNET_NOLOGO = "1"
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = "1"

$projectPath = if ([System.IO.Path]::IsPathRooted($Project)) { $Project } else { Join-Path $music $Project }
if (-not (Test-Path -LiteralPath $projectPath)) { throw "Project not found: $projectPath" }

if (-not $NoRestore) {
    & $dotnet restore $projectPath --configfile (Join-Path $music "NuGet.Config") -v minimal
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$configuration = if ($DebugBuild) { "Debug" } else { "Release" }
& $dotnet build $projectPath -c $configuration --no-restore -v minimal
exit $LASTEXITCODE
