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
