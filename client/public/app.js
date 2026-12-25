document.addEventListener('DOMContentLoaded', () => {
  // Tabs switching
  const tabs = document.querySelectorAll('.category-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('category-tab-active'));
      tab.classList.add('category-tab-active');
      const targetId = tab.getAttribute('data-tab');
      document.querySelectorAll('.tab-pane').forEach(pane => {
        pane.classList.remove('tab-pane-active');
      });
      document.getElementById(targetId).classList.add('tab-pane-active');
      if (targetId === 'tab-logs') {
        fetchLogs();
      } else if (targetId === 'tab-overview') {
        fetchDevices();
      }
    });
  });

  // State elements
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  const badgeHooks = document.getElementById('badgeHooks');
  const badgeHooksStatus = document.getElementById('badgeHooksStatus');
  const lblDeviceName = document.getElementById('lblDeviceName');
  const lblServerUrl = document.getElementById('lblServerUrl');
  const lblSettingsPath = document.getElementById('lblSettingsPath');

  // Settings form elements
  const settingsForm = document.getElementById('settingsForm');
  const cfgServerUrl = document.getElementById('cfgServerUrl');
  const cfgDeviceName = document.getElementById('cfgDeviceName');
  const cfgProxyUrl = document.getElementById('cfgProxyUrl');
  const cfgClaudeBin = document.getElementById('cfgClaudeBin');
  const cfgTimeoutSec = document.getElementById('cfgTimeoutSec');
  const cfgDesktopNotify = document.getElementById('cfgDesktopNotify');
  const cfgKeepTrayOnClose = document.getElementById('cfgKeepTrayOnClose');
  const footerNoticeText = document.getElementById('footerNoticeText');

  let currentKeepTrayOnClose = true;
  let settingsFormDirty = false;

  function updateFooterNotice(keepTray) {
    if (!footerNoticeText) return;
    footerNoticeText.textContent = keepTray
      ? '关闭此窗口后，Claude Notify 将继续在右下角系统托盘后台运行。'
      : '关闭此窗口后，Claude Notify 将同时退出托盘与后台服务。';
  }

  settingsForm.addEventListener('input', () => {
    settingsFormDirty = true;
  });
  settingsForm.addEventListener('change', () => {
    settingsFormDirty = true;
  });

  // Load state function
  async function loadState() {
    try {
      const res = await fetch('/local/api/state');
      const data = await res.json();
      
      // WS connection status
      if (data.wsConnected) {
        statusDot.className = 'status-dot connected';
        statusText.textContent = '● 已连接';
      } else {
        statusDot.className = 'status-dot disconnected';
        statusText.textContent = '○ 未连接';
      }

      // Hooks badge
      if (data.hooksInstalled) {
        badgeHooks.textContent = 'Hooks 已安装';
        badgeHooks.className = 'badge success';
        badgeHooksStatus.textContent = 'Hooks 已安装';
        badgeHooksStatus.className = 'badge success';
      } else {
        badgeHooks.textContent = 'Hooks 未安装';
        badgeHooks.className = 'badge';
        badgeHooksStatus.textContent = 'Hooks 未安装';
        badgeHooksStatus.className = 'badge';
      }

      lblDeviceName.textContent = data.config.deviceName || '-';
      lblServerUrl.textContent = data.config.serverUrl || '未配置';
      lblSettingsPath.textContent = `配置文件路径: ${data.claudeSettingsPath}`;

      const keepTray = data.config.keepTrayOnClose !== false;
      currentKeepTrayOnClose = keepTray;
      updateFooterNotice(keepTray);

      // Populate settings form only when user is not actively editing
      if (!settingsFormDirty) {
        cfgServerUrl.value = data.config.serverUrl || '';
        cfgDeviceName.value = data.config.deviceName || '';
        cfgProxyUrl.value = data.config.proxyUrl || '';
        cfgClaudeBin.value = data.config.claudeBin || 'claude';
        cfgTimeoutSec.value = data.config.timeoutSec || 300;
        cfgDesktopNotify.checked = Boolean(data.config.desktopNotify);
        if (cfgKeepTrayOnClose) {
          cfgKeepTrayOnClose.checked = keepTray;
        }
      }

      const joinServerInput = document.getElementById('joinServerUrl');
      if (joinServerInput && !joinServerInput.value && data.config.serverUrl) {
        joinServerInput.value = data.config.serverUrl;
      }

    } catch (e) {
      console.error('Failed to load state:', e);
    }
  }

  // Save settings
  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        serverUrl: cfgServerUrl.value.trim(),
        deviceName: cfgDeviceName.value.trim(),
        proxyUrl: cfgProxyUrl.value.trim(),
        claudeBin: cfgClaudeBin.value.trim(),
        timeoutSec: parseInt(cfgTimeoutSec.value, 10) || 300,
        desktopNotify: cfgDesktopNotify.checked,
        keepTrayOnClose: cfgKeepTrayOnClose ? cfgKeepTrayOnClose.checked : true
      };

      const res = await fetch('/local/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.ok) {
        settingsFormDirty = false;
        currentKeepTrayOnClose = payload.keepTrayOnClose;
        updateFooterNotice(currentKeepTrayOnClose);
        alert('参数保存成功，已触发重新连接！');
        loadState();
      } else {
        alert('保存失败: ' + (data.error || '未知错误'));
      }
    } catch (err) {
      alert('保存出错: ' + err.message);
    }
  });

  // Action buttons
  document.getElementById('btnTestNotify').addEventListener('click', async () => {
    try {
      const res = await fetch('/local/api/test-notify', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        alert('已发送测试通知！');
      }
    } catch (e) {
      alert('发送测试通知失败: ' + e.message);
    }
  });

  document.getElementById('btnOpenWeb').addEventListener('click', () => {
    const serverUrl = cfgServerUrl.value.trim();
    if (!serverUrl) {
      alert('请先配置服务器地址');
      return;
    }
    window.open(serverUrl, '_blank');
  });

  document.getElementById('btnReconnect').addEventListener('click', async () => {
    try {
      await fetch('/local/api/reconnect', { method: 'POST' });
      alert('已触发重新连接');
      setTimeout(loadState, 1000);
    } catch (e) {
      alert('重连失败: ' + e.message);
    }
  });

  // Pairing: Generate Code
  let timerInterval = null;
  document.getElementById('btnGenerateCode').addEventListener('click', async () => {
    try {
      const res = await fetch('/local/api/pair/generate', { method: 'POST' });
      const data = await res.json();
      if (data.code) {
        document.getElementById('lblPairCode').textContent = data.code;
        document.getElementById('codeDisplayArea').style.display = 'flex';
        document.getElementById('lblCodeTimer').style.display = 'block';

        let remaining = 300;
        document.getElementById('timerCountdown').textContent = remaining;
        if (timerInterval) clearInterval(timerInterval);
        timerInterval = setInterval(() => {
          remaining--;
          document.getElementById('timerCountdown').textContent = remaining;
          if (remaining <= 0) {
            clearInterval(timerInterval);
            document.getElementById('codeDisplayArea').style.display = 'none';
            document.getElementById('lblCodeTimer').style.display = 'none';
          }
        }, 1000);
      } else {
        alert('生成配对码失败: ' + (data.error || '未知错误'));
      }
    } catch (e) {
      alert('生成配对码出错: ' + e.message);
    }
  });

  document.getElementById('btnCopyCode').addEventListener('click', () => {
    const code = document.getElementById('lblPairCode').textContent;
    navigator.clipboard.writeText(code).then(() => {
      alert('配对码已复制到剪贴板！');
    });
  });

  // Pairing: Join with Code
  document.getElementById('btnJoinPair').addEventListener('click', async () => {
    const serverUrl = document.getElementById('joinServerUrl').value.trim();
    const code = document.getElementById('joinCode').value.trim();
    const masterKey = document.getElementById('joinMasterKey').value.trim();
    const deviceName = cfgDeviceName.value.trim() || 'Desktop';
    const proxyUrl = cfgProxyUrl.value.trim();

    if (!serverUrl || !code) {
      alert('请输入服务器地址和 6 位配对码');
      return;
    }

    try {
      const res = await fetch('/local/api/pair/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverUrl, code, masterKey, deviceName, proxyUrl })
      });
      const data = await res.json();
      if (data.ok) {
        alert(`配对成功！设备名: ${data.deviceName}，已自动安装 Hooks。`);
        loadState();
        fetchDevices();
      } else {
        alert('配对失败: ' + (data.error || '未知错误'));
      }
    } catch (e) {
      alert('配对出错: ' + e.message);
    }
  });

  // Devices list
  async function fetchDevices() {
    try {
      const res = await fetch('/local/api/devices');
      const devices = await res.json();
      const container = document.getElementById('devicesList');
      if (!Array.isArray(devices) || devices.length === 0) {
        container.innerHTML = '<div class="empty-state">暂无其他配对设备</div>';
        return;
      }
      container.innerHTML = devices.map(d => `
        <div class="device-row">
          <div class="device-info">
            <span class="device-name">${d.deviceName || d.deviceId} (${d.deviceType || 'client'})</span>
            <span class="device-meta">ID: ${d.deviceId.slice(0, 8)}... | 最后活跃: ${new Date(d.lastSeen || Date.now()).toLocaleTimeString()}</span>
          </div>
          <button class="btn btn-danger btn-sm" onclick="window.unbindDevice('${d.deviceId}')">解绑</button>
        </div>
      `).join('');
    } catch (e) {
      console.error('Failed to fetch devices', e);
    }
  }

  window.unbindDevice = async function(deviceId) {
    if (!confirm('确定要解绑该设备吗？')) return;
    try {
      const res = await fetch(`/local/api/devices/${deviceId}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        fetchDevices();
      } else {
        alert('解绑失败: ' + (data.error || '未知错误'));
      }
    } catch (e) {
      alert('解绑出错: ' + e.message);
    }
  };

  document.getElementById('btnRefreshDevices').addEventListener('click', fetchDevices);

  // Hooks management
  document.getElementById('btnInstallHooks').addEventListener('click', async () => {
    try {
      const res = await fetch('/local/api/hooks/install', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        alert('Hooks 安装 / 修复成功！');
        loadState();
      } else {
        alert('安装失败: ' + (data.error || '未知错误'));
      }
    } catch (e) {
      alert('安装出错: ' + e.message);
    }
  });

  document.getElementById('btnUninstallHooks').addEventListener('click', async () => {
    if (!confirm('确定要安全卸载 Hooks 吗？')) return;
    try {
      const res = await fetch('/local/api/hooks/uninstall', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        alert('Hooks 已安全卸载！');
        loadState();
      } else {
        alert('卸载失败: ' + (data.error || '未知错误'));
      }
    } catch (e) {
      alert('卸载出错: ' + e.message);
    }
  });

  // Logs
  async function fetchLogs() {
    try {
      const res = await fetch('/local/api/logs');
      const data = await res.json();
      const logWindow = document.getElementById('logWindow');
      if (!Array.isArray(data.lines) || data.lines.length === 0) {
        logWindow.innerHTML = '<div class="log-line">暂无日志记录</div>';
        return;
      }
      logWindow.innerHTML = data.lines.map(line => {
        let cls = 'log-line';
        if (line.includes('Error') || line.includes('error') || line.includes('Failed')) cls += ' error';
        else if (line.includes('connected') || line.includes('success') || line.includes('Running')) cls += ' success';
        return `<div class="${cls}">${escapeHtml(line)}</div>`;
      }).join('');
      logWindow.scrollTop = logWindow.scrollHeight;
    } catch (e) {
      console.error('Failed to fetch logs', e);
    }
  }

  document.getElementById('btnRefreshLogs').addEventListener('click', fetchLogs);

  function escapeHtml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  // Notify daemon when window closes if user chose not to keep tray running
  window.addEventListener('pagehide', () => {
    if (!currentKeepTrayOnClose && navigator.sendBeacon) {
      navigator.sendBeacon('/local/api/window-closed', JSON.stringify({ reason: 'window-closed' }));
    }
  });

  // Initial load
  loadState();
  fetchDevices();
  setInterval(loadState, 5000);
});


// Silky Jelly Spring Animation on all desktop buttons & tabs
document.addEventListener('click', (e) => {
  const target = e.target.closest('.btn, .category-tab');
  if (!target || target.disabled) return;
  target.classList.remove('jelly-pop');
  void target.offsetWidth;
  target.classList.add('jelly-pop');
  target.addEventListener('animationend', () => target.classList.remove('jelly-pop'), { once: true });
}, { passive: true });
