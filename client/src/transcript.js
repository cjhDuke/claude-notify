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
      // Claude transcript line structure: type, message: { role, content }, uuid, timestamp, etc.
      if (obj.type === 'user' || obj.type === 'assistant') {
        const msg = obj.message || {};
        const role = msg.role || obj.type;
        const rawContent = msg.content || obj.content || '';
        const text = truncate(extractTextFromContent(rawContent));
        
        let toolName = null;
        if (Array.isArray(rawContent)) {
          const toolUse = rawContent.find(c => c.type === 'tool_use');
          if (toolUse) toolName = toolUse.name;
        }

        messages.push({
          id: obj.uuid || `msg-${currentLine}-${Date.now()}`,
          role: role === 'user' ? 'user' : role === 'assistant' ? 'assistant' : 'tool',
          text,
          toolName,
          timestamp: obj.timestamp || new Date().toISOString()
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
