import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

// Set test environment
process.env.PORT = '3458';
process.env.DATA_DIR = './test-data-2';
process.env.MASTER_KEY = 'test-master-key-12345';

// Import server app after setting env
const serverModule = await import('../src/index.js');
await serverModule.ready;
const app = serverModule.app;
const server = serverModule.server;
const hub = serverModule.hub;
const db = serverModule.db;

const baseUrl = 'http://127.0.0.1:3458';
let adminToken = 'test-master-key-12345';
let deviceToken = '';
let deviceId = '';
let sessionId = 'sess-test-1';
let actionId = '';

test('1. Health check', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  const data = await res.json();
  assert.strictEqual(res.status, 200);
  assert.strictEqual(data.ok, true);
});

test('2. Master Key login / Auth verification', async () => {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ masterKey: 'test-master-key-12345', deviceName: 'Test Desktop', role: 'desktop' })
  });
  const data = await res.json();
  assert.strictEqual(res.status, 200);
  assert.ok(data.token);
  assert.ok(data.deviceId);
});

test('3. Pairing code generation and pairing', async () => {
  const codeRes = await fetch(`${baseUrl}/api/auth/pair-code`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const codeData = await codeRes.json();
  assert.strictEqual(codeRes.status, 200);
  assert.ok(codeData.code);

  const pairRes = await fetch(`${baseUrl}/api/auth/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: codeData.code, deviceName: 'Test iPhone', role: 'mobile' })
  });
  const pairData = await pairRes.json();
  assert.strictEqual(pairRes.status, 200);
  assert.ok(pairData.token);
  assert.ok(pairData.deviceId);

  deviceToken = pairData.token;
  deviceId = pairData.deviceId;
});

test('4. Session sync and message retrieval', async () => {
  const syncRes = await fetch(`${baseUrl}/api/sessions/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${adminToken}`
    },
    body: JSON.stringify({
      deviceId: 'desktop-1',
      deviceName: 'My Desktop',
      sessionId: sessionId,
      cwd: '/test/path',
      title: 'Test Session',
      status: 'active',
      messages: [
        { id: 'm1', role: 'user', text: 'Hello Claude', timestamp: Date.now() },
        { id: 'm2', role: 'assistant', text: 'Hello! How can I help?', timestamp: Date.now() }
      ]
    })
  });
  const syncData = await syncRes.json();
  assert.strictEqual(syncRes.status, 200);
  assert.strictEqual(syncData.ok, true);

  const listRes = await fetch(`${baseUrl}/api/sessions`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const listData = await listRes.json();
  assert.strictEqual(listRes.status, 200);
  assert.ok(listData.sessions.length > 0);

  const msgRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/messages`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const msgData = await msgRes.json();
  assert.strictEqual(msgRes.status, 200);
  assert.strictEqual(msgData.messages.length, 2);
});

test('5. Action creation, wait (long polling) and resolve loop', async () => {
  const actRes = await fetch(`${baseUrl}/api/actions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${adminToken}`
    },
    body: JSON.stringify({
      sessionId: sessionId,
      deviceId: 'desktop-1',
      deviceName: 'My Desktop',
      cwd: '/test/path',
      type: 'BashCommand',
      title: 'Run npm test',
      summary: 'Execute test suite',
      toolName: 'Bash',
      payload: { command: 'npm test' }
    })
  });
  const actData = await actRes.json();
  assert.strictEqual(actRes.status, 200);
  assert.ok(actData.actionId);
  actionId = actData.actionId;

  // Resolve after 100ms
  setTimeout(async () => {
    await fetch(`${baseUrl}/api/actions/${actionId}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${deviceToken}`
      },
      body: JSON.stringify({ decision: 'allow', message: 'Approved by test' })
    });
  }, 100);

  const waitRes = await fetch(`${baseUrl}/api/actions/${actionId}/wait?timeout=5`, {
    headers: { 'Authorization': `Bearer ${deviceToken}` }
  });
  const waitData = await waitRes.json();
  assert.strictEqual(waitRes.status, 200);
  assert.strictEqual(waitData.status, 'resolved');
  assert.strictEqual(waitData.response.decision, 'allow');
});

test('6. Send remote prompt', async () => {
  const promptRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/prompt`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${adminToken}`
    },
    body: JSON.stringify({ text: 'Continue building the app' })
  });
  const promptData = await promptRes.json();
  assert.strictEqual(promptRes.status, 200);
  assert.strictEqual(promptData.ok, true);
});

test('Cleanup server', async () => {
  hub.close();
  await new Promise((resolve) => server.close(resolve));
  db.close();
  try {
    fs.rmSync('./test-data-2', { recursive: true, force: true });
  } catch {}
});
