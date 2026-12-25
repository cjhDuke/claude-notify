import fs from 'node:fs';
import readline from 'node:readline';

function truncate(str, maxLen = 4000) {
  if (!str) return '';
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen) + '...[truncated]';
}

function extractTextFromContent(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    let parts = [];
    for (const item of content) {
      if (item.type === 'text' && item.text) {
        parts.push(item.text);
      } else if (item.type === 'tool_use') {
        parts.push(`[Tool Use: ${item.name}(${JSON.stringify(item.input || {})})]`);
      } else if (item.type === 'tool_result') {
        let resText = typeof item.content === 'string' ? item.content : JSON.stringify(item.content || '');
        parts.push(`[Tool Result: ${resText}]`);
      }
    }
    return parts.join('\n');
  }
  return JSON.stringify(content);
}

export async function extractSessionTitle(transcriptPath, cwd = '', fallbackId = '') {
  let latestTitle = '';
  let latestSummary = '';
  let firstUserText = '';

  if (transcriptPath && fs.existsSync(transcriptPath)) {
    try {
      const fileStream = fs.createReadStream(transcriptPath, { encoding: 'utf8' });
      const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });
      for await (const line of rl) {
        if (!line.trim()) continue;
        try {
          const obj = JSON.parse(line);
          if (obj.type === 'custom-title' && obj.customTitle) {
            latestTitle = String(obj.customTitle).trim();
          } else if (obj.type === 'summary' && obj.summary) {
            latestSummary = String(obj.summary).trim();
          } else if (!firstUserText && obj.type === 'user' && !obj.isMeta && !obj.isSidechain) {
            const raw = obj.message?.content ?? obj.content ?? '';
            const txt = extractTextFromContent(raw).replace(/\s+/g, ' ').trim();
            if (txt && !txt.startsWith('<') && !txt.startsWith('[Tool Result:')) {
              firstUserText = txt.length > 26 ? txt.slice(0, 26) + '…' : txt;
            }
          }
        } catch {}
      }
    } catch {}
  }

  if (latestTitle) return latestTitle;
  if (latestSummary) return latestSummary.length > 32 ? latestSummary.slice(0, 32) + '…' : latestSummary;
  if (firstUserText) return firstUserText;
  if (cwd) {
    const base = cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
    if (base) return `${base} 会话`;
  }
  return fallbackId ? fallbackId.slice(0, 8) : 'Claude 会话';
}

export async function parseTranscript(transcriptPath, fromLine = 0) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return { messages: [], nextLine: fromLine };
  }

  const messages = [];
  let currentLine = 0;
  let linesRead = 0;

  const fileStream = fs.createReadStream(transcriptPath, { encoding: 'utf8' });
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity
  });

  for await (const line of rl) {
    currentLine++;
    if (currentLine <= fromLine) {
      continue;
    }
    linesRead++;
    if (!line.trim()) continue;

    try {
      const obj = JSON.parse(line);
      // Skip Claude Code internal meta/skill injections and sidechain subagent logs
      if (obj.isMeta || obj.isSidechain || obj.isCompactSummary) {
        continue;
      }

      if (obj.type === 'user' || obj.type === 'assistant') {
        const msg = obj.message || {};
        const role = msg.role || obj.type;
        const rawContent = msg.content || obj.content || '';
        const text = truncate(extractTextFromContent(rawContent)).trim();

        // Skip empty/thinking-only entries that produce blank bubbles
        if (!text) {
          continue;
        }

        // Skip pure tool_result user wrappers so they don't look like user-typed messages
        const isOnlyToolResult = Array.isArray(rawContent) && rawContent.length > 0 && rawContent.every(c => c.type === 'tool_result');
        const resolvedRole = isOnlyToolResult ? 'tool' : (role === 'user' ? 'user' : role === 'assistant' ? 'assistant' : 'tool');

        let toolName = null;
        if (Array.isArray(rawContent)) {
          const toolUse = rawContent.find(c => c.type === 'tool_use');
          if (toolUse) toolName = toolUse.name;
        }

        const parsedTs = typeof obj.timestamp === 'number'
          ? obj.timestamp
          : (obj.timestamp ? Date.parse(obj.timestamp) : Date.now());

        messages.push({
          id: obj.uuid || `msg-${currentLine}-${Date.now()}`,
          role: resolvedRole,
          text,
          toolName,
          timestamp: Number.isFinite(parsedTs) ? parsedTs : Date.now()
        });
      }
    } catch (e) {
      // skip invalid JSON lines
    }
  }

  return {
    messages,
    nextLine: currentLine
  };
}
