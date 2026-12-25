param([switch]$OpenWindow)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$mutexName = "Global\ClaudeNotifyTrayMutex"
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, $mutexName, [ref]$createdNew)

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
$cliScript = Join-Path $projectRoot "src\cli.js"
$configDir = if ($env:CLAUDE_NOTIFY_CONFIG_DIR) { $env:CLAUDE_NOTIFY_CONFIG_DIR } else { Join-Path $HOME ".claude-notify" }
$logPath = Join-Path $configDir "daemon.log"

if (-not (Test-Path $configDir)) {
    New-Item -ItemType Directory -Path $configDir -Force | Out-Null
}

function Write-DaemonLog($msg) {
    $timestamp = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ssZ")
    Add-Content -Path $logPath -Value "[$timestamp] [Tray] $msg" -Encoding utf8
}

function Start-DaemonProcess {
    $daemonProc = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*cli.js*daemon*" }
    if (-not $daemonProc) {
        Write-DaemonLog "Starting background daemon..."
        Start-Process node -ArgumentList "`"$cliScript`"", "daemon" -WorkingDirectory $projectRoot -WindowStyle Hidden
    }
}

function Stop-DaemonProcess {
    Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*cli.js*daemon*" } | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
}

function Open-DesktopAppWindow {
    Start-DaemonProcess
    Start-Sleep -Milliseconds 1200

    $url = "http://127.0.0.1:3459"
    $edgePaths = @(
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:LocalAppData\Microsoft\Edge\Application\msedge.exe"
    )
    $chromePaths = @(
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
    )

    $browserPath = $null
    foreach ($p in $edgePaths) { if (Test-Path $p) { $browserPath = $p; break } }
    if (-not $browserPath) {
        foreach ($p in $chromePaths) { if (Test-Path $p) { $browserPath = $p; break } }
    }

    $userDataDir = Join-Path $env:LOCALAPPDATA "ClaudeNotifyEdgeProfile"

    if ($browserPath) {
        Start-Process $browserPath -ArgumentList "--app=$url", "--window-size=480,800", "--user-data-dir=`"$userDataDir`""
    } else {
        Start-Process $url
    }
}

# If mutex already exists and another instance is running, just open window if requested and exit
if (-not $createdNew) {
    if ($OpenWindow) {
        # Send signal or invoke browser
        Open-DesktopAppWindow
    }
    exit 0
}

Start-DaemonProcess

if ($OpenWindow) {
    Open-DesktopAppWindow
}

# Tray Icon setup
$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Text = "Claude Notify"

try {
    $iconBmp = New-Object System.Drawing.Bitmap 16, 16
    $graphics = [System.Drawing.Graphics]::FromImage($iconBmp)
    $graphics.Clear([System.Drawing.Color]::FromArgb(204, 120, 92)) # Coral primary
    $icon = [System.Drawing.Icon]::FromHandle($iconBmp.GetHicon())
    $notifyIcon.Icon = $icon
} catch {
    $notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
}

$notifyIcon.Visible = $true

$contextMenu = New-Object System.Windows.Forms.ContextMenu

$menuOpen = New-Object System.Windows.Forms.MenuItem("打开控制面板")
$menuOpen.add_Click({ Open-DesktopAppWindow })
$contextMenu.MenuItems.Add($menuOpen)

$menuPair = New-Object System.Windows.Forms.MenuItem("生成 6 位配对码")
$menuPair.add_Click({
    Open-DesktopAppWindow
})
$contextMenu.MenuItems.Add($menuPair)

$menuTest = New-Object System.Windows.Forms.MenuItem("发送测试推送")
$menuTest.add_Click({
    try {
        Invoke-RestMethod -Uri "http://127.0.0.1:3459/local/api/test-notify" -Method Post | Out-Null
        [System.Windows.Forms.MessageBox]::Show("测试推送已发送！", "Claude Notify", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information)
    } catch {
        [System.Windows.Forms.MessageBox]::Show("发送测试推送失败: $_", "Claude Notify", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error)
    }
})
$contextMenu.MenuItems.Add($menuTest)

$menuReconnect = New-Object System.Windows.Forms.MenuItem("重启后台连接")
$menuReconnect.add_Click({
    try {
        Invoke-RestMethod -Uri "http://127.0.0.1:3459/local/api/reconnect" -Method Post | Out-Null
    } catch {}
})
$contextMenu.MenuItems.Add($menuReconnect)

$contextMenu.MenuItems.Add("-") | Out-Null

$menuExit = New-Object System.Windows.Forms.MenuItem("退出 Claude Notify")
$menuExit.add_Click({
    Stop-DaemonProcess
    $notifyIcon.Visible = $false
    $notifyIcon.Dispose()
    [System.Windows.Forms.Application]::Exit()
})
$contextMenu.MenuItems.Add($menuExit)

$notifyIcon.ContextMenu = $contextMenu

$notifyIcon.add_Click({
    param($sender, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
        Open-DesktopAppWindow
    }
})

# Keep background daemon alive automatically every 5s
$watchdog = New-Object System.Windows.Forms.Timer
$watchdog.Interval = 5000
$watchdog.Add_Tick({
    Start-DaemonProcess
})
$watchdog.Start()

[System.Windows.Forms.Application]::Run()
$watchdog.Stop()

if ($mutex) {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
