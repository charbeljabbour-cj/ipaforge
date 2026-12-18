#!/usr/bin/env bash
# Fork: builds the x86_64 AppImage and installs it where the launcher expects it, restarting IPAForge if it runs.
#   scripts/fork/install-linux.sh            build, install, restart
#   scripts/fork/install-linux.sh --no-build install the last build
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DESKTOP="$ROOT/apps/desktop"
TARGET="$HOME/Applications/IPAForge-src-x86_64.AppImage"
LAUNCHER="$HOME/.local/bin/ipaforge-launch"

if [ "${1:-}" != "--no-build" ]; then
  (cd "$DESKTOP" && pnpm exec electron-vite build && pnpm exec electron-builder --publish never --linux AppImage --x64)
fi

VERSION="$(node -p "require('$DESKTOP/package.json').version")"
BUILT="$DESKTOP/release/IPAForge-$VERSION-linux-x86_64.AppImage"
[ -f "$BUILT" ] || { echo "no build at $BUILT" >&2; exit 1; }

# Stop only the main process (SIGTERM): killing the AppImage runtime first unmounts the app under it (SIGBUS).
main_pid() { ps -C ipaforge -o pid=,args= | awk '!/--type=/ {print $1; exit}'; }
was_running=false
if pid="$(main_pid)" && [ -n "$pid" ]; then
  was_running=true
  kill -TERM "$pid"
  for _ in $(seq 1 15); do [ -n "$(main_pid)" ] || break; sleep 1; done
fi

mkdir -p "$(dirname "$TARGET")" "$(dirname "$LAUNCHER")"
install -m755 "$BUILT" "$TARGET"
install -m755 "$ROOT/scripts/fork/ipaforge-launch" "$LAUNCHER"
echo "installed IPAForge $VERSION to $TARGET"

if $was_running; then
  # A transient user unit, not a child of this shell: if the caller's session ends, the AppImage runtime
  # that mounts the app would go with it and the app would die with SIGBUS.
  systemd-run --user --collect --quiet --unit="ipaforge-$(date +%s)" "$LAUNCHER"
  echo "restarted IPAForge"
fi
