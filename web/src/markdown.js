function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInline(raw, inlineCodeStore) {
  let text = String(raw);

  // Extract inline code spans first so inner markdown is not parsed
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = inlineCodeStore.length;
    inlineCodeStore.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000IC_${idx}\u0000`;
  });

  // Escape remaining HTML
  text = escapeHtml(text);

  // Safe http/https links: [label](url)
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Bold: **text** or __text__
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');

  // Italic: *text* or standalone _text_
  text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  text = text.replace(/(^|[\s(])_([^_\n]+)_([\s).,!?:;]|$)/g, '$1<em>$2</em>$3');

  // Restore inline code spans
  text = text.replace(/\u0000IC_(\d+)\u0000/g, (_, i) => inlineCodeStore[Number(i)] || '');

  return text;
}

export function renderMarkdown(md) {
  if (md == null) return '';
  const source = String(md).replace(/\r\n?/g, '\n');
  if (!source.trim()) return '';

  const codeBlocks = [];
  const inlineCodeStore = [];

  // Extract fenced code blocks ```lang\n...\n```
  const withPlaceholders = source.replace(/```([a-zA-Z0-9_-]*)[ \t]*\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const safeLang = lang ? ` class="language-${escapeHtml(lang)}"` : '';
    const trimmedCode = code.replace(/\n$/, '');
    codeBlocks.push(`<pre><code${safeLang}>${escapeHtml(trimmedCode)}</code></pre>`);
    return `\n\u0000CB_${idx}\u0000\n`;
  });

  const lines = withPlaceholders.split('\n');
  const out = [];
  let paragraphLines = [];
  let listType = null; // 'ul' | 'ol'
  let listItems = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const html = paragraphLines
      .map((line) => formatInline(line, inlineCodeStore))
      .join('<br />');
    out.push(`<p>${html}</p>`);
    paragraphLines = [];
  };

  const flushList = () => {
    if (!listType || listItems.length === 0) return;
    const itemsHtml = listItems
      .map((item) => `<li>${formatInline(item, inlineCodeStore)}</li>`)
      .join('');
    out.push(`<${listType}>${itemsHtml}</${listType}>`);
    listType = null;
    listItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const cbMatch = trimmed.match(/^\u0000CB_(\d+)\u0000$/);
    if (cbMatch) {
      flushParagraph();
      flushList();
      out.push(codeBlocks[Number(cbMatch[1])] || '');
      continue;
    }

    const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      flushList();
      const level = headingMatch[1].length;
      out.push(`<h${level}>${formatInline(headingMatch[2], inlineCodeStore)}</h${level}>`);
      continue;
    }

    const ulMatch = line.match(/^\s*[-*+]\s+(.+)$/);
    if (ulMatch) {
      flushParagraph();
      if (listType && listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(ulMatch[1]);
      continue;
    }

    const olMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (olMatch) {
      flushParagraph();
      if (listType && listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(olMatch[1]);
      continue;
    }

    flushList();
    paragraphLines.push(line);
  }

  flushParagraph();
  flushList();

  return out.join('');
}
