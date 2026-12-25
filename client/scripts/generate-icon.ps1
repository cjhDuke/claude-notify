[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
$publicDir = Join-Path $projectRoot "public"

if (-not (Test-Path $publicDir)) {
    New-Item -ItemType Directory -Path $publicDir -Force | Out-Null
}

function New-RoundedRectPath {
    param(
        [float]$X,
        [float]$Y,
        [float]$Width,
        [float]$Height,
        [float]$Radius
    )
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $Radius * 2.0
    if ($d -gt $Width) { $d = $Width }
    if ($d -gt $Height) { $d = $Height }
    $path.AddArc($X, $Y, $d, $d, 180, 90)
    $path.AddArc($X + $Width - $d, $Y, $d, $d, 270, 90)
    $path.AddArc($X + $Width - $d, $Y + $Height - $d, $d, $d, 0, 90)
    $path.AddArc($X, $Y + $Height - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function New-IconBitmap {
    param([int]$Size)

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)

    try {
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
        $g.Clear([System.Drawing.Color]::Transparent)

        $margin = [float]($Size * 0.04)
        $rectSize = [float]($Size - 2.0 * $margin)
        $radius = [float]($rectSize * 0.22)

        $squirclePath = New-RoundedRectPath -X $margin -Y $margin -Width $rectSize -Height $rectSize -Radius $radius

        try {
            # 135-degree linear gradient from warm terracotta orange (#E37B54) to deep amber coral (#C65D3B)
            $startPt = New-Object System.Drawing.PointF($margin, $margin)
            $endPt = New-Object System.Drawing.PointF(($margin + $rectSize), ($margin + $rectSize))
            $bgColorTop = [System.Drawing.Color]::FromArgb(255, 227, 123, 84)
            $bgColorBottom = [System.Drawing.Color]::FromArgb(255, 198, 93, 59)
            $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($startPt, $endPt, $bgColorTop, $bgColorBottom)
            try {
                $g.FillPath($bgBrush, $squirclePath)
            } finally {
                $bgBrush.Dispose()
            }

            # Subtle top soft gloss gradient clipped inside squircle
            $state = $g.Save()
            try {
                $g.SetClip($squirclePath)
                $glossHeight = [float]($rectSize * 0.56)
                $glossStart = New-Object System.Drawing.PointF($margin, $margin)
                $glossEnd = New-Object System.Drawing.PointF($margin, ($margin + $glossHeight))
                $glossTopColor = [System.Drawing.Color]::FromArgb(46, 255, 255, 255)
                $glossBottomColor = [System.Drawing.Color]::FromArgb(0, 255, 255, 255)
                $glossBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($glossStart, $glossEnd, $glossTopColor, $glossBottomColor)
                try {
                    $g.FillRectangle($glossBrush, $margin, $margin, $rectSize, $glossHeight)
                } finally {
                    $glossBrush.Dispose()
                }
            } finally {
                $g.Restore($state)
            }

            # 1px subtle inner border rgba(255, 255, 255, 0.22)
            $strokeW = if ($Size -ge 128) { [float]([Math]::Max(1.0, $Size / 128.0)) } else { [float]1.0 }
            $inset = [float]($strokeW * 0.5)
            $innerPath = New-RoundedRectPath -X ($margin + $inset) -Y ($margin + $inset) -Width ($rectSize - 2.0 * $inset) -Height ($rectSize - 2.0 * $inset) -Radius ([Math]::Max(1.0, $radius - $inset))
            try {
                $innerPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(56, 255, 255, 255), $strokeW)
                try {
                    $g.DrawPath($innerPen, $innerPath)
                } finally {
                    $innerPen.Dispose()
                }
            } finally {
                $innerPath.Dispose()
            }
        } finally {
            $squirclePath.Dispose()
        }

        # Claude 8-ray starburst (slightly shifted bottom-left to balance top-right badge)
        $cx = [float]($margin + $rectSize * 0.455)
        $cy = [float]($margin + $rectSize * 0.545)

        if ($Size -le 16) {
            $rayRadius = [float]($rectSize * 0.285)
            $rayWidth = [float]($Size * 0.11)
        } elseif ($Size -le 24) {
            $rayRadius = [float]($rectSize * 0.275)
            $rayWidth = [float]($Size * 0.095)
        } elseif ($Size -le 32) {
            $rayRadius = [float]($rectSize * 0.265)
            $rayWidth = [float]($Size * 0.082)
        } else {
            $rayRadius = [float]($rectSize * 0.25)
            $rayWidth = [float]($Size * 0.072)
        }

        # Soft drop shadow for starburst
        $shadowDx = [float]($Size * 0.01)
        $shadowDy = [float]($Size * 0.02)
        $shadowColor = [System.Drawing.Color]::FromArgb(52, 102, 34, 14)
        $shadowPen = New-Object System.Drawing.Pen($shadowColor, $rayWidth)
        $shadowPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $shadowPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
        $shadowBrush = New-Object System.Drawing.SolidBrush($shadowColor)

        try {
            for ($i = 0; $i -lt 8; $i++) {
                $angle = $i * [Math]::PI / 4.0
                $x2 = [float]($cx + $shadowDx + $rayRadius * [Math]::Cos($angle))
                $y2 = [float]($cy + $shadowDy + $rayRadius * [Math]::Sin($angle))
                $g.DrawLine($shadowPen, ($cx + $shadowDx), ($cy + $shadowDy), $x2, $y2)
            }
            $coreRadius = [float]($rayWidth * 0.72)
            $g.FillEllipse($shadowBrush, ($cx + $shadowDx - $coreRadius), ($cy + $shadowDy - $coreRadius), (2.0 * $coreRadius), (2.0 * $coreRadius))
        } finally {
            $shadowPen.Dispose()
            $shadowBrush.Dispose()
        }

        # Warm white (#FFFDF9) starburst
        $starColor = [System.Drawing.Color]::FromArgb(255, 255, 253, 249)
        $starPen = New-Object System.Drawing.Pen($starColor, $rayWidth)
        $starPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $starPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
        $starBrush = New-Object System.Drawing.SolidBrush($starColor)

        try {
            for ($i = 0; $i -lt 8; $i++) {
                $angle = $i * [Math]::PI / 4.0
                $x2 = [float]($cx + $rayRadius * [Math]::Cos($angle))
                $y2 = [float]($cy + $rayRadius * [Math]::Sin($angle))
                $g.DrawLine($starPen, $cx, $cy, $x2, $y2)
            }
            $coreRadius = [float]($rayWidth * 0.72)
            $g.FillEllipse($starBrush, ($cx - $coreRadius), ($cy - $coreRadius), (2.0 * $coreRadius), (2.0 * $coreRadius))
        } finally {
            $starPen.Dispose()
            $starBrush.Dispose()
        }

        # Top-right notification badge dot
        if ($Size -le 16) {
            $dotRadius = [float]($rectSize * 0.115)
            $ringPad = [float]([Math]::Max(1.0, $Size * 0.042))
            $bx = [float]($margin + $rectSize * 0.79)
            $by = [float]($margin + $rectSize * 0.21)
        } elseif ($Size -le 24) {
            $dotRadius = [float]($rectSize * 0.105)
            $ringPad = [float]([Math]::Max(1.1, $Size * 0.036))
            $bx = [float]($margin + $rectSize * 0.79)
            $by = [float]($margin + $rectSize * 0.21)
        } else {
            $dotRadius = [float]($rectSize * 0.078)
            $ringPad = [float]($Size * 0.026)
            $bx = [float]($margin + $rectSize * 0.79)
            $by = [float]($margin + $rectSize * 0.21)
        }

        $outerRadius = [float]($dotRadius + $ringPad)
        $ringBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(225, 172, 68, 38))
        $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 244, 214)) # #FFF4D6
        try {
            $g.FillEllipse($ringBrush, ($bx - $outerRadius), ($by - $outerRadius), (2.0 * $outerRadius), (2.0 * $outerRadius))
            $g.FillEllipse($dotBrush, ($bx - $dotRadius), ($by - $dotRadius), (2.0 * $dotRadius), (2.0 * $dotRadius))
        } finally {
            $ringBrush.Dispose()
            $dotBrush.Dispose()
        }

        return $bmp
    } finally {
        $g.Dispose()
    }
}

function Get-PngBytes {
    param([int]$Size)
    $bmp = New-IconBitmap -Size $Size
    $ms = New-Object System.IO.MemoryStream
    try {
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        return ,([byte[]]$ms.ToArray())
    } finally {
        $ms.Dispose()
        $bmp.Dispose()
    }
}

# 1. Generate client/public/icon-192.png
$png192Path = Join-Path $publicDir "icon-192.png"
[byte[]]$png192Bytes = Get-PngBytes -Size 192
[System.IO.File]::WriteAllBytes($png192Path, $png192Bytes)
Write-Host "Generated $png192Path ($($png192Bytes.Length) bytes)"

# 2. Generate multi-resolution client/public/icon.ico
$icoSizes = @(16, 24, 32, 48, 64, 128, 256)
$frames = @()
foreach ($sz in $icoSizes) {
    [byte[]]$bytes = Get-PngBytes -Size $sz
    $frames += [PSCustomObject]@{
        Size  = $sz
        Bytes = $bytes
    }
}

$icoPath = Join-Path $publicDir "icon.ico"
$fs = New-Object System.IO.FileStream($icoPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$bw = New-Object System.IO.BinaryWriter($fs)
try {
    # ICONDIR header (6 bytes)
    $bw.Write([uint16]0)             # idReserved
    $bw.Write([uint16]1)             # idType = 1 (ICO)
    $bw.Write([uint16]$frames.Count) # idCount

    # ICONDIRENTRY (16 bytes each)
    $offset = 6 + (16 * $frames.Count)
    foreach ($frame in $frames) {
        $dimByte = if ($frame.Size -ge 256) { [byte]0 } else { [byte]$frame.Size }
        $bw.Write($dimByte)                   # bWidth
        $bw.Write($dimByte)                   # bHeight
        $bw.Write([byte]0)                    # bColorCount
        $bw.Write([byte]0)                    # bReserved
        $bw.Write([uint16]1)                  # wPlanes
        $bw.Write([uint16]32)                 # wBitCount
        $bw.Write([uint32]$frame.Bytes.Length) # dwBytesInRes
        $bw.Write([uint32]$offset)            # dwImageOffset
        $offset += $frame.Bytes.Length
    }

    # Image payloads (PNG bytes)
    foreach ($frame in $frames) {
        [byte[]]$payload = $frame.Bytes
        $bw.Write($payload, 0, $payload.Length)
    }
} finally {
    $bw.Dispose()
    $fs.Dispose()
}

$icoInfo = Get-Item $icoPath
Write-Host "Generated $icoPath ($($icoInfo.Length) bytes)"

# Verify loading with System.Drawing.Icon
$loadedIcon = [System.Drawing.Icon]::new($icoPath)
$loadedIcon.Dispose()
foreach ($sz in $icoSizes) {
    $sizedIcon = [System.Drawing.Icon]::new($icoPath, $sz, $sz)
    $sizedIcon.Dispose()
}
Write-Host "Verified System.Drawing.Icon loaded all $($icoSizes.Count) resolutions cleanly."
