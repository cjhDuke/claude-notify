import WebSocket from 'ws';
import fs from 'node:fs';
import { loadConfig, loadSessions, upsertSession, getConfigDir } from './config.js';
import { parseTranscript, extractSessionTitle } from './transcript.js';
import { apiCall, resolveProxyUrl, createProxyAgent } from './api.js';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { startDesktopUiServer } from './desktop-ui.js';

function appendDaemonLog(line) {
  try {
    const logPath = path.join(getConfigDir(), 'daemon.log');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch {}
}

export async function runDaemon() {
  process.on('uncaughtException', (err) => {
    appendDaemonLog(`Uncaught exception: ${err?.stack || err?.message || err}`);
  });
  process.on('unhandledRejection', (reason) => {
    appendDaemonLog(`Unhandled rejection: ${reason?.stack || reason?.message || reason}`);
  });

  const config = loadConfig();
  if (!config.serverUrl || !config.token) {
    appendDaemonLog('Daemon started without serverUrl/token; waiting for setup via Desktop UI.');
  }

  console.log(`Starting Claude Notify Daemon for device: ${config.deviceId} (${config.deviceName})`);

  let ws = null;
  let reconnectInterval = 1000;

  function connectWs() {
    const serverUrl = config.serverUrl.replace(/\/$/, '');
    let wsUrl = serverUrl;
    if (wsUrl.startsWith('https://')) {
      wsUrl = wsUrl.replace('https://', 'wss://');
    } else if (wsUrl.startsWith('http://')) {
      wsUrl = wsUrl.replace('http://', 'ws://');
    }
    const finalUrl = `${wsUrl}/ws?token=${encodeURIComponent(config.token)}&role=desktop&deviceId=${encodeURIComponent(config.deviceId)}&deviceName=${encodeURIComponent(config.deviceName)}`;

    console.log(`Connecting to WebSocket: ${finalUrl}`);
    const proxyUrl = resolveProxyUrl(config.proxyUrl);
    const isSecure = finalUrl.startsWith('wss://');
    const agent = proxyUrl ? createProxyAgent(proxyUrl, isSecure) : undefined;
    ws = new WebSocket(finalUrl, agent ? { agent } : undefined);

    ws.on('open', () => {
      console.log('WebSocket connected.');
      reconnectInterval = 1000;
    });

    ws.on('message', async (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'remote_prompt') {
          console.log(`Received remote prompt:`, msg);
          const payload = msg.data && typeof msg.data === 'object' ? { ...msg.data, ...msg } : msg;
          const commandId = payload.commandId || payload.id;
          const sessionId = payload.sessionId || payload.session_id;
          const text = payload.text;
          const cwd = payload.cwd;
          if (!sessionId || !text) return;
          const sessions = loadSessions();
          const sessionInfo = sessions[sessionId] || {};
          const workCwd = cwd || sessionInfo.cwd || process.cwd();
          const claudeBin = config.claudeBin || 'claude';
          const args = ['--resume', sessionId, '-p', text];

          appendDaemonLog(`Executing remote prompt for ${sessionId} in ${workCwd}: ${text.slice(0, 120)}`);
          console.log(`Executing: ${claudeBin} ${args.join(' ')} in ${workCwd}`);

          const child = spawn(claudeBin, args, {
            cwd: workCwd,
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
          });

          let stdoutBuf = '';
          let stderrBuf = '';
          child.stdout?.on('data', (chunk) => {
            stdoutBuf += chunk.toString('utf8');
          });
          child.stderr?.on('data', (chunk) => {
            stderrBuf += chunk.toString('utf8');
          });

          child.on('error', async (err) => {
            appendDaemonLog(`Spawn error for ${sessionId}: ${err.message}`);
            try {
              await apiCall(config.serverUrl, '/api/sessions/sync', 'POST', config.token, {
                deviceId: config.deviceId,
                deviceName: config.deviceName,
                sessionId,
                cwd: workCwd,
                transcriptPath: sessionInfo.transcriptPath || '',
                title: sessionId,
                status: 'active',
                messages: [{
                  id: `err-${Date.now()}`,
                  role: 'tool',
                  toolName: 'remote_prompt_error',
                  text: `无法启动 claude 进程: ${err.message}`,
                  timestamp: Date.now()
                }]
              }, 8000);
            } catch {}
          });

          child.on('close', async (code) => {
            appendDaemonLog(`Claude resume exited (${code}) for ${sessionId}. stdout=${stdoutBuf.length}B stderr=${stderrBuf.length}B`);
            console.log(`Claude resume process exited with code ${code}`);
            try {
              const freshSessions = loadSessions();
              const freshInfo = freshSessions[sessionId] || sessionInfo;
              let syncedMessages = [];
              if (freshInfo.transcriptPath) {
                const { messages, nextLine } = await parseTranscript(freshInfo.transcriptPath, freshInfo.lastSyncedLine || 0);
                upsertSession(sessionId, { lastSyncedLine: nextLine });
                syncedMessages = messages;
              }
              if (syncedMessages.length === 0 && code !== 0 && (stderrBuf.trim() || stdoutBuf.trim())) {
                syncedMessages = [{
                  id: `resp-err-${Date.now()}`,
                  role: 'tool',
                  toolName: `exit_${code}`,
                  text: (stderrBuf.trim() || stdoutBuf.trim()).slice(0, 4000),
                  timestamp: Date.now()
                }];
              }
              if (syncedMessages.length > 0) {
                const sessionTitle = await extractSessionTitle(freshInfo.transcriptPath || '', workCwd, sessionId);
                await apiCall(config.serverUrl, '/api/sessions/sync', 'POST', config.token, {
                  deviceId: config.deviceId,
                  deviceName: config.deviceName,
                  sessionId,
                  cwd: workCwd,
                  transcriptPath: freshInfo.transcriptPath || '',
                  title: sessionTitle,
                  status: 'active',
                  messages: syncedMessages
                }, 8000);
              }
            } catch (e) {
              appendDaemonLog(`Post-exec sync error: ${e.message}`);
              console.error('Error syncing transcript after remote prompt:', e);
            }
          });
        }
      } catch (e) {
        console.error('Error handling WS message:', e);
      }
    });

    ws.on('close', () => {
      console.log(`WebSocket closed. Reconnecting in ${reconnectInterval}ms...`);
      setTimeout(connectWs, reconnectInterval);
      reconnectInterval = Math.min(reconnectInterval * 2, 30000);
    });

    ws.on('error', (err) => {
      console.error('WebSocket error:', err.message);
      ws.close();
    });
  }

  connectWs();

  // Start Local Desktop UI Server
  try {
    startDesktopUiServer({
      getWsConnected: () => ws && ws.readyState === WebSocket.OPEN,
      reconnectWs: () => {
        if (ws) {
          try { ws.close(); } catch (e) {}
        }
        connectWs();
      }
    });
  } catch (e) {
    console.error('Failed to start desktop UI server:', e);
  }

  setInterval(async () => {
    try {
      const sessions = loadSessions();
      const now = Date.now();
      const ONE_DAY = 24 * 60 * 60 * 1000;

      for (const [sessionId, info] of Object.entries(sessions)) {
        if (!info.transcriptPath) continue;
        if (info.updatedAt && (now - info.updatedAt > ONE_DAY)) {
          continue;
        }

        const { messages, nextLine } = await parseTranscript(info.transcriptPath, info.lastSyncedLine || 0);
        if (messages.length > 0) {
          upsertSession(sessionId, { lastSyncedLine: nextLine });
          const sessionTitle = await extractSessionTitle(info.transcriptPath, info.cwd || process.cwd(), sessionId);
          await apiCall(config.serverUrl, '/api/sessions/sync', 'POST', config.token, {
            deviceId: config.deviceId,
            deviceName: config.deviceName,
            sessionId,
            cwd: info.cwd || process.cwd(),
            transcriptPath: info.transcriptPath,
            title: sessionTitle,
            status: 'active',
            messages
          }, 5000);
        }
      }
    } catch (e) {}
  }, 3000);

  process.stdin.resume();
}
