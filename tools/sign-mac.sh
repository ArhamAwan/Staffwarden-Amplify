#!/usr/bin/env bash
# Signs the Mac apps inside electron-builder's zips with the company's Mac code-signing certificate
# (signing/workhelm-signing.pem on the release Mac: a private key and its certificate in one file).
# Every release must be signed with the same certificate: macOS remembers Screen Recording and other
# permissions against it, so an unsigned (or differently signed) update makes every Mac ask again.
# Needs rcodesign (https://github.com/indygreg/apple-platform-rs). Never commit or upload the .pem.
#   tools/sign-mac.sh <workhelm-signing.pem> <out-dir> <version>
# reads desktop/dist/Staffwarden-<v>-{arm64,x64}.zip, writes <out-dir>/Staffwarden-<v>-mac-{AppleSilicon,Intel}.zip
set -euo pipefail
KEY="$1"; OUT="$2"; V="$3"
DIST="$(cd "$(dirname "$0")/../desktop/dist" && pwd)"
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"   # absolute, so the zip step (run after cd into a temp dir) writes to the right place
for pair in arm64:AppleSilicon x64:Intel; do
  arch="${pair%%:*}"; name="${pair##*:}"
  work="$(mktemp -d)"
  (cd "$work" && unzip -q "$DIST/Staffwarden-$V-$arch.zip")
  rcodesign sign --pem-file "$KEY" "$work/Staffwarden.app" > "$work/sign.log" 2>&1 || { tail -20 "$work/sign.log"; exit 1; }
  rcodesign print-signature-info "$work/Staffwarden.app/Contents/MacOS/Staffwarden" | grep -q 'identifier "com.amplifymediatechnologies.workhelm") and (certificate root' \
    || { echo "signature check failed for $name"; exit 1; }
  rm -f "$OUT/Staffwarden-$V-mac-$name.zip"
  (cd "$work" && zip -qry "$OUT/Staffwarden-$V-mac-$name.zip" Staffwarden.app)
  rm -rf "$work"
  echo "signed $name"
done
