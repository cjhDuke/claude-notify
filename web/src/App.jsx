import React, { useState, useEffect, useRef } from 'react';
import { Button, Glass, TabBar, Input } from 'glisse';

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

  // Action modal state (for detailed view or answering AskUserQuestion)
  const [selectedAction, setSelectedAction] = useState(null);
  const [actionRemarks, setActionRemarks] = useState('');
  const [selectedAnswers, setSelectedAnswers] = useState({});

  // Settings pairing state
  const [generatedPairCode, setGeneratedPairCode] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [pushStatus, setPushStatus] = useState('checking');

  const wsRef = useRef(null);

  // 1. Initial Auth Check & Service Worker
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
      navigator.serviceWorker.addEventListener('message', (event) => {
        const data = event.data;
        if (data && data.type === 'NAVIGATE') {
          if (data.actionId) {
            setTab('inbox');
            fetchActions().then(() => {
              // open action if found
            });
          } else if (data.sessionId) {
            setTab('sessions');
            setActiveSessionId(data.sessionId);
          }
        }
      });
    }

    const urlParams = new URLSearchParams(window.location.search);
    const actionParam = urlParams.get('action');
    const sessionParam = urlParams.get('session');

    if (token) {
      fetch('/api/devices', { headers: { 'Authorization': `Bearer ${token}` } })
        .then(res => {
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
          setAuthed(true); // offline fallback
          setCheckingAuth(false);
        });
    } else {
      setCheckingAuth(false);
    }
  }, []);

  const handleLogout = () => {
    localStorage.removeItem('claude_notify_token');
    localStorage.removeItem('claude_notify_device_id');
    setToken('');
    setDeviceId('');
    setAuthed(false);
    if (wsRef.current) wsRef.current.close();
  };

  // 2. WebSocket & Data Polling
  useEffect(() => {
    if (!authed || !token) return;

    loadAllData();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?token=${token}&role=mobile&deviceId=${deviceId}&deviceName=${encodeURIComponent(deviceName)}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => setWsStatus('online');
    ws.onclose = () => {
      setWsStatus('offline');
      setTimeout(() => {
        if (token && authed) {
          // Reconnect logic handled by effect re-running or reconnect timer
        }
      }, 3000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'action_created' || msg.type === 'action_resolved') {
          loadActions();
        } else if (msg.type === 'session_updated') {
          loadSessions();
          if (activeSessionId && msg.sessionId === activeSessionId) {
            loadSessionDetail(activeSessionId);
          }
        } else if (msg.type === 'devices_updated') {
          loadDevices();
        } else if (msg.type === 'notification') {
          loadActions();
          loadSessions();
        }
      } catch (e) {
        console.error('WS message error:', e);
      }
    };

    return () => {
      ws.close();
    };
  }, [authed, token, activeSessionId]);

  const loadAllData = () => {
    loadActions();
    loadSessions();
    loadDevices();
    checkPushStatus();
  };

  const loadActions = async () => {
    try {
      const res = await fetch('/api/actions', { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setActions(data.actions || []);
      }
    } catch (e) { console.error(e); }
  };

  const loadSessions = async () => {
    try {
      const res = await fetch('/api/sessions', { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setSessions(data.sessions || []);
      }
    } catch (e) { console.error(e); }
  };

  const loadDevices = async () => {
    try {
      const res = await fetch('/api/devices', { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setDevices(data.devices || []);
      }
    } catch (e) { console.error(e); }
  };

  // Active Session Detail Loading
  useEffect(() => {
    if (!activeSessionId || !token) return;
    loadSessionDetail(activeSessionId);
    const interval = setInterval(() => loadSessionDetail(activeSessionId), 3000);
    return () => clearInterval(interval);
  }, [activeSessionId, token]);

  const loadSessionDetail = async (id) => {
    try {
      const res = await fetch(`/api/sessions/${id}`, { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setSessionDetail(data.session);
        setMessages(data.messages || []);
        setTimeout(() => {
          if (chatScrollRef.current) {
            chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
          }
        }, 50);
      }
    } catch (e) { console.error(e); }
  };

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
          body: JSON.stringify({ code: pairCode, deviceName, role: 'mobile' })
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
  const checkPushStatus = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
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

  const enablePush = async () => {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        alert('未授予定向通知权限');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const keyRes = await fetch('/api/push/vapid-public-key');
      const { publicKey } = await keyRes.json();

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

      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });

      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(subscription)
      });

      setPushStatus('granted');
      alert('推送通知开启成功！');
    } catch (e) {
      alert('开启推送失败: ' + e.message);
    }
  };

  const testPush = async () => {
    try {
      await fetch('/api/push/test', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      alert('测试推送请求已发送');
    } catch (e) {
      alert('测试推送失败');
    }
  };

  // Pairing code generation & joining
  const generatePairingCode = async () => {
    try {
      const res = await fetch('/api/auth/pair-code', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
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
    if (!joinCode || joinCode.length !== 6) {
      alert('请输入有效的 6 位配对码');
      return;
    }
    try {
      const res = await fetch('/api/auth/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: joinCode, deviceName: 'iPhone Linked', role: 'mobile' })
      });
      const data = await res.json();
      if (res.ok) {
        alert('配对成功！');
        setJoinCode('');
        loadDevices();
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
        headers: { 'Authorization': `Bearer ${token}` }
      });
      loadDevices();
    } catch {
      alert('解绑失败');
    }
  };

  // Action resolution
  const resolveAction = async (actionId, decision, remarks = '', extraData = null) => {
    try {
      const body = { decision, remarks };
      if (extraData) body.extraData = extraData;

      const res = await fetch(`/api/actions/${actionId}/resolve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(body)
      });
      if (res.ok) {
        setSelectedAction(null);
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
    if (!chatText.trim() || !activeSessionId) return;
    const text = chatText.trim();
    setChatText('');
    try {
      await fetch(`/api/sessions/${activeSessionId}/prompt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ prompt: text })
      });
      loadSessionDetail(activeSessionId);
    } catch {
      alert('发送消息失败');
    }
  };

  // Filtering messages for session detail
  const filteredMessages = messages.filter(m => {
    const role = m.role;
    const content = m.content || '';
    if (role === 'system' && (content.includes('task-notification') || content.includes('system-reminder') || content.includes('Workflow authoring reference') || content.includes('[Tool Result:'))) {
      return false;
    }
    if (!content.trim()) return false;
    return true;
  });

  if (checkingAuth) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#f2f2f5' }}>
        <Glass style={{ padding: '24px 32px', textAlign: 'center' }}>
          <div style={{ fontSize: '15px', fontWeight: 500, color: '#1c1c1e' }}>加载中…</div>
        </Glass>
      </div>
    );
  }

  if (!authed) {
    return (
      <div style={{ position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f2f2f5', padding: '16px', overflowY: 'auto' }}>
        <Glass style={{ width: '100%', maxWidth: '400px', padding: '32px 24px', borderRadius: '24px' }}>
          <div style={{ textAlign: 'center', marginBottom: '24px' }}>
            <h1 style={{ fontSize: '22px', fontWeight: 600, margin: '0 0 8px 0', color: '#1c1c1e' }}>Claude Notify</h1>
            <p style={{ fontSize: '14px', color: '#6e6e73', margin: 0, lineHeight: 1.4 }}>远程协作与即时审批，享受通透无色液态玻璃体验。</p>
          </div>

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#3a3a3c', marginBottom: '6px' }}>6 位配对码</label>
              <Input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                value={pairCode}
                onChange={e => setPairCode(e.target.value)}
                placeholder="输入 6 位数字配对码"
                style={{ width: '100%', fontSize: '16px' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: '#3a3a3c', marginBottom: '6px' }}>本机设备名称</label>
              <Input
                type="text"
                value={deviceName}
                onChange={e => setDeviceName(e.target.value)}
                placeholder="例如：Duke 的 iPhone"
                style={{ width: '100%', fontSize: '16px' }}
              />
            </div>

            <details style={{ background: 'rgba(255,255,255,0.2)', padding: '12px', borderRadius: '12px', fontSize: '13px' }}>
              <summary style={{ fontWeight: 500, cursor: 'pointer', color: '#3a3a3c' }}>使用管理员密钥（Master Key）登录</summary>
              <div style={{ marginTop: '10px' }}>
                <Input
                  type="password"
                  value={masterKey}
                  onChange={e => setMasterKey(e.target.value)}
                  placeholder="输入服务器 MASTER_KEY"
                  style={{ width: '100%', fontSize: '16px' }}
                />
              </div>
            </details>

            {loginError && <div style={{ color: '#ff3b30', fontSize: '13px', textAlign: 'center' }}>{loginError}</div>}

            <Button variant="glass" type="submit" className="jelly-btn" style={{ width: '100%', padding: '14px', fontWeight: 600, background: 'rgba(255,255,255,0.52)', borderRadius: '14px' }}>
              登录并连接
            </Button>
          </form>
        </Glass>
      </div>
    );
  }

  const desktopOnline = devices.some(d => d.role === 'desktop' && d.online);
  const hasDesktopDevice = devices.some(d => d.role === 'desktop');
  const pendingActions = actions.filter(a => a.status === 'pending');
  const historyActions = actions.filter(a => a.status !== 'pending').slice(0, 15);

  return (
    <div style={{ position: 'fixed', inset: '0', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: '#f2f2f5' }}>
      {/* Top Navigation */}
      <header style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 'max(12px, calc(env(safe-area-inset-top, 0px) + 8px))',
        paddingLeft: '20px',
        paddingRight: '20px',
        paddingBottom: '12px',
        background: 'rgba(242, 242, 245, 0.8)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        zIndex: 30,
        borderBottom: '1px solid rgba(0,0,0,0.04)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, fontSize: '17px', color: '#1c1c1e' }}>
          <span>Claude Notify</span>
        </div>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          fontSize: '12px',
          fontWeight: 500,
          padding: '4px 10px',
          borderRadius: '20px',
          background: wsStatus === 'online' ? 'rgba(52, 199, 89, 0.15)' : 'rgba(255, 59, 48, 0.15)',
          color: wsStatus === 'online' ? '#248a3d' : '#d70015'
        }}>
          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: wsStatus === 'online' ? '#34c759' : '#ff3b30' }}></span>
          {wsStatus === 'online' ? '已连接' : '重连中'}
        </div>
      </header>

      {/* Main Content Area */}
      <main style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 90px 16px', position: 'relative' }}>
        {/* Tab 1: Inbox */}
        {tab === 'inbox' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '600px', margin: '0 auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ fontSize: '20px', fontWeight: 600, margin: 0, color: '#1c1c1e' }}>审批与选择</h2>
              <Button variant="glass" onClick={loadActions} className="jelly-btn" style={{ padding: '6px 12px', fontSize: '13px' }}>刷新</Button>
            </div>

            {!hasDesktopDevice && (
              <Glass style={{ padding: '16px', borderRadius: '16px', background: 'rgba(255, 204, 0, 0.15)', border: '1px solid rgba(255, 204, 0, 0.3)' }}>
                <div style={{ fontWeight: 600, fontSize: '14px', marginBottom: '4px' }}>未检测到电脑设备</div>
                <div style={{ fontSize: '13px', color: '#6e6e73' }}>请前往「设置」页生成配对码并在电脑端绑定，或用 Master Key 登录电脑端。</div>
              </Glass>
            )}

            {hasDesktopDevice && !desktopOnline && (
              <div style={{ padding: '10px 14px', borderRadius: '12px', background: 'rgba(255, 59, 48, 0.1)', color: '#d70015', fontSize: '13px', fontWeight: 500 }}>
                ⚠️ 提示：所有配对的电脑当前均处于离线状态，指令可能无法及时送达。
              </div>
            )}

            {pendingActions.length === 0 ? (
              <Glass style={{ padding: '40px 20px', textAlign: 'center', borderRadius: '20px' }}>
                <div style={{ color: '#8e8e93', fontSize: '14px' }}>当前没有需要审批的待处理事项 🎉</div>
              </Glass>
            ) : (
              pendingActions.map(act => (
                <Glass key={act.id} style={{ padding: '18px', borderRadius: '20px', display: 'flex', flexDirection: 'column', gap: '12px', background: 'var(--lg-glass)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <span style={{ fontSize: '12px', fontWeight: 600, padding: '2px 8px', borderRadius: '6px', background: 'rgba(0,122,255,0.12)', color: '#007aff' }}>
                        {act.type === 'AskUserQuestion' ? '用户选择题' : '权限审批'}
                      </span>
                      <div style={{ fontSize: '12px', color: '#8e8e93', marginTop: '4px' }}>设备: {act.deviceName || 'Desktop'} · {new Date(act.createdAt).toLocaleTimeString()}</div>
                    </div>
                    {act.cwd && <div style={{ fontSize: '11px', fontFamily: 'JetBrains Mono', color: '#6e6e73', background: 'rgba(0,0,0,0.05)', padding: '2px 6px', borderRadius: '4px', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{act.cwd}</div>}
                  </div>

                  <div style={{ fontSize: '15px', fontWeight: 600, color: '#1c1c1e', lineHeight: 1.4 }}>{act.summary || act.prompt}</div>

                  {act.command && (
                    <div style={{ background: '#181715', color: '#f2f2f7', padding: '12px', borderRadius: '12px', fontSize: '13px', fontFamily: 'JetBrains Mono', overflowX: 'auto', whiteSpace: 'pre-wrap' }}>
                      {act.command}
                    </div>
                  )}

                  {act.type === 'AskUserQuestion' && act.questions && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '4px' }}>
                      {act.questions.map((q, qIndex) => (
                        <div key={qIndex} style={{ background: 'rgba(255,255,255,0.4)', padding: '12px', borderRadius: '12px' }}>
                          <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>{q.question}</div>
                          {q.options ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                              {q.options.map((opt, oIndex) => {
                                const isSelected = selectedAnswers[act.id]?.[qIndex] === opt;
                                return (
                                  <Button
                                    key={oIndex}
                                    variant="glass"
                                    onClick={() => {
                                      setSelectedAnswers({
                                        ...selectedAnswers,
                                        [act.id]: { ...(selectedAnswers[act.id] || {}), [qIndex]: opt }
                                      });
                                    }}
                                    style={{
                                      justifyContent: 'flex-start',
                                      padding: '8px 12px',
                                      fontSize: '13px',
                                      background: isSelected ? 'rgba(0,122,255,0.2)' : 'rgba(255,255,255,0.3)',
                                      borderColor: isSelected ? '#007aff' : 'transparent'
                                    }}
                                  >
                                    {opt}
                                  </Button>
                                );
                              })}
                            </div>
                          ) : (
                            <Input
                              type="text"
                              placeholder="请输入您的回答..."
                              value={selectedAnswers[act.id]?.[qIndex] || ''}
                              onChange={e => {
                                setSelectedAnswers({
                                  ...selectedAnswers,
                                  [act.id]: { ...(selectedAnswers[act.id] || {}), [qIndex]: e.target.value }
                                });
                              }}
                              style={{ width: '100%', fontSize: '14px', background: 'rgba(255,255,255,0.5)' }}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <div>
                    <Input
                      type="text"
                      placeholder="可选备注说明..."
                      value={actionRemarks}
                      onChange={e => setActionRemarks(e.target.value)}
                      style={{ width: '100%', fontSize: '13px', background: 'rgba(255,255,255,0.32)' }}
                    />
                  </div>

                  <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                    {act.type === 'AskUserQuestion' ? (
                      <Button
                        variant="glass"
                        className="jelly-btn"
                        onClick={() => resolveAction(act.id, 'submit', actionRemarks, selectedAnswers[act.id])}
                        style={{ flex: 2, background: 'rgba(0,122,255,0.25)', color: '#007aff', fontWeight: 600, padding: '10px' }}
                      >
                        提交选择
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="glass"
                          className="jelly-btn"
                          onClick={() => resolveAction(act.id, 'allow', actionRemarks)}
                          style={{ flex: 1, background: 'rgba(52,199,89,0.25)', color: '#248a3d', fontWeight: 600, padding: '10px' }}
                        >
                          允许
                        </Button>
                        <Button
                          variant="glass"
                          className="jelly-btn"
                          onClick={() => resolveAction(act.id, 'deny', actionRemarks)}
                          style={{ flex: 1, background: 'rgba(255,59,48,0.2)', color: '#d70015', fontWeight: 600, padding: '10px' }}
                        >
                          拒绝
                        </Button>
                      </>
                    )}
                    <Button
                      variant="glass"
                      className="jelly-btn"
                      onClick={() => resolveAction(act.id, 'back_to_computer', actionRemarks)}
                      style={{ flex: 1, background: 'rgba(255,204,0,0.25)', color: '#8a6d00', fontWeight: 600, padding: '10px' }}
                    >
                      回电脑
                    </Button>
                  </div>
                </Glass>
              ))
            )}

            {historyActions.length > 0 && (
              <div style={{ marginTop: '16px' }}>
                <h3 style={{ fontSize: '15px', fontWeight: 600, color: '#6e6e73', marginBottom: '10px' }}>最近处理历史</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {historyActions.map(act => (
                    <Glass key={act.id} style={{ padding: '12px 16px', borderRadius: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: 0.85 }}>
                      <div style={{ overflow: 'hidden', paddingRight: '8px' }}>
                        <div style={{ fontSize: '13px', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{act.summary || act.prompt}</div>
                        <div style={{ fontSize: '11px', color: '#8e8e93', marginTop: '2px' }}>{new Date(act.createdAt).toLocaleTimeString()}</div>
                      </div>
                      <span style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        padding: '2px 8px',
                        borderRadius: '6px',
                        background: act.status === 'allow' || act.status === 'resolved' ? 'rgba(52, 199, 89, 0.15)' : 'rgba(255, 59, 48, 0.15)',
                        color: act.status === 'allow' || act.status === 'resolved' ? '#248a3d' : '#d70015',
                        flexShrink: 0
                      }}>
                        {act.status}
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
              <h2 style={{ fontSize: '20px', fontWeight: 600, margin: 0, color: '#1c1c1e' }}>实时对话</h2>
              <Button variant="glass" onClick={loadSessions} className="jelly-btn" style={{ padding: '6px 12px', fontSize: '13px' }}>刷新</Button>
            </div>

            {sessions.length === 0 ? (
              <Glass style={{ padding: '40px 20px', textAlign: 'center', borderRadius: '20px' }}>
                <div style={{ color: '#8e8e93', fontSize: '14px' }}>暂无会话记录</div>
              </Glass>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {sessions.map(s => (
                  <Glass
                    key={s.id}
                    onClick={() => setActiveSessionId(s.id)}
                    style={{ padding: '16px', borderRadius: '18px', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '6px', background: 'var(--lg-glass)' }}
                    className="jelly-btn"
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '14px', fontWeight: 600, color: '#1c1c1e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '240px' }}>
                        {s.title || `会话 #${s.id.substring(0, 6)}`}
                      </span>
                      <span style={{ fontSize: '11px', color: '#8e8e93' }}>{new Date(s.updatedAt || s.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    {s.cwd && <div style={{ fontSize: '11px', fontFamily: 'JetBrains Mono', color: '#007aff', background: 'rgba(0,122,255,0.08)', padding: '2px 6px', borderRadius: '4px', width: 'fit-content' }}>{s.cwd}</div>}
                    {s.latestPreview && <div style={{ fontSize: '12px', color: '#6e6e73', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.latestPreview}</div>}
                  </Glass>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Settings */}
        {tab === 'settings' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '600px', margin: '0 auto' }}>
            <h2 style={{ fontSize: '20px', fontWeight: 600, margin: 0, color: '#1c1c1e' }}>设置与设备</h2>

            <Glass style={{ padding: '18px', borderRadius: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#8e8e93', letterSpacing: '0.5px' }}>NOTIFICATIONS</div>
              <div style={{ fontSize: '16px', fontWeight: 600, color: '#1c1c1e' }}>iPhone 锁屏推送</div>
              <div style={{ fontSize: '13px', color: '#6e6e73' }}>
                {pushStatus === 'granted' ? '✅ 推送通知权限已授权' : pushStatus === 'denied' ? '❌ 推送通知权限被拒绝' : '当前浏览器通知状态未开启'}
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button variant="glass" onClick={enablePush} className="jelly-btn" style={{ flex: 1, padding: '10px', fontWeight: 600, background: 'rgba(0,122,255,0.2)', color: '#007aff' }}>
                  开启推送通知
                </Button>
                <Button variant="glass" onClick={testPush} className="jelly-btn" style={{ flex: 1, padding: '10px', fontWeight: 600 }}>
                  发送测试推送
                </Button>
              </div>
            </Glass>

            <Glass style={{ padding: '18px', borderRadius: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#8e8e93', letterSpacing: '0.5px' }}>PAIRING</div>
              <div style={{ fontSize: '16px', fontWeight: 600, color: '#1c1c1e' }}>配对新设备</div>
              <div style={{ fontSize: '13px', color: '#6e6e73' }}>生成 6 位一次性配对码（5 分钟有效），用于在电脑或新手机上快速接入。</div>
              <Button variant="glass" onClick={generatePairingCode} className="jelly-btn" style={{ padding: '12px', fontWeight: 600 }}>
                生成 6 位配对码
              </Button>
              {generatedPairCode && (
                <div style={{ textAlign: 'center', fontSize: '28px', fontWeight: 700, fontFamily: 'JetBrains Mono', letterSpacing: '6px', padding: '12px', background: 'rgba(255,255,255,0.5)', borderRadius: '12px', color: '#007aff' }}>
                  {generatedPairCode}
                </div>
              )}

              <div style={{ borderTop: '1px solid rgba(0,0,0,0.06)', paddingTop: '12px', marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label style={{ fontSize: '13px', fontWeight: 500, color: '#3a3a3c' }}>输入 6 位配对码绑定设备</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <Input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={joinCode}
                    onChange={e => setJoinCode(e.target.value)}
                    placeholder="例如 849201"
                    style={{ flex: 1, fontSize: '16px' }}
                  />
                  <Button variant="glass" onClick={joinPairingCode} className="jelly-btn" style={{ padding: '0 16px', fontWeight: 600, background: 'rgba(0,122,255,0.2)', color: '#007aff' }}>
                    配对
                  </Button>
                </div>
              </div>
            </Glass>

            <Glass style={{ padding: '18px', borderRadius: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#8e8e93', letterSpacing: '0.5px' }}>DEVICES</div>
              <div style={{ fontSize: '16px', fontWeight: 600, color: '#1c1c1e' }}>已配对设备</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {devices.map(d => (
                  <div key={d.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: '12px', background: 'rgba(255,255,255,0.3)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: d.online ? '#34c759' : '#8e8e93' }}></span>
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: 600 }}>{d.deviceName || d.id} ({d.role})</div>
                        <div style={{ fontSize: '11px', color: '#8e8e93' }}>最后活跃: {new Date(d.lastSeen || Date.now()).toLocaleTimeString()}</div>
                      </div>
                    </div>
                    {d.id !== deviceId && (
                      <Button variant="glass" onClick={() => revokeDevice(d.id)} className="jelly-btn" style={{ padding: '4px 8px', fontSize: '11px', color: '#d70015' }}>
                        解绑
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </Glass>

            <Button variant="glass" onClick={handleLogout} className="jelly-btn" style={{ padding: '14px', fontWeight: 600, color: '#d70015', background: 'rgba(255,59,48,0.12)', borderRadius: '16px', marginBottom: '20px' }}>
              退出登录 / 解绑当前手机
            </Button>
          </div>
        )}
      </main>

      {/* Fullscreen Session Detail Modal */}
      {activeSessionId && (
        <div style={{ position: 'fixed', inset: 0, background: '#f2f2f5', zIndex: 50, display: 'flex', flexDirection: 'column' }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            paddingTop: 'max(12px, calc(env(safe-area-inset-top, 0px) + 8px))',
            paddingLeft: '16px',
            paddingRight: '16px',
            paddingBottom: '12px',
            background: 'rgba(242, 242, 245, 0.9)',
            backdropFilter: 'blur(20px)',
            borderBottom: '1px solid rgba(0,0,0,0.04)'
          }}>
            <Button variant="glass" onClick={() => setActiveSessionId(null)} className="jelly-btn" style={{ padding: '6px 12px', fontSize: '13px' }}>
              ← 返回
            </Button>
            <div style={{ overflow: 'hidden' }}>
              <div style={{ fontSize: '15px', fontWeight: 600, color: '#1c1c1e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {sessionDetail?.title || '会话详情'}
              </div>
              <div style={{ fontSize: '11px', color: '#6e6e73', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {sessionDetail?.cwd || ''}
              </div>
            </div>
          </div>

          <div ref={chatScrollRef} style={{ flex: 1, overflowY: 'auto', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {filteredMessages.map((m, idx) => {
              const isUser = m.role === 'user';
              return (
                <div key={idx} style={{ display: 'flex', justifyContent: isUser ? 'flex-end' : 'flex-start' }}>
                  <Glass style={{
                    maxWidth: '85%',
                    padding: '12px 16px',
                    borderRadius: '16px',
                    background: isUser ? 'rgba(0,122,255,0.15)' : 'rgba(255,255,255,0.5)',
                    border: isUser ? '1px solid rgba(0,122,255,0.3)' : '1px solid rgba(255,255,255,0.6)'
                  }}>
                    <div style={{ fontSize: '11px', fontWeight: 600, color: isUser ? '#007aff' : '#6e6e73', marginBottom: '4px' }}>
                      {isUser ? '您' : 'Claude'}
                    </div>
                    <div style={{ fontSize: '14px', lineHeight: 1.5, color: '#1c1c1e', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                      {m.content}
                    </div>
                  </Glass>
                </div>
              );
            })}
          </div>

          <div style={{
            padding: '12px 16px',
            paddingBottom: 'max(12px, calc(env(safe-area-inset-bottom, 0px) + 8px))',
            background: 'rgba(242, 242, 245, 0.9)',
            backdropFilter: 'blur(20px)',
            borderTop: '1px solid rgba(0,0,0,0.04)',
            display: 'flex',
            gap: '8px'
          }}>
            <Input
              type="text"
              value={chatText}
              onChange={e => setChatText(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && sendChatMessage()}
              placeholder="输入指令直接发给电脑上的 Claude..."
              style={{ flex: 1, fontSize: '16px', background: 'rgba(255,255,255,0.4)' }}
            />
            <Button variant="glass" onClick={sendChatMessage} className="jelly-btn" style={{ padding: '0 20px', fontWeight: 600, background: 'rgba(0,122,255,0.25)', color: '#007aff' }}>
              发送
            </Button>
          </div>
        </div>
      )}

      {/* Bottom Navigation using Official TabBar */}
      <div style={{
        position: 'fixed',
        left: '16px',
        right: '16px',
        bottom: 'max(10px, calc(env(safe-area-inset-bottom, 0px) - 20px))',
        zIndex: 40,
      }}>
        <TabBar
          items={[
            { id: 'inbox', label: '审批', icon: '📥' },
            { id: 'sessions', label: '对话', icon: '💬' },
            { id: 'settings', label: '设置', icon: '⚙️' }
          ]}
          value={tab}
          onValueChange={setTab}
          style={{
            background: 'rgba(255, 255, 255, 0.45)',
            backdropFilter: 'blur(25px)',
            WebkitBackdropFilter: 'blur(25px)',
            borderRadius: '24px',
            border: '1px solid rgba(255, 255, 255, 0.6)',
            boxShadow: '0 8px 32px rgba(0, 0, 0, 0.08)'
          }}
        />
      </div>
    </div>
  );
}
