param(
  [Parameter(Mandatory)][string]$Name,
  [Parameter(Mandatory)][double]$Lng,
  [Parameter(Mandatory)][double]$Lat,
  [Parameter(Mandatory)][double]$Zoom,
  [switch]$Clean,
  [int]$Width = 0,
  [int]$Height = 0,
  [double]$Dpr = 1,
  [switch]$Mobile,
  [int]$Wait = 1200,
  [int]$TimeoutMs = 15000
)
$ErrorActionPreference = 'Stop'
$root = 'C:\Users\Blufuf\Documents\deepseek-harness\default-workspace\roaddeck'
$qa = Join-Path $root 'research\roads-qa'
$node = "$env:LOCALAPPDATA\TruckDash\map-builder\1.5.53\node.exe"
$shot = Join-Path $qa "shots\$Name.png"
$hide = if ($Clean) { 'true' } else { 'false' }
$js = @"
(async () => {
  const d = window.__routeDeckDebug; const m = d.app.map;
  const css = document.getElementById('qa-hide-ui'); if (css) css.remove();
  if ($hide) { const st = document.createElement('style'); st.id = 'qa-hide-ui';
    st.textContent = '.map-tint,.search-dock,#maneuverBanner,#hud,#mapFabs,#routeCard,#musicMini,#mapAttribution,.rail,.maplibregl-marker{display:none!important}';
    document.head.appendChild(st); }
  for (const id of ['rd-route-line', 'rd-route-casing']) {
    if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', $hide ? 'none' : 'visible');
  }
  m.stop(); m.jumpTo({ center: [$Lng, $Lat], zoom: $Zoom, bearing: 0, pitch: 0 });
  await new Promise(res => { let done = false; const fin = () => { if (done) return; done = true; res(); };
    m.once('idle', () => setTimeout(fin, 350)); setTimeout(fin, 10000); });
  await new Promise(r => setTimeout(r, 250));
  return { center: m.getCenter().toArray().map(v => +v.toFixed(5)), zoom: +m.getZoom().toFixed(3),
    loaded: m.loaded(), styleLoaded: m.isStyleLoaded(), tiles: m.areTilesLoaded(),
    bearing: m.getBearing(), pitch: m.getPitch(), theme: d.app.theme };
})()
"@
$env:CDP_PORT = '9353'
$env:CDP_EVAL = $js
$env:CDP_WAIT = [string]$Wait
$env:CDP_SHOT = $shot
if ($Width -gt 0) {
  $env:CDP_WIDTH = [string]$Width; $env:CDP_HEIGHT = [string]$Height
  $env:CDP_DPR = [string]$Dpr; $env:CDP_MOBILE = if ($Mobile) { '1' } else { '0' }
} else {
  Remove-Item Env:CDP_WIDTH, Env:CDP_HEIGHT, Env:CDP_DPR, Env:CDP_MOBILE -ErrorAction SilentlyContinue
}
& $node (Join-Path $root 'tests\cdp-action.mjs') 2>&1 | Out-String -Width 300
