param(
  [string]$Uri = ''
)

$ErrorActionPreference = 'SilentlyContinue'

if ([string]::IsNullOrWhiteSpace($Uri)) {
  $Uri = $env:CLAUDE_NOTIFY_FOCUS_URI
}
if ([string]::IsNullOrWhiteSpace($Uri)) {
  exit 0
}

function Parse-FocusQuery {
  param([string]$RawUri)

  $result = @{}
  $qIndex = $RawUri.IndexOf('?')
  if ($qIndex -lt 0 -or $qIndex -ge ($RawUri.Length - 1)) {
    return $result
  }

  $query = $RawUri.Substring($qIndex + 1)
  $hashIndex = $query.IndexOf('#')
  if ($hashIndex -ge 0) {
    $query = $query.Substring(0, $hashIndex)
  }

  foreach ($pair in ($query -split '&')) {
    if ([string]::IsNullOrEmpty($pair)) { continue }
    $eqIndex = $pair.IndexOf('=')
    if ($eqIndex -lt 0) {
      $key = [System.Net.WebUtility]::UrlDecode($pair)
      $val = ''
    } else {
      $key = [System.Net.WebUtility]::UrlDecode($pair.Substring(0, $eqIndex))
      $val = [System.Net.WebUtility]::UrlDecode($pair.Substring($eqIndex + 1))
    }
    if (-not [string]::IsNullOrWhiteSpace($key)) {
      $result[$key.Trim().ToLowerInvariant()] = $val
    }
  }
  return $result
}

function Get-ProjectName {
  param([string]$CwdPath)

  if ([string]::IsNullOrWhiteSpace($CwdPath)) { return '' }
  $cleaned = $CwdPath.Trim().TrimEnd('\', '/')
  if ([string]::IsNullOrWhiteSpace($cleaned)) { return '' }
  $name = [System.IO.Path]::GetFileName($cleaned)
  if ([string]::IsNullOrWhiteSpace($name)) { return '' }
  return $name
}

function Normalize-ProcName {
  param([string]$ProcName)

  if ([string]::IsNullOrWhiteSpace($ProcName)) { return '' }
  $trimmed = $ProcName.Trim()
  if ($trimmed.EndsWith('.exe', [System.StringComparison]::OrdinalIgnoreCase)) {
    $trimmed = $trimmed.Substring(0, $trimmed.Length - 4)
  }
  return $trimmed
}

$params = Parse-FocusQuery -RawUri $Uri

[long]$hwndVal = 0
if ($params.ContainsKey('hwnd') -and -not [string]::IsNullOrWhiteSpace($params['hwnd'])) {
  [void][long]::TryParse($params['hwnd'].Trim(), [ref]$hwndVal)
}

[int]$pidVal = 0
if ($params.ContainsKey('pid') -and -not [string]::IsNullOrWhiteSpace($params['pid'])) {
  [void][int]::TryParse($params['pid'].Trim(), [ref]$pidVal)
}

$procName = if ($params.ContainsKey('proc')) { Normalize-ProcName -ProcName $params['proc'] } else { '' }
$cwdPath = if ($params.ContainsKey('cwd')) { $params['cwd'] } else { '' }
$projectName = Get-ProjectName -CwdPath $cwdPath

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class ClaudeNotifyWindowFocuser {
    private const int SW_SHOW = 5;
    private const int SW_RESTORE = 9;
    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TOOLWINDOW = 0x00000080;

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public class WindowInfo {
        public IntPtr Hwnd;
        public int Pid;
        public string ProcessName;
        public string Title;
        public string ClassName;
        public bool IsVisible;
        public bool IsToolWindow;
        public bool HasValidRect;
    }

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern void SwitchToThisWindow(IntPtr hWnd, [MarshalAs(UnmanagedType.Bool)] bool fAltTab);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, [MarshalAs(UnmanagedType.Bool)] bool fAttach);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    public static void FocusWindow(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return;

        if (IsIconic(hwnd)) {
            ShowWindow(hwnd, SW_RESTORE);
        } else if (!IsWindowVisible(hwnd)) {
            ShowWindow(hwnd, SW_SHOW);
        }

        IntPtr fgHwnd = GetForegroundWindow();
        uint dummy = 0;
        uint curThread = GetCurrentThreadId();
        uint targetThread = GetWindowThreadProcessId(hwnd, out dummy);
        uint fgThread = (fgHwnd != IntPtr.Zero) ? GetWindowThreadProcessId(fgHwnd, out dummy) : 0;

        bool attachedFg = false;
        bool attachedTarget = false;
        try {
            if (fgThread != 0 && fgThread != curThread) {
                attachedFg = AttachThreadInput(curThread, fgThread, true);
            }
            if (targetThread != 0 && targetThread != curThread && targetThread != fgThread) {
                attachedTarget = AttachThreadInput(curThread, targetThread, true);
            }
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            SwitchToThisWindow(hwnd, true);
        } finally {
            if (attachedTarget) {
                AttachThreadInput(curThread, targetThread, false);
            }
            if (attachedFg) {
                AttachThreadInput(curThread, fgThread, false);
            }
        }
    }

    public static bool TryFocusByHwnd(long hwndVal, string expectedProc) {
        if (hwndVal <= 0) return false;
        IntPtr hwnd = new IntPtr(hwndVal);
        if (!IsWindow(hwnd)) return false;

        if (!string.IsNullOrEmpty(expectedProc)) {
            uint ownerPid = 0;
            GetWindowThreadProcessId(hwnd, out ownerPid);
            if (ownerPid == 0) return false;
            try {
                Process p = Process.GetProcessById((int)ownerPid);
                if (!string.Equals(p.ProcessName, expectedProc, StringComparison.OrdinalIgnoreCase)) {
                    return false;
                }
            } catch {
                return false;
            }
        }

        FocusWindow(hwnd);
        return true;
    }

    public static List<WindowInfo> GetTopLevelWindows() {
        Dictionary<int, string> procMap = new Dictionary<int, string>();
        foreach (Process p in Process.GetProcesses()) {
            try {
                procMap[p.Id] = p.ProcessName;
            } catch {
            } finally {
                p.Dispose();
            }
        }

        List<WindowInfo> list = new List<WindowInfo>();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == 0) return true;

            int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
            bool isToolWindow = (exStyle & WS_EX_TOOLWINDOW) != 0;
            bool isVisible = IsWindowVisible(hWnd);

            int titleLen = GetWindowTextLength(hWnd);
            string title = "";
            if (titleLen > 0) {
                StringBuilder sb = new StringBuilder(titleLen + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                title = sb.ToString();
            }

            StringBuilder cls = new StringBuilder(256);
            GetClassName(hWnd, cls, cls.Capacity);
            string className = cls.ToString();

            RECT rect;
            bool hasRect = GetWindowRect(hWnd, out rect);
            bool hasValidRect = IsIconic(hWnd) || (hasRect && (rect.Right - rect.Left) > 0 && (rect.Bottom - rect.Top) > 0);

            string pName = "";
            procMap.TryGetValue((int)pid, out pName);

            WindowInfo info = new WindowInfo();
            info.Hwnd = hWnd;
            info.Pid = (int)pid;
            info.ProcessName = pName ?? "";
            info.Title = title;
            info.ClassName = className;
            info.IsVisible = isVisible;
            info.IsToolWindow = isToolWindow;
            info.HasValidRect = hasValidRect;
            list.Add(info);
            return true;
        }, IntPtr.Zero);

        return list;
    }

    public static bool IsProcessAlive(int pid) {
        if (pid <= 0) return false;
        try {
            using (Process p = Process.GetProcessById(pid)) {
                return !p.HasExited;
            }
        } catch {
            return false;
        }
    }

    public static bool HasRunningProcess(string processName) {
        if (string.IsNullOrEmpty(processName)) return false;
        Process[] procs = Process.GetProcessesByName(processName);
        try {
            return procs != null && procs.Length > 0;
        } finally {
            if (procs != null) {
                foreach (Process p in procs) {
                    p.Dispose();
                }
            }
        }
    }
}
"@

# 1. Exact HWND
if ($hwndVal -gt 0) {
  if ([ClaudeNotifyWindowFocuser]::TryFocusByHwnd($hwndVal, $procName)) {
    exit 0
  }
}

$windows = [ClaudeNotifyWindowFocuser]::GetTopLevelWindows()

function Find-BestVisibleWindow {
  param(
    [System.Collections.Generic.List[ClaudeNotifyWindowFocuser+WindowInfo]]$Candidates,
    [string]$ProjectName,
    [bool]$RequireTitleMatch = $false
  )

  $visible = @($Candidates | Where-Object { $_.IsVisible -and -not $_.IsToolWindow -and $_.HasValidRect })
  if ($visible.Count -eq 0) { return $null }

  if (-not [string]::IsNullOrWhiteSpace($ProjectName)) {
    foreach ($w in $visible) {
      if (-not [string]::IsNullOrWhiteSpace($w.Title) -and $w.Title.IndexOf($ProjectName, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
        return $w
      }
    }
  }

  if ($RequireTitleMatch) {
    return $null
  }

  foreach ($w in $visible) {
    if (-not [string]::IsNullOrWhiteSpace($w.Title)) {
      return $w
    }
  }

  return $visible[0]
}

# 2. Exact PID
if ($pidVal -gt 0 -and [ClaudeNotifyWindowFocuser]::IsProcessAlive($pidVal)) {
  $pidCandidates = [System.Collections.Generic.List[ClaudeNotifyWindowFocuser+WindowInfo]]::new()
  foreach ($w in $windows) {
    if ($w.Pid -eq $pidVal) { $pidCandidates.Add($w) }
  }
  $match = Find-BestVisibleWindow -Candidates $pidCandidates -ProjectName $projectName
  if ($null -ne $match) {
    [ClaudeNotifyWindowFocuser]::FocusWindow($match.Hwnd)
    exit 0
  }
}

# 3. Same process name + project name match
$genericIgnoreList = @('explorer', 'powershell', 'pwsh', 'cmd', 'node', 'wscript', 'cscript', 'conhost')
if (-not [string]::IsNullOrWhiteSpace($procName)) {
  $isGeneric = $genericIgnoreList -contains $procName.ToLowerInvariant()
  $procCandidates = [System.Collections.Generic.List[ClaudeNotifyWindowFocuser+WindowInfo]]::new()
  foreach ($w in $windows) {
    if ([string]::Equals($w.ProcessName, $procName, [System.StringComparison]::OrdinalIgnoreCase)) {
      $procCandidates.Add($w)
    }
  }

  if ($isGeneric) {
    if (-not [string]::IsNullOrWhiteSpace($projectName)) {
      $match = Find-BestVisibleWindow -Candidates $procCandidates -ProjectName $projectName -RequireTitleMatch $true
      if ($null -ne $match) {
        [ClaudeNotifyWindowFocuser]::FocusWindow($match.Hwnd)
        exit 0
      }
    }
  } else {
    $visibleMatch = $null
    $visibleCandidates = @($procCandidates | Where-Object { $_.IsVisible -and -not $_.IsToolWindow -and $_.HasValidRect -and -not [string]::IsNullOrWhiteSpace($_.Title) })
    if ($visibleCandidates.Count -gt 0) {
      if (-not [string]::IsNullOrWhiteSpace($projectName)) {
        foreach ($w in $visibleCandidates) {
          if ($w.Title.IndexOf($projectName, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
            $visibleMatch = $w
            break
          }
        }
      }
      if ($null -eq $visibleMatch) {
        $visibleMatch = $visibleCandidates[0]
      }
    }

    if ($null -ne $visibleMatch) {
      [ClaudeNotifyWindowFocuser]::FocusWindow($visibleMatch.Hwnd)
      exit 0
    }

    # Check hidden Electron main window (Chrome_WidgetWin_1 with non-empty title)
    $hiddenCandidates = @($procCandidates | Where-Object { -not $_.IsVisible -and -not $_.IsToolWindow -and $_.ClassName -eq 'Chrome_WidgetWin_1' -and -not [string]::IsNullOrWhiteSpace($_.Title) })
    if ($hiddenCandidates.Count -gt 0) {
      $hiddenMatch = $null
      if (-not [string]::IsNullOrWhiteSpace($projectName)) {
        foreach ($w in $hiddenCandidates) {
          if ($w.Title.IndexOf($projectName, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
            $hiddenMatch = $w
            break
          }
        }
      }
      if ($null -eq $hiddenMatch) {
        $hiddenMatch = $hiddenCandidates[0]
      }
      [ClaudeNotifyWindowFocuser]::FocusWindow($hiddenMatch.Hwnd)
      exit 0
    }
  }
}

# 4. Fallback to running Claude Desktop window
$claudeCandidates = [System.Collections.Generic.List[ClaudeNotifyWindowFocuser+WindowInfo]]::new()
foreach ($w in $windows) {
  if ([string]::Equals($w.ProcessName, 'Claude', [System.StringComparison]::OrdinalIgnoreCase)) {
    $claudeCandidates.Add($w)
  }
}

if ($claudeCandidates.Count -gt 0) {
  $claudeVisible = @($claudeCandidates | Where-Object { $_.IsVisible -and -not $_.IsToolWindow -and $_.HasValidRect -and -not [string]::IsNullOrWhiteSpace($_.Title) })
  $claudeMatch = $null
  if ($claudeVisible.Count -gt 0) {
    if (-not [string]::IsNullOrWhiteSpace($projectName)) {
      foreach ($w in $claudeVisible) {
        if ($w.Title.IndexOf($projectName, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
          $claudeMatch = $w
          break
        }
      }
    }
    if ($null -eq $claudeMatch) {
      $claudeMatch = $claudeVisible[0]
    }
  }

  if ($null -ne $claudeMatch) {
    [ClaudeNotifyWindowFocuser]::FocusWindow($claudeMatch.Hwnd)
    exit 0
  }

  $claudeHidden = @($claudeCandidates | Where-Object {
    -not $_.IsVisible -and -not $_.IsToolWindow -and $_.ClassName -eq 'Chrome_WidgetWin_1' -and
    -not [string]::IsNullOrWhiteSpace($_.Title) -and
    $_.Title.IndexOf('Claude', [System.StringComparison]::OrdinalIgnoreCase) -ge 0
  })
  if ($claudeHidden.Count -gt 0) {
    [ClaudeNotifyWindowFocuser]::FocusWindow($claudeHidden[0].Hwnd)
    exit 0
  }
}

# 5. Last fallback: only if NO Claude process is running at all
if (-not [ClaudeNotifyWindowFocuser]::HasRunningProcess('Claude')) {
  Start-Process 'claude://'
}

exit 0
