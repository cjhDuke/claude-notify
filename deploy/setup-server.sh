#!/usr/bin/env bash
set -euo pipefail

DOMAIN="${1:-claudenotify.dukechen.top}"
APP_DIR="/opt/claude-notify"

sed -i 's/\r$//' "$APP_DIR/deploy/renew-cert.sh" "$APP_DIR/deploy/claude-notify.service" "$APP_DIR/deploy/nginx-claudenotify.conf"
chmod +x "$APP_DIR/deploy/renew-cert.sh"

MKEY=$(openssl rand -hex 24)
cat > "$APP_DIR/server/.env" <<EOF
PORT=3456
HOST=127.0.0.1
DATA_DIR=$APP_DIR/server/data
VAPID_SUBJECT=mailto:admin@dukechen.top
MASTER_KEY=$MKEY
EOF
chmod 600 "$APP_DIR/server/.env"

cp "$APP_DIR/deploy/claude-notify.service" /etc/systemd/system/claude-notify.service
systemctl daemon-reload
systemctl enable claude-notify.service
systemctl restart claude-notify.service
sleep 2

echo "=== LOCAL HEALTH ==="
curl -fsS http://127.0.0.1:3456/api/health
echo ""

if [ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  cat > "/etc/nginx/sites-available/$DOMAIN" <<EOF
server {
    listen 80;
    server_name $DOMAIN;

    location / {
        proxy_pass http://127.0.0.1:3456;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
EOF
  ln -sf "/etc/nginx/sites-available/$DOMAIN" "/etc/nginx/sites-enabled/$DOMAIN"
  nginx -t
  systemctl reload nginx
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect
fi

cp "$APP_DIR/deploy/nginx-claudenotify.conf" "/etc/nginx/sites-available/$DOMAIN"
ln -sf "/etc/nginx/sites-available/$DOMAIN" "/etc/nginx/sites-enabled/$DOMAIN"
nginx -t
systemctl reload nginx

cat > /etc/cron.d/claudenotify-cert-renew <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin
17 3,15 * * * root $APP_DIR/deploy/renew-cert.sh
EOF
chmod 644 /etc/cron.d/claudenotify-cert-renew

echo "=== HTTPS HEALTH ==="
curl -fsS "https://$DOMAIN/api/health"
echo ""

echo "=== CERTBOT DRY RUN ==="
certbot renew --cert-name "$DOMAIN" --dry-run

echo "=== MASTER KEY ==="
grep '^MASTER_KEY=' "$APP_DIR/server/.env"
