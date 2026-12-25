param([switch]$OpenWindow)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class ClaudeNotifyNative
{
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetProcessDPIAware();

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    public static void EnableHighDpi()
    {
        try
        {
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4)))
            {
                SetProcessDPIAware();
            }
        }
        catch
        {
            try
            {
                SetProcessDPIAware();
            }
            catch
            {
            }
        }
    }

    public static void EnableWin11RoundCorners(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero) return;
        try
        {
            int cornerPref = 2; // DWMWCP_ROUND
            DwmSetWindowAttribute(hwnd, 33, ref cornerPref, 4);
        }
        catch
        {
        }
    }
}

public class ClaudeNotifyMenuRenderer : ToolStripProfessionalRenderer
{
    private readonly Color _bgColor;
    private readonly Color _borderColor;
    private readonly Color _textColor;
    private readonly Color _accentColor;
    private readonly Color _hoverColor;
    private readonly Color _separatorColor;
    private readonly Color _dangerTextColor;
    private readonly Color _dangerHoverColor;

    public ClaudeNotifyMenuRenderer(
        Color bgColor,
        Color borderColor,
        Color textColor,
        Color accentColor,
        Color hoverColor,
        Color separatorColor,
        Color dangerTextColor,
        Color dangerHoverColor)
    {
        _bgColor = bgColor;
        _borderColor = borderColor;
        _textColor = textColor;
        _accentColor = accentColor;
        _hoverColor = hoverColor;
        _separatorColor = separatorColor;
        _dangerTextColor = dangerTextColor;
        _dangerHoverColor = dangerHoverColor;
        this.RoundedEdges = false;
    }

    private static GraphicsPath CreateRoundedRect(Rectangle bounds, int radius)
    {
        var path = new GraphicsPath();
        int d = radius * 2;
        if (d > bounds.Width) d = bounds.Width;
        if (d > bounds.Height) d = bounds.Height;
        if (d <= 0)
        {
            path.AddRectangle(bounds);
            return path;
        }
        var arc = new Rectangle(bounds.Location, new Size(d, d));
        path.AddArc(arc, 180, 90);
        arc.X = bounds.Right - d;
        path.AddArc(arc, 270, 90);
        arc.Y = bounds.Bottom - d;
        path.AddArc(arc, 0, 90);
        arc.X = bounds.Left;
        path.AddArc(arc, 90, 90);
        path.CloseFigure();
        return path;
    }

    protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e)
    {
        using (var brush = new SolidBrush(_bgColor))
        {
            e.Graphics.FillRectangle(brush, e.AffectedBounds);
        }
    }

    protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
    {
        var rect = new Rectangle(0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
        using (var pen = new Pen(_borderColor, 1))
        {
            e.Graphics.DrawRectangle(pen, rect);
        }
    }

    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
    {
        if (e.Item == null) return;
        var fullRect = new Rectangle(0, 0, e.Item.Width, e.Item.Height);
        using (var bgBrush = new SolidBrush(_bgColor))
        {
            e.Graphics.FillRectangle(bgBrush, fullRect);
        }

        if (e.Item.Enabled && (e.Item.Selected || e.Item.Pressed))
        {
            var tag = e.Item.Tag as string;
            var fill = string.Equals(tag, "danger", StringComparison.OrdinalIgnoreCase)
                ? _dangerHoverColor
                : _hoverColor;
            var hoverRect = new Rectangle(2, 1, Math.Max(1, e.Item.Width - 5), Math.Max(1, e.Item.Height - 3));
            var oldMode = e.Graphics.SmoothingMode;
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = CreateRoundedRect(hoverRect, 6))
            using (var brush = new SolidBrush(fill))
            {
                e.Graphics.FillPath(brush, path);
            }
            e.Graphics.SmoothingMode = oldMode;
        }
    }

    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
    {
        if (e.Item == null) return;
        var tag = e.Item.Tag as string;
        Color color;
        if (string.Equals(tag, "header", StringComparison.OrdinalIgnoreCase))
        {
            color = _accentColor;
        }
        else if (!e.Item.Enabled)
        {
            color = _accentColor;
        }
        else if (string.Equals(tag, "danger", StringComparison.OrdinalIgnoreCase))
        {
            color = _dangerTextColor;
        }
        else
        {
            color = _textColor;
        }

        var flags = TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix;
        var textRect = new Rectangle(
            e.Item.Padding.Left,
            0,
            Math.Max(1, e.Item.Width - e.Item.Padding.Left - e.Item.Padding.Right),
            e.Item.Height
        );
        TextRenderer.DrawText(e.Graphics, e.Text, e.TextFont, textRect, color, flags);
    }

    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
    {
        int y = e.Item.Height / 2;
        using (var pen = new Pen(_separatorColor, 1))
        {
            e.Graphics.DrawLine(pen, 8, y, Math.Max(8, e.Item.Width - 8), y);
        }
    }
}
"@ -ReferencedAssemblies System.Windows.Forms, System.Drawing

[ClaudeNotifyNative]::EnableHighDpi()
try {
    [System.Windows.Forms.Application]::EnableVisualStyles()
    [System.Windows.Forms.Application]::SetCompatibleTextRenderingDefault($false)
} catch {}

$mutexName = "Global\ClaudeNotifyTrayMutex"
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, $mutexName, [ref]$createdNew)

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
$cliScript = Join-Path $projectRoot "src\cli.js"
$configDir = if ($env:CLAUDE_NOTIFY_CONFIG_DIR) { $env:CLAUDE_NOTIFY_CONFIG_DIR } else { Join-Path $HOME ".claude-notify" }
$logPath = Join-Path $configDir "daemon.log"
$exitSignalPath = Join-Path $configDir "tray-exit.signal"

if (-not (Test-Path $configDir)) {
    New-Item -ItemType Directory -Path $configDir -Force | Out-Null
}

function Write-DaemonLog($msg) {
    $timestamp = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ssZ")
    Add-Content -Path $logPath -Value "[$timestamp] [Tray] $msg" -Encoding utf8
}

function Get-IsSystemLightTheme {
    try {
        $regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"
        if (Test-Path $regPath) {
            $props = Get-ItemProperty -Path $regPath -ErrorAction SilentlyContinue
            if ($null -ne $props.SystemUsesLightTheme) {
                return ([int]$props.SystemUsesLightTheme -eq 1)
            }
            if ($null -ne $props.AppsUseLightTheme) {
                return ([int]$props.AppsUseLightTheme -eq 1)
            }
        }
    } catch {}
    return $false
}

function Start-DaemonProcess {
    $daemonProc = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*cli.js*daemon*" }
    if (-not $daemonProc) {
        Write-DaemonLog "Starting background daemon..."
        Start-Process node -ArgumentList "`"$cliScript`"", "daemon" -WorkingDirectory $projectRoot -WindowStyle Hidden
        return $true
    }
    return $false
}

function Stop-DaemonProcess {
    Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*cli.js*daemon*" } | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
}

function Open-DesktopAppWindow {
    $startedNew = Start-DaemonProcess
    if ($startedNew) {
        Start-Sleep -Milliseconds 1200
    }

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
        Open-DesktopAppWindow
    }
    exit 0
}

# Clear stale exit signal from previous runs
if (Test-Path $exitSignalPath) {
    Remove-Item -Path $exitSignalPath -Force -ErrorAction SilentlyContinue
}

$null = Start-DaemonProcess

if ($OpenWindow) {
    Open-DesktopAppWindow
}

# Tray Icon setup
$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Text = "Claude Notify"

$iconPath = Join-Path $projectRoot "public\icon.ico"
try {
    if (Test-Path $iconPath) {
        $notifyIcon.Icon = [System.Drawing.Icon]::new($iconPath)
    } else {
        $notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
    }
} catch {
    $notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
}

$notifyIcon.Visible = $true

# Modern ContextMenuStrip theme colors
$isLightTheme = Get-IsSystemLightTheme
if ($isLightTheme) {
    $bgColor         = [System.Drawing.ColorTranslator]::FromHtml("#FCFBF9")
    $borderColor     = [System.Drawing.ColorTranslator]::FromHtml("#E5E0D8")
    $textColor       = [System.Drawing.ColorTranslator]::FromHtml("#1F1B18")
    $accentColor     = [System.Drawing.ColorTranslator]::FromHtml("#C65D3B")
    $hoverColor      = [System.Drawing.ColorTranslator]::FromHtml("#F2EAE3")
    $separatorColor  = [System.Drawing.ColorTranslator]::FromHtml("#EAE4DC")
    $dangerTextColor = [System.Drawing.ColorTranslator]::FromHtml("#DC2626")
    $dangerHoverColor= [System.Drawing.ColorTranslator]::FromHtml("#FDECEC")
} else {
    $bgColor         = [System.Drawing.ColorTranslator]::FromHtml("#202024")
    $borderColor     = [System.Drawing.ColorTranslator]::FromHtml("#38383F")
    $textColor       = [System.Drawing.ColorTranslator]::FromHtml("#F4F4F6")
    $accentColor     = [System.Drawing.ColorTranslator]::FromHtml("#E37B54")
    $hoverColor      = [System.Drawing.ColorTranslator]::FromHtml("#33333A")
    $separatorColor  = [System.Drawing.ColorTranslator]::FromHtml("#34343B")
    $dangerTextColor = [System.Drawing.ColorTranslator]::FromHtml("#F87171")
    $dangerHoverColor= [System.Drawing.ColorTranslator]::FromHtml("#452427")
}

$renderer = New-Object ClaudeNotifyMenuRenderer(
    $bgColor,
    $borderColor,
    $textColor,
    $accentColor,
    $hoverColor,
    $separatorColor,
    $dangerTextColor,
    $dangerHoverColor
)

$fontRegular = New-Object System.Drawing.Font("Microsoft YaHei UI", 9.5, [System.Drawing.FontStyle]::Regular)
$fontBold    = New-Object System.Drawing.Font("Microsoft YaHei UI", 9.5, [System.Drawing.FontStyle]::Bold)
$fontHeader  = New-Object System.Drawing.Font("Microsoft YaHei UI", 8.5, [System.Drawing.FontStyle]::Bold)
$itemPadding = New-Object System.Windows.Forms.Padding(12, 6, 16, 6)

$contextMenu = New-Object System.Windows.Forms.ContextMenuStrip
$contextMenu.ShowImageMargin = $false
$contextMenu.ShowCheckMargin = $false
$contextMenu.DropShadowEnabled = $true
$contextMenu.Padding = New-Object System.Windows.Forms.Padding(6, 6, 6, 6)
$contextMenu.Font = $fontRegular
$contextMenu.BackColor = $bgColor
$contextMenu.ForeColor = $textColor
$contextMenu.Renderer = $renderer

$contextMenu.add_Opening({
    [ClaudeNotifyNative]::EnableWin11RoundCorners($contextMenu.Handle)
})

function New-ModernMenuItem {
    param(
        [string]$Text,
        [System.Drawing.Font]$Font = $fontRegular,
        [bool]$Enabled = $true,
        [string]$Tag = $null
    )
    $item = New-Object System.Windows.Forms.ToolStripMenuItem($Text)
    $item.Font = $Font
    $item.Enabled = $Enabled
    $item.Padding = $itemPadding
    if ($Tag) { $item.Tag = $Tag }
    return $item
}

function New-ModernSeparator {
    $sep = New-Object System.Windows.Forms.ToolStripSeparator
    $sep.Margin = New-Object System.Windows.Forms.Padding(0, 3, 0, 3)
    return $sep
}

function Invoke-TrayExit {
    if ($watchdog) { $watchdog.Stop() }
    if ($exitSignalTimer) { $exitSignalTimer.Stop() }
    Stop-DaemonProcess
    if ($notifyIcon) {
        $notifyIcon.Visible = $false
        $notifyIcon.Dispose()
    }
    [System.Windows.Forms.Application]::Exit()
}

$menuHeader = New-ModernMenuItem -Text "Claude Notify" -Font $fontHeader -Enabled $false -Tag "header"
$contextMenu.Items.Add($menuHeader) | Out-Null
$contextMenu.Items.Add((New-ModernSeparator)) | Out-Null

$menuOpen = New-ModernMenuItem -Text "打开控制面板" -Font $fontBold
$menuOpen.add_Click({ Open-DesktopAppWindow })
$contextMenu.Items.Add($menuOpen) | Out-Null

$menuPair = New-ModernMenuItem -Text "生成 6 位配对码" -Font $fontRegular
$menuPair.add_Click({ Open-DesktopAppWindow })
$contextMenu.Items.Add($menuPair) | Out-Null

$menuTest = New-ModernMenuItem -Text "发送测试推送" -Font $fontRegular
$menuTest.add_Click({
    try {
        Invoke-RestMethod -Uri "http://127.0.0.1:3459/local/api/test-notify" -Method Post | Out-Null
        [System.Windows.Forms.MessageBox]::Show("测试推送已发送！", "Claude Notify", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information)
    } catch {
        [System.Windows.Forms.MessageBox]::Show("发送测试推送失败: $_", "Claude Notify", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error)
    }
})
$contextMenu.Items.Add($menuTest) | Out-Null

$menuReconnect = New-ModernMenuItem -Text "重启后台连接" -Font $fontRegular
$menuReconnect.add_Click({
    try {
        Invoke-RestMethod -Uri "http://127.0.0.1:3459/local/api/reconnect" -Method Post | Out-Null
    } catch {}
})
$contextMenu.Items.Add($menuReconnect) | Out-Null

$contextMenu.Items.Add((New-ModernSeparator)) | Out-Null

$menuExit = New-ModernMenuItem -Text "退出 Claude Notify" -Font $fontRegular -Tag "danger"
$menuExit.add_Click({ Invoke-TrayExit })
$contextMenu.Items.Add($menuExit) | Out-Null

$notifyIcon.ContextMenuStrip = $contextMenu

$notifyIcon.add_MouseClick({
    param($sender, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
        Open-DesktopAppWindow
    }
})

# Keep background daemon alive automatically every 5s
$watchdog = New-Object System.Windows.Forms.Timer
$watchdog.Interval = 5000
$watchdog.Add_Tick({
    $null = Start-DaemonProcess
})
$watchdog.Start()

# Poll for graceful exit signal written by desktop UI when keepTrayOnClose is false
$exitSignalTimer = New-Object System.Windows.Forms.Timer
$exitSignalTimer.Interval = 500
$exitSignalTimer.Add_Tick({
    if (Test-Path $exitSignalPath) {
        Remove-Item -Path $exitSignalPath -Force -ErrorAction SilentlyContinue
        Invoke-TrayExit
    }
})
$exitSignalTimer.Start()

[System.Windows.Forms.Application]::Run()
$watchdog.Stop()
$exitSignalTimer.Stop()

if ($mutex) {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
