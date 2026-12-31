$ErrorActionPreference = 'Stop'
$root = 'C:\Users\Blufuf\Documents\deepseek-harness\default-workspace\roaddeck'
$qa = Join-Path $root 'research\roads-qa'
$node = "$env:LOCALAPPDATA\TruckDash\map-builder\1.5.53\node.exe"
$road = @('detail-z23-casing','detail-z23','detail-low-casing','detail-low','detail-road-casing','detail-road')
$cases = @(
  @('eu-z4',10.5,50.5,4), @('eu-z5',10.5,50.5,5), @('eu-z6',10.5,50.5,6),
  @('scand-z4',11,61,4), @('scand-z5',11,61,5), @('scand-z6',12,59.5,6),
  @('baltic-z4',24.5,57.5,4), @('baltic-z5',25.5,57.5,5), @('baltic-z6',26.5,58.3,6), @('baltic-z7',26.5,58.2,7), @('baltic-z8',25.5,57.5,8), @('spb-z8',29.5,59.5,8),
  @('benelux-z7',5.6,50.8,7), @('benelux-z8',5.6,50.8,8), @('benelux-z10',5.6,50.8,10), @('benelux-westde-z8',7.2,51.1,8),
  @('node-ams-rb-z11',4.6435,52.3657,11), @('node-oslo-rb-z11',10.6609,60.0885,11), @('node-stockholm-rb-z11',17.6837,59.1728,11),
  @('node-frankfurt-junction-z11',8.3569,50.232,11), @('node-frankfurt-z10',8.39,50.25,10), @('node-berlin-z11',12.717,52.68,11), @('node-berlin-z10',12.717,52.68,10),
  @('rb-1-z13',10.9557,49.6654,13), @('rb-2-z13',11.4474,47.1875,13), @('rb-oslo-z13',10.6609,60.0885,13), @('rb-ams-z13',4.6435,52.3657,13)
)
$env:CDP_PORT = '9353'
$env:CDP_WAIT = '800'
Remove-Item Env:CDP_SHOT, Env:CDP_WIDTH, Env:CDP_HEIGHT, Env:CDP_DPR, Env:CDP_MOBILE, Env:CDP_RELOAD -ErrorAction SilentlyContinue
$results = @()
foreach ($c in $cases) {
  $name = $c[0]; $lng = $c[1]; $lat = $c[2]; $z = $c[3]
  $js = @"
(async () => {
  const d = window.__routeDeckDebug; const m = d.app.map;
  const road = ['detail-z23-casing','detail-z23','detail-low-casing','detail-low','detail-road-casing','detail-road'];
  m.jumpTo({ center: [$lng, $lat], zoom: $z, bearing: 0, pitch: 0 });
  await new Promise(res => { let done = false; const fin = () => { if (done) return; done = true; res(); };
    m.once('idle', () => setTimeout(fin, 250)); setTimeout(fin, 8000); });
  await new Promise(r => setTimeout(r, 150));
  const counts = {}; const colors = {};
  for (const id of road) {
    colors[id] = m.getPaintProperty(id, 'line-color');
    counts[id] = m.getLayer(id) ? m.queryRenderedFeatures({ layers: [id] }).length : -1;
  }
  const rings = ['detail-ring-casing', 'detail-ring'];
  for (const id of rings) {
    colors[id] = m.getLayer(id) ? m.getPaintProperty(id, 'line-color') : null;
    counts[id] = m.getLayer(id) ? m.queryRenderedFeatures({ layers: [id] }).length : -1;
  }
  const all = m.queryRenderedFeatures({ layers: road });
  return { name: '$name', center: [+m.getCenter().lng.toFixed(4), +m.getCenter().lat.toFixed(4)], zoom: +m.getZoom().toFixed(3),
    theme: d.app.theme, loaded: m.loaded(), styleLoaded: m.isStyleLoaded(), tiles: m.areTilesLoaded(),
    counts, colors, renderedTotal: all.length, mapErrors: (window.__qaMapErrors || []).slice(0, 5) };
})()
"@
  $env:CDP_EVAL = $js
  $out = & $node (Join-Path $root 'tests\cdp-action.mjs') 2>&1 | Out-String -Width 500
  $line = ($out -split "`r?`n" | Where-Object { $_ -match '^eval=' } | Select-Object -First 1)
  if (-not $line) { Write-Host "FAILED $name :: $out"; continue }
  $obj = ($line.Substring(5) | ConvertFrom-Json)
  $results += $obj
  Write-Host ("{0}: z{1} rendered={2} " -f $name, $obj.zoom, $obj.renderedTotal) + (($obj.counts.PSObject.Properties | Where-Object { $_.Value -gt 0 } | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' ')
}
$results | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $qa 'measurements\views.json') -Encoding UTF8
