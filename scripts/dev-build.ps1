#Requires -Version 5.1
<#
.SYNOPSIS
Builds a DEV build from the current dev branch and optionally publishes it to
the rolling GitHub prerelease named "dev".

The rolling release is never marked Latest and is invisible to stable clients
(UpdateService for stable builds reads /releases/latest, which ignores prereleases).
#>
param(
    [switch]$Upload,
    [switch]$SkipNativeCopy,
    [string]$Notes = "",
    [string]$InnoCompiler = "",
    [string]$Compression = "lzma2/ultra64"
)

$ErrorActionPreference = 'Stop'
$proj = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$git = Join-Path $proj 'tools\git\cmd\git.exe'
$gh = Join-Path $proj 'tools\gh\gh.exe'
$dotnet = Join-Path $proj 'tools\dotnet\dotnet.exe'
$node = Join-Path $proj 'vendor\node\node.exe'
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
$robocopy = Join-Path $env:SystemRoot 'System32\robocopy.exe'

if (-not $InnoCompiler) {
    $InnoCompiler = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
        (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
}
if (-not $InnoCompiler -or -not (Test-Path -LiteralPath $InnoCompiler)) {
    throw "Inno Setup 6.7+ compiler (ISCC.exe) not found. Install it or pass -InnoCompiler <path>."
}

$csprojPath = Join-Path $proj 'src\RouteDeck\RouteDeck.csproj'
$csprojText = Get-Content -LiteralPath $csprojPath -Raw -Encoding UTF8
$versionMatch = [regex]::Match($csprojText, '<Version>([^<]+)</Version>')
if (-not $versionMatch.Success) { throw 'RouteDeck.csproj has no <Version>.' }
$version = $versionMatch.Groups[1].Value.Trim()
$devMatch = [regex]::Match($version, '^(\d+\.\d+\.\d+)-dev\.(\d+)$')
if (-not $devMatch.Success) { throw "Dev build requires a version like 0.4.11-dev.1 (got '$version')." }
$baseVersion = $devMatch.Groups[1].Value
$devBuild = [int]$devMatch.Groups[2].Value
$fileVersion = "$baseVersion.0"

$buildInfo = Get-Content -LiteralPath (Join-Path $proj 'src\RouteDeck\Core\BuildInfo.cs') -Raw -Encoding UTF8
if ($buildInfo -notmatch 'IsDev\s*=\s*true') { throw 'BuildInfo.IsDev must be true for a dev build.' }
$infoVersion = [regex]::Match($buildInfo, 'DevVersion\s*=\s*"([^"]+)"')
$infoBuild = [regex]::Match($buildInfo, 'DevBuild\s*=\s*(\d+)')
if (-not $infoVersion.Success -or $infoVersion.Groups[1].Value -ne $version) {
    throw "BuildInfo.DevVersion must equal csproj Version '$version'."
}
if (-not $infoBuild.Success -or [int]$infoBuild.Groups[1].Value -ne $devBuild) {
    throw "BuildInfo.DevBuild must equal dev build number $devBuild."
}

$devTag = 'dev'
$branch = ''
try { $branch = (& $git -C $proj branch --show-current).Trim() } catch { }
if ($Upload) {
    if ($branch -ne 'dev') { throw 'Upload is allowed only from the dev branch.' }
    $dirty = & $git -C $proj status --porcelain
    if ($dirty) { throw 'Working tree is not clean. Commit changes to dev before uploading a dev build.' }
}

$env:GH_CONFIG_DIR = Join-Path $proj 'tools\gh-config'
$env:PATH = "$proj\tools\gh;$proj\tools\git\cmd;$env:PATH"
$env:GIT_TERMINAL_PROMPT = '0'
$env:DOTNET_ROOT = Join-Path $proj 'tools\dotnet'
$env:DOTNET_CLI_HOME = Join-Path $proj 'tools\dotnet-home'
$env:APPDATA = Join-Path $proj 'tools\appdata'
$env:NUGET_PACKAGES = Join-Path $proj 'tools\nuget-packages'
$env:TMP = Join-Path $proj 'tools\tmp'
$env:TEMP = Join-Path $proj 'tools\tmp'
$env:MSBUILDDISABLENODEREUSE = '1'

& $node --check (Join-Path $proj 'web\app.js')
if ($LASTEXITCODE -ne 0) { throw 'web\app.js failed node --check.' }

$devDir = Join-Path $proj 'dist\dev'
$appDir = Join-Path $devDir 'app'
New-Item -ItemType Directory -Force -Path $devDir | Out-Null
if (Test-Path -LiteralPath $appDir) {
    $resolved = (Resolve-Path -LiteralPath $appDir).Path
    if (-not $resolved.StartsWith($devDir, [StringComparison]::OrdinalIgnoreCase)) { throw "Unexpected dev app path: $resolved" }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}

& $dotnet restore $csprojPath -r win-x64 --configfile (Join-Path $proj 'NuGet.config') -v q
if ($LASTEXITCODE -ne 0) { throw 'dotnet restore failed.' }
& $dotnet publish $csprojPath -c Release -r win-x64 --self-contained true --no-restore -p:UseSharedCompilation=false -o $appDir -v q
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed.' }

function Remove-PublishFiles {
    param([string]$Directory, [string]$Include, [string[]]$Patterns)
    $removed = 0
    Get-ChildItem -LiteralPath $Directory -File -Filter $Include | ForEach-Object {
        $name = $_.Name
        $drop = $false
        foreach ($pattern in $Patterns) {
            if ($name -match $pattern) { $drop = $true; break }
        }
        if ($drop) {
            $removed += $_.Length
            Remove-Item -LiteralPath $_.FullName -Force
        }
    }
    return $removed
}
$unusedDesktopPatterns = @(
    '^Presentation.*\.dll$', '^ReachFramework\.dll$', '^System\.Printing\.dll$', '^WindowsBase\.dll$',
    '^WindowsFormsIntegration\.dll$', '^wpfgfx.*\.dll$', '^DirectWriteForwarder\.dll$', '^PenImc.*\.dll$',
    '^D3DCompiler.*\.dll$', '^System\.Xaml\.dll$', '^System\.Windows\.Controls\.Ribbon\.dll$',
    '^System\.Windows\.Forms\.Design.*\.dll$', '^System\.Windows\.Input\.Manipulations\.dll$',
    '^System\.Windows\.Presentation\.dll$', '^Microsoft\.Web\.WebView2\.Wpf\.dll$'
)
$unusedAspNetPatterns = @(
    '^Microsoft\.AspNetCore\.Mvc(\.|$)', '^Microsoft\.AspNetCore\.Components(\.|$)', '^Microsoft\.AspNetCore\.SignalR(\.|$)',
    '^Microsoft\.AspNetCore\.Razor(\.|$)', '^Microsoft\.AspNetCore\.Identity\.dll$', '^Microsoft\.AspNetCore\.DataProtection(\.|$)',
    '^Microsoft\.AspNetCore\.Diagnostics(\.|$)', '^Microsoft\.AspNetCore\.Localization(\.|$)', '^Microsoft\.AspNetCore\.ResponseCaching(\.|$)',
    '^Microsoft\.AspNetCore\.Authentication\.dll$', '^Microsoft\.AspNetCore\.Authentication\.(BearerToken|Cookies|Core|OAuth)\.dll$',
    '^Microsoft\.AspNetCore\.Http\.Connections(\.|$)', '^Microsoft\.AspNetCore\.Server\.IIS(Integration)?\.dll$',
    '^Microsoft\.AspNetCore\.Server\.HttpSys\.dll$', '^Microsoft\.AspNetCore\.Server\.Kestrel\.Transport\.Quic\.dll$',
    '^Microsoft\.AspNetCore\.Antiforgery\.dll$', '^Microsoft\.AspNetCore\.Authorization\.Policy\.dll$',
    '^Microsoft\.AspNetCore\.CookiePolicy\.dll$', '^Microsoft\.AspNetCore\.Cors\.dll$',
    '^Microsoft\.AspNetCore\.Cryptography(\.|$)', '^Microsoft\.AspNetCore\.Html\.Abstractions\.dll$',
    '^Microsoft\.AspNetCore\.HttpLogging\.dll$', '^Microsoft\.AspNetCore\.HttpsPolicy\.dll$',
    '^Microsoft\.AspNetCore\.OutputCaching\.dll$', '^Microsoft\.AspNetCore\.RateLimiting\.dll$',
    '^Microsoft\.AspNetCore\.RequestDecompression\.dll$', '^Microsoft\.AspNetCore\.ResponseCompression\.dll$',
    '^Microsoft\.AspNetCore\.Rewrite\.dll$', '^Microsoft\.AspNetCore\.Session\.dll$'
)
$pruned = 0
$pruned += Remove-PublishFiles -Directory $appDir -Include '*.dll' -Patterns $unusedDesktopPatterns
$pruned += Remove-PublishFiles -Directory $appDir -Include 'Microsoft.AspNetCore*.dll' -Patterns $unusedAspNetPatterns
$pruned += Remove-PublishFiles -Directory $appDir -Include '*.xml' -Patterns @('\.xml$')
$pdbPath = Join-Path $appDir 'RouteDeck.pdb'
if (Test-Path -LiteralPath $pdbPath) { Remove-Item -LiteralPath $pdbPath -Force }
foreach ($required in @('RouteDeck.exe', 'RouteDeck.dll', 'System.Windows.Forms.dll', 'Microsoft.Windows.SDK.NET.dll', 'Microsoft.AspNetCore.Server.Kestrel.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll')) {
    if (-not (Test-Path -LiteralPath (Join-Path $appDir $required))) { throw "Publish pruning removed a required file: $required" }
}

$webDst = Join-Path $appDir 'web'
New-Item -ItemType Directory -Force -Path $webDst | Out-Null
Copy-Item (Join-Path $proj 'web\*') $webDst -Recurse -Force
$runtimeDst = Join-Path $appDir 'runtime\map-service'
New-Item -ItemType Directory -Force -Path $runtimeDst | Out-Null
Copy-Item (Join-Path $proj 'runtime\map-service\*') $runtimeDst -Recurse -Force
$mapsDst = Join-Path $appDir 'data\maps'
New-Item -ItemType Directory -Force -Path $mapsDst | Out-Null
& $robocopy (Join-Path $proj 'data\maps') $mapsDst /E /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -gt 7) { throw "robocopy of data\maps failed with $LASTEXITCODE." }
if (-not $SkipNativeCopy) {
    $nativeBin = Join-Path $proj 'native\bin\RouteDeckBridge.dll'
    if (-not (Test-Path -LiteralPath $nativeBin)) { throw 'native\bin\RouteDeckBridge.dll is missing. Build the native plugin first (native\build.ps1 -SkipTests).' }
    $nativeDst = Join-Path $appDir 'native'
    New-Item -ItemType Directory -Force -Path $nativeDst | Out-Null
    Copy-Item $nativeBin (Join-Path $nativeDst 'RouteDeckBridge.dll') -Force
}
Copy-Item (Join-Path $proj 'packaging\RouteDeckBridge.ini') (Join-Path $appDir 'native\RouteDeckBridge.ini') -Force
$bugConfig = Join-Path $proj 'packaging\BugReport.private.json'
$bugTarget = Join-Path $appDir 'bugreport.json'
if (Test-Path -LiteralPath $bugConfig) {
    Copy-Item -LiteralPath $bugConfig -Destination $bugTarget -Force
} else {
    if (Test-Path -LiteralPath $bugTarget) { Remove-Item -LiteralPath $bugTarget -Force }
    Write-Warning 'packaging\BugReport.private.json not found: dev build has no SMTP credentials.'
}

# Lean dev update archive. The app-layer files are extracted over the install
# directory by the updater; data maps and the bundled runtimes stay in place.
$updateZip = Join-Path $devDir 'RouteDeck-Dev-win-x64.zip'
$updateStage = Join-Path $devDir 'update-package'
if (Test-Path -LiteralPath $updateStage) {
    $resolved = (Resolve-Path -LiteralPath $updateStage).Path
    if (-not $resolved.StartsWith($devDir, [StringComparison]::OrdinalIgnoreCase)) { throw "Unexpected dev update staging path: $resolved" }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
if (Test-Path -LiteralPath $updateZip) { Remove-Item -LiteralPath $updateZip -Force }
New-Item -ItemType Directory -Force -Path $updateStage | Out-Null
foreach ($file in @('RouteDeck.exe', 'RouteDeck.dll', 'RouteDeck.deps.json', 'RouteDeck.runtimeconfig.json', 'bugreport.json')) {
    $src = Join-Path $appDir $file
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $updateStage $file) -Force }
}
foreach ($dir in @('web', 'assets', 'runtimes', 'native', 'packaging')) {
    $src = Join-Path $appDir $dir
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $updateStage $dir) -Recurse -Force }
}
$mapSrc = Join-Path $appDir 'runtime\map-service'
$mapDst = Join-Path $updateStage 'runtime\map-service'
if (Test-Path -LiteralPath $mapSrc) {
    New-Item -ItemType Directory -Force -Path $mapDst | Out-Null
    Copy-Item -Path (Join-Path $mapSrc '*') -Destination $mapDst -Recurse -Force
}
& $tar -a -cf $updateZip -C $updateStage .
if ($LASTEXITCODE -ne 0) { throw 'tar failed creating dev update archive.' }
Remove-Item -LiteralPath $updateStage -Recurse -Force

$iss = Join-Path $proj 'packaging\installer\RouteDeck.iss'
$compiledSetup = Join-Path $devDir "RouteDeck-Setup-$version.exe"
if (Test-Path -LiteralPath $compiledSetup) { Remove-Item -LiteralPath $compiledSetup -Force }
& $InnoCompiler /Qp "/DAppVersion=$version" "/DFileVersion=$fileVersion" "/DDisplayName=RouteDeck DEV" "/DSourceApp=$appDir" "/DOutputDir=$devDir" "/DCompressionMode=$Compression" $iss
if ($LASTEXITCODE -ne 0) { throw "Inno Setup compile failed with exit code $LASTEXITCODE." }
if (-not (Test-Path -LiteralPath $compiledSetup)) { throw "Dev installer was not created: $compiledSetup" }
$setup = Join-Path $devDir 'RouteDeck-Dev-Setup.exe'
if (Test-Path -LiteralPath $setup) { Remove-Item -LiteralPath $setup -Force }
Move-Item -LiteralPath $compiledSetup -Destination $setup

$zipHash = (Get-FileHash -LiteralPath $updateZip -Algorithm SHA256).Hash.ToLowerInvariant()
$setupHash = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$updateZip.sha256", "$zipHash  $(Split-Path -Leaf $updateZip)`n", [Text.Encoding]::ASCII)
[IO.File]::WriteAllText("$setup.sha256", "$setupHash  $(Split-Path -Leaf $setup)`n", [Text.Encoding]::ASCII)

$commit = ''
try { $commit = (& $git -C $proj rev-parse --short HEAD).Trim() } catch { }
if (-not $Notes) { $Notes = "DEV-сборка RouteDeck $version" + $(if ($commit) { " · commit $commit" } else { '' }) }
$manifestPath = Join-Path $devDir 'dev.json'
$manifest = [ordered]@{
    build = $devBuild
    version = $version
    notes = $Notes
    zip = Split-Path -Leaf $updateZip
    sha256 = Split-Path -Leaf "$updateZip.sha256"
    setup = Split-Path -Leaf $setup
    size = (Get-Item -LiteralPath $updateZip).Length
    commit = $commit
    publishedAt = (Get-Date).ToUniversalTime().ToString('o')
}
$manifestJson = $manifest | ConvertTo-Json -Depth 4
[IO.File]::WriteAllText($manifestPath, $manifestJson, (New-Object Text.UTF8Encoding($false)))

Write-Host "Dev build: $version (build $devBuild, DEV badge, channel '$devTag')"
Write-Host "Pruned unused runtime files: $([math]::Round($pruned / 1MB, 1)) MB"
Write-Host "Setup: $setup ($((Get-Item -LiteralPath $setup).Length) bytes) sha256=$setupHash"
Write-Host "Update zip: $updateZip ($((Get-Item -LiteralPath $updateZip).Length) bytes) sha256=$zipHash"
Write-Host "Manifest: $manifestPath"

if (-not $Upload) {
    Write-Host 'Local dev build complete. Pass -Upload from a clean dev branch to update the rolling GitHub prerelease.'
    exit 0
}

$repo = 'blufuf/routedeck'
$previousEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
& $gh release view $devTag --repo $repo 2>$null | Out-Null
$releaseExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $previousEap
if (-not $releaseExists) {
    & $gh release create $devTag --repo $repo --target dev --prerelease --title 'RouteDeck DEV' --notes 'Технические DEV-сборки RouteDeck. Не является стабильным релизом. Устанавливается только для проверки новых изменений.'
    if ($LASTEXITCODE -ne 0) { throw 'Failed to create rolling dev prerelease.' }
}
$assets = @($setup, "$setup.sha256", $updateZip, "$updateZip.sha256", $manifestPath)
& $gh release upload $devTag @assets --repo $repo --clobber
if ($LASTEXITCODE -ne 0) { throw 'Failed to upload dev assets.' }
& $gh release view $devTag --repo $repo
Write-Host "Published DEV channel: $repo releases/tag/$devTag"
