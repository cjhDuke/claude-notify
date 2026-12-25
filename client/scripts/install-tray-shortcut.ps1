$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$trayScript = Resolve-Path (Join-Path $scriptDir '..\src\tray.ps1')
$desktop = [Environment]::GetFolderPath('Desktop')
$startup = [Environment]::GetFolderPath('Startup')

$wsh = New-Object -ComObject WScript.Shell

foreach ($dir in @($desktop, $startup)) {
  $lnkPath = Join-Path $dir 'Claude Notify.lnk'
  $shortcut = $wsh.CreateShortcut($lnkPath)
  $shortcut.TargetPath = 'powershell.exe'
  $shortcut.Arguments = "-WindowStyle Hidden -ExecutionPolicy Bypass -File `"$trayScript`""
  $shortcut.WorkingDirectory = (Split-Path -Parent $trayScript)
  $shortcut.Description = 'Claude Notify 后台托盘与手机配对助手'
  $shortcut.IconLocation = "$env:SystemRoot\System32\shell32.dll,21"
  $shortcut.Save()
  Write-Host "Created shortcut: $lnkPath"
}
