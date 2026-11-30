#!/usr/bin/env bash
# Shows the screenshot master key once, so you can copy it into a password manager and an offline copy.
# Run it yourself on the server; nothing else prints the key.   sudo bash /opt/workhelm/deploy/show-key.sh
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo."; exit 1; }
ENVF=/etc/workhelm.env
KEY="$(grep '^SCREENSHOT_MASTER_KEY=' "$ENVF" | head -1 | cut -d= -f2-)"
[[ -n "$KEY" ]] || { echo "No screenshot master key is set yet. Run the update first."; exit 1; }
FP="$(SCREENSHOT_MASTER_KEY="$KEY" node -e "const s=require('/opt/workhelm/server/lib/shotcrypt');console.log(s.fingerprint(s.parseKey(process.env.SCREENSHOT_MASTER_KEY)))")"
echo "Screenshot master key (copy it, then clear this screen):"
echo
echo "  $KEY"
echo
echo "Fingerprint: $FP  (write it next to each copy)"
