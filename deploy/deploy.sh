#!/usr/bin/env bash
# Build the committed HEAD and put it live. Run as yourself, not with sudo:
#
#   bash deploy/deploy.sh
#
# Only committed code is deployed (git archive HEAD), so what's live always
# matches a commit. /srv/pokerflow/REVISION records which one.
set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
TARGET=/srv/pokerflow
API_URL=https://api.pokerflow.live
API_LOCAL=http://127.0.0.1:5000   # PORT in /etc/pokerflow/backend.env

[[ $EUID -ne 0 ]] || { echo "Run this as your normal user, not root." >&2; exit 1; }
# Node for the build comes from nvm on this box. The service itself uses /usr/bin/node.
if [[ -s "$HOME/.nvm/nvm.sh" ]]; then . "$HOME/.nvm/nvm.sh"; fi

cd "$REPO"
REV=$(git rev-parse --short HEAD)
[[ -z $(git status --porcelain) ]] || echo "Note: uncommitted changes are NOT included. Deploying $REV."

BUILD=$(mktemp -d)
trap 'rm -rf "$BUILD"' EXIT
git archive HEAD | tar -x -C "$BUILD"

echo "==> Building frontend ($REV)"
( cd "$BUILD/poker-frontend"
  npm ci --no-audit --no-fund
  VITE_API_URL=$API_URL npm run build )

echo "==> Installing backend dependencies"
( cd "$BUILD/poker-backend" && npm ci --omit=dev --no-audit --no-fund )

echo "==> Copying to $TARGET"
# No --delete for the SPA: an open tab still running the previous build may
# lazy-load one of its old hashed chunks, so they're kept. They're small.
rsync -a "$BUILD/poker-frontend/dist/" "$TARGET/www/"
# uploads/ is the symlink to live data (and the repo carries a few dev images
# there). Tests aren't needed at runtime.
rsync -a --delete --exclude=/uploads --exclude=/__tests__ \
  "$BUILD/poker-backend/" "$TARGET/poker-backend/"
echo "$REV" > "$TARGET/REVISION"

echo "==> Restarting poker-backend"
sudo systemctl restart poker-backend
# It listens immediately and exits if Mongo is unreachable, so wait a little
# before deciding it's healthy.
sleep 4
if systemctl is-active -q poker-backend && curl -s -o /dev/null "$API_LOCAL/"; then
  echo "Live: $REV"
else
  echo "poker-backend did not come up. Last log lines:" >&2
  journalctl -u poker-backend -n 30 --no-pager >&2 || true
  exit 1
fi
