import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Button, Glass, TabBar, Input } from 'glisse';
import { renderMarkdown } from './markdown.js';

function ClaudeStarIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="#cc785c"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <line x1="8" y1="1.5" x2="8" y2="14.5" />
      <line x1="1.5" y1="8" x2="14.5" y2="8" />
      <line x1="3.4" y1="3.4" x2="12.6" y2="12.6" />
      <line x1="12.6" y1="3.4" x2="3.4" y2="12.6" />
    </svg>
  );
}

function InboxIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
      <path d="M8.5 12.2l2.4 2.4 4.8-5.1" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 6h3" />
      <path d="M11 6h9" />
      <circle cx="9" cy="6" r="2" />
      <path d="M4 12h9" />
      <path d="M17 12h3" />
      <circle cx="15" cy="12" r="2" />
      <path d="M4 18h4" />
      <path d="M12 18h8" />
      <circle cx="10" cy="18" r="2" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function isNoiseMessage(msg) {
  const text = (msg?.text || '').trim();
  if (!text) return true;
  if (
    text.includes('<task-notification>') ||
    text.includes('<system-reminder>') ||
    text.includes('Workflow authoring reference')
  ) {
    return true;
  }
  if (msg.role === 'system' && text.includes('[Tool Result:')) {
    return true;
  }
  return false;
}

function getActionDecisionLabel(act) {
  const decision = act.response?.decision;
  if (decision === 'allow') return '已允许';
  if (decision === 'deny') return '已拒绝';
  if (decision === 'answer') return '已回答';
  if (decision === 'desktop') return '已转回电脑';
  if (decision === 'cancelled' || act.status === 'cancelled') return '已取消';
  if (act.status === 'resolved') return '已处理';
  return act.status || '';
}

function isNegativeStatus(act) {
  const decision = act.response?.decision;
  return decision === 'deny' || decision === 'cancelled' || act.status === 'cancelled';
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('claude_notify_token') || '');
  const [deviceId, setDeviceId] = useState(localStorage.getItem('claude_notify_device_id') || '');
  const [authed, setAuthed] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);

  // Auth form state
  const [pairCode, setPairCode] = useState('');
  const [deviceName, setDeviceName] = useState('My iPhone');
  const [masterKey, setMasterKey] = useState('');
  const [loginError, setLoginError] = useState('');

  // Main navigation tab: 'inbox', 'sessions', 'settings'
  const [tab, setTab] = useState('inbox');

  // Connection status: 'connecting', 'online', 'offline'
  const [wsStatus, setWsStatus] = useState('connecting');
  const [wsReconnectTick, setWsReconnectTick] = useState(0);

  // Data lists
  const [actions, setActions] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [devices, setDevices] = useState([]);

  // Active session chat detail
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [sessionDetail, setSessionDetail] = useState(null);
  const [messages, setMessages] = useState([]);
  const [chatText, setChatText] = useState('');
  const chatScrollRef = useRef(null);
  const activeSessionIdRef = useRef(null);

  // Action input state
  const [actionRemarks, setActionRemarks] = useState({});
  const [selectedAnswers, setSelectedAnswers] = useState({});

  // Settings pairing state
  const [generatedPairCode, setGeneratedPairCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [pushStatus, setPushStatus] = useState('checking');

  const wsRef = useRef(null);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  const handleLogout = () => {
    localStorage.removeItem('claude_notify_token');
    localStorage.removeItem('claude_notify_device_id');
    setToken('');
    setDeviceId('');
    setAuthed(false);
    setActiveSessionId(null);
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  };

  const loadActions = async (authToken = token) => {
    if (!authToken) return;
    try {
      const res = await fetch('/api/actions', {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setActions(data.actions || []);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const loadSessions = async (authToken = token) => {
    if (!authToken) return;
    try {
      const res = await fetch('/api/sessions', {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setSessions(data.sessions || []);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const loadDevices = async (authToken = token) => {
    if (!authToken) return;
    try {
      const res = await fetch('/api/devices', {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setDevices(data.devices || []);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const loadSessionDetail = async (id, authToken = token) => {
    if (!id || !authToken) return;
    try {
      const res = await fetch(`/api/sessions/${id}/messages`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setSessionDetail(data.session || null);
        setMessages(data.messages || []);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const checkPushStatus = () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setPushStatus('unsupported');
      return;
    }
    const perm = Notification.permission;
    if (perm === 'granted') {
      setPushStatus('granted');
    } else if (perm === 'denied') {
      setPushStatus('denied');
    } else {
      setPushStatus('default');
    }
  };

  const loadAllData = (authToken = token) => {
    loadActions(authToken);
    loadSessions(authToken);
    loadDevices(authToken);
    checkPushStatus();
  };

  // 1. Initial Auth Check & Service Worker
  useEffect(() => {
    let onSwMessage = null;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
      onSwMessage = (event) => {
        const data = event.data;
        if (data && data.type === 'NAVIGATE') {
          if (data.actionId) {
            setActiveSessionId(null);
            setTab('inbox');
            loadActions(localStorage.getItem('claude_notify_token') || '');
          } else if (data.sessionId) {
            setTab('sessions');
            setActiveSessionId(data.sessionId);
          }
        }
      };
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    const urlParams = new URLSearchParams(window.location.search);
    const actionParam = urlParams.get('action');
    const sessionParam = urlParams.get('session');

    if (token) {
      fetch('/api/devices', { headers: { Authorization: `Bearer ${token}` } })
        .then((res) => {
          if (res.ok) {
            setAuthed(true);
            if (sessionParam) {
              setTab('sessions');
              setActiveSessionId(sessionParam);
            } else if (actionParam) {
              setTab('inbox');
            }
          } else {
            handleLogout();
          }
          setCheckingAuth(false);
        })
        .catch(() => {
          setAuthed(true);
          setCheckingAuth(false);
        });
    } else {
      setCheckingAuth(false);
    }

    return () => {
      if (onSwMessage && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, []);

  // 2. WebSocket & Data Polling
  useEffect(() => {
    if (!authed || !token) return;

    let disposed = false;
    let reconnectTimer = null;

    setWsStatus('connecting');
    loadAllData(token);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}&role=mobile&deviceId=${encodeURIComponent(deviceId)}&deviceName=${encodeURIComponent(deviceName)}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!disposed) {
        setWsStatus('online');
      }
    };

    ws.onclose = () => {
      if (!disposed) {
        setWsStatus('offline');
        reconnectTimer = setTimeout(() => {
          if (!disposed) {
            setWsReconnectTick((t) => t + 1);
          }
        }, 3000);
      }
    };

    ws.onerror = () => {
      // Let onclose trigger reconnect
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'action_created' || msg.type === 'action_resolved') {
          loadActions(token);
        } else if (msg.type === 'session_updated') {
          loadSessions(token);
          const updatedSid = msg.sessionId || msg.data?.id || msg.data?.sessionId;
          if (activeSessionIdRef.current && updatedSid === activeSessionIdRef.current) {
            loadSessionDetail(activeSessionIdRef.current, token);
          }
        } else if (msg.type === 'devices_updated') {
          loadDevices(token);
        } else if (msg.type === 'notification') {
          loadActions(token);
          loadSessions(token);
        }
      } catch (e) {
        console.error('WS message error:', e);
      }
    };

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws.close();
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
  }, [authed, token, deviceId, wsReconnectTick]);

  // 3. Active Session Detail Loading
  useEffect(() => {
    if (!activeSessionId || !token) return;
    loadSessionDetail(activeSessionId, token);
    const interval = setInterval(() => loadSessionDetail(activeSessionId, token), 3000);
    return () => clearInterval(interval);
  }, [activeSessionId, token]);

  // Scroll to bottom when filtered messages count changes
  const filteredMessages = useMemo(() => {
    const out = [];
    for (const m of messages) {
      if (isNoiseMessage(m)) continue;
      const text = (m.text || '').trim();
      const prev = out[out.length - 1];
      if (prev && prev.role === m.role && (prev.text || '').trim() === text) {
        continue;
      }
      out.push(m);
    }
    return out;
  }, [messages]);

  useEffect(() => {
    if (!activeSessionId || !chatScrollRef.current) return;
    chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
  }, [activeSessionId, filteredMessages.length]);

  // Login handler
  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    try {
      if (masterKey) {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ masterKey, deviceName, role: 'mobile' })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '登录失败');
        setToken(data.token);
        setDeviceId(data.deviceId);
        localStorage.setItem('claude_notify_token', data.token);
        localStorage.setItem('claude_notify_device_id', data.deviceId);
        setAuthed(true);
      } else if (pairCode) {
        const res = await fetch('/api/auth/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: pairCode.trim(), deviceName, role: 'mobile' })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '配对失败');
        setToken(data.token);
        setDeviceId(data.deviceId);
        localStorage.setItem('claude_notify_token', data.token);
        localStorage.setItem('claude_notify_device_id', data.deviceId);
        setAuthed(true);
      } else {
        throw new Error('请输入 6 位配对码或 Master Key');
      }
    } catch (err) {
      setLoginError(err.message);
    }
  };

  // Push notifications
  const enablePush = async () => {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        alert('当前浏览器不支持 Web Push 推送');
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        checkPushStatus();
        alert('未授予通知权限');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const keyRes = await fetch('/api/push/vapid-public-key', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!keyRes.ok) {
        throw new Error('获取 VAPID 公钥失败');
      }
      const { publicKey } = await keyRes.json();

      function urlBase64ToUint8Array(base64String) {
        const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
        const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
        const rawData = window.atob(base64);
        const outputArray = new Uint8Array(rawData.length);
        for (let i = 0; i < rawData.length; ++i) {
          outputArray[i] = rawData.charCodeAt(i);
        }
        return outputArray;
      }

      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });

      const subRes = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ subscription, deviceId })
      });
      if (!subRes.ok) {
        throw new Error('保存推送订阅失败');
      }

      setPushStatus('granted');
      alert('推送通知开启成功');
    } catch (e) {
      alert('开启推送失败: ' + e.message);
    }
  };

  const testPush = async () => {
    try {
      const res = await fetch('/api/push/test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('请求失败');
      alert('测试推送请求已发送');
    } catch {
      alert('测试推送失败');
    }
  };

  // Pairing code generation & joining
  const generatePairingCode = async () => {
    try {
      const res = await fetch('/api/auth/pair-code', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        setGeneratedPairCode(data.code);
      } else {
        alert(data.error || '生成配对码失败');
      }
    } catch {
      alert('生成配对码网络异常');
    }
  };

  const joinPairingCode = async () => {
    const code = joinCode.trim();
    if (!code || code.length !== 6) {
      alert('请输入有效的 6 位配对码');
      return;
    }
    try {
      const res = await fetch('/api/auth/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, deviceName: deviceName || 'Mobile Device', role: 'mobile' })
      });
      const data = await res.json();
      if (res.ok) {
        localStorage.setItem('claude_notify_token', data.token);
        localStorage.setItem('claude_notify_device_id', data.deviceId);
        setToken(data.token);
        setDeviceId(data.deviceId);
        setAuthed(true);
        setJoinCode('');
        alert('配对成功');
        loadDevices(data.token);
      } else {
        alert(data.error || '配对失败');
      }
    } catch {
      alert('配对网络异常');
    }
  };

  const revokeDevice = async (id) => {
    if (!confirm('确定要解绑该设备吗？')) return;
    try {
      await fetch(`/api/devices/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      loadDevices();
    } catch {
      alert('解绑失败');
    }
  };

  // Action resolution
  const resolveAction = async (actionId, decision, message = '', answers = undefined) => {
    try {
      const body = { decision, message };
      if (answers !== undefined) {
        body.answers = answers;
      }

      const res = await fetch(`/api/actions/${actionId}/resolve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(body)
      });
      if (res.ok) {
        setActionRemarks((prev) => {
          const next = { ...prev };
          delete next[actionId];
          return next;
        });
        loadActions();
      } else {
        const d = await res.json();
        alert(d.error || '操作失败');
      }
    } catch {
      alert('网络异常');
    }
  };

  // Send chat message
  const sendChatMessage = async () => {
    const text = chatText.trim();
    if (!text || !activeSessionId) return;
    setChatText('');
    try {
      const res = await fetch(`/api/sessions/${activeSessionId}/prompt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ text })
      });
      if (!res.ok) {
        setChatText(text);
        alert('发送消息失败');
        return;
      }
      loadSessionDetail(activeSessionId);
    } catch {
      setChatText(text);
      alert('发送消息失败');
    }
  };

  if (checkingAuth) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#faf9f5' }}>
        <Glass style={{ padding: '24px 32px', borderRadius: '20px', textAlign: 'center' }}>
          <div style={{ fontSize: '15px', fontWeight: 500, color: '#141413' }}>加载中…</div>
        </Glass>
      </div>
    );
  }

  if (!authed) {
    return (
      <div style={{ position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#faf9f5', padding: '16px', overflowY: 'auto' }}>
        <Glass style={{ width: '100%', maxWidth: '400px', padding: '32px 24px', borderRadius: '24px' }}>
          <div style={{ textAlign: 'center', marginBottom: '24px' }}>
            <h1 className="claude-serif" style={{ fontSize: '24px', fontWeight: 600, margin: '0 0 8px 0', color: '#141413', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
              <ClaudeStarIcon />
              <span>Claude Notify</span>
            </h1>
            <p style={{ fontSize: '14px', color: '#6c6a64', margin: 0, lineHeight: 1.45 }}>远程协作与即时审批，连接桌面端与移动端会话。</p>
          </div>

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#3d3d3a', marginBottom: '6px' }}>6 位配对码</label>
              <Input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                value={pairCode}
                onValueChange={setPairCode}
                placeholder="输入 6 位数字配对码"
                style={{ width: '100%', fontSize: '16px' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#3d3d3a', marginBottom: '6px' }}>本机设备名称</label>
              <Input
                type="text"
                value={deviceName}
                onValueChange={setDeviceName}
                placeholder="例如：Duke 的 iPhone"
                style={{ width: '100%', fontSize: '16px' }}
              />
            </div>

            <details style={{ background: 'rgba(255, 255, 255, 0.24)', padding: '12px', borderRadius: '14px', fontSize: '13px' }}>
              <summary style={{ fontWeight: 500, cursor: 'pointer', color: '#3d3d3a' }}>使用管理员密钥（Master Key）登录</summary>
              <div style={{ marginTop: '10px' }}>
                <Input
                  type="password"
                  value={masterKey}
                  onValueChange={setMasterKey}
                  placeholder="输入服务器 MASTER_KEY"
                  style={{ width: '100%', fontSize: '16px' }}
                />
              </div>
            </details>

            {loginError && <div style={{ color: '#c64545', fontSize: '13px', textAlign: 'center' }}>{loginError}</div>}

            <Button variant="glass" type="submit" className="jelly-btn" style={{ width: '100%', height: '44px', fontWeight: 600, color: '#cc785c' }}>
              登录并连接
            </Button>
          </form>
        </Glass>
      </div>
    );
  }

  const desktopOnline = devices.some((d) => d.role === 'desktop' && d.online);
  const hasDesktopDevice = devices.some((d) => d.role === 'desktop');
  const pendingActions = actions.filter((a) => a.status === 'pending');
  const historyActions = actions.filter((a) => a.status !== 'pending').slice(0, 15);

  return (
    <div style={{ position: 'fixed', inset: '0', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: '#faf9f5' }}>
      {/* Top Navigation */}
      <header style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 'max(12px, calc(env(safe-area-inset-top, 0px) + 8px))',
        paddingLeft: '20px',
        paddingRight: '20px',
        paddingBottom: '12px',
        background: 'rgba(250, 249, 245, 0.85)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        zIndex: 30,
        borderBottom: '1px solid rgba(20, 20, 19, 0.07)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, fontSize: '18px', color: '#141413' }}>
          <ClaudeStarIcon />
          <span className="claude-serif">Claude Notify</span>
        </div>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          fontSize: '12px',
          fontWeight: 500,
          padding: '4px 10px',
          borderRadius: '20px',
          background: 'rgba(255, 255, 255, 0.45)',
          border: '1px solid rgba(20, 20, 19, 0.07)',
          color: wsStatus === 'online' ? '#141413' : '#c64545'
        }}>
          <span style={{
            width: '6px',
            height: '6px',
            borderRadius: '50%',
            background: wsStatus === 'online' ? '#5db872' : '#c64545'
          }} />
          {wsStatus === 'online' ? '已连接' : wsStatus === 'connecting' ? '连接中' : '重连中'}
        </div>
      </header>

      {/* Main Content Area */}
      <main style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 84px 16px', position: 'relative' }}>
        {/* Tab 1: Inbox */}
        {tab === 'inbox' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '600px', margin: '0 auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 className="claude-serif" style={{ fontSize: '21px', fontWeight: 600, margin: 0, color: '#141413' }}>审批与选择</h2>
              <Button variant="glass" onClick={() => loadActions()} className="jelly-btn" style={{ padding: '0 14px', fontSize: '13px', color: '#141413' }}>
                刷新
              </Button>
            </div>

            {!hasDesktopDevice && (
              <Glass style={{ padding: '16px', borderRadius: '18px' }}>
                <div style={{ fontWeight: 600, fontSize: '14px', marginBottom: '4px', color: '#141413' }}>未检测到电脑设备</div>
                <div style={{ fontSize: '13px', color: '#6c6a64', lineHeight: 1.45 }}>请前往「设置」页生成配对码并在电脑端绑定，或用 Master Key 登录电脑端。</div>
              </Glass>
            )}

            {hasDesktopDevice && !desktopOnline && (
              <Glass style={{ padding: '12px 14px', borderRadius: '14px' }}>
                <div style={{ color: '#c64545', fontSize: '13px', fontWeight: 500, lineHeight: 1.45 }}>
                  提示：所有配对的电脑当前均处于离线状态，指令可能无法及时送达。
                </div>
              </Glass>
            )}

            {pendingActions.length === 0 ? (
              <Glass style={{ padding: '40px 20px', textAlign: 'center', borderRadius: '20px' }}>
                <div style={{ color: '#6c6a64', fontSize: '14px' }}>当前没有需要审批的待处理事项</div>
              </Glass>
            ) : (
              pendingActions.map((act) => {
                const questions = act.payload?.questions || [];
                const isQuestion =
                  act.type === 'question' ||
                  act.type === 'AskUserQuestion' ||
                  act.tool_name === 'AskUserQuestion' ||
                  questions.length > 0;
                const commandText = act.payload?.command || act.payload?.tool_input?.command || '';
                const toolInputDetail =
                  !commandText && act.payload?.tool_input && typeof act.payload.tool_input === 'object' && Object.keys(act.payload.tool_input).length > 0
                    ? JSON.stringify(act.payload.tool_input, null, 2)
                    : '';
                const currentRemarks = actionRemarks[act.id] || '';

                return (
                  <Glass key={act.id} style={{ padding: '18px', borderRadius: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                      <div>
                        <span style={{
                          fontSize: '11px',
                          fontWeight: 600,
                          padding: '3px 8px',
                          borderRadius: '6px',
                          background: 'rgba(204, 120, 92, 0.12)',
                          color: '#a9583e'
                        }}>
                          {isQuestion ? '用户选择题' : (act.tool_name ? `权限 · ${act.tool_name}` : '权限审批')}
                        </span>
                        <div style={{ fontSize: '12px', color: '#6c6a64', marginTop: '6px' }}>
                          设备: {act.device_name || 'Desktop'} · {formatTime(act.created_at)}
                        </div>
                      </div>
                      {act.cwd && (
                        <div style={{
                          fontSize: '11px',
                          fontFamily: 'JetBrains Mono',
                          color: '#3d3d3a',
                          background: 'rgba(20, 20, 19, 0.05)',
                          padding: '2px 6px',
                          borderRadius: '6px',
                          maxWidth: '170px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}>
                          {act.cwd}
                        </div>
                      )}
                    </div>

                    {act.title && (
                      <div style={{ fontSize: '15px', fontWeight: 600, color: '#141413', lineHeight: 1.4 }}>
                        {act.title}
                      </div>
                    )}

                    {act.summary && (
                      <div style={{ fontSize: '13.5px', color: '#3d3d3a', lineHeight: 1.45, wordBreak: 'break-word' }}>
                        {act.summary}
                      </div>
                    )}

                    {(commandText || toolInputDetail) && (
                      <div style={{
                        background: '#181715',
                        color: '#faf9f5',
                        padding: '12px',
                        borderRadius: '12px',
                        fontSize: '12.5px',
                        fontFamily: 'JetBrains Mono',
                        overflowX: 'auto',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word'
                      }}>
                        {commandText || toolInputDetail}
                      </div>
                    )}

                    {isQuestion && questions.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '2px' }}>
                        {questions.map((q, qIndex) => {
                          const qKey = q.question || q.header || String(qIndex);
                          const currentVal = selectedAnswers[act.id]?.[qKey] || '';
                          return (
                            <div key={qIndex} style={{ background: 'rgba(255, 255, 255, 0.28)', padding: '12px', borderRadius: '14px', border: '1px solid rgba(20, 20, 19, 0.07)' }}>
                              {q.header && (
                                <div style={{ fontSize: '11px', fontWeight: 600, color: '#6c6a64', marginBottom: '4px' }}>
                                  {q.header}
                                </div>
                              )}
                              <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#141413', marginBottom: '8px', lineHeight: 1.4 }}>
                                {q.question}
                              </div>
                              {Array.isArray(q.options) && q.options.length > 0 ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                  {q.options.map((opt, oIndex) => {
                                    const optLabel = typeof opt === 'string' ? opt : (opt?.label ?? opt?.value ?? String(opt));
                                    const optDesc = typeof opt === 'object' && opt !== null ? opt.description : '';
                                    const isSelected = currentVal === optLabel;
                                    return (
                                      <Button
                                        key={oIndex}
                                        variant="glass"
                                        className="jelly-btn"
                                        onClick={() => {
                                          setSelectedAnswers((prev) => ({
                                            ...prev,
                                            [act.id]: { ...(prev[act.id] || {}), [qKey]: optLabel }
                                          }));
                                        }}
                                        style={{
                                          height: 'auto',
                                          minHeight: '36px',
                                          padding: '8px 12px',
                                          justifyContent: 'flex-start',
                                          textAlign: 'left',
                                          whiteSpace: 'normal',
                                          color: isSelected ? '#a9583e' : '#141413',
                                          fontWeight: isSelected ? 600 : 400,
                                          border: isSelected ? '1px solid rgba(204, 120, 92, 0.45)' : '1px solid rgba(20, 20, 19, 0.07)',
                                          background: isSelected ? 'rgba(255, 255, 255, 0.56)' : undefined
                                        }}
                                      >
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', width: '100%' }}>
                                          <div style={{ fontSize: '13px', lineHeight: 1.35 }}>
                                            {isSelected ? `● ${optLabel}` : optLabel}
                                          </div>
                                          {optDesc && (
                                            <div style={{ fontSize: '11.5px', color: '#6c6a64', fontWeight: 400, lineHeight: 1.35 }}>
                                              {optDesc}
                                            </div>
                                          )}
                                        </div>
                                      </Button>
                                    );
                                  })}
                                </div>
                              ) : (
                                <Input
                                  type="text"
                                  placeholder="请输入您的回答..."
                                  value={currentVal}
                                  onValueChange={(val) => {
                                    setSelectedAnswers((prev) => ({
                                      ...prev,
                                      [act.id]: { ...(prev[act.id] || {}), [qKey]: val }
                                    }));
                                  }}
                                  style={{ width: '100%', fontSize: '14px' }}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div>
                      <Input
                        type="text"
                        placeholder="可选备注说明..."
                        value={currentRemarks}
                        onValueChange={(val) => {
                          setActionRemarks((prev) => ({ ...prev, [act.id]: val }));
                        }}
                        style={{ width: '100%', fontSize: '13px' }}
                      />
                    </div>

                    <div style={{ display: 'flex', gap: '8px', marginTop: '2px' }}>
                      {isQuestion ? (
                        <Button
                          variant="glass"
                          className="jelly-btn"
                          onClick={() => resolveAction(act.id, 'answer', currentRemarks, selectedAnswers[act.id] || {})}
                          style={{ flex: 2, height: '40px', color: '#cc785c', fontWeight: 600 }}
                        >
                          提交选择
                        </Button>
                      ) : (
                        <>
                          <Button
                            variant="glass"
                            className="jelly-btn"
                            onClick={() => resolveAction(act.id, 'allow', currentRemarks)}
                            style={{ flex: 1, height: '40px', color: '#cc785c', fontWeight: 600 }}
                          >
                            允许
                          </Button>
                          <Button
                            variant="glass"
                            className="jelly-btn"
                            onClick={() => resolveAction(act.id, 'deny', currentRemarks)}
                            style={{ flex: 1, height: '40px', color: '#c64545', fontWeight: 600 }}
                          >
                            拒绝
                          </Button>
                        </>
                      )}
                      <Button
                        variant="glass"
                        className="jelly-btn"
                        onClick={() => resolveAction(act.id, 'desktop', currentRemarks)}
                        style={{ flex: 1, height: '40px', color: '#3d3d3a', fontWeight: 500 }}
                      >
                        回电脑
                      </Button>
                    </div>
                  </Glass>
                );
              })
            )}

            {historyActions.length > 0 && (
              <div style={{ marginTop: '12px' }}>
                <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#6c6a64', marginBottom: '10px' }}>最近处理历史</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {historyActions.map((act) => (
                    <Glass key={act.id} style={{ padding: '12px 16px', borderRadius: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: 0.9 }}>
                      <div style={{ overflow: 'hidden', paddingRight: '10px' }}>
                        <div style={{ fontSize: '13px', fontWeight: 500, color: '#141413', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {act.summary || act.title}
                        </div>
                        <div style={{ fontSize: '11px', color: '#6c6a64', marginTop: '2px' }}>
                          {formatTime(act.created_at)}
                        </div>
                      </div>
                      <span style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        padding: '3px 8px',
                        borderRadius: '6px',
                        background: 'rgba(20, 20, 19, 0.05)',
                        color: isNegativeStatus(act) ? '#c64545' : '#3d3d3a',
                        flexShrink: 0
                      }}>
                        {getActionDecisionLabel(act)}
                      </span>
                    </Glass>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Sessions */}
        {tab === 'sessions' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '600px', margin: '0 auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 className="claude-serif" style={{ fontSize: '21px', fontWeight: 600, margin: 0, color: '#141413' }}>实时对话</h2>
              <Button variant="glass" onClick={() => loadSessions()} className="jelly-btn" style={{ padding: '0 14px', fontSize: '13px', color: '#141413' }}>
                刷新
              </Button>
            </div>

            {sessions.length === 0 ? (
              <Glass style={{ padding: '40px 20px', textAlign: 'center', borderRadius: '20px' }}>
                <div style={{ color: '#6c6a64', fontSize: '14px' }}>暂无会话记录</div>
              </Glass>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {sessions.map((s) => (
                  <Glass
                    key={s.id}
                    onClick={() => setActiveSessionId(s.id)}
                    style={{ padding: '16px', borderRadius: '18px', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '6px' }}
                    className="jelly-btn"
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '14.5px', fontWeight: 600, color: '#141413', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {s.title || `会话 #${String(s.id).substring(0, 6)}`}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                        {s.pendingActionsCount > 0 && (
                          <span style={{ fontSize: '11px', fontWeight: 600, padding: '2px 7px', borderRadius: '10px', background: 'rgba(20, 20, 19, 0.06)', color: '#c64545' }}>
                            {s.pendingActionsCount} 待审批
                          </span>
                        )}
                        <span style={{ fontSize: '11px', color: '#6c6a64' }}>
                          {formatTime(s.updated_at || s.created_at)}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {s.device_name && (
                        <span style={{ fontSize: '11px', color: '#6c6a64' }}>{s.device_name}</span>
                      )}
                      {s.cwd && (
                        <div style={{ fontSize: '11px', fontFamily: 'JetBrains Mono', color: '#3d3d3a', background: 'rgba(20, 20, 19, 0.05)', padding: '2px 6px', borderRadius: '5px', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {s.cwd}
                        </div>
                      )}
                    </div>

                    {s.lastMessage?.text && (
                      <div style={{ fontSize: '12.5px', color: '#6c6a64', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {s.lastMessage.role === 'user' ? '您: ' : ''}{s.lastMessage.text}
                      </div>
                    )}
                  </Glass>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Settings */}
        {tab === 'settings' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '600px', margin: '0 auto' }}>
            <h2 className="claude-serif" style={{ fontSize: '21px', fontWeight: 600, margin: 0, color: '#141413' }}>设置与设备</h2>

            <Glass style={{ padding: '18px', borderRadius: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#6c6a64', letterSpacing: '0.5px' }}>NOTIFICATIONS</div>
              <div style={{ fontSize: '16px', fontWeight: 600, color: '#141413' }}>iPhone 锁屏推送</div>
              <div style={{ fontSize: '13px', color: pushStatus === 'denied' ? '#c64545' : '#3d3d3a' }}>
                {pushStatus === 'granted'
                  ? '推送通知权限已授权'
                  : pushStatus === 'denied'
                    ? '推送通知权限被拒绝'
                    : pushStatus === 'unsupported'
                      ? '当前环境不支持 Web Push'
                      : '当前浏览器通知状态未开启'}
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button variant="glass" onClick={enablePush} className="jelly-btn" style={{ flex: 1, height: '40px', fontWeight: 600, color: '#cc785c' }}>
                  开启推送通知
                </Button>
                <Button variant="glass" onClick={testPush} className="jelly-btn" style={{ flex: 1, height: '40px', fontWeight: 600, color: '#3d3d3a' }}>
                  发送测试推送
                </Button>
              </div>
            </Glass>

            <Glass style={{ padding: '18px', borderRadius: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#6c6a64', letterSpacing: '0.5px' }}>PAIRING</div>
              <div style={{ fontSize: '16px', fontWeight: 600, color: '#141413' }}>配对新设备</div>
              <div style={{ fontSize: '13px', color: '#6c6a64', lineHeight: 1.45 }}>生成 6 位一次性配对码（5 分钟有效），用于在电脑或新手机上快速接入。</div>
              <Button variant="glass" onClick={generatePairingCode} className="jelly-btn" style={{ height: '42px', fontWeight: 600, color: '#141413' }}>
                生成 6 位配对码
              </Button>
              {generatedPairCode && (
                <div style={{
                  textAlign: 'center',
                  fontSize: '28px',
                  fontWeight: 700,
                  fontFamily: 'JetBrains Mono',
                  letterSpacing: '6px',
                  padding: '12px',
                  background: 'rgba(255, 255, 255, 0.45)',
                  borderRadius: '14px',
                  color: '#cc785c'
                }}>
                  {generatedPairCode}
                </div>
              )}

              <div style={{ borderTop: '1px solid rgba(20, 20, 19, 0.07)', paddingTop: '12px', marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label style={{ fontSize: '13px', fontWeight: 500, color: '#3d3d3a' }}>输入 6 位配对码绑定设备</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <Input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={joinCode}
                    onValueChange={setJoinCode}
                    placeholder="例如 849201"
                    style={{ flex: 1, fontSize: '16px' }}
                  />
                  <Button variant="glass" onClick={joinPairingCode} className="jelly-btn" style={{ padding: '0 18px', fontWeight: 600, color: '#cc785c' }}>
                    配对
                  </Button>
                </div>
              </div>
            </Glass>

            <Glass style={{ padding: '18px', borderRadius: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#6c6a64', letterSpacing: '0.5px' }}>DEVICES</div>
              <div style={{ fontSize: '16px', fontWeight: 600, color: '#141413' }}>已配对设备</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {devices.map((d) => (
                  <div key={d.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: '12px', background: 'rgba(255, 255, 255, 0.28)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      <span style={{
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        flexShrink: 0,
                        background: d.online ? '#5db872' : '#b5b1a8'
                      }} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '13px', fontWeight: 600, color: '#141413', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {d.name || d.id} ({d.role})
                        </div>
                        <div style={{ fontSize: '11px', color: '#6c6a64' }}>
                          最后活跃: {formatTime(d.last_seen) || '未知'}
                        </div>
                      </div>
                    </div>
                    {d.id !== deviceId && (
                      <Button variant="glass" onClick={() => revokeDevice(d.id)} className="jelly-btn" style={{ padding: '0 10px', fontSize: '11px', color: '#c64545', flexShrink: 0 }}>
                        解绑
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </Glass>

            <Button variant="glass" onClick={handleLogout} className="jelly-btn" style={{ height: '44px', fontWeight: 600, color: '#c64545', marginBottom: '20px' }}>
              退出登录 / 解绑当前手机
            </Button>
          </div>
        )}
      </main>

      {/* Fullscreen Session Detail Modal */}
      {activeSessionId && (
        <div style={{ position: 'fixed', inset: 0, background: '#faf9f5', zIndex: 50, display: 'flex', flexDirection: 'column' }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            paddingTop: 'max(12px, calc(env(safe-area-inset-top, 0px) + 8px))',
            paddingLeft: '16px',
            paddingRight: '16px',
            paddingBottom: '12px',
            background: 'rgba(250, 249, 245, 0.9)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            borderBottom: '1px solid rgba(20, 20, 19, 0.07)'
          }}>
            <Button variant="glass" onClick={() => setActiveSessionId(null)} className="jelly-btn" icon={<BackIcon />} style={{ padding: '0 12px', fontSize: '13px', color: '#141413', flexShrink: 0 }}>
              返回
            </Button>
            <div style={{ overflow: 'hidden', minWidth: 0 }}>
              <div style={{ fontSize: '15px', fontWeight: 600, color: '#141413', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {sessionDetail?.title || '会话详情'}
              </div>
              <div style={{ fontSize: '11px', color: '#6c6a64', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {sessionDetail?.cwd || ''}
              </div>
            </div>
          </div>

          <div ref={chatScrollRef} style={{ flex: 1, overflowY: 'auto', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {filteredMessages.length === 0 ? (
              <Glass style={{ padding: '28px 16px', borderRadius: '18px', textAlign: 'center', color: '#6c6a64', fontSize: '13.5px' }}>
                暂无对话消息
              </Glass>
            ) : (
              filteredMessages.map((m, idx) => {
                const isUser = m.role === 'user';
                return (
                  <div key={m.id || idx} style={{ display: 'flex', justifyContent: isUser ? 'flex-end' : 'flex-start' }}>
                    <Glass style={{
                      maxWidth: '86%',
                      padding: '12px 16px',
                      borderRadius: '18px',
                      background: isUser ? 'rgba(255, 255, 255, 0.48)' : undefined
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
                        <span style={{ fontSize: '11px', fontWeight: 600, color: isUser ? '#cc785c' : '#6c6a64' }}>
                          {isUser ? '您' : (m.tool_name ? `Claude · ${m.tool_name}` : 'Claude')}
                        </span>
                        {m.timestamp && (
                          <span style={{ fontSize: '10.5px', color: '#6c6a64' }}>
                            {formatTime(m.timestamp)}
                          </span>
                        )}
                      </div>
                      <div
                        className="md-body"
                        dangerouslySetInnerHTML={{ __html: renderMarkdown(m.text || '') }}
                      />
                    </Glass>
                  </div>
                );
              })
            )}
          </div>

          <div style={{
            padding: '12px 16px',
            paddingBottom: 'max(12px, calc(env(safe-area-inset-bottom, 0px) + 8px))',
            background: 'rgba(250, 249, 245, 0.9)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            borderTop: '1px solid rgba(20, 20, 19, 0.07)',
            display: 'flex',
            gap: '8px',
            alignItems: 'center'
          }}>
            <Input
              type="text"
              value={chatText}
              onValueChange={setChatText}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
                  sendChatMessage();
                }
              }}
              placeholder="输入指令直接发给电脑上的 Claude..."
              style={{ flex: 1, fontSize: '16px' }}
            />
            <Button variant="glass" onClick={sendChatMessage} className="jelly-btn" style={{ padding: '0 18px', height: '38px', fontWeight: 600, color: '#cc785c', flexShrink: 0 }}>
              发送
            </Button>
          </div>
        </div>
      )}

      {/* Bottom Navigation using Official TabBar */}
      <div style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 'max(6px, calc(env(safe-area-inset-bottom, 0px) - 28px))',
        display: 'flex',
        justifyContent: 'center',
        padding: '0 16px',
        pointerEvents: 'none',
        zIndex: 40
      }}>
        <TabBar
          items={[
            { value: 'inbox', label: '审批', icon: <InboxIcon /> },
            { value: 'sessions', label: '对话', icon: <ChatIcon /> },
            { value: 'settings', label: '设置', icon: <SettingsIcon /> }
          ]}
          value={tab}
          onValueChange={setTab}
          style={{ pointerEvents: 'auto' }}
        />
      </div>
    </div>
  );
}
