#!/usr/bin/env bash
# Regenerate public/icons/* from tools/icon.ts. Needs the dev server: npm run dev -- --port 5317
set -euo pipefail
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
URL="${URL:-http://localhost:5317/tools/icon.html}"
PROFILE="$(mktemp -d)"
shot() { # size query outfile
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --user-data-dir="$PROFILE" --window-size="$1,$1" --virtual-time-budget=15000 \
    --screenshot="$(cygpath -w "$PWD/$3" 2>/dev/null || echo "$PWD/$3")" "$URL?size=$1$2" >/dev/null 2>&1
}
shot 512 "" public/icons/icon-512.png
shot 192 "" public/icons/icon-192.png
shot 180 "" public/icons/apple-touch-icon.png
shot 512 "&maskable=1" public/icons/icon-maskable-512.png
rm -rf "$PROFILE"
ls -la public/icons
