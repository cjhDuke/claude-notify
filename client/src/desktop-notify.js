import { execSync } from 'node:child_process';
import os from 'node:os';

export function showDesktopNotification(title, body) {
  try {
    const platform = os.platform();
    if (platform === 'win32') {
      // Use PowerShell with -EncodedCommand (UTF-16LE Base64) to avoid escaping issues
      const psScript = `
        [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
        [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlMetadata, ContentType = WindowsRuntime] | Out-Null
        $template = [Windows.UI.Notifications.ToastTemplateType]::ToastText02
        $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent($template)
        $text = $xml.GetElementsByTagName("text")
        $text[0].AppendChild($xml.CreateTextNode("${title.replace(/"/g, '`"')}")) | Out-Null
        $text[1].AppendChild($xml.CreateTextNode("${body.replace(/"/g, '`"')}")) | Out-Null
        $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
        $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("Claude Notify")
        $notifier.Show($toast)
      `;
      const unicodeBuffer = Buffer.from(psScript, 'utf16le');
      const base64 = unicodeBuffer.toString('base64');
      execSync(`powershell -NoProfile -EncodedCommand ${base64}`, { stdio: 'ignore', timeout: 3000 });
    } else if (platform === 'darwin') {
      const safeTitle = title.replace(/"/g, '\\"');
      const safeBody = body.replace(/"/g, '\\"');
      execSync(`osascript -e 'display notification "${safeBody}" with title "${safeTitle}" sound name "Default"'`, { stdio: 'ignore', timeout: 3000 });
    } else {
      // Linux
      const safeTitle = title.replace(/"/g, '\\"');
      const safeBody = body.replace(/"/g, '\\"');
      execSync(`notify-send "${safeTitle}" "${safeBody}"`, { stdio: 'ignore', timeout: 3000 });
    }
  } catch (e) {
    // fire-and-forget, ignore errors
  }
}
