#Requires -Version 5.1
<#
.SYNOPSIS
Builds and publishes a RouteDeck release to GitHub.

.DESCRIPTION
The version must already be bumped in RouteDeck.csproj and committed on main.
The script publishes dist\app and creates:
  dist\RouteDeck-Setup-<version>.exe    Inno Setup installer for a fresh install
  dist\RouteDeck-win-x64.zip            lean app-layer archive used by the auto-updater
                                        (or a full app archive with -FullUpdate)
and both .sha256 files, then tags the current commit, pushes the tag and creates
a GitHub release. Use -StageOnly to only build the artifacts and inspect them.

.EXAMPLE
pwsh -File scripts\release.ps1 -Version 0.3.1 -NotesFile dist\release\notes-0.3.1.md
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$Version,
    [string]$NotesFile = "",
    [switch]$StageOnly,
    [switch]$SkipNativeCopy,
    [switch]$FullUpdate,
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
$env:GH_CONFIG_DIR = Join-Path $proj 'tools\gh-config'
$env:PATH = "$proj\tools\gh;$proj\tools\git\cmd;$env:PATH"
$env:GIT_TERMINAL_PROMPT = '0'

function Invoke-Git {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$GitArgs)
    & $git -C $proj -c credential.helper= -c "credential.https://github.com.helper=!gh auth git-credential" @GitArgs
    if ($LASTEXITCODE -ne 0) { throw "git $($GitArgs -join ' ') failed with exit code $LASTEXITCODE" }
}

if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version must look like 0.3.1 (got '$Version')." }
$tag = "v$Version"
$csprojPath = Join-Path $proj 'src\RouteDeck\RouteDeck.csproj'
$csprojText = Get-Content -LiteralPath $csprojPath -Raw -Encoding UTF8
if ($csprojText -notmatch "<Version>$([regex]::Escape($Version))</Version>") {
    throw "RouteDeck.csproj does not declare <Version>$Version</Version>. Bump the version and commit it first."
}
$dirty = & $git -C $proj status --porcelain
if ($dirty) { throw "Working tree is not clean. Commit and push the version bump before releasing." }
& $git -C $proj rev-parse -q --verify "refs/tags/$tag" *> $null
if ($LASTEXITCODE -eq 0) { throw "Tag $tag already exists." }
$localHead = (& $git -C $proj rev-parse HEAD).Trim()
$remoteHead = & $git -C $proj -c credential.helper= -c "credential.https://github.com.helper=!gh auth git-credential" ls-remote origin refs/heads/main
if ($LASTEXITCODE -ne 0 -or -not $remoteHead) { throw "Cannot read origin/main. Check gh auth and the network." }
if (($remoteHead -split '\s+')[0] -ne $localHead) { throw "main has not been pushed yet (local $localHead). Push it before releasing." }

& $node --check (Join-Path $proj 'web\app.js')
if ($LASTEXITCODE -ne 0) { throw "web\app.js failed node --check." }

$env:DOTNET_ROOT = Join-Path $proj 'tools\dotnet'
$env:DOTNET_CLI_HOME = Join-Path $proj 'tools\dotnet-home'
$env:APPDATA = Join-Path $proj 'tools\appdata'
$env:NUGET_PACKAGES = Join-Path $proj 'tools\nuget-packages'
$env:TMP = Join-Path $proj 'tools\tmp'
$env:TEMP = Join-Path $proj 'tools\tmp'
$env:MSBUILDDISABLENODEREUSE = '1'

& $dotnet restore (Join-Path $proj 'src\RouteDeck\RouteDeck.csproj') -r win-x64 --configfile (Join-Path $proj 'NuGet.config') -v q
if ($LASTEXITCODE -ne 0) { throw "dotnet restore failed." }
$appDir = Join-Path $proj 'dist\app'
& $dotnet publish (Join-Path $proj 'src\RouteDeck\RouteDeck.csproj') -c Release -r win-x64 --self-contained true --no-restore -p:UseSharedCompilation=false -o $appDir -v q
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed." }
$fileVersion = (Get-Item (Join-Path $appDir 'RouteDeck.dll')).VersionInfo.FileVersion
if ($fileVersion -ne "$Version.0") { throw "Published RouteDeck.dll is $fileVersion, expected $Version.0." }

# RouteDeck is a WinForms app with a minimal-API web server. The self-contained
# runtime packs also carry WPF, WinForms designer and MVC/Razor/SignalR/etc.
# assemblies that are never loaded here. Keeping them would add ~63 MB raw
# (about 25 MB in the compressed installer) for no benefit.
function Remove-PublishFiles {
    param(
        [string]$Directory,
        [string]$Include,
        [string[]]$Patterns
    )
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
    '^Presentation.*\.dll$',
    '^ReachFramework\.dll$',
    '^System\.Printing\.dll$',
    '^WindowsBase\.dll$',
    '^WindowsFormsIntegration\.dll$',
    '^wpfgfx.*\.dll$',
    '^DirectWriteForwarder\.dll$',
    '^PenImc.*\.dll$',
    '^D3DCompiler.*\.dll$',
    '^System\.Xaml\.dll$',
    '^System\.Windows\.Controls\.Ribbon\.dll$',
    '^System\.Windows\.Forms\.Design.*\.dll$',
    '^System\.Windows\.Input\.Manipulations\.dll$',
    '^System\.Windows\.Presentation\.dll$',
    '^Microsoft\.Web\.WebView2\.Wpf\.dll$'
)
$unusedAspNetPatterns = @(
    '^Microsoft\.AspNetCore\.Mvc(\.|$)',
    '^Microsoft\.AspNetCore\.Components(\.|$)',
    '^Microsoft\.AspNetCore\.SignalR(\.|$)',
    '^Microsoft\.AspNetCore\.Razor(\.|$)',
    '^Microsoft\.AspNetCore\.Identity\.dll$',
    '^Microsoft\.AspNetCore\.DataProtection(\.|$)',
    '^Microsoft\.AspNetCore\.Diagnostics(\.|$)',
    '^Microsoft\.AspNetCore\.Localization(\.|$)',
    '^Microsoft\.AspNetCore\.ResponseCaching(\.|$)',
    '^Microsoft\.AspNetCore\.Authentication\.dll$',
    '^Microsoft\.AspNetCore\.Authentication\.(BearerToken|Cookies|Core|OAuth)\.dll$',
    '^Microsoft\.AspNetCore\.Http\.Connections(\.|$)',
    '^Microsoft\.AspNetCore\.Server\.IIS(Integration)?\.dll$',
    '^Microsoft\.AspNetCore\.Server\.HttpSys\.dll$',
    '^Microsoft\.AspNetCore\.Server\.Kestrel\.Transport\.Quic\.dll$',
    '^Microsoft\.AspNetCore\.Antiforgery\.dll$',
    '^Microsoft\.AspNetCore\.Authorization\.Policy\.dll$',
    '^Microsoft\.AspNetCore\.CookiePolicy\.dll$',
    '^Microsoft\.AspNetCore\.Cors\.dll$',
    '^Microsoft\.AspNetCore\.Cryptography(\.|$)',
    '^Microsoft\.AspNetCore\.Html\.Abstractions\.dll$',
    '^Microsoft\.AspNetCore\.HttpLogging\.dll$',
    '^Microsoft\.AspNetCore\.HttpsPolicy\.dll$',
    '^Microsoft\.AspNetCore\.OutputCaching\.dll$',
    '^Microsoft\.AspNetCore\.RateLimiting\.dll$',
    '^Microsoft\.AspNetCore\.RequestDecompression\.dll$',
    '^Microsoft\.AspNetCore\.ResponseCompression\.dll$',
    '^Microsoft\.AspNetCore\.Rewrite\.dll$',
    '^Microsoft\.AspNetCore\.Session\.dll$'
)
$prunedBytes = 0
$prunedBytes += Remove-PublishFiles -Directory $appDir -Include '*.dll' -Patterns $unusedDesktopPatterns
$prunedBytes += Remove-PublishFiles -Directory $appDir -Include 'Microsoft.AspNetCore*.dll' -Patterns $unusedAspNetPatterns
$prunedBytes += Remove-PublishFiles -Directory $appDir -Include '*.xml' -Patterns @('\.xml$')
foreach ($debugFile in @('RouteDeck.pdb')) {
    $debugPath = Join-Path $appDir $debugFile
    if (Test-Path -LiteralPath $debugPath) {
        $prunedBytes += (Get-Item -LiteralPath $debugPath).Length
        Remove-Item -LiteralPath $debugPath -Force
    }
}
foreach ($required in @('RouteDeck.exe', 'RouteDeck.dll', 'System.Windows.Forms.dll', 'Microsoft.Windows.SDK.NET.dll', 'Microsoft.AspNetCore.Server.Kestrel.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll')) {
    if (-not (Test-Path -LiteralPath (Join-Path $appDir $required))) { throw "Publish pruning removed a required file: $required" }
}
Write-Host "Pruned unused runtime files: $([math]::Round($prunedBytes / 1MB, 1)) MB"

# Keep the runtime tree in dist\app in sync with the working tree.
$webDst = Join-Path $appDir 'web'
New-Item -ItemType Directory -Force -Path $webDst | Out-Null
Copy-Item (Join-Path $proj 'web\*') $webDst -Recurse -Force
$runtimeDst = Join-Path $appDir 'runtime\map-service'
New-Item -ItemType Directory -Force -Path $runtimeDst | Out-Null
Copy-Item (Join-Path $proj 'runtime\map-service\*') $runtimeDst -Recurse -Force
$mapsDst = Join-Path $appDir 'data\maps'
New-Item -ItemType Directory -Force -Path $mapsDst | Out-Null
$robocopy = Join-Path $env:SystemRoot 'System32\robocopy.exe'
& $robocopy (Join-Path $proj 'data\maps') $mapsDst /E /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -gt 7) { throw "robocopy of data\maps failed with $LASTEXITCODE." }

if (-not $SkipNativeCopy) {
    $nativeBin = Join-Path $proj 'native\bin\RouteDeckBridge.dll'
    if (-not (Test-Path -LiteralPath $nativeBin)) { throw "native\bin\RouteDeckBridge.dll is missing. Build the native plugin first (native\build.ps1 -SkipTests)." }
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
    Write-Warning "packaging\BugReport.private.json not found: the build has no SMTP credentials and bug report sending is disabled."
}

$dist = Join-Path $proj 'dist'
$stableZip = Join-Path $dist 'RouteDeck-win-x64.zip'
$installerExe = Join-Path $dist "RouteDeck-Setup-$Version.exe"
foreach ($z in @($stableZip, $installerExe)) { if (Test-Path -LiteralPath $z) { Remove-Item -LiteralPath $z -Force } }

if ($FullUpdate) {
    & $tar -a -cf $stableZip -C $appDir .
    if ($LASTEXITCODE -ne 0) { throw "tar failed creating $stableZip." }
} else {
    # Lean app-layer update archive: fast download for existing installations.
    # Large unchanged payloads (runtime/, data/, .NET runtime, Node) stay in
    # place. Pass -FullUpdate when a release changes those payloads. The full
    # clean-install archive is always the separate Setup exe.
    $updateStage = Join-Path $dist 'release\update-package'
    if (Test-Path -LiteralPath $updateStage) {
        $resolved = (Resolve-Path -LiteralPath $updateStage).Path
        if (-not $resolved.StartsWith((Join-Path $dist 'release'), [StringComparison]::OrdinalIgnoreCase)) { throw "Unexpected update staging path: $resolved" }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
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
    & $tar -a -cf $stableZip -C $updateStage .
    if ($LASTEXITCODE -ne 0) { throw "tar failed creating $stableZip." }
    Remove-Item -LiteralPath $updateStage -Recurse -Force
}

$iss = Join-Path $proj 'packaging\installer\RouteDeck.iss'
& $InnoCompiler /Qp "/DAppVersion=$Version" "/DFileVersion=$Version.0" "/DSourceApp=$appDir" "/DOutputDir=$dist" "/DCompressionMode=$Compression" $iss
if ($LASTEXITCODE -ne 0) { throw "Inno Setup compile failed with exit code $LASTEXITCODE." }
if (-not (Test-Path -LiteralPath $installerExe)) { throw "Installer was not created: $installerExe" }

$hashLines = @()
foreach ($z in @($installerExe, $stableZip)) {
    $name = Split-Path -Leaf $z
    $hash = (Get-FileHash -LiteralPath $z -Algorithm SHA256).Hash.ToLowerInvariant()
    $line = "$hash  $name"
    [IO.File]::WriteAllText("$z.sha256", $line + "`n", [Text.Encoding]::ASCII)
    $hashLines += $line
    Write-Host $line
}
if ($StageOnly) {
    Write-Host "StageOnly: installer and update archive built in $dist; tag and release were not created."
    exit 0
}

if (-not $NotesFile) {
    $notesDir = Join-Path $dist 'release'
    New-Item -ItemType Directory -Force -Path $notesDir | Out-Null
    $NotesFile = Join-Path $notesDir "notes-$Version.md"
    [IO.File]::WriteAllText($NotesFile, "# RouteDeck $Version`n`nRelease $tag.`n", [Text.Encoding]::UTF8)
}
if (-not (Test-Path -LiteralPath $NotesFile)) { throw "Notes file not found: $NotesFile" }

Invoke-Git tag -a $tag -m "RouteDeck $Version"
Invoke-Git push origin $tag
$assets = @(
    $installerExe, "$installerExe.sha256",
    $stableZip, "$stableZip.sha256"
)
& $gh release create $tag @assets --title "RouteDeck $Version" --notes-file $NotesFile --latest
if ($LASTEXITCODE -ne 0) { throw "gh release create failed with $LASTEXITCODE." }
Write-Host "Published $tag."
