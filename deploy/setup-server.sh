#!/usr/bin/env bash
# One-time setup of this VPS (Ubuntu 24.04) to host PokerFlow. Safe to re-run.
#
#   sudo bash deploy/setup-server.sh
#
# Installs nginx, certbot, MongoDB 8.0 and Node.js 24, creates the pokerflow
# service user and directories, and installs the systemd unit, the nginx site
# and a nightly backup. It does not deploy the app (deploy/deploy.sh) or
# fetch the real certificate (deploy/enable-https.sh, after DNS moves).
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "Run this with sudo." >&2; exit 1; }
DEPLOYER=${SUDO_USER:?Run this with sudo from your normal account, not a root shell.}
REPO=$(cd "$(dirname "$0")/.." && pwd)

# The production mongod needs 27017. A dev mongod left running there would
# make it fail to start, and only after the packages were installed.
if ss -Hltn 'sport = :27017' | grep -q . && ! systemctl is-active -q mongod; then
  echo "Port 27017 is in use by something other than the mongod service (a dev mongod?). Stop it first." >&2
  exit 1
fi

echo "==> Package repositories: MongoDB 8.0 and Node.js 24"
install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://pgp.mongodb.com/server-8.0.asc \
  | gpg --dearmor --yes -o /etc/apt/keyrings/mongodb-server-8.0.gpg
echo "deb [arch=amd64,arm64 signed-by=/etc/apt/keyrings/mongodb-server-8.0.gpg] https://repo.mongodb.org/apt/ubuntu noble/mongodb-org/8.0 multiverse" \
  > /etc/apt/sources.list.d/mongodb-org-8.0.list
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
  | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" \
  > /etc/apt/sources.list.d/nodesource.list

echo "==> Packages"
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y nginx certbot mongodb-org nodejs

echo "==> Swap"
# 2 GB of RAM is shared by mongod, Node and nginx. Without swap, one spike
# (a big import, an npm build) gets something OOM-killed, and it's usually mongod.
if ! swapon --show --noheadings | grep -q .; then
  [[ -f /swapfile ]] || { fallocate -l 2G /swapfile; chmod 600 /swapfile; mkswap /swapfile; }
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> MongoDB"
# The packaged /etc/mongod.conf already binds to 127.0.0.1:27017 only.
systemctl enable --now mongod

echo "==> Service user and directories"
id pokerflow &>/dev/null \
  || useradd --system --home-dir /var/lib/pokerflow --shell /usr/sbin/nologin pokerflow
# Writable state, owned by the service. Everything the app writes goes here.
install -d -o pokerflow -g pokerflow -m 0750 \
  /var/lib/pokerflow /var/lib/pokerflow/uploads \
  /var/lib/pokerflow/uploads/profile-images /var/lib/pokerflow/import-staging
# Code, owned by you so deploy.sh can update it without sudo. The service
# can only read it.
install -d -o "$DEPLOYER" -g "$DEPLOYER" -m 0755 \
  /srv/pokerflow /srv/pokerflow/poker-backend /srv/pokerflow/www
# Both the code's own uploads path (imageService.js, via __dirname) and the
# cwd-relative express.static('uploads') land here and follow it out.
ln -sfn /var/lib/pokerflow/uploads /srv/pokerflow/poker-backend/uploads

echo "==> Backend environment"
install -d -m 0755 /etc/pokerflow
if [[ ! -f /etc/pokerflow/backend.env ]]; then
  ( umask 077
    sed "s/^JWT_SECRET=\$/JWT_SECRET=$(openssl rand -hex 32)/" \
      "$REPO/deploy/backend.env.example" > /etc/pokerflow/backend.env )
  echo "    Created /etc/pokerflow/backend.env: fill in SMTP_* (and the old JWT_SECRET)."
else
  echo "    /etc/pokerflow/backend.env already exists, leaving it alone."
fi

echo "==> systemd unit"
install -m 0644 "$REPO/deploy/systemd/poker-backend.service" /etc/systemd/system/
systemctl daemon-reload
# Enabled for boot. deploy.sh starts it once there is code to run.
systemctl enable poker-backend

echo "==> nginx"
install -d -m 0755 /var/www/letsencrypt
install -m 0644 "$REPO/deploy/nginx/security-headers.conf" /etc/nginx/snippets/pokerflow-security-headers.conf
install -m 0644 "$REPO/deploy/nginx/pokerflow.conf" /etc/nginx/sites-available/pokerflow
ln -sfn /etc/nginx/sites-available/pokerflow /etc/nginx/sites-enabled/pokerflow
rm -f /etc/nginx/sites-enabled/default
# Stand-in certificate so nginx can serve 443 before DNS points here.
# enable-https.sh swaps in the real one.
if [[ ! -e /etc/nginx/pokerflow-tls ]]; then
  install -d -m 0700 /etc/nginx/pokerflow-selfsigned
  openssl req -x509 -newkey rsa:2048 -nodes -days 90 -subj "/CN=pokerflow.live" \
    -keyout /etc/nginx/pokerflow-selfsigned/privkey.pem \
    -out /etc/nginx/pokerflow-selfsigned/fullchain.pem 2>/dev/null
  ln -s /etc/nginx/pokerflow-selfsigned /etc/nginx/pokerflow-tls
fi
nginx -t
systemctl reload-or-restart nginx

echo "==> Nightly backup at 03:30, kept 14 days, in /var/backups/pokerflow"
install -d -m 0700 /var/backups/pokerflow
cat > /etc/cron.d/pokerflow-backup <<'EOF'
# Database and uploaded images. This is on the same disk, so it guards against
# mistakes and bad imports, not against losing the VPS. Copy it off-box for that.
30 3 * * * root mongodump --quiet --gzip --archive=/var/backups/pokerflow/db-$(date +\%F).gz && tar czf /var/backups/pokerflow/uploads-$(date +\%F).tgz -C /var/lib/pokerflow uploads && find /var/backups/pokerflow -type f -mtime +14 -delete
EOF

echo "==> Let $DEPLOYER restart the API and read its logs without a password"
echo "$DEPLOYER ALL=(root) NOPASSWD: /usr/bin/systemctl restart poker-backend" > /etc/sudoers.d/pokerflow-deploy
chmod 0440 /etc/sudoers.d/pokerflow-deploy
visudo -cf /etc/sudoers.d/pokerflow-deploy >/dev/null
usermod -aG systemd-journal "$DEPLOYER"

cat <<EOF

Setup done. Next:
  1. sudoedit /etc/pokerflow/backend.env    (SMTP_USER, SMTP_PASS, SENDER_EMAIL)
  2. bash deploy/deploy.sh                  (as $DEPLOYER, no sudo)
  3. Point DNS here, then: sudo bash deploy/enable-https.sh
     (deploy/README.md has the details)
EOF
