import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ICON_PATH = path.resolve(__dirname, '..', 'public', 'icon-192.png');
const FOCUS_VBS_PATH = path.resolve(__dirname, '..', 'scripts', 'focus-window.vbs');
const POWERSHELL_FALLBACK_APP_ID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

export function buildClaudeLaunchUrl(sessionId) {
  if (typeof sessionId !== 'string') return 'claude://';
  const trimmed = sessionId.trim();
  if (!trimmed || trimmed === 'default-session') {
    return 'claude://';
  }
  return `claude://claude.ai/code/${encodeURIComponent(trimmed)}`;
}

function parsePositiveIntString(value) {
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value > 0) return String(value);
    return '';
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const normalized = trimmed.replace(/^0+/, '');
      if (normalized) return normalized;
    }
  }
  return '';
}

export function buildFocusLaunchUrl(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const params = new URLSearchParams();

  const hwnd = parsePositiveIntString(opts.hwnd);
  if (hwnd) params.set('hwnd', hwnd);

  const pid = parsePositiveIntString(opts.pid);
  if (pid) params.set('pid', pid);

  if (typeof opts.proc === 'string' && opts.proc.trim()) {
    params.set('proc', opts.proc.trim());
  }

  if (typeof opts.cwd === 'string' && opts.cwd.trim()) {
    params.set('cwd', opts.cwd.trim());
  }

  const rawSession = opts.sessionId !== undefined ? opts.sessionId : opts.session;
  if (typeof rawSession === 'string') {
    const trimmedSession = rawSession.trim();
    if (trimmedSession && trimmedSession !== 'default-session') {
      params.set('session', trimmedSession);
    }
  }

  const query = params.toString();
  return query ? `claude-notify://focus?${query}` : 'claude-notify://focus';
}

export function cleanNotificationText(text, maxLen = 180) {
  if (text === null || text === undefined) return '';
  let cleaned = String(text).replace(/\r\n?/g, '\n');

  // Remove fenced code block markers while preserving inner code text
  cleaned = cleaned.replace(/```[^\n]*\n?/g, ' ').replace(/```/g, ' ');
  // Convert markdown images/links to readable labels
  cleaned = cleaned.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  cleaned = cleaned.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // Strip line-leading markdown prefixes (headings, blockquotes, unordered bullets)
  cleaned = cleaned.replace(/^\s{0,3}#{1,6}[ \t]*/gm, '');
  cleaned = cleaned.replace(/^\s{0,3}>\s?/gm, '');
  cleaned = cleaned.replace(/^\s*[-*+]\s+/gm, '');
  // Strip inline markdown formatting tokens
  cleaned = cleaned.replace(/`+/g, '');
  cleaned = cleaned.replace(/\*\*|__|~~/g, '');
  cleaned = cleaned.replace(/(^|\s)\*([^*\n]+)\*(\s|$)/g, '$1$2$3');
  cleaned = cleaned.replace(/#+/g, '');

  // Collapse extra blank lines and whitespace into a single readable summary line
  cleaned = cleaned.replace(/[ \t]+/g, ' ').replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();

  if (typeof maxLen === 'number' && maxLen > 0 && cleaned.length > maxLen) {
    if (maxLen === 1) return cleaned.slice(0, 1);
    return cleaned.slice(0, maxLen - 1).trimEnd() + '…';
  }
  return cleaned;
}

export function escapeXml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    // Strip invalid XML 1.0 control characters
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractProjectName(cwd) {
  if (!cwd || typeof cwd !== 'string') return '';
  const cleaned = cwd.replace(/[\\/]+$/, '');
  if (!cleaned) return '';
  return cleaned.split(/[\\/]/).pop() || '';
}

export function buildWindowsToastXml(title, body, options = {}) {
  const safeTitle = String(title || 'Claude Notify');
  const safeBody = String(body || '');
  const targetUrl = (typeof options.launchUrl === 'string' && options.launchUrl.trim())
    ? options.launchUrl.trim()
    : buildFocusLaunchUrl(options);

  let imageNode = '';
  const iconPath = options.iconPath || DEFAULT_ICON_PATH;
  if (iconPath && fs.existsSync(iconPath)) {
    const iconUri = pathToFileURL(iconPath).href;
    imageNode = `<image placement="appLogoOverride" src="${escapeXml(iconUri)}" />`;
  }

  let attributionText = '';
  if (typeof options.subtitle === 'string' && options.subtitle.trim()) {
    attributionText = options.subtitle.trim();
  } else {
    const projectName = extractProjectName(options.cwd);
    if (projectName) {
      attributionText = `${projectName} · 点击回到原窗口`;
    }
  }
  const attributionNode = attributionText
    ? `<text placement="attribution">${escapeXml(attributionText)}</text>`
    : '';

  return `<toast activationType="protocol" launch="${escapeXml(targetUrl)}"><visual><binding template="ToastGeneric">${imageNode}<text>${escapeXml(safeTitle)}</text><text>${escapeXml(safeBody)}</text>${attributionNode}</binding></visual></toast>`;
}

export function showDesktopNotification(title, body, options = {}) {
  try {
    const platform = os.platform();
    const safeTitle = String(title || 'Claude Notify');
    const safeBody = String(body || '');

    if (platform === 'win32') {
      const toastXml = buildWindowsToastXml(safeTitle, safeBody, options);
      const xmlBase64 = Buffer.from(toastXml, 'utf8').toString('base64');
      const iconUri = fs.existsSync(DEFAULT_ICON_PATH) ? pathToFileURL(DEFAULT_ICON_PATH).href : '';
      const escapedFocusVbsPath = FOCUS_VBS_PATH.replace(/'/g, "''");
      const hasExplicitLaunchUrl = typeof options.launchUrl === 'string' && options.launchUrl.trim().length > 0;
      const hasExplicitHwnd = Boolean(parsePositiveIntString(options.hwnd));
      const shouldCaptureSourceWindow = !hasExplicitLaunchUrl && !hasExplicitHwnd;
      const projectName = extractProjectName(options.cwd);
      const projectNameBase64 = Buffer.from(projectName, 'utf8').toString('base64');

      const captureSourceScript = shouldCaptureSourceWindow ? `
try {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class ClaudeNotifySourceFinder {
    private const uint TH32CS_SNAPPROCESS = 0x00000002;
    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TOOLWINDOW = 0x00000080;

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct PROCESSENTRY32 {
        public uint dwSize;
        public uint cntUsage;
        public uint th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID;
        public uint cntThreads;
        public uint th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string szExeFile;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public class SourceMatch {
        public long Hwnd;
        public int Pid;
        public string Proc;
    }

    private class WinEntry {
        public IntPtr Hwnd;
        public int Pid;
        public string Proc;
        public string Title;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

    [DllImport("kernel32.dll", EntryPoint = "Process32FirstW", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool Process32FirstW(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

    [DllImport("kernel32.dll", EntryPoint = "Process32NextW", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool Process32NextW(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseHandle(IntPtr hObject);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    private static string StripExe(string name) {
        if (string.IsNullOrEmpty(name)) return "";
        if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) {
            return name.Substring(0, name.Length - 4);
        }
        return name;
    }

    private static WinEntry PickBestWindow(List<WinEntry> candidates, string projectName) {
        if (candidates == null || candidates.Count == 0) return null;
        if (!string.IsNullOrEmpty(projectName)) {
            foreach (WinEntry w in candidates) {
                if (!string.IsNullOrEmpty(w.Title) && w.Title.IndexOf(projectName, StringComparison.OrdinalIgnoreCase) >= 0) {
                    return w;
                }
            }
        }
        foreach (WinEntry w in candidates) {
            if (!string.IsNullOrEmpty(w.Title)) return w;
        }
        return candidates[0];
    }

    public static SourceMatch FindSourceWindow(string projectName) {
        Dictionary<uint, uint> parentMap = new Dictionary<uint, uint>();
        Dictionary<uint, string> procMap = new Dictionary<uint, string>();

        IntPtr snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snap != IntPtr.Zero && snap.ToInt64() != -1) {
            try {
                PROCESSENTRY32 pe = new PROCESSENTRY32();
                pe.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
                if (Process32FirstW(snap, ref pe)) {
                    do {
                        parentMap[pe.th32ProcessID] = pe.th32ParentProcessID;
                        procMap[pe.th32ProcessID] = StripExe(pe.szExeFile);
                    } while (Process32NextW(snap, ref pe));
                }
            } finally {
                CloseHandle(snap);
            }
        }

        List<WinEntry> windows = new List<WinEntry>();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
            if (!IsWindowVisible(hWnd)) return true;
            int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
            if ((exStyle & WS_EX_TOOLWINDOW) != 0) return true;

            RECT rect;
            bool hasRect = GetWindowRect(hWnd, out rect);
            if (!IsIconic(hWnd) && (!hasRect || (rect.Right - rect.Left) <= 0 || (rect.Bottom - rect.Top) <= 0)) {
                return true;
            }

            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == 0) return true;

            string pName = "";
            procMap.TryGetValue(pid, out pName);
            if (string.IsNullOrEmpty(pName) || string.Equals(pName, "explorer", StringComparison.OrdinalIgnoreCase)) {
                return true;
            }

            int len = GetWindowTextLength(hWnd);
            string title = "";
            if (len > 0) {
                StringBuilder sb = new StringBuilder(len + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                title = sb.ToString();
            }

            WinEntry entry = new WinEntry();
            entry.Hwnd = hWnd;
            entry.Pid = (int)pid;
            entry.Proc = pName;
            entry.Title = title;
            windows.Add(entry);
            return true;
        }, IntPtr.Zero);

        HashSet<string> multiProcHosts = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            "Claude", "Code", "Code - Insiders", "Cursor", "Windsurf", "Antigravity", "WindowsTerminal"
        };

        uint currentPid = (uint)Process.GetCurrentProcess().Id;
        HashSet<uint> visited = new HashSet<uint>();
        visited.Add(currentPid);

        uint cur = currentPid;
        for (int depth = 0; depth < 12; depth++) {
            uint parentPid = 0;
            if (!parentMap.TryGetValue(cur, out parentPid) || parentPid == 0 || !visited.Add(parentPid)) {
                break;
            }
            cur = parentPid;

            string ancestorProc = "";
            if (!procMap.TryGetValue(cur, out ancestorProc) || string.IsNullOrEmpty(ancestorProc)) {
                continue;
            }
            if (string.Equals(ancestorProc, "explorer", StringComparison.OrdinalIgnoreCase)) {
                continue;
            }

            List<WinEntry> directMatches = new List<WinEntry>();
            foreach (WinEntry w in windows) {
                if (w.Pid == (int)cur) {
                    directMatches.Add(w);
                }
            }
            if (directMatches.Count > 0) {
                WinEntry chosen = PickBestWindow(directMatches, projectName);
                if (chosen != null) {
                    SourceMatch m = new SourceMatch();
                    m.Hwnd = chosen.Hwnd.ToInt64();
                    m.Pid = chosen.Pid;
                    m.Proc = chosen.Proc;
                    return m;
                }
            }

            if (multiProcHosts.Contains(ancestorProc)) {
                List<WinEntry> hostMatches = new List<WinEntry>();
                foreach (WinEntry w in windows) {
                    if (string.Equals(w.Proc, ancestorProc, StringComparison.OrdinalIgnoreCase)) {
                        hostMatches.Add(w);
                    }
                }
                if (hostMatches.Count > 0) {
                    WinEntry chosen = PickBestWindow(hostMatches, projectName);
                    if (chosen != null) {
                        SourceMatch m = new SourceMatch();
                        m.Hwnd = chosen.Hwnd.ToInt64();
                        m.Pid = chosen.Pid;
                        m.Proc = chosen.Proc;
                        return m;
                    }
                }
                SourceMatch fallbackHost = new SourceMatch();
                fallbackHost.Hwnd = 0;
                fallbackHost.Pid = (int)cur;
                fallbackHost.Proc = ancestorProc;
                return fallbackHost;
            }
        }

        return null;
    }
}
'@
  $projBytes = [System.Convert]::FromBase64String('${projectNameBase64}')
  $projName = [System.Text.Encoding]::UTF8.GetString($projBytes)
  $src = [ClaudeNotifySourceFinder]::FindSourceWindow($projName)
  if ($null -ne $src) {
    $launchAttr = $xml.DocumentElement.GetAttribute('launch')
    if ($launchAttr -and $launchAttr.StartsWith('claude-notify://focus', [System.StringComparison]::OrdinalIgnoreCase)) {
      $existingKeys = @{}
      $qIdx = $launchAttr.IndexOf('?')
      if ($qIdx -ge 0 -and $qIdx -lt ($launchAttr.Length - 1)) {
        $qPart = $launchAttr.Substring($qIdx + 1)
        foreach ($pair in ($qPart -split '&')) {
          if (-not $pair) { continue }
          $eqIdx = $pair.IndexOf('=')
          $k = if ($eqIdx -lt 0) { [System.Net.WebUtility]::UrlDecode($pair) } else { [System.Net.WebUtility]::UrlDecode($pair.Substring(0, $eqIdx)) }
          $v = if ($eqIdx -lt 0) { '' } else { [System.Net.WebUtility]::UrlDecode($pair.Substring($eqIdx + 1)) }
          if ($k -and $v) { $existingKeys[$k.ToLowerInvariant()] = $true }
        }
      }
      $addParts = @()
      if ($src.Hwnd -gt 0 -and -not $existingKeys.ContainsKey('hwnd')) {
        $addParts += ('hwnd=' + [System.Uri]::EscapeDataString([string]$src.Hwnd))
      }
      if ($src.Pid -gt 0 -and -not $existingKeys.ContainsKey('pid')) {
        $addParts += ('pid=' + [System.Uri]::EscapeDataString([string]$src.Pid))
      }
      if (-not [string]::IsNullOrWhiteSpace($src.Proc) -and -not $existingKeys.ContainsKey('proc')) {
        $addParts += ('proc=' + [System.Uri]::EscapeDataString($src.Proc))
      }
      if ($addParts.Count -gt 0) {
        $sep = if ($qIdx -eq ($launchAttr.Length - 1)) { '' } elseif ($qIdx -ge 0) { '&' } else { '?' }
        $xml.DocumentElement.SetAttribute('launch', $launchAttr + $sep + ($addParts -join '&'))
      }
    }
  }
} catch {}
` : '';

      // Pass XML via UTF-8 Base64 and execute script via UTF-16LE Base64 -EncodedCommand
      const psScript = `
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlMetadata, ContentType = WindowsRuntime] | Out-Null
try {
  $protoBase = 'HKCU:\\Software\\Classes\\claude-notify'
  if (-not (Test-Path $protoBase)) {
    New-Item -Path $protoBase -Force | Out-Null
  }
  Set-ItemProperty -Path $protoBase -Name '(Default)' -Value 'URL:Claude Notify Focus Protocol' -ErrorAction SilentlyContinue
  Set-ItemProperty -Path $protoBase -Name 'URL Protocol' -Value '' -ErrorAction SilentlyContinue
  $protoCmd = 'HKCU:\\Software\\Classes\\claude-notify\\shell\\open\\command'
  if (-not (Test-Path $protoCmd)) {
    New-Item -Path $protoCmd -Force | Out-Null
  }
  Set-ItemProperty -Path $protoCmd -Name '(Default)' -Value 'wscript.exe //nologo "${escapedFocusVbsPath}" "%1"' -ErrorAction SilentlyContinue
} catch {}
$xmlBytes = [System.Convert]::FromBase64String('${xmlBase64}')
$xmlText = [System.Text.Encoding]::UTF8.GetString($xmlBytes)
$xml = [Windows.Data.Xml.Dom.XmlDocument]::new()
$xml.LoadXml($xmlText)
${captureSourceScript}
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
try {
  $regPath = 'HKCU:\\Software\\Classes\\AppUserModelId\\Claude Notify'
  if (-not (Test-Path $regPath)) {
    New-Item -Path $regPath -Force | Out-Null
  }
  Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'Claude Notify' -ErrorAction SilentlyContinue
  ${iconUri ? `Set-ItemProperty -Path $regPath -Name 'IconUri' -Value '${iconUri.replace(/'/g, "''")}' -ErrorAction SilentlyContinue` : ''}
} catch {}
try {
  $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Claude Notify')
  $notifier.Show($toast)
} catch {
  $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${POWERSHELL_FALLBACK_APP_ID}')
  $notifier.Show($toast)
}
`.trim();

      const unicodeBuffer = Buffer.from(psScript, 'utf16le');
      const base64 = unicodeBuffer.toString('base64');
      execSync(`powershell -NoProfile -NonInteractive -EncodedCommand ${base64}`, { stdio: 'ignore', timeout: 8000 });
    } else if (platform === 'darwin') {
      const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const projectName = extractProjectName(options.cwd);
      const subtitlePart = (options.subtitle || projectName)
        ? ` subtitle "${esc(options.subtitle || projectName)}"`
        : '';
      execFileSync('osascript', [
        '-e',
        `display notification "${esc(safeBody)}" with title "${esc(safeTitle)}"${subtitlePart} sound name "Default"`
      ], { stdio: 'ignore', timeout: 3000 });
    } else {
      execFileSync('notify-send', [safeTitle, safeBody], { stdio: 'ignore', timeout: 3000 });
    }
  } catch (e) {
    // fire-and-forget, ignore errors
  }
}
