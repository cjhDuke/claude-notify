import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

let secrets = null;
function getSecrets(dataDir = './data') {
  if (secrets) return secrets;
  const secretsPath = path.join(dataDir, 'secrets.json');
  if (fs.existsSync(secretsPath)) {
    try {
      secrets = JSON.parse(fs.readFileSync(secretsPath, 'utf8'));
    } catch {
      secrets = null;
    }
  }
  if (!secrets) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const masterKey = process.env.MASTER_KEY || crypto.randomBytes(32).toString('hex');
    secrets = { masterKey };
    fs.writeFileSync(secretsPath, JSON.stringify(secrets, null, 2), 'utf8');
    if (!process.env.MASTER_KEY) {
      console.log(`\n========================================`);
      console.log(`[Claude Notify] Generated new MASTER_KEY:`);
      console.log(`MASTER_KEY=${masterKey}`);
      console.log(`Saved to ${secretsPath}`);
      console.log(`========================================\n`);
    }
  }
  return secrets;
}

export function getMasterKey(dataDir = './data') {
  return process.env.MASTER_KEY || getSecrets(dataDir).masterKey;
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function verifyToken(req, db, dataDir = './data') {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.substring(7);
  if (!token) return null;

  // Check master key
  const masterKey = getMasterKey(dataDir);
  if (token === masterKey) {
    return { id: 'master', name: 'Master Admin', role: 'admin' };
  }

  // Check device token
  const tokenHash = hashToken(token);
  const stmt = db.prepare('SELECT id, name, role FROM devices WHERE token_hash = ?');
  const device = stmt.get(tokenHash);
  if (device) {
    // update last_seen
    db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(Date.now(), device.id);
    return device;
  }

  return null;
}

export function requireAuth(db, dataDir = './data') {
  return (req, res, next) => {
    const device = verifyToken(req, db, dataDir);
    if (!device) {
      return res.status(401).json({ error: 'Unauthorized: invalid or missing token' });
    }
    req.user = device;
    next();
  };
}

export function generatePairingCode(db) {
  // 6 digit code, 5 mins expiration
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const createdAt = Date.now();

  db.prepare('INSERT INTO pairing_codes (code, expires_at, used, created_at) VALUES (?, ?, 0, ?)').run(
    code,
    expiresAt,
    createdAt
  );

  return { code, expiresAt };
}
