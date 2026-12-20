#!/usr/bin/env bash
# Deploys origin/main whenever it moves. cron runs it every minute:
#
#   * * * * * $HOME/projects/poker-tracker/deploy/auto-deploy.sh >> $HOME/.local/state/pokerflow/auto-deploy.log 2>&1
#
# Polling rather than a GitHub webhook or Action: the repo is public, so
# nothing on GitHub needs a key to this server and nothing new listens on it.
# Quiet unless it deploys. Watch it with:
#   tail -f ~/.local/state/pokerflow/auto-deploy.log
set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
STATE=$HOME/.local/state/pokerflow
mkdir -p "$STATE"

# A build takes longer than a minute can; don't start a second one.
exec 9>"$STATE/auto-deploy.lock"
flock -n 9 || exit 0

cd "$REPO"
# Only moves the origin/main ref. Your checkout and working tree are untouched.
git fetch --quiet origin main
WANT=$(git rev-parse origin/main)
LIVE=$(cat /srv/pokerflow/REVISION 2>/dev/null || true)
[[ $WANT == "$LIVE" ]] && exit 0
# A commit that failed isn't retried every minute. The next push is.
[[ $WANT == "$(cat "$STATE/failed" 2>/dev/null || true)" ]] && exit 0

echo "$(date -Is) deploying ${WANT:0:7}"
if bash "$REPO/deploy/deploy.sh" "$WANT"; then
  rm -f "$STATE/failed"
  exit 0
fi

echo "$WANT" > "$STATE/failed"
echo "$(date -Is) deploy of ${WANT:0:7} FAILED"
# A failed build stops before touching /srv/pokerflow, and the old version
# keeps running. If REVISION moved, the new files went in and the API didn't
# come up on them, so put the previous version back.
if [[ -n $LIVE && "$(cat /srv/pokerflow/REVISION 2>/dev/null)" != "$LIVE" ]]; then
  echo "$(date -Is) rolling back to ${LIVE:0:7}"
  bash "$REPO/deploy/deploy.sh" "$LIVE" || echo "$(date -Is) ROLLBACK FAILED: the API is down"
fi
exit 1
