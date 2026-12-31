#Requires -Version 7.0
<#
.SYNOPSIS
Builds and publishes a RouteDeck release to GitHub.

.DESCRIPTION
The version must already be bumped in RouteDeck.csproj and committed on main.
The script publishes dist\app, creates:
  dist\RouteDeck-win-x64.zip          flat app tree used by the updater
  dist\RouteDeck-<version>-win-x64.zip installer archive (app/ + packaging)
and both .sha256 files, then tags the current commit, pushes the tag and creates
a GitHub release. Use -StageOnly to only build the archives and inspect them.

.EXAMPLE
pwsh -File scripts\release.ps1 -Version 0.3.1 -NotesFile dist\release\notes-0.3.1.md
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$Version,
    [string]$NotesFile = "",
    [switch]$StageOnly,
    [switch]$SkipNativeCopy
)

$ErrorActionPreference = 'Stop'
$proj = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$git = Join-Path $proj 'tools\git\cmd\git.exe'
$gh = Join-Path $proj 'tools\gh\gh.exe'
$dotnet = Join-Path $proj 'tools\dotnet\dotnet.exe'
$node = Join-Path $proj 'vendor\node\node.exe'
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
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

$dist = Join-Path $proj 'dist'
$stableZip = Join-Path $dist 'RouteDeck-win-x64.zip'
$versionedZip = Join-Path $dist "RouteDeck-$Version-win-x64.zip"
foreach ($z in @($stableZip, $versionedZip)) { if (Test-Path -LiteralPath $z) { Remove-Item -LiteralPath $z -Force } }

& $tar -a -cf $stableZip -C $appDir .
if ($LASTEXITCODE -ne 0) { throw "tar failed creating $stableZip." }

$relRoot = Join-Path $dist 'release'
$stage = Join-Path $relRoot "RouteDeck-$Version-win-x64"
if (Test-Path -LiteralPath $stage) {
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if (-not $resolved.StartsWith($relRoot, [StringComparison]::OrdinalIgnoreCase)) { throw "Unexpected staging path: $resolved" }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'app') | Out-Null
& $robocopy $appDir (Join-Path $stage 'app') /E /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -gt 7) { throw "robocopy of app staging failed with $LASTEXITCODE." }
Copy-Item (Join-Path $proj 'packaging\*') $stage -Force
Copy-Item (Join-Path $proj 'README.md'), (Join-Path $proj 'THIRD-PARTY-NOTICES.md') $stage -Force
Copy-Item (Join-Path $proj 'docs') (Join-Path $stage 'docs') -Recurse -Force
& $tar -a -cf $versionedZip -C $relRoot "RouteDeck-$Version-win-x64"
if ($LASTEXITCODE -ne 0) { throw "tar failed creating $versionedZip." }

$hashLines = @()
foreach ($z in @($stableZip, $versionedZip)) {
    $name = Split-Path -Leaf $z
    $hash = (Get-FileHash -LiteralPath $z -Algorithm SHA256).Hash.ToLowerInvariant()
    $line = "$hash  $name"
    [IO.File]::WriteAllText("$z.sha256", $line + "`n", [Text.Encoding]::ASCII)
    $hashLines += $line
    Write-Host $line
}
if ($StageOnly) {
    Write-Host "StageOnly: archives built in $dist; tag and release were not created."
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
    $stableZip, "$stableZip.sha256",
    $versionedZip, "$versionedZip.sha256"
)
& $gh release create $tag @assets --title "RouteDeck $Version" --notes-file $NotesFile --latest
if ($LASTEXITCODE -ne 0) { throw "gh release create failed with $LASTEXITCODE." }
Write-Host "Published $tag."
