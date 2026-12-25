#!/usr/bin/env bash
LOG_FILE="/var/log/claudenotify-cert-renew.log"

echo "[$(date)] Starting certificate renewal check..." >> "$LOG_FILE"
certbot renew --quiet --deploy-hook "systemctl reload nginx" >> "$LOG_FILE" 2>&1
echo "[$(date)] Certificate renewal check completed." >> "$LOG_FILE"
