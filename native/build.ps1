# RouteDeckBridge build script (portable MSVC, no Visual Studio / no admin required).
# Toolchain: tools\msvc\BuildTools (see tools\msvc\fetch_msvc.py)
# Output:    native\bin\RouteDeckBridge.dll  (+ .pdb in native\build)
param(
    [switch]$Clean,
    [switch]$SkipTests
)
$ErrorActionPreference = 'Stop'

$native = $PSScriptRoot
$root = Split-Path $native -Parent
$tools = Join-Path $root 'tools\msvc\BuildTools'
$msvcBase = Join-Path $tools 'VC\Tools\MSVC'
if (-not (Test-Path $msvcBase)) { throw "Portable MSVC not found at $msvcBase. Run: python tools\msvc\fetch_msvc.py" }
$msvc = Get-ChildItem $msvcBase -Directory | Sort-Object Name -Descending | Select-Object -First 1
$sdkInc = Get-ChildItem (Join-Path $tools 'Windows Kits\10\Include') -Directory | Sort-Object Name -Descending | Select-Object -First 1
$sdkLib = Get-ChildItem (Join-Path $tools 'Windows Kits\10\Lib') -Directory | Sort-Object Name -Descending | Select-Object -First 1
if (-not $msvc -or -not $sdkInc -or -not $sdkLib) { throw 'Incomplete toolchain: MSVC or Windows SDK missing under tools\msvc\BuildTools' }

$binDir = Join-Path $msvc.FullName 'bin\Hostx64\x64'
$cl = Join-Path $binDir 'cl.exe'
$link = Join-Path $binDir 'link.exe'
if (-not (Test-Path $cl)) { throw "cl.exe not found at $cl" }

$vendor = Join-Path $root 'vendor\prism\PrismTextureStreamer-main'
$env:INCLUDE = @(
    (Join-Path $msvc.FullName 'include'),
    (Join-Path $sdkInc.FullName 'ucrt'),
    (Join-Path $sdkInc.FullName 'shared'),
    (Join-Path $sdkInc.FullName 'um'),
    (Join-Path $sdkInc.FullName 'winrt'),
    (Join-Path $sdkInc.FullName 'cppwinrt')
) -join ';'
$env:LIB = @(
    (Join-Path $msvc.FullName 'lib\x64'),
    (Join-Path $sdkLib.FullName 'ucrt\x64'),
    (Join-Path $sdkLib.FullName 'um\x64')
) -join ';'
$env:PATH = "$binDir;$env:PATH"

$buildDir = Join-Path $native 'build'
$objDir = Join-Path $buildDir 'obj'
$tmpDir = Join-Path $buildDir 'tmp'
$outDir = Join-Path $native 'bin'
if ($Clean) {
    foreach ($d in $objDir, (Join-Path $buildDir 'tests')) { if (Test-Path $d) { Remove-Item -Recurse -Force $d } }
}
New-Item -ItemType Directory -Force -Path $objDir, $tmpDir, $outDir | Out-Null
# Keep linker temporaries inside the workspace (the machine TEMP folder is sometimes locked by AV).
$env:TMP = $tmpDir
$env:TEMP = $tmpDir

$sources = Get-ChildItem (Join-Path $native 'src') -Recurse -Filter *.cpp | Sort-Object FullName | ForEach-Object { $_.FullName }
if (-not $sources) { throw 'No sources found under native\src' }

$compileRsp = Join-Path $buildDir 'compile.rsp'
$compile = @(
    '/nologo', '/c', '/O2', '/MT', '/std:c++17', '/EHsc', '/permissive-', '/bigobj', '/utf-8',
    '/DNDEBUG', '/DUNICODE', '/D_UNICODE', '/D_CRT_SECURE_NO_WARNINGS', '/D_WIN32_WINNT=0x0A00',
    "/I`"$(Join-Path $native 'src')`"",
    "/I`"$(Join-Path $vendor 'Include')`"",
    "/Fo`"$objDir\\`"",
    "/Fd`"$(Join-Path $buildDir 'RouteDeckBridge.pdb')`""
) + ($sources | ForEach-Object { "`"$_`"" })
Set-Content -Path $compileRsp -Value $compile -Encoding UTF8

Write-Host "Compiling $($sources.Count) source files with $cl ..."
& $cl "@$compileRsp"
if ($LASTEXITCODE -ne 0) { throw "Compilation failed (cl exit $LASTEXITCODE)" }

$objects = Get-ChildItem $objDir -Filter *.obj | ForEach-Object { $_.FullName }
if (-not $objects) { throw 'No object files produced' }

$dllPath = Join-Path $outDir 'RouteDeckBridge.dll'
$linkRsp = Join-Path $buildDir 'link.rsp'
$linkLines = @(
    '/nologo', '/DLL', "/OUT:`"$dllPath`"", "/IMPLIB:`"$(Join-Path $buildDir 'RouteDeckBridge.lib')`"",
    "/PDB:`"$(Join-Path $buildDir 'RouteDeckBridge.pdb')`"", '/DEBUG', '/OPT:REF', '/OPT:ICF',
    "/LIBPATH:`"$(Join-Path $vendor 'Lib')`"",
    ('/LIBPATH:"' + (Join-Path $msvc.FullName 'lib\x64') + '"'),
    ('/LIBPATH:"' + (Join-Path $sdkLib.FullName 'ucrt\x64') + '"'),
    ('/LIBPATH:"' + (Join-Path $sdkLib.FullName 'um\x64') + '"'),
    'user32.lib', 'gdi32.lib', 'ole32.lib', 'oleaut32.lib', 'windowsapp.lib', 'ws2_32.lib', 'advapi32.lib', 'shell32.lib'
) + ($objects | ForEach-Object { "`"$_`"" })
Set-Content -Path $linkRsp -Value $linkLines -Encoding UTF8

Write-Host "Linking $dllPath ..."
& $link "@$linkRsp"
if ($LASTEXITCODE -ne 0) { throw "Link failed (link exit $LASTEXITCODE)" }
if (-not (Test-Path $dllPath)) { throw "DLL was not produced: $dllPath" }
Write-Host "Built: $dllPath ($((Get-Item $dllPath).Length) bytes)"

if (-not $SkipTests) {
    $testsDir = Join-Path $buildDir 'tests'
    New-Item -ItemType Directory -Force -Path $testsDir | Out-Null

    Write-Host 'Building telemetry_selftest.exe ...'
    & $cl /nologo /O2 /MT /std:c++17 /EHsc /utf-8 "/Fe:`"$(Join-Path $testsDir 'telemetry_selftest.exe')`"" `
        "/Fo:`"$testsDir\\`"" (Join-Path $native 'tools\telemetry_selftest.cpp') (Join-Path $native 'src\telemetry\telemetry_format.cpp')
    if ($LASTEXITCODE -ne 0) { throw 'telemetry_selftest build failed' }

    Write-Host 'Building loadtest.exe ...'
    & $cl /nologo /O2 /MT /std:c++17 /EHsc "/Fe:`"$(Join-Path $testsDir 'loadtest.exe')`"" "/Fo:`"$testsDir\\`"" (Join-Path $native 'tools\loadtest.cpp')
    if ($LASTEXITCODE -ne 0) { throw 'loadtest build failed' }

    Write-Host 'Running telemetry_selftest.exe ...'
    $packets = & (Join-Path $testsDir 'telemetry_selftest.exe')
    $packets | Set-Content (Join-Path $buildDir 'telemetry_selftest.out.txt') -Encoding UTF8
    if ($LASTEXITCODE -ne 0) { throw 'telemetry_selftest run failed' }
    $packets | ForEach-Object { Write-Host "  $_" }

    Write-Host 'Running loadtest.exe ...'
    & (Join-Path $testsDir 'loadtest.exe') $dllPath
    if ($LASTEXITCODE -ne 0) { throw 'loadtest failed' }

    Write-Host 'Building telemetry_udp_test.exe ...'
    & $cl /nologo /O2 /MT /std:c++17 /EHsc /utf-8 "/I`"$(Join-Path $vendor 'Include')`"" "/Fe:`"$(Join-Path $testsDir 'telemetry_udp_test.exe')`"" "/Fo:`"$testsDir\\`"" `
        (Join-Path $native 'tools\telemetry_udp_test.cpp') (Join-Path $native 'src\telemetry\telemetry.cpp') (Join-Path $native 'src\telemetry\telemetry_format.cpp')
    if ($LASTEXITCODE -ne 0) { throw 'telemetry_udp_test build failed' }

    Write-Host 'Running telemetry_udp_test.exe ...'
    $udpOut = & (Join-Path $testsDir 'telemetry_udp_test.exe')
    $udpOut | Set-Content (Join-Path $buildDir 'telemetry_udp_test.out.txt') -Encoding UTF8
    if ($LASTEXITCODE -ne 0) { throw 'telemetry_udp_test run failed' }
    $udpOut | ForEach-Object { Write-Host "  $_" }

    Write-Host 'Building shm_source_test.exe ...'
    & $cl /nologo /O2 /MT /std:c++17 /EHsc /utf-8 "/Fe:`"$(Join-Path $testsDir 'shm_source_test.exe')`"" "/Fo:`"$testsDir\\`"" `
        (Join-Path $native 'tools\shm_source_test.cpp') (Join-Path $native 'src\sources\shared_memory_source.cpp')
    if ($LASTEXITCODE -ne 0) { throw 'shm_source_test build failed' }

    Write-Host 'Running shm_source_test.exe (fake publisher, test mapping) ...'
    $shmOut = & (Join-Path $testsDir 'shm_source_test.exe')
    $shmOut | Set-Content (Join-Path $buildDir 'shm_source_test.out.txt') -Encoding UTF8
    if ($LASTEXITCODE -ne 0) { throw 'shm_source_test failed' }
    $shmOut | ForEach-Object { Write-Host "  $_" }

    Write-Host 'Building shm_live_probe.exe ...'
    & $cl /nologo /O2 /MT /std:c++17 /EHsc /utf-8 "/Fe:`"$(Join-Path $testsDir 'shm_live_probe.exe')`"" "/Fo:`"$testsDir\\`"" `
        (Join-Path $native 'tools\shm_live_probe.cpp') (Join-Path $native 'src\sources\shared_memory_source.cpp')
    if ($LASTEXITCODE -ne 0) { throw 'shm_live_probe build failed' }

    Write-Host 'Running shm_live_probe.exe against the live RouteDeck mapping (skips cleanly if absent) ...'
    & (Join-Path $testsDir 'shm_live_probe.exe') (Join-Path $buildDir 'shm-live-frame.rgba')
    if ($LASTEXITCODE -eq 1) { throw 'shm_live_probe crashed' }

    Write-Host 'Exports:'
    & $link /nologo /dump /exports $dllPath | Select-String -Pattern 'scs_telemetry_' | ForEach-Object { "  $($_.Line.Trim())" }
}

Write-Host 'Done.'
