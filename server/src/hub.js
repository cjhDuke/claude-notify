import { WebSocketServer } from 'ws';
import url from 'node:url';
import { verifyToken } from './auth.js';

export function setupWebSocket(server, db, dataDir = './data') {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Map(); // ws -> { deviceId, deviceName, role }
  const actionWaiters = new Map(); // actionId -> Set of resolve functions

  server.on('upgrade', (req, socket, head) => {
    const parsedUrl = url.parse(req.url, true);
    if (parsedUrl.pathname === '/ws') {
      const query = parsedUrl.query;
      const token = query.token;
      
      // Verify token
      let device = null;
      if (token) {
        // mock req for verifyToken
        const mockReq = { headers: { authorization: `Bearer ${token}` } };
        device = verifyToken(mockReq, db, dataDir);
      }

      if (!device) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, device, query);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws, req, device, query) => {
    const deviceId = query.deviceId || device.id;
    const deviceName = query.deviceName || device.name || 'Unknown Device';
    const role = query.role || device.role || 'client';

    const clientMeta = { deviceId, deviceName, role, ws };
    clients.set(ws, clientMeta);
    broadcast('devices_updated', { deviceId, online: true });

    // Update device last seen
    try {
      db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(Date.now(), deviceId);
    } catch {}

    // Check undelivered remote prompts if desktop
    if (role === 'desktop') {
      const pendingPrompts = db.prepare(`
        SELECT rp.*, s.cwd as session_cwd
        FROM remote_prompts rp
        LEFT JOIN sessions s ON s.id = rp.session_id
        WHERE rp.device_id = ? AND rp.status = ?
      `).all(deviceId, 'pending');
      for (const p of pendingPrompts) {
        ws.send(JSON.stringify({
          type: 'remote_prompt',
          commandId: p.id,
          sessionId: p.session_id,
          text: p.text,
          cwd: p.session_cwd || '',
          data: p
        }));
        db.prepare('UPDATE remote_prompts SET status = ?, delivered_at = ? WHERE id = ?').run('delivered', Date.now(), p.id);
      }
    }

    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (message) => {
      try {
        const data = JSON.parse(message);
        if (data.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {}
    });

    ws.on('close', () => {
      clients.delete(ws);
      broadcast('devices_updated', { deviceId, online: false });
    });
  });

  // Heartbeat interval
  const interval = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) {
        clients.delete(ws);
        return ws.terminate();
      }
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);

  wss.on('close', () => {
    clearInterval(interval);
  });

  function broadcast(type, data) {
    const msg = JSON.stringify({ type, data });
    for (const [ws, meta] of clients.entries()) {
      if (ws.readyState === 1) {
        ws.send(msg);
      }
    }
  }

  function sendToDevice(deviceId, type, data) {
    const payload = typeof data === 'object' && data !== null
      ? { type, ...data, data }
      : { type, data };
    const msg = JSON.stringify(payload);
    let delivered = false;
    for (const [ws, meta] of clients.entries()) {
      if (meta.deviceId === deviceId && ws.readyState === 1) {
        ws.send(msg);
        delivered = true;
      }
    }
    return delivered;
  }

  function isDeviceOnline(deviceId) {
    for (const [ws, meta] of clients.entries()) {
      if (meta.deviceId === deviceId && ws.readyState === 1) {
        return true;
      }
    }
    return false;
  }

  function registerActionWaiter(actionId, res, timeoutMs) {
    if (!actionWaiters.has(actionId)) {
      actionWaiters.set(actionId, new Set());
    }
    const set = actionWaiters.get(actionId);
    set.add(res);

    const timer = setTimeout(() => {
      if (set.has(res)) {
        set.delete(res);
        const action = db.prepare('SELECT * FROM actions WHERE id = ?').get(actionId);
        res.json({ actionId, status: action ? action.status : 'timeout', response: action ? JSON.parse(action.response_json || 'null') : null });
      }
    }, timeoutMs);

    res.on('close', () => {
      clearTimeout(timer);
      set.delete(res);
    });
  }

  function notifyActionResolved(actionId, action) {
    if (actionWaiters.has(actionId)) {
      const set = actionWaiters.get(actionId);
      for (const res of set) {
        try {
          res.json({ actionId, status: action.status, response: JSON.parse(action.response_json || 'null') });
        } catch {}
      }
      actionWaiters.delete(actionId);
    }
    broadcast('action_resolved', action);
  }

  return {
    broadcast,
    sendToDevice,
    isDeviceOnline,
    registerActionWaiter,
    notifyActionResolved,
    getClientsCount: () => clients.size,
    close: () => {
      clearInterval(interval);
      wss.close();
    }
  };
}
