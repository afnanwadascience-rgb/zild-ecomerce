# ============================================================================
# ZILD BRAND ASSET GENERATOR (developer tool; not required for deployment)
# Creates favicon.ico using the same geometric Z mark as favicon-zild.svg.
# The existing assets/social/og-cover.png is custom artwork and is preserved.
# Run from the project root: powershell -File scripts/generate-brand-assets.ps1
# ============================================================================

Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot

# ---------------------------------------------------------------- favicon.ico
$bmp = New-Object System.Drawing.Bitmap 64, 64
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.Clear([System.Drawing.Color]::Transparent)

$r = New-Object System.Drawing.Rectangle 1, 1, 62, 62
$rad = 10
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$path.AddArc($r.X, $r.Y, $rad * 2, $rad * 2, 180, 90)
$path.AddArc($r.Right - $rad * 2, $r.Y, $rad * 2, $rad * 2, 270, 90)
$path.AddArc($r.Right - $rad * 2, $r.Bottom - $rad * 2, $rad * 2, $rad * 2, 0, 90)
$path.AddArc($r.X, $r.Bottom - $rad * 2, $rad * 2, $rad * 2, 90, 90)
$path.CloseFigure()
$g.FillPath([System.Drawing.Brushes]::Black, $path)

# Draw the Z mark to match favicon-zild.svg.
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 7
$pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Square
$pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Square
$pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Miter
$g.DrawLine($pen, 15, 18, 49, 18)
$g.DrawLine($pen, 49, 18, 15, 46)
$g.DrawLine($pen, 15, 46, 49, 46)

$hicon = $bmp.GetHicon()
$icon = [System.Drawing.Icon]::FromHandle($hicon)
$fs = [System.IO.File]::Create((Join-Path $root 'favicon.ico'))
try {
    $icon.Save($fs)
}
finally {
    $fs.Close()
    $icon.Dispose()
    $bmp.Dispose()
    $path.Dispose()
    $pen.Dispose()
    $g.Dispose()
}

Write-Output 'favicon.ico written with the ZILD Z mark.'
Write-Output 'Existing assets/social/og-cover.png was preserved.'
