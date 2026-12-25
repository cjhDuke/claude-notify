If WScript.Arguments.Count = 0 Then WScript.Quit 0

rawUri = WScript.Arguments(0)
If Trim(rawUri) = "" Then WScript.Quit 0

Set WshShell = CreateObject("WScript.Shell")
Set objFSO = CreateObject("Scripting.FileSystemObject")

strScriptDir = objFSO.GetParentFolderName(WScript.ScriptFullName)
strPs1 = objFSO.BuildPath(strScriptDir, "focus-window.ps1")

WshShell.Environment("PROCESS")("CLAUDE_NOTIFY_FOCUS_URI") = rawUri

strCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & strPs1 & """"
WshShell.Run strCommand, 0, False
