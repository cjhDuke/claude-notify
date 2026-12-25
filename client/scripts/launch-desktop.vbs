Set WshShell = CreateObject("WScript.Shell")
strScriptDir = WScript.ScriptFullName
Set objFSO = CreateObject("Scripting.FileSystemObject")
strParent = objFSO.GetParentFolderName(objFSO.GetParentFolderName(strScriptDir))
strTrayPs1 = objFSO.BuildPath(strParent, "src\tray.ps1")

Dim argOpenWindow
argOpenWindow = ""
If WScript.Arguments.Count > 0 Then
    For i = 0 To WScript.Arguments.Count - 1
        If LCase(WScript.Arguments(i)) = "-openwindow" Or LCase(WScript.Arguments(i)) = "openwindow" Then
            argOpenWindow = " -OpenWindow"
        End If
    Next
End If

strCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & strTrayPs1 & """" & argOpenWindow
WshShell.Run strCommand, 0, False
