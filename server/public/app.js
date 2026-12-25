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
    connectionStatus.className = 'badge-online';
    connectionStatus.textContent = '已连接';
    loadDevices();
  };

  ws.onclose = () => {
    connectionStatus.className = 'badge-offline';
    connectionStatus.textContent = '重连中...';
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
      <div class="card" style="text-align:center; padding:26px 18px;">
        <div style="font-size:2rem; margin-bottom:10px;">💻</div>
        <div class="card-title" style="margin-bottom:8px;">尚未配对电脑设备</div>
        <p class="card-subtitle" style="margin-bottom:16px;">需先将电脑端 Claude Notify 与本账号配对，才能接收审批与提醒。</p>
        <button class="btn btn-primary btn-full" type="button" onclick="switchTab('settings')">去设置页生成配对码</button>
      </div>
    `;
    return;
  }

  const onlineDesktops = desktopDevices.filter(d => d.online);
  let html = '';
  if (onlineDesktops.length === 0) {
    html += `
      <div class="card" style="border-left:4px solid var(--warning); background:rgba(245,158,11,0.08);">
        <div class="card-title" style="font-size:0.9rem; color:var(--warning); margin-bottom:4px;">已配对电脑当前离线</div>
        <div class="card-subtitle" style="margin-bottom:0;">请确认电脑右下角托盘中的 Claude Notify 正在运行（双击桌面图标即可启动）。</div>
      </div>
    `;
  }

  if (pending.length === 0 && resolved.length === 0) {
    html += `<div class="empty-state">暂无待处理审批或选择，电脑已配对就绪</div>`;
  } else {
    if (pending.length > 0) {
      html += `<h3 style="font-size:0.9rem; color:var(--text-muted); margin-bottom:10px;">待处理 (${pending.length})</h3>`;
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
          <div class="card" data-action-id="${escapeHtml(act.id)}" style="border-left: 4px solid var(--warning);">
            <div class="card-header">
              <span class="card-title">${escapeHtml(act.title)}</span>
              <span style="font-size:0.75rem; background:rgba(245,158,11,0.15); color:var(--warning); padding:2px 8px; border-radius:4px;">待处理</span>
            </div>
            <div class="card-subtitle">目录: ${escapeHtml(act.cwd || '-')} | 设备: ${escapeHtml(act.device_name || '-')}</div>
            ${act.summary ? `<p style="font-size:0.9rem; margin-bottom:8px;">${escapeHtml(act.summary)}</p>` : ''}
            ${codePreview ? `<div class="code-block">${escapeHtml(codePreview)}</div>` : ''}
            ${isQuestion ? renderQuestionsHtml(act) : ''}
            <input type="text" class="action-note-input" placeholder="${isQuestion ? '补充说明（可选）...' : '拒绝原因或附带指令（可选）...'}" style="margin-top:10px; padding:8px 10px; font-size:0.85rem; width:100%;" />
            <div class="btn-group" style="margin-top:10px;">
              ${isQuestion ?
                `<button class="btn" style="flex:2; background:var(--success);" onclick="submitAnswers('${escapeHtml(act.id)}')">提交选择</button>
                 <button class="btn" style="flex:1; background:rgba(148,163,184,0.2); color:var(--text-main);" onclick="resolveAction('${escapeHtml(act.id)}', 'desktop')">回电脑处理</button>` :
                `<button class="btn" style="flex:1.2; background:var(--success);" onclick="resolveAction('${escapeHtml(act.id)}', 'allow')">允许</button>
                 <button class="btn btn-danger" style="flex:1.2;" onclick="resolveAction('${escapeHtml(act.id)}', 'deny')">拒绝</button>
                 <button class="btn" style="flex:1; background:rgba(148,163,184,0.2); color:var(--text-main);" onclick="resolveAction('${escapeHtml(act.id)}', 'desktop')">回电脑</button>`
              }
            </div>
          </div>
        `;
      }
    }

    if (resolved.length > 0) {
      html += `<h3 style="font-size:0.9rem; color:var(--text-muted); margin: 20px 0 10px;">最近记录</h3>`;
      for (const act of resolved.slice(0, 15)) {
        const dec = act.response && act.response.decision ? act.response.decision : act.status;
        const isPositive = dec === 'allow' || dec === 'answer' || act.status === 'approved';
        const labelMap = { allow: '已允许', deny: '已拒绝', answer: '已回答', desktop: '回电脑处理', cancelled: '已取消' };
        const badgeText = labelMap[dec] || act.status;
        html += `
          <div class="card" style="opacity: 0.85;">
            <div class="card-header">
              <span class="card-title" style="font-size:0.9rem;">${escapeHtml(act.title)}</span>
              <span style="font-size:0.75rem; background:${isPositive ? 'rgba(34,197,94,0.15); color:var(--success)' : 'rgba(239,68,68,0.15); color:var(--danger)'}; padding:2px 8px; border-radius:4px;">${escapeHtml(badgeText)}</span>
            </div>
            <div class="card-subtitle">${escapeHtml(act.cwd || '')}</div>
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
    qHtml += `<div class="question-block" style="margin-top:10px; padding:10px; border-radius:10px; background:rgba(255,255,255,0.03); border:1px solid var(--border);" data-question-index="${qIndex}" data-question-text="${escapeHtml(qText)}">
      ${q.header ? `<div style="font-size:0.72rem; color:var(--accent); font-weight:700; margin-bottom:4px;">${escapeHtml(q.header)}</div>` : ''}
      <p style="font-weight:600; font-size:0.9rem; margin-bottom:8px;">${escapeHtml(qText)}</p>`;
    const options = q.options || q.choices || [];
    options.forEach((opt) => {
      const optLabel = typeof opt === 'string' ? opt : (opt.label || opt.text || '');
      const optDesc = typeof opt === 'object' && opt && opt.description ? opt.description : '';
      qHtml += `<label style="display:flex; align-items:flex-start; gap:8px; font-size:0.86rem; margin-bottom:6px; cursor:pointer; padding:6px 8px; border-radius:8px; background:rgba(255,255,255,0.03);">
        <input type="${q.multiSelect ? 'checkbox' : 'radio'}" name="q_${escapeHtml(act.id)}_${qIndex}" value="${escapeHtml(optLabel)}" style="margin-top:3px; width:auto;" />
        <span><strong>${escapeHtml(optLabel)}</strong>${optDesc ? `<br><span style="font-size:0.78rem; color:var(--text-muted);">${escapeHtml(optDesc)}</span>` : ''}</span>
      </label>`;
    });
    qHtml += `<input type="text" class="custom-answer-input" placeholder="其他 / 自定义回答（可选）..." style="margin-top:6px; padding:7px 10px; font-size:0.85rem; width:100%;" /></div>`;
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
      <div class="card" style="text-align:center; padding:26px 18px;">
        <div style="font-size:2rem; margin-bottom:10px;">🔗</div>
        <div class="card-title" style="margin-bottom:8px;">尚未配对电脑设备</div>
        <p class="card-subtitle" style="margin-bottom:16px;">配对电脑设备后，Claude Code 的对话记录将自动同步到这里。</p>
        <button class="btn btn-primary btn-full" type="button" onclick="switchTab('settings')">去设置页配对电脑</button>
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

    let chatHtml = '';
    for (const m of data.messages) {
      let roleClass = 'assistant';
      if (m.role === 'user') roleClass = 'user';
      else if (m.role === 'tool') roleClass = 'tool';

      chatHtml += `<div class="chat-bubble ${roleClass}">
        ${m.tool_name ? `<div style="font-size:0.75rem; font-weight:700; margin-bottom:4px;">Tool: ${escapeHtml(m.tool_name)}</div>` : ''}
        ${escapeHtml(m.text)}
      </div>`;
    }
    sessionChatContainer.innerHTML = chatHtml;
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
    pairCodeDisplay.innerHTML = `配对码：<strong style="color:var(--accent); font-size:1.35rem; letter-spacing:2px;">${data.code}</strong>（5 分钟内有效）`;
  } catch (err) {
    alert(err.message);
  }
});

function renderDevices() {
  let html = '';
  for (const d of devicesList) {
    const statusDot = d.online
      ? `<span style="color:var(--success); font-size:0.75rem; margin-left:6px;">● 在线</span>`
      : `<span style="color:var(--text-muted); font-size:0.75rem; margin-left:6px;">○ 离线</span>`;
    html += `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:10px 0; border-bottom:1px solid var(--border);">
        <div>
          <div style="font-weight:600; font-size:0.9rem;">${escapeHtml(d.name)} (${escapeHtml(d.role)})${statusDot}</div>
          <div style="font-size:0.75rem; color:var(--text-muted);">ID: ${escapeHtml(d.id)}</div>
        </div>
        ${d.id !== deviceId ? `<button class="btn btn-danger" style="padding:6px 10px; font-size:0.75rem;" onclick="removeDevice('${escapeHtml(d.id)}')">解绑</button>` : `<span style="font-size:0.75rem; color:var(--success);">当前设备</span>`}
      </div>
    `;
  }
  devicesContainer.innerHTML = html || '<div style="color:var(--text-muted); font-size:0.85rem;">暂无其他设备</div>';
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

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

init();
