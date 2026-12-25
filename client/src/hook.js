import fs from 'node:fs';
import { loadConfig, upsertSession, loadSessions } from './config.js';
import { parseTranscript, extractSessionTitle } from './transcript.js';
import { showDesktopNotification, cleanNotificationText } from './desktop-notify.js';
import { apiCall } from './api.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export async function resolveSessionTitle(transcriptPath, cwd, sessionId) {
  const dirName = cwd ? cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() : '';
  try {
    const title = await extractSessionTitle(transcriptPath, cwd, sessionId);
    if (title && title !== 'Claude 会话') {
      return title;
    }
  } catch (e) {}
  if (dirName) return `${dirName} 会话`;
  return sessionId && sessionId !== 'default-session' ? sessionId.slice(0, 8) : 'Claude 会话';
}

export function formatPermissionDetail(name, input) {
  const obj = input && typeof input === 'object' ? input : {};
  const lower = String(name || '').toLowerCase();
  let raw = '';
  if (lower === 'bash' || lower === 'powershell') {
    raw = obj.command || obj.cmd || obj.script || '';
  } else if (lower === 'edit' || lower === 'write' || lower === 'read' || lower === 'multiedit' || lower === 'notebookedit') {
    raw = obj.file_path || obj.path || obj.notebook_path || '';
  } else {
    raw = obj.command || obj.file_path || obj.path || obj.url || obj.pattern || obj.query || obj.description || obj.prompt || '';
    if (!raw && Object.keys(obj).length > 0) {
      raw = Object.entries(obj)
        .slice(0, 3)
        .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
        .join(', ');
    }
  }
  return cleanNotificationText(raw, 140) || `请求执行 ${name || '操作'}`;
}

export function formatQuestionPreview(input) {
  const questions = Array.isArray(input?.questions) ? input.questions : [];
  const firstQ = questions[0];
  if (!firstQ) {
    return '请在手机端或终端确认下一步操作';
  }
  const qText = cleanNotificationText(firstQ.question || firstQ.header || firstQ.title || '', 120);
  const rawOptions = Array.isArray(firstQ.options) ? firstQ.options : [];
  const optLabels = rawOptions
    .map(opt => cleanNotificationText(typeof opt === 'string' ? opt : (opt?.label || opt?.title || opt?.value || ''), 30))
    .filter(Boolean)
    .slice(0, 4);

  if (qText && optLabels.length > 0) {
    return cleanNotificationText(`${qText}（${optLabels.join(' / ')}）`, 180);
  }
  if (qText) {
    return qText;
  }
  if (optLabels.length > 0) {
    return cleanNotificationText(`可选项：${optLabels.join(' / ')}`, 180);
  }
  return '请在手机端或终端确认下一步操作';
}

export async function extractStopSummary(transcriptPath) {
  try {
    if (transcriptPath && fs.existsSync(transcriptPath)) {
      const { messages } = await parseTranscript(transcriptPath, 0);
      const assistantMsgs = messages.filter(m => m.role === 'assistant' && m.text && m.text.trim());
      if (assistantMsgs.length > 0) {
        const textMsgs = assistantMsgs.filter(m => !/^\[Tool Use:[^\]]*\]$/.test(m.text.trim()));
        const targetMsg = textMsgs.length > 0 ? textMsgs[textMsgs.length - 1] : assistantMsgs[assistantMsgs.length - 1];
        const cleaned = cleanNotificationText(targetMsg.text, 180);
        if (cleaned) return cleaned;
      }
    }
  } catch (e) {}
  return '对话已完成，点击查看详情';
}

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
      const sessionTitle = await resolveSessionTitle(transcriptPath, cwd, sessionId);
      const cleanDetail = formatPermissionDetail(toolName, toolInput);
      const notifyTitle = `请求权限 · ${toolName || '未知工具'}`;
      const notifyBody = `${sessionTitle}：${cleanDetail}`;

      if (config.desktopNotify) {
        showDesktopNotification(notifyTitle, notifyBody, { sessionId, cwd });
      }

      const summaryStr = notifyBody.slice(0, 180);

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
      const sessionTitle = await resolveSessionTitle(transcriptPath, cwd, sessionId);
      const questionPreview = formatQuestionPreview(toolInput);

      if (config.desktopNotify) {
        showDesktopNotification(`等待选择 · ${sessionTitle}`, questionPreview, { sessionId, cwd });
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
          summary: questionPreview,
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
      const sessionTitle = await resolveSessionTitle(transcriptPath, cwd, sessionId);
      const summaryText = await extractStopSummary(transcriptPath);
      const stopTitle = `已完成 · ${sessionTitle}`;

      if (config.desktopNotify) {
        showDesktopNotification(stopTitle, summaryText, { sessionId, cwd });
      }
      try {
        await apiCall(config.serverUrl, '/api/notify', 'POST', config.token, {
          sessionId,
          deviceId: config.deviceId,
          deviceName: config.deviceName,
          cwd,
          event: 'stop',
          title: stopTitle,
          body: summaryText
        }, 3000);
      } catch (e) {}
      process.exit(0);
    }

    if (hookEventName === 'Notification') {
      await syncTranscript(2000);
      const sessionTitle = await resolveSessionTitle(transcriptPath, cwd, sessionId);
      const notifyTitle = `通知 · ${sessionTitle}`;
      const notifyBody = cleanNotificationText(inputData.message || '收到来自 Claude 的新通知', 180) || '收到来自 Claude 的新通知';
      if (config.desktopNotify) {
        showDesktopNotification(notifyTitle, notifyBody, { sessionId, cwd });
      }
      try {
        await apiCall(config.serverUrl, '/api/notify', 'POST', config.token, {
          sessionId,
          deviceId: config.deviceId,
          deviceName: config.deviceName,
          cwd,
          event: 'notification',
          title: notifyTitle,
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
