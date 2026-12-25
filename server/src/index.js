import express from 'express';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { initDb } from './db.js';
import { getMasterKey, hashToken, requireAuth, generatePairingCode, verifyToken } from './auth.js';
import { initPush, getVapidPublicKey, sendPushToAll } from './push.js';
import { setupWebSocket } from './hub.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dataDir = process.env.DATA_DIR || path.join(__dirname, '../data');
const port = parseInt(process.env.PORT || '3456', 10);
const host = process.env.HOST || '0.0.0.0';

const db = initDb(dataDir);
const vapidPublicKey = initPush(dataDir);

const app = express();
const server = http.createServer(app);
const hub = setupWebSocket(server, db, dataDir);

app.use(express.json({ limit: '5mb' }));

// Ensure default devices exist in DB if master key is used
function ensureMasterDevice() {
  const masterHash = hashToken(getMasterKey(dataDir));
  const existing = db.prepare('SELECT id FROM devices WHERE id = ?').get('master-admin');
  if (!existing) {
    db.prepare('INSERT OR IGNORE INTO devices (id, name, role, token_hash, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)').run(
      'master-admin',
      'Master Admin',
      'admin',
      masterHash,
      Date.now(),
      Date.now()
    );
  }
}
ensureMasterDevice();

// --- REST API ---

app.get('/api/health', (req, res) => {
  res.json({ ok: true, version: '1.0.0', uptime: process.uptime() });
});

app.post('/api/auth/login', (req, res) => {
  const { masterKey, deviceName, role } = req.body;
  const configuredMasterKey = getMasterKey(dataDir);

  if (masterKey && masterKey === configuredMasterKey) {
    const deviceId = 'desktop-' + crypto.randomBytes(4).toString('hex');
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(token);
    const name = deviceName || 'Desktop Admin';
    const devRole = role || 'desktop';

    db.prepare('INSERT OR REPLACE INTO devices (id, name, role, token_hash, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)').run(
      deviceId,
      name,
      devRole,
      tokenHash,
      Date.now(),
      Date.now()
    );

    return res.json({ token, deviceId, vapidPublicKey: getVapidPublicKey() });
  }

  res.status(401).json({ error: 'Invalid master key' });
});

app.post('/api/auth/pair-code', requireAuth(db, dataDir), (req, res) => {
  const { code, expiresAt } = generatePairingCode(db);
  res.json({ code, expiresAt });
});

app.post('/api/auth/pair', (req, res) => {
  const { code, deviceName, role } = req.body;
  if (!code) {
    return res.status(400).json({ error: 'Pairing code required' });
  }

  const record = db.prepare('SELECT * FROM pairing_codes WHERE code = ? AND used = 0').get(code);
  if (!record || record.expires_at < Date.now()) {
    return res.status(400).json({ error: 'Invalid or expired pairing code' });
  }

  db.prepare('UPDATE pairing_codes SET used = 1 WHERE code = ?').run(code);

  const deviceId = 'dev-' + crypto.randomBytes(4).toString('hex');
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const name = deviceName || 'Paired Device';
  const devRole = role || 'mobile';

  db.prepare('INSERT INTO devices (id, name, role, token_hash, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)').run(
    deviceId,
    name,
    devRole,
    tokenHash,
    Date.now(),
    Date.now()
  );

  res.json({ token, deviceId, vapidPublicKey: getVapidPublicKey() });
});

app.get('/api/push/vapid-public-key', requireAuth(db, dataDir), (req, res) => {
  res.json({ publicKey: getVapidPublicKey() });
});

app.post('/api/push/subscribe', requireAuth(db, dataDir), (req, res) => {
  const { subscription, deviceId } = req.body;
  if (!subscription || !subscription.endpoint) {
    return res.status(400).json({ error: 'Invalid subscription' });
  }

  const devId = deviceId || req.user.id;
  const p256dh = subscription.keys?.p256dh || '';
  const authKey = subscription.keys?.auth || '';
  const userAgent = req.headers['user-agent'] || '';

  db.prepare(`
    INSERT OR REPLACE INTO push_subscriptions (endpoint, device_id, p256dh, auth, user_agent, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(subscription.endpoint, devId, p256dh, authKey, userAgent, Date.now());

  res.json({ ok: true });
});

app.post('/api/push/test', requireAuth(db, dataDir), async (req, res) => {
  const result = await sendPushToAll(db, {
    title: 'Claude Notify Test',
    body: 'Test push notification from server successfully delivered!',
    url: '/',
    tag: 'test-push'
  });
  res.json({ ok: true, ...result });
});

function normalizeTimestamp(ts, fallback = Date.now()) {
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'string' && ts.trim()) {
    const asNum = Number(ts);
    if (Number.isFinite(asNum) && asNum > 1000000000000) return asNum;
    const parsed = Date.parse(ts);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

app.post('/api/sessions/sync', requireAuth(db, dataDir), (req, res) => {
  const { deviceId, deviceName, sessionId, cwd, transcriptPath, title, status, messages } = req.body;
  if (!sessionId) {
    return res.status(400).json({ error: 'sessionId required' });
  }

  const now = Date.now();
  const devId = deviceId || req.user.id;
  const devName = deviceName || req.user.name || 'Unknown';

  db.prepare(`
    INSERT INTO sessions (id, device_id, device_name, cwd, transcript_path, title, status, updated_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      device_id = excluded.device_id,
      device_name = excluded.device_name,
      cwd = excluded.cwd,
      transcript_path = excluded.transcript_path,
      title = excluded.title,
      status = excluded.status,
      updated_at = excluded.updated_at
  `).run(sessionId, devId, devName, cwd || '', transcriptPath || '', title || 'Claude Session', status || 'active', now, now);

  if (Array.isArray(messages)) {
    const findDup = db.prepare(`
      SELECT id FROM messages
      WHERE session_id = ? AND role = ? AND text = ? AND ABS(CAST(timestamp AS INTEGER) - ?) < 180000
      LIMIT 1
    `);
    const insertMsg = db.prepare(`
      INSERT OR IGNORE INTO messages (id, session_id, role, text, tool_name, timestamp)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const m of messages) {
      const role = m.role || 'user';
      const text = (m.text || '').trim();
      if (!text && !m.toolName) continue;
      const ts = normalizeTimestamp(m.timestamp, now);
      const dup = findDup.get(sessionId, role, text, ts);
      if (dup) continue;
      const msgId = m.id || crypto.randomUUID();
      insertMsg.run(msgId, sessionId, role, text, m.toolName || null, ts);
    }
  }

  const updatedSession = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
  hub.broadcast('session_updated', updatedSession);

  res.json({ ok: true, sessionId });
});

app.get('/api/sessions', requireAuth(db, dataDir), (req, res) => {
  const sessions = db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC').all();
  const result = sessions.map(s => {
    const pendingActionsCount = db.prepare("SELECT COUNT(*) as cnt FROM actions WHERE session_id = ? AND status = 'pending'").get(s.id).cnt;
    const lastMessage = db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY timestamp DESC LIMIT 1').get(s.id);
    return {
      ...s,
      pendingActionsCount,
      lastMessage: lastMessage ? { role: lastMessage.role, text: lastMessage.text, timestamp: lastMessage.timestamp } : null
    };
  });
  res.json({ sessions: result });
});

app.get('/api/sessions/:sessionId/messages', requireAuth(db, dataDir), (req, res) => {
  const { sessionId } = req.params;
  const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }
  const messages = db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY CAST(timestamp AS INTEGER) ASC, rowid ASC').all(sessionId);
  res.json({ session, messages });
});

app.post('/api/actions', requireAuth(db, dataDir), async (req, res) => {
  const { sessionId, deviceId, deviceName, cwd, type, title, summary, toolName, payload } = req.body;
  if (!type || !title) {
    return res.status(400).json({ error: 'type and title required' });
  }

  const actionId = 'act-' + crypto.randomUUID();
  const now = Date.now();
  const devId = deviceId || req.user.id;
  const devName = deviceName || req.user.name || 'Unknown';

  db.prepare(`
    INSERT INTO actions (id, session_id, device_id, device_name, cwd, type, title, summary, tool_name, payload_json, status, response_json, created_at, resolved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)
  `).run(
    actionId,
    sessionId || null,
    devId,
    devName,
    cwd || '',
    type,
    title,
    summary || '',
    toolName || '',
    JSON.stringify(payload || {}),
    now
  );

  const action = db.prepare('SELECT * FROM actions WHERE id = ?').get(actionId);
  hub.broadcast('action_created', action);

  // Trigger web push
  await sendPushToAll(db, {
    title: `[Approval Required] ${title}`,
    body: summary || toolName || 'Claude needs your decision.',
    url: `/?action=${actionId}`,
    tag: `action-${actionId}`,
    actionId,
    sessionId
  });

  res.json({ actionId, status: 'pending' });
});

app.get('/api/actions', requireAuth(db, dataDir), (req, res) => {
  const actions = db.prepare('SELECT * FROM actions ORDER BY created_at DESC').all().map(a => ({
    ...a,
    payload: JSON.parse(a.payload_json || '{}'),
    response: a.response_json ? JSON.parse(a.response_json) : null
  }));
  res.json({ actions });
});

app.get('/api/actions/:actionId/wait', requireAuth(db, dataDir), (req, res) => {
  const { actionId } = req.params;
  const timeoutMs = Math.min(parseInt(req.query.timeout || '300', 10) * 1000, 300000);

  const action = db.prepare('SELECT * FROM actions WHERE id = ?').get(actionId);
  if (!action) {
    return res.status(404).json({ error: 'Action not found' });
  }

  if (action.status !== 'pending') {
    return res.json({
      actionId,
      status: action.status,
      response: action.response_json ? JSON.parse(action.response_json) : null
    });
  }

  hub.registerActionWaiter(actionId, res, timeoutMs);
});

app.post('/api/actions/:actionId/resolve', requireAuth(db, dataDir), (req, res) => {
  const { actionId } = req.params;
  const { decision, message, answers } = req.body;

  const action = db.prepare('SELECT * FROM actions WHERE id = ?').get(actionId);
  if (!action) {
    return res.status(404).json({ error: 'Action not found' });
  }

  const now = Date.now();
  const response = { decision, message, answers, resolvedBy: req.user.name, resolvedAt: now };
  const status = 'resolved';

  db.prepare(`
    UPDATE actions SET status = ?, response_json = ?, resolved_at = ? WHERE id = ?
  `).run(status, JSON.stringify(response), now, actionId);

  const updatedAction = db.prepare('SELECT * FROM actions WHERE id = ?').get(actionId);
  const formattedAction = {
    ...updatedAction,
    payload: JSON.parse(updatedAction.payload_json || '{}'),
    response: JSON.parse(updatedAction.response_json || '{}')
  };

  hub.notifyActionResolved(actionId, formattedAction);
  res.json({ ok: true, action: formattedAction });
});

app.post('/api/actions/:actionId/cancel', requireAuth(db, dataDir), (req, res) => {
  const { actionId } = req.params;
  const action = db.prepare('SELECT * FROM actions WHERE id = ?').get(actionId);
  if (!action) {
    return res.status(404).json({ error: 'Action not found' });
  }

  const now = Date.now();
  const response = { decision: 'cancelled', message: 'Cancelled by user', resolvedAt: now };

  db.prepare(`
    UPDATE actions SET status = ?, response_json = ?, resolved_at = ? WHERE id = ?
  `).run('cancelled', JSON.stringify(response), now, actionId);

  const updatedAction = db.prepare('SELECT * FROM actions WHERE id = ?').get(actionId);
  const formattedAction = {
    ...updatedAction,
    payload: JSON.parse(updatedAction.payload_json || '{}'),
    response: JSON.parse(updatedAction.response_json || '{}')
  };

  hub.notifyActionResolved(actionId, formattedAction);
  res.json({ ok: true, action: formattedAction });
});

app.post('/api/notify', requireAuth(db, dataDir), async (req, res) => {
  const { sessionId, deviceId, deviceName, cwd, event, title, body } = req.body;
  if (!title) {
    return res.status(400).json({ error: 'title required' });
  }

  const safeBody = body || '请查看详情';
  await sendPushToAll(db, {
    title,
    body: safeBody,
    url: sessionId ? `/?session=${sessionId}` : '/',
    tag: event || 'notification',
    sessionId
  });

  hub.broadcast('notification', { sessionId, event, title, body: safeBody, timestamp: Date.now() });
  res.json({ ok: true });
});

app.post('/api/sessions/:sessionId/prompt', requireAuth(db, dataDir), (req, res) => {
  const { sessionId } = req.params;
  const { text } = req.body;
  if (!text) {
    return res.status(400).json({ error: 'text required' });
  }

  const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const promptId = 'prt-' + crypto.randomUUID();
  const msgId = 'msg-' + crypto.randomUUID();
  const now = Date.now();

  db.prepare(`
    INSERT INTO remote_prompts (id, session_id, device_id, text, status, created_at, delivered_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL)
  `).run(promptId, sessionId, session.device_id, text, 'pending', now);

  db.prepare(`
    INSERT INTO messages (id, session_id, role, text, tool_name, timestamp)
    VALUES (?, ?, ?, ?, NULL, ?)
  `).run(msgId, sessionId, 'user', text, now);

  const delivered = hub.sendToDevice(session.device_id, 'remote_prompt', {
    id: promptId,
    commandId: promptId,
    sessionId,
    session_id: sessionId,
    cwd: session.cwd || '',
    text,
    status: 'pending',
    created_at: now
  });

  if (delivered) {
    db.prepare('UPDATE remote_prompts SET status = ?, delivered_at = ? WHERE id = ?').run('delivered', now, promptId);
  }

  res.json({ ok: true, commandId: promptId, delivered });
});

app.get('/api/devices', requireAuth(db, dataDir), (req, res) => {
  const devices = db.prepare('SELECT id, name, role, created_at, last_seen FROM devices').all().map(d => ({
    ...d,
    online: hub.isDeviceOnline(d.id)
  }));
  res.json({ devices });
});

app.delete('/api/devices/:deviceId', requireAuth(db, dataDir), (req, res) => {
  const { deviceId } = req.params;
  db.prepare('DELETE FROM push_subscriptions WHERE device_id = ?').run(deviceId);
  db.prepare('DELETE FROM devices WHERE id = ?').run(deviceId);
  res.json({ ok: true });
});

// --- Static Frontend & SPA Fallback ---
const publicDir = path.join(__dirname, '../public');
app.use(express.static(publicDir));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
    return next();
  }
  res.sendFile(path.join(publicDir, 'index.html'));
});

const ready = new Promise((resolve) => {
  server.listen(port, host, () => {
    console.log(`[Claude Notify] Server running at http://${host}:${port}`);
    resolve();
  });
});

export { app, server, db, hub, ready };
