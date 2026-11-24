#!/usr/bin/env bash
# Workhelm: install a new version on the server. Run from inside the new project folder:
#   sudo bash deploy/update.sh
# Takes a database backup first. Data, settings and the owner login are untouched.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo."; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
[[ -f "$SRC/server/index.js" ]] || { echo "Run this from the Workhelm project folder."; exit 1; }
bash "$SRC/deploy/backup.sh" before-update
rsync -a --delete --exclude data --exclude node_modules --exclude desktop --exclude _to_delete --exclude .git "$SRC/" /opt/workhelm/
systemctl restart workhelm
# the nightly backup now covers every company too
printf '#!/bin/sh\nbash /opt/workhelm/deploy/backup.sh\n' > /etc/cron.daily/workhelm-backup; chmod 755 /etc/cron.daily/workhelm-backup
# starting can take a while (each company's database is upgraded once on the first start after an
# update), so wait up to 30 seconds before calling it a failure
for i in $(seq 1 30); do
  curl -fsS -o /dev/null http://127.0.0.1:3000/api/downloads 2>/dev/null && { echo "Updated and running (after ${i}s)."; exit 0; }
  sleep 1
done
echo "Not answering after 30 seconds. See: journalctl -u workhelm -n 50"; exit 1
