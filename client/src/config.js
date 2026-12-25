import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function getConfigDir() {
  if (process.env.CLAUDE_NOTIFY_CONFIG_DIR) {
    return process.env.CLAUDE_NOTIFY_CONFIG_DIR;
  }
  return path.join(os.homedir(), '.claude-notify');
}

export function getConfigPath() {
  if (process.env.CLAUDE_NOTIFY_CONFIG) {
    return process.env.CLAUDE_NOTIFY_CONFIG;
  }
  return path.join(getConfigDir(), 'config.json');
}

export function getSessionsPath() {
  return path.join(getConfigDir(), 'sessions.json');
}

export function loadConfig() {
  const configPath = getConfigPath();
  let config = {
    serverUrl: '',
    token: '',
    deviceId: '',
    deviceName: os.hostname(),
    timeoutSec: 300,
    desktopNotify: true,
    keepTrayOnClose: true,
    claudeBin: 'claude',
    proxyUrl: ''
  };
  try {
    if (fs.existsSync(configPath)) {
      const data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      config = { ...config, ...data };
    }
  } catch (e) {
    // ignore
  }
  return config;
}

export function saveConfig(newConfig) {
  const configPath = getConfigPath();
  const dir = path.dirname(configPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const current = loadConfig();
  const updated = { ...current, ...newConfig };
  fs.writeFileSync(configPath, JSON.stringify(updated, null, 2), 'utf8');
  return updated;
}

export function loadSessions() {
  const sPath = getSessionsPath();
  try {
    if (fs.existsSync(sPath)) {
      return JSON.parse(fs.readFileSync(sPath, 'utf8'));
    }
  } catch (e) {
    // ignore
  }
  return {};
}

export function saveSessions(sessions) {
  const sPath = getSessionsPath();
  const dir = path.dirname(sPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(sPath, JSON.stringify(sessions, null, 2), 'utf8');
}

export function upsertSession(sessionId, data) {
  const sessions = loadSessions();
  const existing = sessions[sessionId] || {
    cwd: '',
    transcriptPath: '',
    lastSyncedLine: 0,
    updatedAt: Date.now()
  };
  sessions[sessionId] = {
    ...existing,
    ...data,
    updatedAt: Date.now()
  };
  saveSessions(sessions);
  return sessions[sessionId];
}
