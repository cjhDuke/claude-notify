import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { loadConfig, saveConfig, loadSessions, getConfigPath } from './config.js';
import { apiCall } from './api.js';
import { runDaemon } from './daemon.js';
import { showDesktopNotification } from './desktop-notify.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function getClaudeSettingsPath(customPath) {
  if (customPath) return customPath;
  return path.join(os.homedir(), '.claude', 'settings.json');
}

export function checkHooksInstalled(settingsPathInput) {
  const settingsPath = getClaudeSettingsPath(settingsPathInput);
  try {
    if (!fs.existsSync(settingsPath)) return false;
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (!settings.hooks || !settings.hooks.PermissionRequest) return false;
    const permHooks = settings.hooks.PermissionRequest;
    for (const entry of permHooks) {
      if (entry && Array.isArray(entry.hooks)) {
        for (const h of entry.hooks) {
          const cmd = h.command || '';
          const argsStr = Array.isArray(h.args) ? h.args.join(' ') : '';
          if (cmd.includes('claude-notify') || cmd.includes('hook.js') || argsStr.includes('claude-notify') || argsStr.includes('hook.js')) {
            return true;
          }
        }
      }
    }
  } catch (e) {}
  return false;
}

export function installHooks(settingsPathInput) {
  const settingsPath = getClaudeSettingsPath(settingsPathInput);
  let settings = {};
  try {
    if (fs.existsSync(settingsPath)) {
      settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    }
  } catch (e) {
    console.error('Error reading Claude settings:', e.message);
  }

  if (!settings.hooks) {
    settings.hooks = {};
  }

  // Use fileURLToPath to avoid %20 space encoding issues
  const currentFilePath = fileURLToPath(import.meta.url);
  const clientDir = path.dirname(path.dirname(currentFilePath));
  const hookJsPath = path.join(clientDir, 'src', 'hook.js');

  const eventsToHook = [
    { name: 'SessionStart', timeout: 15 },
    { name: 'UserPromptSubmit', timeout: 15 },
    { name: 'PermissionRequest', timeout: 320 },
    { name: 'PreToolUse', matcher: 'AskUserQuestion', timeout: 320 },
    { name: 'Stop', timeout: 15 },
    { name: 'Notification', timeout: 15 }
  ];

  for (const ev of eventsToHook) {
    if (!settings.hooks[ev.name]) {
      settings.hooks[ev.name] = [];
    }
    if (!Array.isArray(settings.hooks[ev.name])) {
      settings.hooks[ev.name] = [settings.hooks[ev.name]];
    }

    // Remove existing claude-notify hooks idempotently (check nested hooks array or flat command)
    settings.hooks[ev.name] = settings.hooks[ev.name].filter(entry => {
      if (typeof entry === 'string') {
        return !entry.includes('claude-notify') && !entry.includes('hook.js');
      }
      if (entry && typeof entry === 'object') {
        if (entry.command && (entry.command.includes('claude-notify') || entry.command.includes('hook.js'))) {
          return false;
        }
        if (Array.isArray(entry.hooks)) {
          const hasClaudeNotify = entry.hooks.some(h => {
            const cmd = h.command || '';
            const argsStr = Array.isArray(h.args) ? h.args.join(' ') : '';
            return cmd.includes('claude-notify') || cmd.includes('hook.js') || argsStr.includes('claude-notify') || argsStr.includes('hook.js');
          });
          if (hasClaudeNotify) return false;
        }
      }
      return true;
    });

    // Add new nested structure hook entry
    const newHookEntry = {
      timeout: ev.timeout,
      hooks: [
        {
          type: 'command',
          command: process.execPath,
          args: [hookJsPath]
        }
      ]
    };
    if (ev.matcher) {
      newHookEntry.matcher = ev.matcher;
    }

    settings.hooks[ev.name].push(newHookEntry);
  }

  const dir = path.dirname(settingsPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
  console.log(`Successfully installed Claude Notify hooks into ${settingsPath}`);
}

export function uninstallHooks(settingsPathInput) {
  const settingsPath = getClaudeSettingsPath(settingsPathInput);
  if (!fs.existsSync(settingsPath)) {
    console.log('Settings file not found.');
    return;
  }

  try {
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (settings.hooks) {
      for (const ev of Object.keys(settings.hooks)) {
        if (Array.isArray(settings.hooks[ev])) {
          settings.hooks[ev] = settings.hooks[ev].filter(entry => {
            if (typeof entry === 'string') {
              return !entry.includes('claude-notify') && !entry.includes('hook.js');
            }
            if (entry && typeof entry === 'object') {
              if (entry.command && (entry.command.includes('claude-notify') || entry.command.includes('hook.js'))) {
                return false;
              }
              if (Array.isArray(entry.hooks)) {
                const hasClaudeNotify = entry.hooks.some(h => {
                  const cmd = h.command || '';
                  const argsStr = Array.isArray(h.args) ? h.args.join(' ') : '';
                  return cmd.includes('claude-notify') || cmd.includes('hook.js') || argsStr.includes('claude-notify') || argsStr.includes('hook.js');
                });
                if (hasClaudeNotify) return false;
              }
            }
            return true;
          });
          if (settings.hooks[ev].length === 0) {
            delete settings.hooks[ev];
          }
        }
      }
    }
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
    console.log(`Successfully uninstalled Claude Notify hooks from ${settingsPath}`);
  } catch (e) {
    console.error('Error uninstalling hooks:', e.message);
  }
}

export async function cliMain() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (cmd === 'setup') {
    let serverUrl = '';
    let masterKey = '';
    let pairCode = '';
    let deviceName = os.hostname();
    let proxyUrl = '';

    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--url' && args[i + 1]) serverUrl = args[++i];
      if (args[i] === '--key' && args[i + 1]) masterKey = args[++i];
      if (args[i] === '--code' && args[i + 1]) pairCode = args[++i];
      if (args[i] === '--name' && args[i + 1]) deviceName = args[++i];
      if (args[i] === '--proxy' && args[i + 1]) proxyUrl = args[++i];
    }

    if (!serverUrl || (!masterKey && !pairCode)) {
      console.error('Usage: claude-notify setup --url <serverUrl> (--key <masterKey> | --code <pairCode>) [--name <deviceName>] [--proxy <proxyUrl>]');
      process.exit(1);
    }

    try {
      let res;
      if (masterKey) {
        res = await apiCall(serverUrl, '/api/auth/login', 'POST', '', {
          masterKey,
          deviceName,
          role: 'desktop'
        }, 15000, proxyUrl || undefined);
      } else {
        res = await apiCall(serverUrl, '/api/auth/pair', 'POST', '', {
          code: pairCode,
          deviceName,
          role: 'desktop'
        }, 15000, proxyUrl || undefined);
      }

      const { token, deviceId } = res;
      saveConfig({
        serverUrl,
        token,
        deviceId,
        deviceName,
        proxyUrl
      });
      console.log(`Setup successful! Device ID: ${deviceId}, Name: ${deviceName}`);
      installHooks();
    } catch (e) {
      console.error('Setup failed:', e.message);
      process.exit(1);
    }
  } else if (cmd === 'install-hooks') {
    let settingsPath = '';
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--settings' && args[i + 1]) settingsPath = args[++i];
    }
    installHooks(settingsPath);
  } else if (cmd === 'uninstall-hooks') {
    let settingsPath = '';
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--settings' && args[i + 1]) settingsPath = args[++i];
    }
    uninstallHooks(settingsPath);
  } else if (cmd === 'daemon') {
    const sub = args[1];
    const pidFile = path.join(path.dirname(getConfigPath()), 'daemon.pid');

    if (sub === 'start') {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'daemon'], {
        detached: true,
        stdio: 'ignore'
      });
      child.unref();
      if (!fs.existsSync(path.dirname(pidFile))) {
        fs.mkdirSync(path.dirname(pidFile), { recursive: true });
      }
      fs.writeFileSync(pidFile, String(child.pid), 'utf8');
      console.log(`Daemon started in background with PID ${child.pid}`);
    } else if (sub === 'stop') {
      if (fs.existsSync(pidFile)) {
        try {
          const pid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
          process.kill(pid, 'SIGTERM');
          fs.unlinkSync(pidFile);
          console.log(`Daemon stopped (PID ${pid})`);
        } catch (e) {
          console.log('Daemon process not running or could not be stopped.');
        }
      } else {
        console.log('No daemon PID file found.');
      }
    } else {
      await runDaemon();
    }
  } else if (cmd === 'status') {
    const config = loadConfig();
    console.log('=== Claude Notify Status ===');
    console.log(`Config path: ${process.env.CLAUDE_NOTIFY_CONFIG || path.join(os.homedir(), '.claude-notify', 'config.json')}`);
    console.log(`Server URL: ${config.serverUrl || '(not set)'}`);
    console.log(`Device ID: ${config.deviceId || '(not set)'}`);
    console.log(`Device Name: ${config.deviceName}`);
    console.log(`Token configured: ${config.token ? 'Yes' : 'No'}`);

    // Check connectivity via GET /api/health and GET /api/devices
    if (config.serverUrl) {
      try {
        await apiCall(config.serverUrl, '/api/health', 'GET', '', null, 3000);
        console.log('Server health (/api/health): OK');
      } catch (e) {
        console.log('Server health (/api/health): Unreachable');
      }
    }

    if (config.serverUrl && config.token) {
      try {
        await apiCall(config.serverUrl, '/api/devices', 'GET', config.token, null, 3000);
        console.log('Token authentication (/api/devices): Valid');
      } catch (e) {
        console.log('Token authentication (/api/devices): Invalid or error');
      }
    }

    const settingsPath = getClaudeSettingsPath();
    let hooksInstalled = false;
    if (fs.existsSync(settingsPath)) {
      try {
        const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
        if (settings.hooks && settings.hooks.PermissionRequest) {
          hooksInstalled = settings.hooks.PermissionRequest.some(entry => {
            const cmd = entry.command || '';
            const hasNested = Array.isArray(entry.hooks) && entry.hooks.some(h => (h.command || '').includes('hook.js') || (h.args || []).join(' ').includes('hook.js'));
            return cmd.includes('claude-notify') || cmd.includes('hook.js') || hasNested;
          });
        }
      } catch (e) {}
    }
    console.log(`Hooks installed: ${hooksInstalled ? 'Yes' : 'No'}`);
  } else if (cmd === 'pair-code') {
    const config = loadConfig();
    if (!config.serverUrl || !config.token) {
      console.error('Not configured. Run claude-notify setup first.');
      process.exit(1);
    }
    try {
      const res = await apiCall(config.serverUrl, '/api/auth/pair-code', 'POST', config.token, {}, 15000);
      console.log(res.code);
    } catch (e) {
      console.error('Failed to generate pairing code:', e.message);
      process.exit(1);
    }
  } else if (cmd === 'test-notify') {
    showDesktopNotification('Claude Notify 测试', '这是一条本地桌面通知测试');
    const config = loadConfig();
    if (config.serverUrl && config.token) {
      try {
        await apiCall(config.serverUrl, '/api/notify', 'POST', config.token, {
          sessionId: 'test-session',
          deviceId: config.deviceId,
          deviceName: config.deviceName,
          cwd: process.cwd(),
          event: 'notification',
          title: 'Claude Notify 测试',
          body: '这是一条服务端手机推送测试'
        }, 5000);
        console.log('Test notification sent successfully to server and desktop!');
      } catch (e) {
        console.error('Failed to send push notification to server:', e.message);
      }
    } else {
      console.log('Desktop notification sent! (Server not configured for push)');
    }
  } else {
    console.log('Usage: claude-notify <setup|install-hooks|uninstall-hooks|daemon|status|test-notify>');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  cliMain();
}
