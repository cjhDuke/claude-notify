import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig, getConfigDir } from './config.js';
import { installHooks, uninstallHooks, checkHooksInstalled } from './cli.js';
import { apiCall } from './api.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function startDesktopUiServer({ getWsConnected, reconnectWs, getLogs, onRequestShutdown }) {
  const port = process.env.CLAUDE_NOTIFY_UI_PORT ? parseInt(process.env.CLAUDE_NOTIFY_UI_PORT, 10) : 3459;
  let lastPageActivityAt = 0;
  let pendingShutdownTimer = null;

  function markPageActivity() {
    lastPageActivityAt = Date.now();
    if (pendingShutdownTimer) {
      clearTimeout(pendingShutdownTimer);
      pendingShutdownTimer = null;
    }
  }

  const server = http.createServer(async (req, res) => {
    // Parse URL
    const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1:' + port}`);
    const pathname = parsedUrl.pathname;

    // CORS headers for local app
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // API Endpoints
      if (pathname === '/local/api/state' && req.method === 'GET') {
        markPageActivity();
        const config = loadConfig();
        const hooksInstalled = checkHooksInstalled();
        const cfgDir = getConfigDir();
        const claudeSettingsPath = path.join(os.homedir(), '.claude', 'settings.json');
        
        let daemonLogTail = [];
        try {
          const logPath = path.join(cfgDir, 'daemon.log');
          if (fs.existsSync(logPath)) {
            const content = fs.readFileSync(logPath, 'utf8');
            daemonLogTail = content.split('\n').filter(Boolean).slice(-60);
          }
        } catch (e) {}

        const { token, ...safeConfig } = config;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          config: {
            ...safeConfig,
            hasToken: Boolean(token)
          },
          wsConnected: typeof getWsConnected === 'function' ? Boolean(getWsConnected()) : false,
          hooksInstalled,
          claudeSettingsPath,
          daemonLogTail
        }));
        return;
      }

      if (pathname === '/local/api/config' && req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const data = JSON.parse(body || '{}');
        const currentCfg = loadConfig();
        const patch = {
          serverUrl: data.serverUrl !== undefined ? data.serverUrl : currentCfg.serverUrl,
          deviceName: data.deviceName !== undefined ? data.deviceName : currentCfg.deviceName,
          proxyUrl: data.proxyUrl !== undefined ? data.proxyUrl : currentCfg.proxyUrl,
          claudeBin: data.claudeBin !== undefined ? data.claudeBin : currentCfg.claudeBin,
          timeoutSec: data.timeoutSec !== undefined ? (parseInt(data.timeoutSec, 10) || 300) : currentCfg.timeoutSec,
          desktopNotify: data.desktopNotify !== undefined ? Boolean(data.desktopNotify) : currentCfg.desktopNotify
        };
        if (data.keepTrayOnClose !== undefined) {
          patch.keepTrayOnClose = Boolean(data.keepTrayOnClose);
        }
        const updated = saveConfig(patch);
        if (typeof reconnectWs === 'function') {
          reconnectWs();
        }
        const { token, ...safeConfig } = updated;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, config: { ...safeConfig, hasToken: Boolean(token) } }));
        return;
      }

      if (pathname === '/local/api/window-closed' && req.method === 'POST') {
        for await (const chunk of req) { /* drain body */ }
        const config = loadConfig();
        const keepTray = config.keepTrayOnClose !== false;
        if (keepTray) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, action: 'keep' }));
          return;
        }

        const closedAt = Date.now();
        if (pendingShutdownTimer) {
          clearTimeout(pendingShutdownTimer);
        }
        const envDebounce = parseInt(process.env.CLAUDE_NOTIFY_CLOSE_DEBOUNCE_MS, 10);
        const debounceMs = Number.isFinite(envDebounce) && envDebounce >= 0 ? envDebounce : 1500;

        pendingShutdownTimer = setTimeout(() => {
          pendingShutdownTimer = null;
          if (lastPageActivityAt > closedAt) {
            return;
          }
          if (typeof onRequestShutdown === 'function') {
            onRequestShutdown();
            return;
          }
          try {
            const cfgDir = getConfigDir();
            if (!fs.existsSync(cfgDir)) {
              fs.mkdirSync(cfgDir, { recursive: true });
            }
            fs.writeFileSync(path.join(cfgDir, 'tray-exit.signal'), String(Date.now()), 'utf8');
          } catch (e) {}
          setTimeout(() => {
            process.exit(0);
          }, 300);
        }, debounceMs);

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, action: 'shutdown-scheduled' }));
        return;
      }

      if (pathname === '/local/api/pair/generate' && req.method === 'POST') {
        const config = loadConfig();
        if (!config.serverUrl || !config.token) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '尚未配置服务器地址或密钥' }));
          return;
        }
        const data = await apiCall(config.serverUrl, '/api/auth/pair-code', 'POST', config.token, {
          deviceName: config.deviceName || 'Desktop'
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
        return;
      }

      if (pathname === '/local/api/pair/join' && req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const currentCfg = loadConfig();
        const parsed = JSON.parse(body || '{}');
        const serverUrl = (parsed.serverUrl || currentCfg.serverUrl || '').trim();
        const code = (parsed.code || '').trim();
        const masterKey = (parsed.masterKey || '').trim();
        const devName = (parsed.deviceName || currentCfg.deviceName || os.hostname() || 'Desktop').trim();
        const proxyUrl = parsed.proxyUrl !== undefined ? parsed.proxyUrl.trim() : (currentCfg.proxyUrl || '');

        if (!serverUrl || (!code && !masterKey)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '请填写服务器地址和 6 位配对码（或 Master Key）' }));
          return;
        }

        const remoteData = code
          ? await apiCall(serverUrl, '/api/auth/pair', 'POST', '', {
              code,
              deviceName: devName,
              role: 'desktop'
            }, 15000, proxyUrl || undefined)
          : await apiCall(serverUrl, '/api/auth/login', 'POST', '', {
              masterKey,
              deviceName: devName,
              role: 'desktop'
            }, 15000, proxyUrl || undefined);

        if (remoteData && remoteData.token) {
          const { token, deviceId } = remoteData;
          saveConfig({
            serverUrl,
            token,
            deviceId: deviceId || currentCfg.deviceId,
            deviceName: devName,
            proxyUrl
          });
          try {
            installHooks();
          } catch (e) {}
          if (typeof reconnectWs === 'function') {
            reconnectWs();
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, deviceId, deviceName: devName }));
        } else {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '配对失败，未返回有效令牌' }));
        }
        return;
      }

      if (pathname === '/local/api/devices' && req.method === 'GET') {
        const config = loadConfig();
        if (!config.serverUrl || !config.token) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ devices: [] }));
          return;
        }
        const data = await apiCall(config.serverUrl, '/api/devices', 'GET', config.token);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data || { devices: [] }));
        return;
      }

      if (pathname.startsWith('/local/api/devices/') && req.method === 'DELETE') {
        const deviceId = pathname.split('/').pop();
        const config = loadConfig();
        if (!config.serverUrl || !config.token) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Not configured' }));
          return;
        }
        const data = await apiCall(config.serverUrl, `/api/devices/${deviceId}`, 'DELETE', config.token);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data || { ok: true }));
        return;
      }

      if (pathname === '/local/api/hooks/install' && req.method === 'POST') {
        try {
          installHooks();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, hooksInstalled: true }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: e.message }));
        }
        return;
      }

      if (pathname === '/local/api/hooks/uninstall' && req.method === 'POST') {
        try {
          uninstallHooks();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, hooksInstalled: false }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: e.message }));
        }
        return;
      }

      if (pathname === '/local/api/test-notify' && req.method === 'POST') {
        const config = loadConfig();
        // Trigger local desktop notification
        try {
          const { showDesktopNotification } = await import('./desktop-notify.js');
          showDesktopNotification('Claude Notify Test', 'This is a test notification from Claude Notify desktop app.');
        } catch (e) {}

        // Trigger remote notify if configured
        if (config.serverUrl && config.token) {
          await apiCall(config.serverUrl, '/api/notify', 'POST', config.token, {
            title: 'Test Notification',
            body: `Hello from ${config.deviceName || 'Desktop'}!`,
            sessionId: 'test-session'
          });
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (pathname === '/local/api/reconnect' && req.method === 'POST') {
        if (typeof reconnectWs === 'function') {
          reconnectWs();
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (pathname === '/local/api/logs' && req.method === 'GET') {
        let lines = [];
        try {
          const logPath = path.join(getConfigDir(), 'daemon.log');
          if (fs.existsSync(logPath)) {
            const content = fs.readFileSync(logPath, 'utf8');
            lines = content.split('\n').filter(Boolean).slice(-60);
          }
        } catch (e) {}
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ lines }));
        return;
      }

      // Static file serving for client/public
      let publicDir = path.join(__dirname, '../public');
      if (!fs.existsSync(publicDir)) {
        // fallback relative to process.cwd() or similar
        publicDir = path.join(process.cwd(), 'client', 'public');
      }

      let filePath = path.join(publicDir, pathname === '/' ? 'index.html' : pathname);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(publicDir, 'index.html');
      }

      if (fs.existsSync(filePath)) {
        if ((pathname === '/' || pathname === '/index.html') && req.method === 'GET') {
          markPageActivity();
        }
        const ext = path.extname(filePath).toLowerCase();
        const mimeTypes = {
          '.html': 'text/html; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.js': 'application/javascript; charset=utf-8',
          '.json': 'application/json; charset=utf-8',
          '.png': 'image/png',
          '.ico': 'image/x-icon',
          '.svg': 'image/svg+xml'
        };
        const contentType = mimeTypes[ext] || 'application/octet-stream';
        const fileContent = fs.readFileSync(filePath);
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(fileContent);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');

    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });

  server.on('close', () => {
    if (pendingShutdownTimer) {
      clearTimeout(pendingShutdownTimer);
      pendingShutdownTimer = null;
    }
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`Desktop UI port ${port} is already in use. Skipping UI server start.`);
    } else {
      console.error('Desktop UI server error:', err);
    }
  });

  server.listen(port, '127.0.0.1', () => {
    const actualPort = server.address().port;
    console.log(`Claude Notify Desktop UI running at http://127.0.0.1:${actualPort}`);
  });

  return server;
}
