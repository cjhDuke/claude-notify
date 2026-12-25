// State
let token = localStorage.getItem('claude_notify_token') || '';
let deviceId = localStorage.getItem('claude_notify_device_id') || '';
let currentView = 'inbox';
let ws = null;
let activeSessionId = null;
let actionsList = [];
let sessionsList = [];
let devicesList = [];

// DOM Elements
const authView = document.getElementById('auth-view');
const appView = document.getElementById('app-view');
const inboxView = document.getElementById('inbox-view');
const sessionsView = document.getElementById('sessions-view');
const settingsView = document.getElementById('settings-view');
const sessionDetailView = document.getElementById('session-detail-view');

const loginForm = document.getElementById('login-form');
const masterKeyInput = document.getElementById('master-key-input');
const pairCodeInput = document.getElementById('pair-code-input');
const deviceNameInput = document.getElementById('device-name-input');
const loginError = document.getElementById('login-error');

const connectionStatus = document.getElementById('connection-status');
const inboxBadge = document.getElementById('inbox-badge');
const refreshInboxBtn = document.getElementById('refresh-inbox-btn');
const refreshSessionsBtn = document.getElementById('refresh-sessions-btn');
const inboxContainer = document.getElementById('inbox-container');
const sessionsContainer = document.getElementById('sessions-container');
const sessionChatContainer = document.getElementById('session-chat-container');
const sessionDetailTitle = document.getElementById('session-detail-title');
const sessionDetailSub = document.getElementById('session-detail-sub');
const chatInput = document.getElementById('chat-input');
const sendChatBtn = document.getElementById('send-chat-btn');
const backToSessionsBtn = document.getElementById('back-to-sessions');

const pushStatusText = document.getElementById('push-status-text');
const enablePushBtn = document.getElementById('enable-push-btn');
const testPushBtn = document.getElementById('test-push-btn');
const generatePairBtn = document.getElementById('generate-pair-btn');
const pairCodeDisplay = document.getElementById('pair-code-display');
const devicesContainer = document.getElementById('devices-container');
const logoutBtn = document.getElementById('logout-btn');

// Init
async function init() {
  // Register Service Worker immediately for iOS PWA Web Push
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    } catch (e) {
      console.warn('SW register failed:', e);
    }

    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data;
      if (data && data.type === 'NAVIGATE') {
        if (data.actionId) {
          switchTab('inbox');
          openActionModal(data.actionId);
        } else if (data.sessionId) {
          switchTab('sessions');
          openSessionDetail(data.sessionId);
        }
      }
    });
  }

  refreshInboxBtn?.addEventListener('click', () => loadActions());
  refreshSessionsBtn?.addEventListener('click', () => loadSessions());

  // Strictly verify saved token with server before showing main app
  if (token) {
    try {
      const verifyRes = await fetch('/api/devices', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (verifyRes.ok) {
        showApp();
      } else {
        clearAuthAndShowLogin();
      }
    } catch {
      showApp();
    }
  } else {
    showAuth();
  }

  // Check URL params for deep linking
  const urlParams = new URLSearchParams(window.location.search);
  const actionParam = urlParams.get('action');
  const sessionParam = urlParams.get('session');

  if (actionParam && token) {
    switchTab('inbox');
    setTimeout(() => openActionModal(actionParam), 500);
  } else if (sessionParam && token) {
    switchTab('sessions');
    setTimeout(() => openSessionDetail(sessionParam), 500);
  }
}

function clearAuthAndShowLogin() {
  localStorage.removeItem('claude_notify_token');
  localStorage.removeItem('claude_notify_device_id');
  token = '';
  deviceId = '';
  if (ws) {
    try { ws.close(); } catch {}
    ws = null;
  }
  showAuth();
}

function showAuth() {
  authView.style.display = 'flex';
  appView.style.display = 'none';
}

function showApp() {
  authView.style.display = 'none';
  appView.style.display = 'flex';
  connectWebSocket();
  loadData();
}

// Auth Actions
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.textContent = '';
  const masterKey = masterKeyInput.value.trim();
  const pairCode = pairCodeInput.value.trim();
  const deviceName = deviceNameInput.value.trim() || 'iPhone PWA';

  try {
    if (masterKey) {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ masterKey, deviceName, role: 'mobile' })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');
      
      token = data.token;
      deviceId = data.deviceId;
      localStorage.setItem('claude_notify_token', token);
      localStorage.setItem('claude_notify_device_id', deviceId);
      showApp();
    } else if (pairCode) {
      const res = await fetch('/api/auth/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: pairCode, deviceName, role: 'mobile' })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Pairing failed');

      token = data.token;
      deviceId = data.deviceId;
      localStorage.setItem('claude_notify_token', token);
      localStorage.setItem('claude_notify_device_id', deviceId);
      showApp();
    } else {
      throw new Error('Please enter either Master Key or 6-digit Pairing Code');
    }
  } catch (err) {
    loginError.textContent = err.message;
  }
});

logoutBtn.addEventListener('click', () => {
  localStorage.removeItem('claude_notify_token');
  localStorage.removeItem('claude_notify_device_id');
  token = '';
  deviceId = '';
  if (ws) ws.close();
  showAuth();
});

// WebSocket
function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws?token=${token}&role=mobile&deviceId=${deviceId}&deviceName=iPhonePWA`;
  
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    connectionStatus.className = 'status-pill status-online';
    connectionStatus.textContent = '已连接';
    loadDevices();
  };

  ws.onclose = () => {
    connectionStatus.className = 'status-pill status-offline';
    connectionStatus.textContent = '重连中';
    if (token) {
      setTimeout(connectWebSocket, 3000);
    }
  };

  ws.onerror = () => {
    ws.close();
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'action_created' || msg.type === 'action_resolved') {
        loadActions();
      } else if (msg.type === 'devices_updated') {
        loadDevices();
      } else if (msg.type === 'session_updated' || msg.type === 'notification') {
        loadSessions();
        if (activeSessionId && msg.data && msg.data.id === activeSessionId) {
          openSessionDetail(activeSessionId);
        }
      }
    } catch {}
  };
}

// Navigation Tabs
window.switchTab = function(tabName) {
  currentView = tabName;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));

  if (tabName === 'inbox') {
    inboxView.classList.add('active');
    document.getElementById('nav-inbox').classList.add('active');
    loadActions();
  } else if (tabName === 'sessions') {
    sessionsView.classList.add('active');
    document.getElementById('nav-sessions').classList.add('active');
    loadSessions();
  } else if (tabName === 'settings') {
    settingsView.classList.add('active');
    document.getElementById('nav-settings').classList.add('active');
    loadDevices();
    checkPushStatus();
  }
}

backToSessionsBtn.addEventListener('click', () => {
  sessionDetailView.style.display = 'none';
  activeSessionId = null;
});

// Load Data
async function loadData() {
  loadActions();
  loadSessions();
  loadDevices();
  checkPushStatus();
}

async function loadActions() {
  try {
    const res = await fetch('/api/actions', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) {
      if (res.status === 401) logoutBtn.click();
      return;
    }
    const data = await res.json();
    actionsList = data.actions || [];
    renderInbox();
  } catch {}
}

async function loadSessions() {
  try {
    const res = await fetch('/api/sessions', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    sessionsList = data.sessions || [];
    renderSessions();
  } catch {}
}

async function loadDevices() {
  try {
    const res = await fetch('/api/devices', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    devicesList = data.devices || [];
    renderDevices();
    renderInbox();
    renderSessions();
  } catch {}
}

// Render Inbox
function renderInbox() {
  const pending = actionsList.filter(a => a.status === 'pending');
  const resolved = actionsList.filter(a => a.status !== 'pending');

  if (inboxBadge) {
    if (pending.length > 0) {
      inboxBadge.textContent = String(pending.length);
      inboxBadge.style.display = 'flex';
    } else {
      inboxBadge.style.display = 'none';
    }
  }

  const desktopDevices = devicesList.filter(d => d.role === 'desktop');
  if (desktopDevices.length === 0) {
    inboxContainer.innerHTML = `
      <div class="callout-card-coral">
        <div class="card-title">尚未配对电脑设备</div>
        <p class="card-subtitle">需先将电脑端 Claude Notify 与本账号配对，才能接收实时审批与选择提醒。</p>
        <button class="btn btn-on-coral btn-full" type="button" onclick="switchTab('settings')">去设置页生成 6 位配对码</button>
      </div>
    `;
    return;
  }

  const onlineDesktops = desktopDevices.filter(d => d.online);
  let html = '';
  if (onlineDesktops.length === 0) {
    html += `
      <div class="warning-banner">
        <div class="card-title" style="font-size:14px; margin-bottom:2px;">已配对电脑当前离线</div>
        <div class="card-subtitle" style="margin-bottom:0;">请确认电脑右下角托盘中的 Claude Notify 正在运行（双击桌面快捷方式即可启动）。</div>
      </div>
    `;
  }

  if (pending.length === 0 && resolved.length === 0) {
    html += `<div class="empty-state">暂无待处理审批或选择<br>电脑已配对就绪</div>`;
  } else {
    if (pending.length > 0) {
      html += `<div class="section-subhead">待处理 (${pending.length})</div>`;
      for (const act of pending) {
        const isQuestion = act.type === 'question' || act.type === 'AskUserQuestion' || Boolean(act.payload && act.payload.questions);
        const toolInput = act.payload && (act.payload.tool_input || act.payload);
        let codePreview = '';
        if (!isQuestion && toolInput) {
          if (toolInput.command) {
            codePreview = toolInput.command;
          } else if (toolInput.file_path || toolInput.path) {
            codePreview = `${toolInput.file_path || toolInput.path}${toolInput.content ? '\n' + String(toolInput.content).slice(0, 400) : ''}`;
          } else if (Object.keys(toolInput).length > 0) {
            codePreview = JSON.stringify(toolInput, null, 2).slice(0, 600);
          }
        }

        html += `
          <div class="feature-card" data-action-id="${escapeHtml(act.id)}">
            <div class="card-header">
              <span class="card-title">${escapeHtml(act.title)}</span>
              <span class="badge-coral">待处理</span>
            </div>
            <div class="card-subtitle">目录：${escapeHtml(act.cwd || '-')} · 设备：${escapeHtml(act.device_name || '-')}</div>
            ${act.summary ? `<p style="font-size:14px; color:var(--color-body-strong); margin-bottom:8px;">${escapeHtml(act.summary)}</p>` : ''}
            ${codePreview ? `
              <div class="code-window-card">
                <div class="code-window-bar">
                  <span class="code-window-dots"><span></span><span></span><span></span></span>
                  <span>${escapeHtml(act.tool_name || 'command')}</span>
                </div>
                <div class="code-window-body">${escapeHtml(codePreview)}</div>
              </div>` : ''}
            ${isQuestion ? renderQuestionsHtml(act) : ''}
            <input type="text" class="action-note-input" placeholder="${isQuestion ? '补充说明（可选）…' : '拒绝原因或附带指令（可选）…'}" style="margin-top:10px;" />
            <div class="btn-group">
              ${isQuestion ?
                `<button class="btn btn-primary" style="flex:2;" onclick="submitAnswers('${escapeHtml(act.id)}')">提交选择</button>
                 <button class="btn btn-secondary" style="flex:1;" onclick="resolveAction('${escapeHtml(act.id)}', 'desktop')">回电脑</button>` :
                `<button class="btn btn-primary" style="flex:1.2;" onclick="resolveAction('${escapeHtml(act.id)}', 'allow')">允许</button>
                 <button class="btn btn-danger-outline" style="flex:1.2;" onclick="resolveAction('${escapeHtml(act.id)}', 'deny')">拒绝</button>
                 <button class="btn btn-secondary" style="flex:1;" onclick="resolveAction('${escapeHtml(act.id)}', 'desktop')">回电脑</button>`
              }
            </div>
          </div>
        `;
      }
    }

    if (resolved.length > 0) {
      html += `<div class="section-subhead">最近记录</div>`;
      for (const act of resolved.slice(0, 15)) {
        const dec = act.response && act.response.decision ? act.response.decision : act.status;
        const isPositive = dec === 'allow' || dec === 'answer' || act.status === 'approved';
        const labelMap = { allow: '已允许', deny: '已拒绝', answer: '已回答', desktop: '回电脑处理', cancelled: '已取消' };
        const badgeText = labelMap[dec] || act.status;
        html += `
          <div class="canvas-card">
            <div class="card-header">
              <span class="card-title" style="font-size:14px;">${escapeHtml(act.title)}</span>
              <span class="${isPositive ? 'badge-success' : 'badge-error'}">${escapeHtml(badgeText)}</span>
            </div>
            <div class="card-subtitle" style="margin-bottom:0;">${escapeHtml(act.cwd || '')}</div>
          </div>
        `;
      }
    }
  }
  inboxContainer.innerHTML = html;
}

function renderQuestionsHtml(act) {
  let qHtml = '';
  const questions = (act.payload && act.payload.questions) || [];
  questions.forEach((q, qIndex) => {
    const qText = q.question || q.text || `问题 ${qIndex + 1}`;
    qHtml += `<div class="question-block" data-question-index="${qIndex}" data-question-text="${escapeHtml(qText)}">
      ${q.header ? `<div class="card-eyebrow">${escapeHtml(q.header)}</div>` : ''}
      <p style="font-weight:500; font-size:15px; color:var(--color-ink); margin-bottom:10px;">${escapeHtml(qText)}</p>`;
    const options = q.options || q.choices || [];
    options.forEach((opt) => {
      const optLabel = typeof opt === 'string' ? opt : (opt.label || opt.text || '');
      const optDesc = typeof opt === 'object' && opt && opt.description ? opt.description : '';
      qHtml += `<label class="question-option">
        <input type="${q.multiSelect ? 'checkbox' : 'radio'}" name="q_${escapeHtml(act.id)}_${qIndex}" value="${escapeHtml(optLabel)}" />
        <span><strong>${escapeHtml(optLabel)}</strong>${optDesc ? `<span class="question-option-desc">${escapeHtml(optDesc)}</span>` : ''}</span>
      </label>`;
    });
    qHtml += `<input type="text" class="custom-answer-input" placeholder="其他 / 自定义回答（可选）…" style="margin-top:6px;" /></div>`;
  });
  return qHtml;
}

window.resolveAction = async function(actionId, decision) {
  const card = inboxContainer.querySelector(`[data-action-id="${CSS.escape(actionId)}"]`);
  const noteInput = card ? card.querySelector('.action-note-input') : null;
  const customMsg = noteInput ? noteInput.value.trim() : '';

  try {
    const res = await fetch(`/api/actions/${actionId}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        decision,
        message: customMsg || (decision === 'allow' ? '用户在手机端允许执行' : decision === 'deny' ? '用户在手机端拒绝了该操作' : '切回电脑端处理')
      })
    });
    if (!res.ok) throw new Error('提交失败');
    loadActions();
  } catch (err) {
    alert(err.message);
  }
}

window.submitAnswers = async function(actionId) {
  const card = inboxContainer.querySelector(`[data-action-id="${CSS.escape(actionId)}"]`);
  if (!card) return;

  const answers = {};
  const blocks = card.querySelectorAll('.question-block');
  blocks.forEach((block, idx) => {
    const qText = block.getAttribute('data-question-text') || `问题 ${idx + 1}`;
    const checked = Array.from(block.querySelectorAll('input[type="radio"]:checked, input[type="checkbox"]:checked'))
      .map(el => el.value);
    const customVal = (block.querySelector('.custom-answer-input')?.value || '').trim();
    if (customVal) checked.push(customVal);
    if (checked.length > 0) {
      answers[qText] = checked.join(', ');
    }
  });

  const noteVal = (card.querySelector('.action-note-input')?.value || '').trim();
  if (Object.keys(answers).length === 0 && !noteVal) {
    alert('请至少选择一个选项或输入自定义回答');
    return;
  }

  try {
    const res = await fetch(`/api/actions/${actionId}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ decision: 'answer', answers, message: noteVal })
    });
    if (!res.ok) throw new Error('提交选择失败');
    loadActions();
  } catch (err) {
    alert(err.message);
  }
}

window.openActionModal = function(actionId) {
  switchTab('inbox');
  loadActions();
}

// Render Sessions
function renderSessions() {
  const desktopDevices = devicesList.filter(d => d.role === 'desktop');
  if (desktopDevices.length === 0) {
    sessionsContainer.innerHTML = `
      <div class="callout-card-coral">
        <div class="card-title">尚未配对电脑设备</div>
        <p class="card-subtitle">配对电脑设备后，Claude Code 的实时对话将自动同步到这里。</p>
        <button class="btn btn-on-coral btn-full" type="button" onclick="switchTab('settings')">去设置页配对电脑</button>
      </div>
    `;
    return;
  }

  let html = '';
  if (sessionsList.length === 0) {
    html = `<div class="empty-state">暂无同步的 Claude 会话。<br>在电脑上运行 Claude Code 后会自动出现在这里。</div>`;
  } else {
    for (const s of sessionsList) {
      const dateStr = new Date(s.updated_at).toLocaleString();
      html += `
        <div class="session-item" onclick="openSessionDetail('${s.id}')">
          <div class="session-header">
            <span class="session-title">${escapeHtml(s.title || 'Claude Session')}</span>
            ${s.pendingActionsCount > 0 ? `<span style="background:var(--warning); color:#000; font-size:0.7rem; font-weight:700; padding:2px 6px; border-radius:999px;">${s.pendingActionsCount} pending</span>` : ''}
          </div>
          <div class="session-meta">Device: ${escapeHtml(s.device_name)} | ${dateStr}</div>
          <div class="session-preview">${escapeHtml(s.cwd)}</div>
          ${s.lastMessage ? `<div class="session-preview" style="color:var(--text-main);">[${s.lastMessage.role}] ${escapeHtml(s.lastMessage.text)}</div>` : ''}
        </div>
      `;
    }
  }
  sessionsContainer.innerHTML = html;
}

window.openSessionDetail = async function(sessionId) {
  activeSessionId = sessionId;
  sessionDetailView.style.display = 'flex';

  try {
    const res = await fetch(`/api/sessions/${sessionId}/messages`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Failed to load session');
    const data = await res.json();
    
    sessionDetailTitle.textContent = data.session.title || 'Claude Session';
    sessionDetailSub.textContent = data.session.cwd;

    const parseTs = (v) => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'string') {
        const n = Number(v);
        if (Number.isFinite(n) && n > 1000000000000) return n;
        const p = Date.parse(v);
        if (Number.isFinite(p)) return p;
      }
      return 0;
    };

    // Preserve exact server insertion order (rowid ASC) to avoid PC vs VPS clock skew
    const sortedMessages = data.messages || [];

    let chatHtml = '';
    const seenByRole = new Map();
    for (const m of sortedMessages) {
      const rawText = (m.text || '').trim();
      if (!rawText && !m.tool_name) {
        continue;
      }

      // Collapse Claude Code internal XML notifications & injected skill/reference docs
      const isInternalSystem = m.role === 'user' && (
        /^<(task-notification|system-reminder|local-command-stdout|command-name|command-message)/i.test(rawText) ||
        /^#?\s*Workflow authoring reference/i.test(rawText) ||
        /^Base directory for this skill:/i.test(rawText) ||
        rawText.startsWith('[Tool Result:')
      );

      if (isInternalSystem) {
        const summaryMatch = rawText.match(/<summary>([\s\S]*?)<\/summary>/i);
        const brief = summaryMatch
          ? summaryMatch[1].trim()
          : rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
        chatHtml += `<details class="chat-system-notice">
          <summary>系统事件 · ${escapeHtml(brief || '内部上下文')}</summary>
          <pre class="chat-system-pre">${escapeHtml(rawText)}</pre>
        </details>`;
        continue;
      }

      // Deduplicate identical user or assistant messages within 3 minutes
      if (m.role === 'user' || m.role === 'assistant') {
        const tsNum = parseTs(m.timestamp);
        const dedupKey = `${m.role}::${rawText}`;
        const prevTs = seenByRole.get(dedupKey);
        if (prevTs !== undefined && Math.abs(tsNum - prevTs) < 180000) {
          continue;
        }
        seenByRole.set(dedupKey, tsNum);
      }

      let roleClass = 'assistant';
      if (m.role === 'user') roleClass = 'user';
      else if (m.role === 'tool') roleClass = 'tool';

      const bodyHtml = roleClass === 'tool'
        ? `<div class="md-plain">${escapeHtml(rawText)}</div>`
        : `<div class="md-body">${renderMarkdown(rawText)}</div>`;

      chatHtml += `<div class="chat-bubble ${roleClass}">
        ${m.tool_name ? `<div style="font-size:11px; font-weight:600; opacity:0.8; margin-bottom:4px;">Tool: ${escapeHtml(m.tool_name)}</div>` : ''}
        ${bodyHtml}
      </div>`;
    }
    sessionChatContainer.innerHTML = chatHtml || '<div class="empty-state">暂无对话内容</div>';
    sessionChatContainer.scrollTop = sessionChatContainer.scrollHeight;
  } catch (err) {
    alert(err.message);
  }
}

sendChatBtn.addEventListener('click', async () => {
  const text = chatInput.value.trim();
  if (!text || !activeSessionId) return;

  try {
    const res = await fetch(`/api/sessions/${activeSessionId}/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ text })
    });
    if (!res.ok) throw new Error('Failed to send prompt');
    chatInput.value = '';
    openSessionDetail(activeSessionId);
  } catch (err) {
    alert(err.message);
  }
});

chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendChatBtn.click();
  }
});

// Push & Settings
async function checkPushStatus() {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  if (isIos && !isStandalone) {
    pushStatusText.textContent = 'iPhone 需先点 Safari 底部「分享」→「添加到主屏幕」，再从桌面图标打开即可开启推送。';
    enablePushBtn.style.display = 'none';
    return;
  }

  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    pushStatusText.textContent = '当前浏览器不支持 Web Push 通知。';
    enablePushBtn.style.display = 'none';
    return;
  }

  if (Notification.permission === 'granted') {
    pushStatusText.textContent = '推送通知已开启 ✓';
    enablePushBtn.textContent = '重新同步推送订阅';
    enablePushBtn.disabled = false;
    enablePushBtn.style.display = 'inline-flex';
  } else if (Notification.permission === 'denied') {
    pushStatusText.textContent = '通知权限已被拒绝，请在系统设置中重新允许。';
    enablePushBtn.style.display = 'none';
  } else {
    pushStatusText.textContent = '尚未开启推送通知。';
    enablePushBtn.textContent = '开启推送通知';
    enablePushBtn.disabled = false;
    enablePushBtn.style.display = 'inline-flex';
  }
}

enablePushBtn.addEventListener('click', async () => {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      alert('Notification permission denied.');
      return;
    }

    const reg = await navigator.serviceWorker.ready;
    const keyRes = await fetch('/api/push/vapid-public-key', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const keyData = await keyRes.json();
    if (!keyData.publicKey) throw new Error('VAPID public key not available');

    const convertedKey = urlBase64ToUint8Array(keyData.publicKey);
    const subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: convertedKey
    });

    const subRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ subscription, deviceId })
    });
    if (!subRes.ok) throw new Error('Failed to save subscription on server');

    checkPushStatus();
    alert('Successfully subscribed to push notifications!');
  } catch (err) {
    alert('Error enabling push: ' + err.message);
  }
});

testPushBtn.addEventListener('click', async () => {
  try {
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    alert(`Test push sent! Sent: ${data.sent}, Failed: ${data.failed}`);
  } catch (err) {
    alert(err.message);
  }
});

generatePairBtn.addEventListener('click', async () => {
  try {
    const res = await fetch('/api/auth/pair-code', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    pairCodeDisplay.innerHTML = `配对码：<span class="pair-code-value">${data.code}</span><div style="font-size:12px; color:var(--color-muted); margin-top:4px;">5 分钟内有效</div>`;
  } catch (err) {
    alert(err.message);
  }
});

// Join with pair code from Settings
const joinPairBtn = document.getElementById('join-pair-btn');
const joinPairCodeInput = document.getElementById('join-pair-code-input');
joinPairBtn?.addEventListener('click', async () => {
  const code = joinPairCodeInput.value.trim();
  const devName = deviceNameInput.value.trim() || 'My iPhone';
  if (!code || code.length !== 6) {
    alert('请输入有效的 6 位配对码');
    return;
  }
  try {
    const res = await fetch('/api/auth/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, deviceName: devName, role: 'mobile' })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Pairing failed');

    token = data.token;
    deviceId = data.deviceId;
    localStorage.setItem('claude_notify_token', token);
    localStorage.setItem('claude_notify_device_id', deviceId);
    
    alert('配对并切换设备成功！');
    joinPairCodeInput.value = '';
    showApp();
  } catch (err) {
    alert('配对失败: ' + err.message);
  }
});

function renderDevices() {
  let html = '';
  for (const d of devicesList) {
    const statusDot = d.online
      ? `<span class="dot-online">● 在线</span>`
      : `<span class="dot-offline">○ 离线</span>`;
    html += `
      <div class="device-row">
        <div style="min-width:0; flex:1;">
          <div class="device-name">${escapeHtml(d.name)} <span class="badge-pill" style="margin-left:4px;">${escapeHtml(d.role)}</span>${statusDot}</div>
          <div class="device-meta">ID: ${escapeHtml(d.id)}</div>
        </div>
        ${d.id !== deviceId ? `<button class="btn btn-danger-outline btn-sm" onclick="removeDevice('${escapeHtml(d.id)}')">解绑</button>` : `<span class="badge-success">当前设备</span>`}
      </div>
    `;
  }
  devicesContainer.innerHTML = html || '<div class="empty-state" style="margin-top:12px;">暂无已配对设备</div>';
}

window.removeDevice = async function(devId) {
  if (!confirm('Revoke this device?')) return;
  try {
    await fetch(`/api/devices/${devId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    loadDevices();
  } catch (err) {
    alert(err.message);
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function renderMarkdown(md) {
  if (!md) return '';
  // Extract fenced code blocks first so their contents are never altered
  const codeBlocks = [];
  let text = String(md).replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || 'code', code: code.replace(/\n$/, '') });
    return `@@CODEBLOCK_${idx}@@`;
  });

  const formatInline = (str) => {
    let s = escapeHtml(str);
    // Inline code
    s = s.replace(/`([^`]+)`/g, '<code class="md-inline-code">$1</code>');
    // Links [text](https://...)
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a class="md-link" href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    // Bold **text**
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    // Italic *text*
    s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
    return s;
  };

  const lines = text.split(/\r?\n/);
  const out = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };

  for (const line of lines) {
    const codeMatch = line.trim().match(/^@@CODEBLOCK_(\d+)@@$/);
    if (codeMatch) {
      closeLists();
      const blk = codeBlocks[Number(codeMatch[1])];
      out.push(`<div class="md-code-wrap"><div class="md-code-lang">${escapeHtml(blk.lang)}</div><pre class="md-code-pre"><code>${escapeHtml(blk.code)}</code></pre></div>`);
      continue;
    }

    if (/^\s*---+\s*$/.test(line)) {
      closeLists();
      out.push('<hr class="md-hr" />');
      continue;
    }

    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeLists();
      const level = Math.min(hMatch[1].length + 2, 6);
      out.push(`<h${level} class="md-heading">${formatInline(hMatch[2])}</h${level}>`);
      continue;
    }

    const bqMatch = line.match(/^>\s?(.*)$/);
    if (bqMatch) {
      closeLists();
      out.push(`<blockquote class="md-quote">${formatInline(bqMatch[1])}</blockquote>`);
      continue;
    }

    const ulMatch = line.match(/^\s*[-*+]\s+(.+)$/);
    if (ulMatch) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul class="md-list">'); inUl = true; }
      out.push(`<li>${formatInline(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol class="md-list">'); inOl = true; }
      out.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }

    if (line.trim() === '') {
      closeLists();
      out.push('<div class="md-spacer"></div>');
      continue;
    }

    closeLists();
    out.push(`<p class="md-p">${formatInline(line)}</p>`);
  }
  closeLists();
  return out.join('');
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Silky Jelly Spring Animation on all buttons, tabs, and session cards
document.addEventListener('click', (e) => {
  const target = e.target.closest('.btn, .nav-item, .session-item');
  if (!target || target.disabled) return;
  target.classList.remove('jelly-pop');
  void target.offsetWidth;
  target.classList.add('jelly-pop');
  target.addEventListener('animationend', () => target.classList.remove('jelly-pop'), { once: true });
}, { passive: true });

init();
