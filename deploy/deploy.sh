#!/usr/bin/env bash
# Build a commit and put it live. Run as yourself, not with sudo:
#
#   bash deploy/deploy.sh               # the checked-out HEAD
#   bash deploy/deploy.sh origin/main   # any commit, branch or tag
#
# Pushing to main runs this automatically (deploy/auto-deploy.sh).
# Only committed code is deployed (git archive), so what's live always
# matches a commit. /srv/pokerflow/REVISION records its full hash.
set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
TARGET=/srv/pokerflow
API_URL=https://api.pokerflow.live
API_LOCAL=http://127.0.0.1:5000   # PORT in /etc/pokerflow/backend.env

[[ $EUID -ne 0 ]] || { echo "Run this as your normal user, not root." >&2; exit 1; }
# Node for the build comes from nvm on this box. The service itself uses /usr/bin/node.
if [[ -s "$HOME/.nvm/nvm.sh" ]]; then . "$HOME/.nvm/nvm.sh"; fi

cd "$REPO"
REF=${1:-HEAD}
REV=$(git rev-parse --verify "$REF^{commit}")
SHORT=${REV:0:7}
if [[ $REF == HEAD && -n $(git status --porcelain) ]]; then
  echo "Note: uncommitted changes are NOT included. Deploying $SHORT."
fi

BUILD=$(mktemp -d)
trap 'rm -rf "$BUILD"' EXIT
git archive "$REV" | tar -x -C "$BUILD"

echo "==> Building frontend ($SHORT)"
( cd "$BUILD/poker-frontend"
  npm ci --no-audit --no-fund
  VITE_API_URL=$API_URL npm run build )

echo "==> Installing backend dependencies"
( cd "$BUILD/poker-backend" && npm ci --omit=dev --no-audit --no-fund )

echo "==> Copying to $TARGET"
# No --delete for the SPA: an open tab still running the previous build may
# lazy-load one of its old hashed chunks, so they're kept. They're small.
rsync -a "$BUILD/poker-frontend/dist/" "$TARGET/www/"
# The GTO chart file is gitignored and copied to the server by hand (see
# README), so it's never in the build and --delete would remove it. The
# exclude below keeps it; the copy set aside here is the backstop.
GTO=$TARGET/poker-backend/data/gto-preflop-6max-100bb.bin.br
if [[ -f $GTO ]]; then cp -p "$GTO" "$BUILD/gto-kept.bin.br"; fi
# uploads/ is the symlink to live data (and the repo carries a few dev images
# there). Tests aren't needed at runtime.
rsync -a --delete --exclude=/uploads --exclude=/__tests__ \
  --exclude='/data/gto-*.bin.br' \
  "$BUILD/poker-backend/" "$TARGET/poker-backend/"
if [[ -f $BUILD/gto-kept.bin.br && ! -f $GTO ]]; then
  echo "Warning: the sync removed the GTO chart file. Putting it back." >&2
  mkdir -p "${GTO%/*}"
  cp -p "$BUILD/gto-kept.bin.br" "$GTO"
fi
if [[ ! -f $GTO ]]; then
  echo "Warning: no $GTO, so the GTO charts will answer 503. Copy it over (see deploy/README.md)."
fi
echo "$REV" > "$TARGET/REVISION"

echo "==> Restarting poker-backend"
sudo systemctl restart poker-backend
# It listens immediately and exits if Mongo is unreachable, so wait a little
# before deciding it's healthy.
sleep 4
if systemctl is-active -q poker-backend && curl -s -o /dev/null "$API_LOCAL/"; then
  echo "Live: $SHORT"
else
  echo "poker-backend did not come up. Last log lines:" >&2
  journalctl -u poker-backend -n 30 --no-pager >&2 || true
  exit 1
fi
