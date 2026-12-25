import WebSocket from 'ws';
import { loadConfig, loadSessions, upsertSession } from './config.js';
import { parseTranscript } from './transcript.js';
import { apiCall, resolveProxyUrl, createProxyAgent } from './api.js';
import { spawn } from 'node:child_process';
import os from 'node:os';

export async function runDaemon() {
  const config = loadConfig();
  if (!config.serverUrl || !config.token) {
    console.error('Error: Not configured. Run claude-notify setup first.');
    process.exit(1);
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

          const isWin = os.platform() === 'win32';
          // Fix Windows spawn: avoid shell: true with cmd /c + claudeBin quoting issues
          let cmd = claudeBin;
          let args = ['--resume', sessionId, '-p', text];

          if (isWin) {
            cmd = 'cmd.exe';
            args = ['/d', '/s', '/c', claudeBin, '--resume', sessionId, '-p', text];
          }

          console.log(`Executing: ${cmd} ${args.join(' ')} in ${workCwd}`);
          const child = spawn(cmd, args, {
            cwd: workCwd,
            shell: false,
            windowsHide: true,
            stdio: 'inherit'
          });

          child.on('close', async (code) => {
            console.log(`Claude resume process exited with code ${code}`);
            try {
              // Re-read latest session info to get current lastSyncedLine
              const freshSessions = loadSessions();
              const freshInfo = freshSessions[sessionId] || sessionInfo;
              if (freshInfo.transcriptPath) {
                const { messages, nextLine } = await parseTranscript(freshInfo.transcriptPath, freshInfo.lastSyncedLine || 0);
                upsertSession(sessionId, { lastSyncedLine: nextLine });
                if (messages.length > 0) {
                  await apiCall(config.serverUrl, '/api/sessions/sync', 'POST', config.token, {
                    deviceId: config.deviceId,
                    deviceName: config.deviceName,
                    sessionId,
                    cwd: workCwd,
                    transcriptPath: freshInfo.transcriptPath,
                    title: sessionId,
                    status: 'active',
                    messages
                  }, 5000);
                }
              }
            } catch (e) {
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
          await apiCall(config.serverUrl, '/api/sessions/sync', 'POST', config.token, {
            deviceId: config.deviceId,
            deviceName: config.deviceName,
            sessionId,
            cwd: info.cwd || process.cwd(),
            transcriptPath: info.transcriptPath,
            title: sessionId,
            status: 'active',
            messages
          }, 5000);
        }
      }
    } catch (e) {}
  }, 3000);

  process.stdin.resume();
}
