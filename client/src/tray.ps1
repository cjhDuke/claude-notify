Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'SilentlyContinue'

# Prevent duplicate tray instances
$mutexName = 'Global\ClaudeNotifyTraySingleton'
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, $mutexName, [ref]$createdNew)
if (-not $createdNew) {
  [System.Windows.Forms.MessageBox]::Show("Claude Notify 已在系统托盘运行（右下角图标）。", "Claude Notify", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information) | Out-Null
  exit 0
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$cliPath = Join-Path $scriptDir 'cli.js'
$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) { $nodeExe = 'node.exe' }

$daemonProc = $null

function Start-NotifyDaemon {
  if ($script:daemonProc -and -not $script:daemonProc.HasExited) {
    return
  }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $nodeExe
  $psi.Arguments = "`"$cliPath`" daemon"
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
  $script:daemonProc = [System.Diagnostics.Process]::Start($psi)
}

function Stop-NotifyDaemon {
  if ($script:daemonProc -and -not $script:daemonProc.HasExited) {
    try { $script:daemonProc.Kill() } catch {}
  }
  $script:daemonProc = $null
}

# Generate a clean blue/indigo rounded star icon in memory
function New-TrayIcon {
  $bmp = New-Object System.Drawing.Bitmap(32, 32)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 99, 102, 241))
  $g.FillEllipse($bgBrush, 1, 1, 30, 30)
  $font = New-Object System.Drawing.Font('Segoe UI', 16, [System.Drawing.FontStyle]::Bold)
  $fgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $sf = New-Object System.Drawing.StringFormat
  $sf.Alignment = [System.Drawing.StringAlignment]::Center
  $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
  $g.DrawString('C', $font, $fgBrush, (New-Object System.Drawing.RectangleF(0, 0, 32, 32)), $sf)
  $g.Dispose()
  $hIcon = $bmp.GetHicon()
  $icon = [System.Drawing.Icon]::FromHandle($hIcon)
  return $icon
}

Start-NotifyDaemon

$trayIcon = New-Object System.Windows.Forms.NotifyIcon
$trayIcon.Icon = New-TrayIcon
$trayIcon.Text = 'Claude Notify (运行中)'
$trayIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$statusItem = New-Object System.Windows.Forms.ToolStripMenuItem('● 后台守护进程运行中')
$statusItem.Enabled = $false
$menu.Items.Add($statusItem) | Out-Null
$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null

$pairItem = New-Object System.Windows.Forms.ToolStripMenuItem('生成 6 位手机配对码')
$pairItem.Add_Click({
  try {
    $code = (& $nodeExe $cliPath pair-code 2>&1 | Out-String).Trim()
    if ($code -match '^\d{6}$') {
      [System.Windows.Forms.Clipboard]::SetText($code)
      [System.Windows.Forms.MessageBox]::Show("6 位配对码：$code`n`n已自动复制到剪贴板（5 分钟内有效）。`n请在 iPhone 主屏幕打开 Claude Notify 输入此配对码。", "Claude Notify 手机配对", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information) | Out-Null
    } else {
      [System.Windows.Forms.MessageBox]::Show("生成配对码失败：`n$code", "Claude Notify", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error) | Out-Null
    }
  } catch {
    [System.Windows.Forms.MessageBox]::Show("执行出错：$($_.Exception.Message)", "Claude Notify", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error) | Out-Null
  }
})
$menu.Items.Add($pairItem) | Out-Null

$openWebItem = New-Object System.Windows.Forms.ToolStripMenuItem('打开 Web 控制台')
$openWebItem.Add_Click({
  Start-Process 'https://claudenotify.dukechen.top'
})
$menu.Items.Add($openWebItem) | Out-Null

$testItem = New-Object System.Windows.Forms.ToolStripMenuItem('发送测试推送')
$testItem.Add_Click({
  Start-Process -FilePath $nodeExe -ArgumentList "`"$cliPath`" test-notify" -WindowStyle Hidden
})
$menu.Items.Add($testItem) | Out-Null

$restartItem = New-Object System.Windows.Forms.ToolStripMenuItem('重启后台连接')
$restartItem.Add_Click({
  Stop-NotifyDaemon
  Start-Sleep -Milliseconds 400
  Start-NotifyDaemon
  $trayIcon.ShowBalloonTip(2500, 'Claude Notify', '后台连接已重启', [System.Windows.Forms.ToolTipIcon]::Info)
})
$menu.Items.Add($restartItem) | Out-Null

$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null

$exitItem = New-Object System.Windows.Forms.ToolStripMenuItem('退出 Claude Notify')
$exitItem.Add_Click({
  $watchdog.Stop()
  Stop-NotifyDaemon
  $trayIcon.Visible = $false
  $trayIcon.Dispose()
  $mutex.ReleaseMutex()
  [System.Windows.Forms.Application]::Exit()
})
$menu.Items.Add($exitItem) | Out-Null

$trayIcon.ContextMenuStrip = $menu
$trayIcon.Add_DoubleClick({
  $pairItem.PerformClick()
})

# Keep daemon alive automatically
$watchdog = New-Object System.Windows.Forms.Timer
$watchdog.Interval = 5000
$watchdog.Add_Tick({
  if (-not $script:daemonProc -or $script:daemonProc.HasExited) {
    Start-NotifyDaemon
  }
})
$watchdog.Start()

$trayIcon.ShowBalloonTip(3000, 'Claude Notify 已启动', '右键托盘图标可生成 6 位手机配对码或测试推送', [System.Windows.Forms.ToolTipIcon]::Info)

[System.Windows.Forms.Application]::Run()
