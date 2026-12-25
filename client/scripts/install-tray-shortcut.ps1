[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
$launchVbs = Join-Path $scriptDir "launch-desktop.vbs"
$wscriptPath = "$env:SystemRoot\System32\wscript.exe"

$desktopPath = [Environment]::GetFolderPath("Desktop")
$startupPath = [Environment]::GetFolderPath("Startup")

$shell = New-Object -ComObject WScript.Shell

# 1. Desktop Shortcut (opens window on click)
$desktopShortcutPath = Join-Path $desktopPath "Claude Notify.lnk"
$shortcut = $shell.CreateShortcut($desktopShortcutPath)
$shortcut.TargetPath = $wscriptPath
$shortcut.Arguments = "`"$launchVbs`" -OpenWindow"
$shortcut.WorkingDirectory = $projectRoot
$shortcut.Description = "Claude Notify Desktop Application"
$shortcut.Save()
Write-Host "Created Desktop shortcut: $desktopShortcutPath"

# 2. Startup Shortcut (silent background tray on boot)
$startupShortcutPath = Join-Path $startupPath "Claude Notify.lnk"
$startupShortcut = $shell.CreateShortcut($startupShortcutPath)
$startupShortcut.TargetPath = $wscriptPath
$startupShortcut.Arguments = "`"$launchVbs`""
$startupShortcut.WorkingDirectory = $projectRoot
$startupShortcut.Description = "Claude Notify Background Tray"
$startupShortcut.Save()
Write-Host "Created Startup shortcut: $startupShortcutPath"

Write-Host "Tray shortcut installation completed successfully."
