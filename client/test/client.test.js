import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { parseTranscript } from '../src/transcript.js';
import { loadConfig, saveConfig } from '../src/config.js';
import { installHooks, uninstallHooks } from '../src/cli.js';
import {
  buildClaudeLaunchUrl,
  buildFocusLaunchUrl,
  cleanNotificationText,
  buildWindowsToastXml
} from '../src/desktop-notify.js';
import {
  resolveSessionTitle,
  formatPermissionDetail,
  formatQuestionPreview,
  extractStopSummary
} from '../src/hook.js';

test('Transcript parser test', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-test-'));
  const transcriptPath = path.join(tmpDir, 'transcript.jsonl');

  const lines = [
    JSON.stringify({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'Hello Claude' }, timestamp: '2026-12-25T00:00:00Z' }),
    JSON.stringify({ type: 'assistant', uuid: 'a1', message: { role: 'assistant', content: 'Hello user' }, timestamp: '2026-12-25T00:00:01Z' }),
    JSON.stringify({ type: 'assistant', uuid: 'a2', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] }, timestamp: '2026-12-25T00:00:02Z' })
  ];

  fs.writeFileSync(transcriptPath, lines.join('\n') + '\n', 'utf8');

  const { messages, nextLine } = await parseTranscript(transcriptPath, 0);
  assert.strictEqual(messages.length, 3);
  assert.strictEqual(messages[0].role, 'user');
  assert.strictEqual(messages[0].text, 'Hello Claude');
  assert.strictEqual(messages[1].role, 'assistant');
  assert.strictEqual(messages[1].text, 'Hello user');
  assert.strictEqual(messages[2].toolName, 'Bash');
  assert.strictEqual(nextLine, 3);

  const lines2 = [
    lines[0],
    lines[1],
    lines[2],
    JSON.stringify({ type: 'user', uuid: 'u2', message: { role: 'user', content: 'Next prompt' }, timestamp: '2026-12-25T00:00:03Z' })
  ];
  fs.writeFileSync(transcriptPath, lines2.join('\n') + '\n', 'utf8');

  const res2 = await parseTranscript(transcriptPath, nextLine);
  assert.strictEqual(res2.messages.length, 1);
  assert.strictEqual(res2.messages[0].text, 'Next prompt');
  assert.strictEqual(res2.nextLine, 4);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Desktop UI server test (/local/api/state and static index.html)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-test-'));
  const configPath = path.join(tmpDir, 'config.json');

  fs.writeFileSync(configPath, JSON.stringify({
    serverUrl: 'http://localhost:9999',
    token: 'secret-token',
    deviceId: 'test-dev',
    deviceName: 'TestPC',
    timeoutSec: 300,
    desktopNotify: true
  }, null, 2), 'utf8');

  const originalEnvConfig = process.env.CLAUDE_NOTIFY_CONFIG;
  const originalEnvDir = process.env.CLAUDE_NOTIFY_CONFIG_DIR;
  const originalPort = process.env.CLAUDE_NOTIFY_UI_PORT;

  process.env.CLAUDE_NOTIFY_CONFIG = configPath;
  process.env.CLAUDE_NOTIFY_CONFIG_DIR = tmpDir;
  process.env.CLAUDE_NOTIFY_UI_PORT = '0';

  const { startDesktopUiServer } = await import('../src/desktop-ui.js');
  const server = startDesktopUiServer({
    getWsConnected: () => true,
    reconnectWs: () => {}
  });

  try {
    if (!server.listening) {
      await new Promise((resolve) => server.once('listening', resolve));
    }
    const testPort = server.address().port;

    const stateRes = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${testPort}/local/api/state`, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
      }).on('error', reject);
    });

    assert.strictEqual(stateRes.status, 200);
    assert.strictEqual(stateRes.body.wsConnected, true);
    assert.strictEqual(stateRes.body.config.deviceName, 'TestPC');
    assert.strictEqual(stateRes.body.config.hasToken, true);
    assert.strictEqual(stateRes.body.config.token, undefined);

    const htmlRes = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${testPort}/`, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      }).on('error', reject);
    });

    assert.strictEqual(htmlRes.status, 200);
    assert.ok(htmlRes.body.includes('Claude Notify'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (originalEnvConfig) process.env.CLAUDE_NOTIFY_CONFIG = originalEnvConfig;
    else delete process.env.CLAUDE_NOTIFY_CONFIG;
    if (originalEnvDir) process.env.CLAUDE_NOTIFY_CONFIG_DIR = originalEnvDir;
    else delete process.env.CLAUDE_NOTIFY_CONFIG_DIR;
    if (originalPort) process.env.CLAUDE_NOTIFY_UI_PORT = originalPort;
    else delete process.env.CLAUDE_NOTIFY_UI_PORT;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Install and uninstall hooks with nested structure and preservation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-test-'));
  const settingsPath = path.join(tmpDir, 'settings.json');

  const initialSettings = {
    hooks: {
      SessionStart: [
        {
          hooks: [{ type: 'command', command: 'ccn.exe', args: [] }]
        }
      ]
    }
  };
  fs.writeFileSync(settingsPath, JSON.stringify(initialSettings, null, 2), 'utf8');

  installHooks(settingsPath);

  const installed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.ok(installed.hooks.SessionStart);
  // Should preserve ccn.exe and add claude-notify hook
  assert.strictEqual(installed.hooks.SessionStart.length, 2);
  assert.ok(installed.hooks.PermissionRequest);
  assert.strictEqual(installed.hooks.PermissionRequest[0].timeout, 320);
  assert.strictEqual(installed.hooks.PreToolUse[0].matcher, 'AskUserQuestion');

  // Install idempotently
  installHooks(settingsPath);
  const installed2 = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.strictEqual(installed2.hooks.SessionStart.length, 2);

  // Uninstall hooks (should remove claude-notify but keep ccn.exe)
  uninstallHooks(settingsPath);
  const uninstalled = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.strictEqual(uninstalled.hooks.SessionStart.length, 1);
  assert.strictEqual(uninstalled.hooks.SessionStart[0].hooks[0].command, 'ccn.exe');
  assert.strictEqual(uninstalled.hooks.PermissionRequest, undefined);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Integration test for hook.js via subprocess stdin', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-test-'));
  const configPath = path.join(tmpDir, 'config.json');
  const transcriptPath = path.join(tmpDir, 'transcript.jsonl');

  fs.writeFileSync(transcriptPath, JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: 'Task completed successfully' } }) + '\n', 'utf8');

  // Configure test config pointing to unconfigured or mock server
  fs.writeFileSync(configPath, JSON.stringify({
    serverUrl: 'http://localhost:9999',
    token: 'test-token',
    deviceId: 'test-device',
    deviceName: 'test-host',
    desktopNotify: false
  }, null, 2), 'utf8');

  const hookJsPath = path.resolve('src/hook.js');

  // Test Stop event
  await new Promise((resolve) => {
    const child = spawn(process.execPath, [hookJsPath], {
      env: { ...process.env, CLAUDE_NOTIFY_CONFIG: configPath },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    child.stdout.on('data', d => stdout += d.toString());

    child.stdin.write(JSON.stringify({
      hook_event_name: 'Stop',
      session_id: 'sess-1',
      transcript_path: transcriptPath,
      cwd: tmpDir
    }));
    child.stdin.end();

    child.on('close', () => {
      // Stop outputs nothing on stdout
      assert.strictEqual(stdout.trim(), '');
      resolve();
    });
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('buildClaudeLaunchUrl builds Claude Desktop deep links with fallback', () => {
  assert.strictEqual(
    buildClaudeLaunchUrl('sess-123-abc'),
    'claude://claude.ai/code/sess-123-abc'
  );
  assert.strictEqual(
    buildClaudeLaunchUrl('sess with space/1'),
    'claude://claude.ai/code/sess%20with%20space%2F1'
  );
  assert.strictEqual(buildClaudeLaunchUrl('default-session'), 'claude://');
  assert.strictEqual(buildClaudeLaunchUrl(''), 'claude://');
  assert.strictEqual(buildClaudeLaunchUrl('   '), 'claude://');
  assert.strictEqual(buildClaudeLaunchUrl(null), 'claude://');
  assert.strictEqual(buildClaudeLaunchUrl(undefined), 'claude://');
});

test('buildFocusLaunchUrl builds claude-notify://focus URLs with validation and encoding', () => {
  assert.strictEqual(buildFocusLaunchUrl(), 'claude-notify://focus');
  assert.strictEqual(buildFocusLaunchUrl({}), 'claude-notify://focus');

  const fullUrl = buildFocusLaunchUrl({
    hwnd: 123456,
    pid: '7890',
    proc: 'Code',
    cwd: 'C:\\Users\\张三\\我的项目 (dev)',
    sessionId: 'sess-abc-123'
  });
  assert.ok(fullUrl.startsWith('claude-notify://focus?'));
  const parsed = new URL(fullUrl);
  assert.strictEqual(parsed.protocol, 'claude-notify:');
  assert.strictEqual(parsed.hostname, 'focus');
  assert.strictEqual(parsed.searchParams.get('hwnd'), '123456');
  assert.strictEqual(parsed.searchParams.get('pid'), '7890');
  assert.strictEqual(parsed.searchParams.get('proc'), 'Code');
  assert.strictEqual(parsed.searchParams.get('cwd'), 'C:\\Users\\张三\\我的项目 (dev)');
  assert.strictEqual(parsed.searchParams.get('session'), 'sess-abc-123');

  const filteredUrl = buildFocusLaunchUrl({
    hwnd: '0',
    pid: -42,
    proc: '   ',
    cwd: '',
    sessionId: 'default-session'
  });
  assert.strictEqual(filteredUrl, 'claude-notify://focus');

  const invalidNumbersUrl = buildFocusLaunchUrl({
    hwnd: 'abc',
    pid: 12.5,
    proc: 'Cursor'
  });
  assert.strictEqual(invalidNumbersUrl, 'claude-notify://focus?proc=Cursor');
});

test('cleanNotificationText strips Markdown and compresses whitespace cleanly', () => {
  const raw = '## 任务完成\n\n已修改 **desktop-notify.js** 中的 `showDesktopNotification`，详见 [文档](https://example.com)。\n\n\n```js\nconst ok = true;\n```\n> 补充说明';
  const cleaned = cleanNotificationText(raw, 180);
  assert.strictEqual(
    cleaned,
    '任务完成 已修改 desktop-notify.js 中的 showDesktopNotification，详见 文档。 const ok = true; 补充说明'
  );

  const longText = 'A'.repeat(200);
  const truncated = cleanNotificationText(longText, 50);
  assert.strictEqual(truncated.length, 50);
  assert.ok(truncated.endsWith('…'));

  assert.strictEqual(cleanNotificationText(''), '');
  assert.strictEqual(cleanNotificationText(null), '');
});

test('buildWindowsToastXml generates ToastGeneric XML with escaping and attribution', () => {
  const xml = buildWindowsToastXml(
    '已完成 · 修复 <Bug> & "Quote"',
    "正文包含 '单引号' & <标签>",
    {
      sessionId: 'sess-xyz',
      cwd: 'C:\\Users\\Demo\\my-project'
    }
  );

  const expectedLaunch = buildFocusLaunchUrl({
    sessionId: 'sess-xyz',
    cwd: 'C:\\Users\\Demo\\my-project'
  });
  assert.ok(expectedLaunch.startsWith('claude-notify://focus?'));
  assert.ok(xml.includes(`<toast activationType="protocol" launch="${expectedLaunch.replace(/&/g, '&amp;')}">`));
  assert.ok(xml.includes('<binding template="ToastGeneric">'));
  assert.ok(xml.includes('<image placement="appLogoOverride" src="file:///'));
  assert.ok(xml.includes('icon-192.png"'));
  assert.ok(xml.includes('&lt;Bug&gt; &amp; &quot;Quote&quot;'));
  assert.ok(xml.includes('&apos;单引号&apos; &amp; &lt;标签&gt;'));
  assert.ok(xml.includes('<text placement="attribution">my-project · 点击回到原窗口</text>'));

  const customLaunchXml = buildWindowsToastXml('Title', 'Body', {
    sessionId: 'sess-xyz',
    launchUrl: 'claude://custom?a=1&b=2',
    subtitle: '自定义副标题'
  });
  assert.ok(customLaunchXml.includes('launch="claude://custom?a=1&amp;b=2"'));
  assert.ok(customLaunchXml.includes('<text placement="attribution">自定义副标题</text>'));
});

test('focus-window.vbs and focus-window.ps1 exist and have valid syntax', () => {
  const vbsPath = path.resolve('scripts/focus-window.vbs');
  const ps1Path = path.resolve('scripts/focus-window.ps1');

  assert.ok(fs.existsSync(vbsPath), 'focus-window.vbs should exist');
  assert.ok(fs.existsSync(ps1Path), 'focus-window.ps1 should exist');

  const vbsContent = fs.readFileSync(vbsPath, 'utf8');
  assert.ok(vbsContent.includes('WScript.Arguments'));
  assert.ok(vbsContent.includes('CLAUDE_NOTIFY_FOCUS_URI'));
  assert.ok(vbsContent.includes('focus-window.ps1'));
  assert.ok(vbsContent.includes('-WindowStyle Hidden'));

  const ps1Content = fs.readFileSync(ps1Path, 'utf8');
  assert.ok(ps1Content.includes('CLAUDE_NOTIFY_FOCUS_URI'));
  assert.ok(ps1Content.includes('FocusWindow'));
  assert.ok(ps1Content.includes('TryFocusByHwnd'));
  assert.ok(ps1Content.includes("Start-Process 'claude://'"));
  assert.ok(!ps1Content.includes('claude.ai/code/'));

  if (os.platform() === 'win32') {
    const checkCmd = `$errors = $null; [System.Management.Automation.Language.Parser]::ParseFile('${ps1Path.replace(/'/g, "''")}', [ref]$null, [ref]$errors) | Out-Null; if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', checkCmd], { stdio: 'pipe' });
  }
});

test('hook.js notification helpers extract session title, summaries, permissions, and questions', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-hook-test-'));
  const projectDir = path.join(tmpDir, 'demo-repo');
  fs.mkdirSync(projectDir, { recursive: true });
  const transcriptPath = path.join(tmpDir, 'transcript.jsonl');

  const lines = [
    JSON.stringify({ type: 'user', message: { role: 'user', content: '优化桌面通知' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: '## 已完成\n\n已更新 **desktop-notify.js** 并通过测试。' } })
  ];
  fs.writeFileSync(transcriptPath, lines.join('\n') + '\n', 'utf8');

  try {
    const title = await resolveSessionTitle(transcriptPath, projectDir, 'sess-rich-1');
    assert.strictEqual(title, '优化桌面通知');

    const fallbackTitle = await resolveSessionTitle('', projectDir, 'sess-rich-1');
    assert.strictEqual(fallbackTitle, 'demo-repo 会话');

    const stopSummary = await extractStopSummary(transcriptPath);
    assert.strictEqual(stopSummary, '已完成 已更新 desktop-notify.js 并通过测试。');

    const emptyStopSummary = await extractStopSummary(path.join(tmpDir, 'missing.jsonl'));
    assert.strictEqual(emptyStopSummary, '对话已完成，点击查看详情');

    assert.strictEqual(formatPermissionDetail('Bash', { command: 'npm test' }), 'npm test');
    assert.strictEqual(formatPermissionDetail('PowerShell', { command: 'Get-Process' }), 'Get-Process');
    assert.strictEqual(formatPermissionDetail('Edit', { file_path: 'src/hook.js' }), 'src/hook.js');
    assert.strictEqual(formatPermissionDetail('Write', { path: 'README.md' }), 'README.md');
    assert.strictEqual(formatPermissionDetail('WebFetch', { url: 'https://example.com' }), 'https://example.com');

    assert.strictEqual(
      formatQuestionPreview({
        questions: [
          {
            question: '选择发布方式',
            options: [{ label: '立即发布' }, { label: '仅保存草稿' }]
          }
        ]
      }),
      '选择发布方式（立即发布 / 仅保存草稿）'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('app icons (icon.ico and icon-192.png) exist, are non-empty, and have valid headers', () => {
  const icoPath = path.resolve('public/icon.ico');
  const pngPath = path.resolve('public/icon-192.png');

  assert.ok(fs.existsSync(icoPath), 'public/icon.ico should exist');
  assert.ok(fs.existsSync(pngPath), 'public/icon-192.png should exist');

  const icoBuf = fs.readFileSync(icoPath);
  assert.ok(icoBuf.length > 100, 'icon.ico should be non-empty');
  assert.strictEqual(icoBuf[0], 0x00);
  assert.strictEqual(icoBuf[1], 0x00);
  assert.strictEqual(icoBuf[2], 0x01);
  assert.strictEqual(icoBuf[3], 0x00);
  const frameCount = icoBuf.readUInt16LE(4);
  assert.strictEqual(frameCount, 7, 'icon.ico should contain 7 resolution frames');

  const pngBuf = fs.readFileSync(pngPath);
  assert.ok(pngBuf.length > 100, 'icon-192.png should be non-empty');
  assert.strictEqual(pngBuf[0], 0x89);
  assert.strictEqual(pngBuf[1], 0x50);
  assert.strictEqual(pngBuf[2], 0x4e);
  assert.strictEqual(pngBuf[3], 0x47);

  if (os.platform() === 'win32') {
    const checkCmd = `Add-Type -AssemblyName System.Drawing; $ico = [System.Drawing.Icon]::new('${icoPath.replace(/'/g, "''")}'); $ico.Dispose()`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', checkCmd], { stdio: 'pipe' });
  }
});

test('tray.ps1 uses ContextMenuStrip, high DPI, ClaudeNotifyMenuRenderer, tray-exit.signal, add_MouseClick, and compiles inline C#', () => {
  const trayPath = path.resolve('src/tray.ps1');
  assert.ok(fs.existsSync(trayPath), 'src/tray.ps1 should exist');

  const content = fs.readFileSync(trayPath, 'utf8');
  assert.ok(content.includes('ContextMenuStrip'), 'tray.ps1 should use ContextMenuStrip');
  assert.ok(!content.includes('New-Object System.Windows.Forms.ContextMenu\r\n') && !content.includes('New-Object System.Windows.Forms.ContextMenu\n'), 'tray.ps1 should not use legacy ContextMenu');
  assert.ok(content.includes('SetProcessDpiAwarenessContext'), 'tray.ps1 should call SetProcessDpiAwarenessContext');
  assert.ok(content.includes('ClaudeNotifyMenuRenderer'), 'tray.ps1 should define ClaudeNotifyMenuRenderer');
  assert.ok(content.includes('tray-exit.signal'), 'tray.ps1 should support tray-exit.signal');
  assert.ok(content.includes('add_MouseClick'), 'tray.ps1 should bind MouseClick for NotifyIcon');
  assert.ok(!content.includes('$notifyIcon.add_Click('), 'tray.ps1 should not bind NotifyIcon.Click');
  assert.ok(content.includes('public\\icon.ico'), 'tray.ps1 should load public\\icon.ico');
  assert.ok(content.includes('return $true') && content.includes('return $false'), 'Start-DaemonProcess should return boolean');

  if (os.platform() === 'win32') {
    const checkCmd = `$errors = $null; [System.Management.Automation.Language.Parser]::ParseFile('${trayPath.replace(/'/g, "''")}', [ref]$null, [ref]$errors) | Out-Null; if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', checkCmd], { stdio: 'pipe' });

    // Compile inline C# definition from tray.ps1 to verify zero C# errors
    const match = content.match(/Add-Type\s+-TypeDefinition\s+@"([\s\S]*?)"@\s+-ReferencedAssemblies/);
    assert.ok(match && match[1], 'tray.ps1 should contain inline C# Add-Type block');
    const tmpCsPs1 = path.join(os.tmpdir(), `claude-tray-cs-check-${Date.now()}.ps1`);
    fs.writeFileSync(
      tmpCsPs1,
      `Add-Type -AssemblyName System.Windows.Forms\nAdd-Type -AssemblyName System.Drawing\nAdd-Type -TypeDefinition @"\n${match[1]}\n"@ -ReferencedAssemblies System.Windows.Forms, System.Drawing\n$c = [System.Drawing.Color]::Black\n$r = New-Object ClaudeNotifyMenuRenderer($c,$c,$c,$c,$c,$c,$c,$c)\n`,
      'utf8'
    );
    try {
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', tmpCsPs1], { stdio: 'pipe' });
    } finally {
      fs.rmSync(tmpCsPs1, { force: true });
    }
  }
});

test('config.js defaults keepTrayOnClose to true and persists false', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-cfg-test-'));
  const configPath = path.join(tmpDir, 'config.json');
  const origCfg = process.env.CLAUDE_NOTIFY_CONFIG;
  const origDir = process.env.CLAUDE_NOTIFY_CONFIG_DIR;
  process.env.CLAUDE_NOTIFY_CONFIG = configPath;
  process.env.CLAUDE_NOTIFY_CONFIG_DIR = tmpDir;

  try {
    const def = loadConfig();
    assert.strictEqual(def.keepTrayOnClose, true);

    const saved = saveConfig({ keepTrayOnClose: false });
    assert.strictEqual(saved.keepTrayOnClose, false);

    const reloaded = loadConfig();
    assert.strictEqual(reloaded.keepTrayOnClose, false);
  } finally {
    if (origCfg) process.env.CLAUDE_NOTIFY_CONFIG = origCfg;
    else delete process.env.CLAUDE_NOTIFY_CONFIG;
    if (origDir) process.env.CLAUDE_NOTIFY_CONFIG_DIR = origDir;
    else delete process.env.CLAUDE_NOTIFY_CONFIG_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Desktop UI /local/api/config and /local/api/window-closed handle keepTrayOnClose and refresh debounce', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-ui-close-test-'));
  const configPath = path.join(tmpDir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({
    serverUrl: 'http://localhost:9999',
    token: 'secret-token',
    deviceId: 'test-dev',
    deviceName: 'TestPC',
    timeoutSec: 300,
    desktopNotify: true,
    keepTrayOnClose: true
  }, null, 2), 'utf8');

  const origCfg = process.env.CLAUDE_NOTIFY_CONFIG;
  const origDir = process.env.CLAUDE_NOTIFY_CONFIG_DIR;
  const origPort = process.env.CLAUDE_NOTIFY_UI_PORT;
  const origDebounce = process.env.CLAUDE_NOTIFY_CLOSE_DEBOUNCE_MS;

  process.env.CLAUDE_NOTIFY_CONFIG = configPath;
  process.env.CLAUDE_NOTIFY_CONFIG_DIR = tmpDir;
  process.env.CLAUDE_NOTIFY_UI_PORT = '0';
  process.env.CLAUDE_NOTIFY_CLOSE_DEBOUNCE_MS = '80';

  let shutdownCount = 0;
  const { startDesktopUiServer } = await import('../src/desktop-ui.js');
  const server = startDesktopUiServer({
    getWsConnected: () => true,
    reconnectWs: () => {},
    onRequestShutdown: () => { shutdownCount += 1; }
  });

  const postJson = (port, urlPath, bodyObj) => new Promise((resolve, reject) => {
    const payload = JSON.stringify(bodyObj);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });

  const getJson = (port, urlPath) => new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}${urlPath}`, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
    }).on('error', reject);
  });

  try {
    if (!server.listening) {
      await new Promise((resolve) => server.once('listening', resolve));
    }
    const testPort = server.address().port;

    // 1. keepTrayOnClose: true -> action: 'keep', no shutdown
    const keepRes = await postJson(testPort, '/local/api/window-closed', { reason: 'window-closed' });
    assert.strictEqual(keepRes.status, 200);
    assert.strictEqual(keepRes.body.action, 'keep');
    await new Promise(r => setTimeout(r, 140));
    assert.strictEqual(shutdownCount, 0);

    // 2. Save keepTrayOnClose: false via /local/api/config
    const cfgRes = await postJson(testPort, '/local/api/config', { keepTrayOnClose: false });
    assert.strictEqual(cfgRes.status, 200);
    assert.strictEqual(cfgRes.body.config.keepTrayOnClose, false);

    // 3. keepTrayOnClose: false + immediate page refresh (/local/api/state) -> no shutdown
    const refreshCloseRes = await postJson(testPort, '/local/api/window-closed', { reason: 'window-closed' });
    assert.strictEqual(refreshCloseRes.status, 200);
    assert.strictEqual(refreshCloseRes.body.action, 'shutdown-scheduled');
    await getJson(testPort, '/local/api/state');
    await new Promise(r => setTimeout(r, 150));
    assert.strictEqual(shutdownCount, 0);

    // 4. keepTrayOnClose: false + no subsequent activity -> triggers onRequestShutdown
    const realCloseRes = await postJson(testPort, '/local/api/window-closed', { reason: 'window-closed' });
    assert.strictEqual(realCloseRes.status, 200);
    assert.strictEqual(realCloseRes.body.action, 'shutdown-scheduled');
    await new Promise(r => setTimeout(r, 150));
    assert.strictEqual(shutdownCount, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (origCfg) process.env.CLAUDE_NOTIFY_CONFIG = origCfg;
    else delete process.env.CLAUDE_NOTIFY_CONFIG;
    if (origDir) process.env.CLAUDE_NOTIFY_CONFIG_DIR = origDir;
    else delete process.env.CLAUDE_NOTIFY_CONFIG_DIR;
    if (origPort) process.env.CLAUDE_NOTIFY_UI_PORT = origPort;
    else delete process.env.CLAUDE_NOTIFY_UI_PORT;
    if (origDebounce) process.env.CLAUDE_NOTIFY_CLOSE_DEBOUNCE_MS = origDebounce;
    else delete process.env.CLAUDE_NOTIFY_CLOSE_DEBOUNCE_MS;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('install-tray-shortcut.ps1 sets IconLocation for shortcuts and has valid PowerShell syntax', () => {
  const scriptPath = path.resolve('scripts/install-tray-shortcut.ps1');
  assert.ok(fs.existsSync(scriptPath), 'scripts/install-tray-shortcut.ps1 should exist');

  const content = fs.readFileSync(scriptPath, 'utf8');
  assert.ok(content.includes('public\\icon.ico'), 'install-tray-shortcut.ps1 should reference public\\icon.ico');
  assert.ok(content.includes('$shortcut.IconLocation'), 'install-tray-shortcut.ps1 should set $shortcut.IconLocation');
  assert.ok(content.includes('$startupShortcut.IconLocation'), 'install-tray-shortcut.ps1 should set $startupShortcut.IconLocation');

  if (os.platform() === 'win32') {
    const checkCmd = `$errors = $null; [System.Management.Automation.Language.Parser]::ParseFile('${scriptPath.replace(/'/g, "''")}', [ref]$null, [ref]$errors) | Out-Null; if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', checkCmd], { stdio: 'pipe' });
  }
});
