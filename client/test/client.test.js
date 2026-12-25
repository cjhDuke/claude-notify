import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { parseTranscript } from '../src/transcript.js';
import { installHooks, uninstallHooks } from '../src/cli.js';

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
