import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function initDb(dataDir = './data') {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const dbPath = path.join(dataDir, 'claude-notify.sqlite');
  const db = new DatabaseSync(dbPath);

  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      name TEXT,
      role TEXT,
      token_hash TEXT UNIQUE,
      created_at INTEGER,
      last_seen INTEGER
    );

    CREATE TABLE IF NOT EXISTS pairing_codes (
      code TEXT PRIMARY KEY,
      expires_at INTEGER,
      used INTEGER DEFAULT 0,
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      device_id TEXT,
      p256dh TEXT,
      auth TEXT,
      user_agent TEXT,
      created_at INTEGER,
      FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      device_id TEXT,
      device_name TEXT,
      cwd TEXT,
      transcript_path TEXT,
      title TEXT,
      status TEXT,
      updated_at INTEGER,
      created_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      role TEXT,
      text TEXT,
      tool_name TEXT,
      timestamp INTEGER,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS actions (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      device_id TEXT,
      device_name TEXT,
      cwd TEXT,
      type TEXT,
      title TEXT,
      summary TEXT,
      tool_name TEXT,
      payload_json TEXT,
      status TEXT,
      response_json TEXT,
      created_at INTEGER,
      resolved_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS remote_prompts (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      device_id TEXT,
      text TEXT,
      status TEXT,
      created_at INTEGER,
      delivered_at INTEGER
    );
  `);

  return db;
}
