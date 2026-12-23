# Hosting PokerFlow on the VPS

This VPS is 64.68.204.223 (Ubuntu 24.04). The live layout:

| What | Where |
|---|---|
| SPA (pokerflow.live, www) | nginx serves `/srv/pokerflow/www` |
| API (api.pokerflow.live) | nginx → `poker-backend.service` on 127.0.0.1:5000, runs as `pokerflow` |
| Database | `mongod.service`, 127.0.0.1:27017 only |
| Secrets | `/etc/pokerflow/backend.env` (root, 600) |
| Uploaded images, import staging | `/var/lib/pokerflow/` |
| GTO preflop charts (gitignored, copied by hand) | `/srv/pokerflow/poker-backend/data/gto-*.bin.br` |
| Backups | `/var/backups/pokerflow/`, nightly at 03:30, kept 14 days |
| TLS | Let's Encrypt, auto-renewed by `certbot.timer` |

The dev stack on the same box is separate: its mongod is on 27018 and its backend on 1111.

## Day to day

**Pushing to `main` on GitHub deploys it within about a minute.** cron runs `deploy/auto-deploy.sh` every minute as your user, and it deploys `origin/main` whenever that has moved. A push that fails to build never goes live. A push that builds but whose API won't start is rolled back to the previous version automatically. A failed commit isn't retried; the next push is.

```bash
tail -f ~/.local/state/pokerflow/auto-deploy.log   # what auto-deploy did
bash deploy/deploy.sh                # deploy the checked-out HEAD by hand (no sudo needed)
bash deploy/deploy.sh <commit>       # deploy any commit, e.g. to roll back
journalctl -u poker-backend -f       # API logs
cat /srv/pokerflow/REVISION          # which commit is live
```

To pause auto-deploy, comment out the `auto-deploy.sh` line with `crontab -e`.

**GTO charts.** The chart file that the gto-scraper's `export_webapp.py` builds is never committed, so a push doesn't carry it. Copy it into place by hand. Deploys leave it alone, and the API picks it up on first use, with no restart needed. Without it, `/api/gto/*` answers 503.

```bash
scp gto-preflop-6max-100bb.bin.br edell@64.68.204.223:/srv/pokerflow/poker-backend/data/
```

## First-time setup

Run these from `~/projects/poker-tracker`, in your own SSH terminal, because sudo asks for a password.

1. **Set up this server:** `sudo bash deploy/setup-server.sh`
2. **Fill in the email settings:** `sudoedit /etc/pokerflow/backend.env` (`SMTP_USER`, `SMTP_PASS`, `SENDER_EMAIL`).
3. **Deploy:** `bash deploy/deploy.sh`
4. **Smoke-test before touching DNS.** The certificate is self-signed for now, hence `-k`. Run these from your own computer too: that also proves the provider's firewall lets ports 80 and 443 through.
   ```bash
   curl -k --resolve pokerflow.live:443:64.68.204.223 https://pokerflow.live/ | head -5
   curl -k --resolve api.pokerflow.live:443:64.68.204.223 https://api.pokerflow.live/api/share/x
   ```
   Expect the start of the HTML page, then `{"error":"Hand not found or link has expired."}` (the API answered and the database is up).
5. **Point DNS here.** In Spaceship, set the A records for `@`, `www` and `api` to `64.68.204.223`, and delete any AAAA records for them. To check:
   ```bash
   for d in pokerflow.live www.pokerflow.live api.pokerflow.live; do dig +short A $d @launch1.spaceship.net; done
   ```
6. **Get the real certificate** as soon as all three show the new IP: `sudo bash deploy/enable-https.sh`. Until it runs, browsers reaching this server get a certificate error. If certbot fails right after the DNS change, wait about 10 minutes and re-run it.

## Restoring a database dump

On a dump made with `mongodump --db=<name> --gzip --archive=<file>`:
```bash
mongorestore --gzip --archive=<file> --drop
sudo systemctl restart poker-backend
```
`MONGO_URI` in `backend.env` must use the same database name.
