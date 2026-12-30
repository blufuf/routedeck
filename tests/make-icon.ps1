Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'Stop'
$proj = Split-Path -Parent $PSScriptRoot
$size = 512
$bmp = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.Clear([System.Drawing.Color]::Transparent)

$s = [single]($size / 48.0)
$x0 = [single](2 * $s); $y0 = [single](2 * $s)
$w = [single](44 * $s); $h = [single](44 * $s)
$radius = [single](13 * $s)
$rect = [System.Drawing.RectangleF]::new($x0, $y0, $w, $h)
$path = [System.Drawing.Drawing2D.GraphicsPath]::new()
$d = [single]($radius * 2)
$path.AddArc($x0, $y0, $d, $d, 180, 90)
$path.AddArc([single]($x0 + $w - $d), $y0, $d, $d, 270, 90)
$path.AddArc([single]($x0 + $w - $d), [single]($y0 + $h - $d), $d, $d, 0, 90)
$path.AddArc($x0, [single]($y0 + $h - $d), $d, $d, 90, 90)
$path.CloseFigure()

$ptA = [System.Drawing.PointF]::new([single]0, [single]0)
$ptB = [System.Drawing.PointF]::new([single]$size, [single]$size)
$c1 = [System.Drawing.Color]::FromArgb(255, 255, 226, 89)
$c2 = [System.Drawing.Color]::FromArgb(255, 255, 179, 0)
$c3 = [System.Drawing.Color]::FromArgb(255, 255, 106, 42)
$brush = [System.Drawing.Drawing2D.LinearGradientBrush]::new($ptA, $ptB, $c1, $c3)
$blend = [System.Drawing.Drawing2D.ColorBlend]::new(3)
$blend.Colors = [System.Drawing.Color[]]@($c1, $c2, $c3)
$blend.Positions = [single[]]@(0.0, 0.52, 1.0)
$brush.InterpolationColors = $blend
$g.FillPath($brush, $path)

function Draw-BezierPath([single[]]$p, [int]$alpha) {
    $pts = [System.Drawing.PointF[]]@(
        [System.Drawing.PointF]::new([single]($p[0] * $s), [single]($p[1] * $s)),
        [System.Drawing.PointF]::new([single]($p[2] * $s), [single]($p[3] * $s)),
        [System.Drawing.PointF]::new([single]($p[4] * $s), [single]($p[5] * $s)),
        [System.Drawing.PointF]::new([single]($p[6] * $s), [single]($p[7] * $s)),
        [System.Drawing.PointF]::new([single]($p[8] * $s), [single]($p[9] * $s)),
        [System.Drawing.PointF]::new([single]($p[10] * $s), [single]($p[11] * $s)),
        [System.Drawing.PointF]::new([single]($p[12] * $s), [single]($p[13] * $s))
    )
    $gp = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $gp.AddBezier($pts[0], $pts[1], $pts[2], $pts[3])
    $gp.AddBezier($pts[3], $pts[4], $pts[5], $pts[6])
    $col = [System.Drawing.Color]::FromArgb($alpha, 22, 18, 11)
    $pen = [System.Drawing.Pen]::new($col, [single](3 * $s))
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $g.DrawPath($pen, $gp)
    $pen.Dispose(); $gp.Dispose()
}

Draw-BezierPath @(16,35, 16,27,18,24,24,21, 28.4,18.8,31.5,17.7,31,13.8) 255
Draw-BezierPath @(27,35, 27,29,28.3,26.7,33.8,25, 35,24.5,36,24,36,24) 140
$ink = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 22, 18, 11))
$r = [single](2.6 * $s)
$g.FillEllipse($ink, [single](31 * $s - $r), [single](13.8 * $s - $r), [single]($r * 2), [single]($r * 2))
$g.FillEllipse($ink, [single](16 * $s - $r), [single](35 * $s - $r), [single]($r * 2), [single]($r * 2))
$g.Dispose()

$assets = Join-Path $proj 'web\assets'
$rootAssets = Join-Path $proj 'assets'
New-Item -ItemType Directory -Path $assets, $rootAssets -Force | Out-Null

function Resize-Png([System.Drawing.Bitmap]$source, [int]$n) {
    $out = [System.Drawing.Bitmap]::new($n, $n, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $gg = [System.Drawing.Graphics]::FromImage($out)
    $gg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $gg.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $gg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $dest = [System.Drawing.Rectangle]::new(0, 0, $n, $n)
    $gg.DrawImage($source, $dest)
    $gg.Dispose()
    return $out
}

$png512 = Resize-Png $bmp 512
$png512.Save((Join-Path $assets 'icon-512.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$png192 = Resize-Png $bmp 192
$png192.Save((Join-Path $assets 'icon-192.png'), [System.Drawing.Imaging.ImageFormat]::Png)

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$pngs = [System.Collections.Generic.List[byte[]]]::new()
foreach ($n in $sizes) {
    $b = Resize-Png $bmp $n
    $ms = [System.IO.MemoryStream]::new()
    $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngs.Add($ms.ToArray())
    $ms.Dispose(); $b.Dispose()
}
$fs = [System.IO.File]::Create((Join-Path $rootAssets 'app.ico'))
$bw = [System.IO.BinaryWriter]::new($fs)
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $n = $sizes[$i]; $data = $pngs[$i]
    $dim = if ($n -ge 256) { [byte]0 } else { [byte]$n }
    $bw.Write($dim); $bw.Write($dim); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([uint16]1); $bw.Write([uint16]32)
    $bw.Write([uint32]$data.Length); $bw.Write([uint32]$offset)
    $offset += $data.Length
}
foreach ($data in $pngs) { $bw.Write([byte[]]$data) }
$bw.Dispose(); $fs.Dispose()
Get-ChildItem $assets, $rootAssets -File | Select-Object FullName, Length | Format-Table -AutoSize
$bmp.Dispose(); $png512.Dispose(); $png192.Dispose()
