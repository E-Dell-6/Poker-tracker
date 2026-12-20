#!/usr/bin/env bash
# Get the Let's Encrypt certificate and switch nginx over to it. Run once,
# after the DNS records for all three names point at this server:
#
#   sudo bash deploy/enable-https.sh
#
# Renewal is automatic after that (certbot.timer), and so is the nginx reload.
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "Run this with sudo." >&2; exit 1; }
DOMAINS=(pokerflow.live www.pokerflow.live api.pokerflow.live)
SERVER_IP=64.68.204.223

# Ask Spaceship's nameserver directly, so a stale local cache can't mislead
# us. Let's Encrypt's resolvers may still be caching the old address for up
# to the record's TTL: if certbot fails on that, wait a bit and re-run.
for d in "${DOMAINS[@]}"; do
  ip=$(dig +short A "$d" @launch1.spaceship.net | tail -n1)
  if [[ "$ip" != "$SERVER_IP" ]]; then
    echo "$d points to ${ip:-nothing}, not $SERVER_IP. Update the A record in Spaceship and retry." >&2
    exit 1
  fi
done

args=()
for d in "${DOMAINS[@]}"; do args+=(-d "$d"); done
certbot certonly --webroot -w /var/www/letsencrypt --cert-name pokerflow.live "${args[@]}" \
  --non-interactive --agree-tos --register-unsafely-without-email \
  --deploy-hook "systemctl reload nginx"

ln -sfn /etc/letsencrypt/live/pokerflow.live /etc/nginx/pokerflow-tls
nginx -t
systemctl reload nginx
echo "HTTPS is live with the Let's Encrypt certificate."
