import fs from 'node:fs';
import { loadConfig, upsertSession, loadSessions } from './config.js';
import { parseTranscript, extractSessionTitle } from './transcript.js';
import { showDesktopNotification } from './desktop-notify.js';
import { apiCall } from './api.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export async function handleHook() {
  let rawInput = '';
  try {
    for await (const chunk of process.stdin) {
      rawInput += chunk;
    }
  } catch (e) {
    // ignore
  }

  let inputData = {};
  try {
    if (rawInput.trim()) {
      inputData = JSON.parse(rawInput);
    }
  } catch (e) {
    // invalid JSON, silent exit 0
    process.exit(0);
  }

  const config = loadConfig();
  if (!config.serverUrl || !config.token) {
    process.exit(0);
  }

  const hookEventName = inputData.hook_event_name || inputData.hookEventName;
  const sessionId = inputData.session_id || inputData.sessionId || 'default-session';
  const cwd = inputData.cwd || process.cwd();
  const transcriptPath = inputData.transcript_path || inputData.transcriptPath || '';
  const toolName = inputData.tool_name || inputData.toolName || '';
  const toolInput = inputData.tool_input || inputData.toolInput || {};

  // Helper to sync transcript and return parsed messages
  async function syncTranscript(timeout = 3000) {
    try {
      if (!transcriptPath) return [];
      const sessions = loadSessions();
      const sInfo = sessions[sessionId] || { lastSyncedLine: 0 };
      const { messages, nextLine } = await parseTranscript(transcriptPath, sInfo.lastSyncedLine);
      
      upsertSession(sessionId, {
        cwd,
        transcriptPath,
        lastSyncedLine: nextLine
      });

      if (messages.length > 0) {
        const sessionTitle = await extractSessionTitle(transcriptPath, cwd, sessionId);
        await apiCall(config.serverUrl, '/api/sessions/sync', 'POST', config.token, {
          deviceId: config.deviceId,
          deviceName: config.deviceName,
          sessionId,
          cwd,
          transcriptPath,
          title: sessionTitle,
          status: 'active',
          messages
        }, timeout);
      }
      return messages;
    } catch (e) {
      // ignore sync error
    }
    return [];
  }

  try {
    if (hookEventName === 'SessionStart' || hookEventName === 'UserPromptSubmit') {
      upsertSession(sessionId, { cwd, transcriptPath });
      await syncTranscript(3000);
      process.exit(0);
    }

    if (hookEventName === 'PermissionRequest') {
      await syncTranscript(2000);

      if (config.desktopNotify) {
        showDesktopNotification('Claude 请求权限', `工具: ${toolName}`);
      }

      const detailInput = toolInput.command || toolInput.file_path || toolInput.path || JSON.stringify(toolInput);
      const summaryStr = `Claude requests permission to run ${toolName}: ${detailInput}`.slice(0, 180);

      let actionId = null;
      try {
        const actionRes = await apiCall(config.serverUrl, '/api/actions', 'POST', config.token, {
          sessionId,
          deviceId: config.deviceId,
          deviceName: config.deviceName,
          cwd,
          type: 'permission',
          title: `Permission: ${toolName}`,
          summary: summaryStr,
          toolName,
          payload: { tool_name: toolName, tool_input: toolInput }
        }, 5000);
        actionId = actionRes.actionId;
      } catch (e) {
        process.exit(0);
      }

      if (!actionId) process.exit(0);

      const cancelAction = async () => {
        try {
          await apiCall(config.serverUrl, `/api/actions/${actionId}/cancel`, 'POST', config.token, {}, 2000);
        } catch (e) {}
      };
      process.once('SIGINT', async () => { await cancelAction(); process.exit(0); });
      process.once('SIGTERM', async () => { await cancelAction(); process.exit(0); });

      try {
        const timeoutSec = config.timeoutSec || 300;
        const waitRes = await apiCall(config.serverUrl, `/api/actions/${actionId}/wait?timeout=${timeoutSec}`, 'GET', config.token, null, (timeoutSec + 10) * 1000);
        
        const decision = waitRes.status === 'resolved' ? (waitRes.response && waitRes.response.decision) : 'desktop';
        const msg = waitRes.response && waitRes.response.message;

        if (decision === 'allow') {
          console.log(JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PermissionRequest',
              decision: { behavior: 'allow' }
            }
          }));
        } else if (decision === 'deny') {
          console.log(JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PermissionRequest',
              decision: {
                behavior: 'deny',
                message: msg || '用户在手机端拒绝了该操作'
              }
            }
          }));
        }
      } catch (e) {}
      process.exit(0);
    }

    if (hookEventName === 'PreToolUse') {
      if (toolName !== 'AskUserQuestion') {
        process.exit(0);
      }

      await syncTranscript(2000);

      if (config.desktopNotify) {
        showDesktopNotification('Claude 需要你做选择', '请在手机端或终端确认');
      }

      let actionId = null;
      try {
        const actionRes = await apiCall(config.serverUrl, '/api/actions', 'POST', config.token, {
          sessionId,
          deviceId: config.deviceId,
          deviceName: config.deviceName,
          cwd,
          type: 'question',
          title: 'Claude AskUserQuestion',
          summary: 'Claude needs your input',
          toolName: 'AskUserQuestion',
          payload: toolInput
        }, 5000);
        actionId = actionRes.actionId;
      } catch (e) {
        process.exit(0);
      }

      if (!actionId) process.exit(0);

      const cancelAction = async () => {
        try {
          await apiCall(config.serverUrl, `/api/actions/${actionId}/cancel`, 'POST', config.token, {}, 2000);
        } catch (e) {}
      };
      process.once('SIGINT', async () => { await cancelAction(); process.exit(0); });
      process.once('SIGTERM', async () => { await cancelAction(); process.exit(0); });

      try {
        const timeoutSec = config.timeoutSec || 300;
        const waitRes = await apiCall(config.serverUrl, `/api/actions/${actionId}/wait?timeout=${timeoutSec}`, 'GET', config.token, null, (timeoutSec + 10) * 1000);

        const decision = waitRes.status === 'resolved' ? (waitRes.response && waitRes.response.decision) : 'desktop';
        const resp = waitRes.response || {};

        if (decision === 'answer') {
          let formatted = '';
          if (resp.answers && typeof resp.answers === 'object') {
            for (const [k, v] of Object.entries(resp.answers)) {
              formatted += `- ${k}: ${v}\n`;
            }
          }
          if (resp.message) {
            formatted += `补充说明: ${resp.message}\n`;
          }
          if (!formatted) {
            formatted = JSON.stringify(resp);
          }

          console.log(JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'deny',
              permissionDecisionReason: `用户已通过 Claude Notify 手机端完成选择，请直接采用以下回答继续执行，不要再次询问：\n${formatted}`
            }
          }));
        }
      } catch (e) {}
      process.exit(0);
    }

    if (hookEventName === 'Stop') {
      await syncTranscript(2000);

      // Extract last assistant message text for summary (max 180 chars)
      let summaryText = 'Claude 任务已完成';
      try {
        if (transcriptPath && fs.existsSync(transcriptPath)) {
          const sessions = loadSessions();
          const sInfo = sessions[sessionId] || {};
          // Parse all or recent to find last assistant message
          const { messages } = await parseTranscript(transcriptPath, 0);
          const assistantMsgs = messages.filter(m => m.role === 'assistant' && m.text);
          if (assistantMsgs.length > 0) {
            const lastMsg = assistantMsgs[assistantMsgs.length - 1];
            if (lastMsg.text) {
              summaryText = lastMsg.text.slice(0, 180);
            }
          }
        }
      } catch (e) {}

      if (config.desktopNotify) {
        showDesktopNotification('Claude 任务已完成', summaryText);
      }
      try {
        await apiCall(config.serverUrl, '/api/notify', 'POST', config.token, {
          sessionId,
          deviceId: config.deviceId,
          deviceName: config.deviceName,
          cwd,
          event: 'stop',
          title: 'Claude 任务已完成',
          body: summaryText
        }, 3000);
      } catch (e) {}
      process.exit(0);
    }

    if (hookEventName === 'Notification') {
      await syncTranscript(2000);
      const notifyBody = inputData.message || 'Claude notification';
      if (config.desktopNotify) {
        showDesktopNotification('Claude 通知', notifyBody);
      }
      try {
        await apiCall(config.serverUrl, '/api/notify', 'POST', config.token, {
          sessionId,
          deviceId: config.deviceId,
          deviceName: config.deviceName,
          cwd,
          event: 'notification',
          title: 'Claude Notification',
          body: notifyBody
        }, 3000);
      } catch (e) {}
      process.exit(0);
    }

  } catch (e) {
    // Never fail hook
  }
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  handleHook();
}
