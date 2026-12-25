import webpush from 'web-push';
import fs from 'node:fs';
import path from 'node:path';

let vapidKeys = null;

export function initPush(dataDir = './data') {
  const vapidPath = path.join(dataDir, 'vapid.json');
  if (fs.existsSync(vapidPath)) {
    try {
      vapidKeys = JSON.parse(fs.readFileSync(vapidPath, 'utf8'));
    } catch {
      vapidKeys = null;
    }
  }

  if (!vapidKeys || !vapidKeys.publicKey || !vapidKeys.privateKey) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    vapidKeys = webpush.generateVAPIDKeys();
    fs.writeFileSync(vapidPath, JSON.stringify(vapidKeys, null, 2), 'utf8');
    console.log(`[Claude Notify] Generated new VAPID keys and saved to ${vapidPath}`);
  }

  const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:admin@dukechen.top';
  webpush.setVapidDetails(vapidSubject, vapidKeys.publicKey, vapidKeys.privateKey);
  return vapidKeys.publicKey;
}

export function getVapidPublicKey() {
  if (!vapidKeys) return null;
  return vapidKeys.publicKey;
}

export async function sendPushToAll(db, payload) {
  const subs = db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions').all();
  let sent = 0;
  let failed = 0;

  const payloadString = JSON.stringify(payload);

  for (const sub of subs) {
    const pushSubscription = {
      endpoint: sub.endpoint,
      keys: {
        p256dh: sub.p256dh,
        auth: sub.auth,
      },
    };

    try {
      await webpush.sendNotification(pushSubscription, payloadString);
      sent++;
    } catch (err) {
      failed++;
      if (err.statusCode === 404 || err.statusCode === 410) {
        db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(sub.endpoint);
      }
    }
  }

  return { sent, failed };
}
