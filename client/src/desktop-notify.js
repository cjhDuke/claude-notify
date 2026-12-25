import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ICON_PATH = path.resolve(__dirname, '..', 'public', 'icon-192.png');
const POWERSHELL_FALLBACK_APP_ID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

export function buildClaudeLaunchUrl(sessionId) {
  if (typeof sessionId !== 'string') return 'claude://';
  const trimmed = sessionId.trim();
  if (!trimmed || trimmed === 'default-session') {
    return 'claude://';
  }
  return `claude://claude.ai/code/${encodeURIComponent(trimmed)}`;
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
    : buildClaudeLaunchUrl(options.sessionId);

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
      attributionText = `${projectName} · 点击打开 Claude Desktop`;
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

      // Pass XML via UTF-8 Base64 and execute script via UTF-16LE Base64 -EncodedCommand
      const psScript = `
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlMetadata, ContentType = WindowsRuntime] | Out-Null
$xmlBytes = [System.Convert]::FromBase64String('${xmlBase64}')
$xmlText = [System.Text.Encoding]::UTF8.GetString($xmlBytes)
$xml = [Windows.Data.Xml.Dom.XmlDocument]::new()
$xml.LoadXml($xmlText)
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
      execSync(`powershell -NoProfile -NonInteractive -EncodedCommand ${base64}`, { stdio: 'ignore', timeout: 5000 });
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
