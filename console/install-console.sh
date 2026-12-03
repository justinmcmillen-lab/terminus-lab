#!/usr/bin/env bash
# Terminus Console installer: real terminals in the browser, tailnet only, password protected.
# Run from your own account (not as root) inside the terminus-lab folder:
#
#   sudo ./console/install-console.sh
#
# Options:  CONSOLE_PORT=7681   RESET_PASSWORD=1 (choose a new password)
set -euo pipefail

say() { printf '\033[1;32m>>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m!!\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run with sudo: sudo ./console/install-console.sh"
CUSER="${CONSOLE_USER:-${SUDO_USER:-}}"
[ -n "$CUSER" ] && [ "$CUSER" != "root" ] || die "Run it from your own account with sudo (not logged in as root), so the terminals run as you."
CHOME="$(getent passwd "$CUSER" | cut -d: -f6)"
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST=/opt/terminus-console
UNIT=/etc/systemd/system/terminus-console.service
PORT="${CONSOLE_PORT:-$(sed -n 's/^Environment=PORT=//p' "$UNIT" 2>/dev/null || true)}"
PORT="${PORT:-7681}"

command -v tailscale >/dev/null || say "Note: Tailscale isn't installed. The Terminals tab only opens for visitors on your tailnet (or on Terminus itself)."
NODE="$(command -v node || true)"; [ -n "$NODE" ] || die "Node.js not found (sudo apt install nodejs)"

# 1. the terminal engine (ttyd) and tmux
# ttyd is only packaged for newer Debian releases. If apt doesn't have it, download the official
# ready-made program from its GitHub releases and check it against the release's SHA256SUMS first.
install_ttyd() {
  if command -v ttyd >/dev/null && ttyd --help 2>&1 | grep -q -- '--writable'; then return 0; fi
  if apt-cache show ttyd >/dev/null 2>&1 && apt-get install -y ttyd >/dev/null 2>&1 && ttyd --help 2>&1 | grep -q -- '--writable'; then say "Installed ttyd from apt"; return 0; fi
  command -v curl >/dev/null || apt-get install -y curl >/dev/null
  case "$(uname -m)" in
    x86_64) asset=ttyd.x86_64 ;; aarch64|arm64) asset=ttyd.aarch64 ;; armv7l) asset=ttyd.armhf ;; armv6l) asset=ttyd.arm ;; i?86) asset=ttyd.i686 ;;
    *) die "No ready-made ttyd for this CPU ($(uname -m))." ;;
  esac
  ver="$(curl -fsSL https://api.github.com/repos/tsl0922/ttyd/releases/latest 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["tag_name"])' 2>/dev/null || true)"
  ver="${ver:-1.7.7}"
  say "apt doesn't have ttyd here, so downloading the official ttyd $ver ($asset) from GitHub"
  tmp="$(mktemp -d)"
  base="https://github.com/tsl0922/ttyd/releases/download/$ver"
  curl -fsSL -o "$tmp/$asset" "$base/$asset" || die "Download failed: $base/$asset"
  curl -fsSL -o "$tmp/SHA256SUMS" "$base/SHA256SUMS" || die "Couldn't get the checksum file, so I won't install an unchecked download."
  ( cd "$tmp" && awk -v a="$asset" '$2 == a || $2 == "*"a' SHA256SUMS | sed 's/\*//' | grep -q . && awk -v a="$asset" '$2 == a || $2 == "*"a' SHA256SUMS | sed 's/\*//' | sha256sum -c - >/dev/null ) \
    || { rm -rf "$tmp"; die "The download didn't match its checksum, so it was NOT installed."; }
  install -m 0755 "$tmp/$asset" /usr/local/bin/ttyd
  rm -rf "$tmp"
  say "Installed ttyd $(ttyd --version 2>&1 | head -n1 | awk '{print $NF}') to /usr/local/bin (checksum verified)"
}
install_ttyd
ttyd --help 2>&1 | grep -q -- '--writable' || die "This ttyd is too old (it needs --writable, ttyd 1.7+)."
command -v tmux >/dev/null || { say "Installing tmux"; apt-get install -y tmux >/dev/null; }

# 2. the program files (owned by root so nothing can quietly change them)
say "Installing to $DEST (terminals will run as $CUSER)"
install -d -m 0755 "$DEST"
install -m 0644 "$SRC/console-server.js" "$SRC/tmux.conf" "$DEST/"
rm -f "$DEST/console.html"   # older versions had their own page; the terminals now live in the dashboard
install -m 0755 "$SRC/terminus-connect" /usr/local/bin/terminus-connect

# 3. the password (stored only as a scrypt hash, readable only by you)
CONF="$CHOME/.config/terminus-console"
install -d -o "$CUSER" -g "$(id -gn "$CUSER")" -m 0700 "$CONF"
if [ ! -s "$CONF/password.hash" ] || [ -n "${RESET_PASSWORD:-}" ]; then
  [ -t 0 ] || die "Run this in a terminal so it can ask you for a password."
  echo
  echo "   Choose a password for Terminus Console. Anyone who knows it gets a shell as $CUSER,"
  echo "   so make it a good one (at least 10 characters)."
  while :; do
    read -r -s -p "   Password: " p1; echo
    read -r -s -p "   Again:    " p2; echo
    [ "$p1" = "$p2" ] || { echo "   They didn't match. Try again."; continue; }
    [ ${#p1} -ge 10 ] || { echo "   Too short: use at least 10 characters."; continue; }
    break
  done
  printf '%s' "$p1" | "$NODE" "$DEST/console-server.js" --hash > "$CONF/password.hash"
  unset p1 p2
  chown "$CUSER:$(id -gn "$CUSER")" "$CONF/password.hash"; chmod 600 "$CONF/password.hash"
  say "Password saved (as a hash)."
fi

# 4. the service
say "Installing the terminus-console service"
cat > "$UNIT" <<EOF
[Unit]
Description=Terminus Console helper - the terminals in the Terminus Lab dashboard (localhost only, password protected)
After=network.target

[Service]
Type=simple
User=$CUSER
Environment=PORT=$PORT
Environment=BIND=127.0.0.1
Environment=HOME=$CHOME
ExecStart=$NODE $DEST/console-server.js
WorkingDirectory=$CHOME
RuntimeDirectory=terminus-console
RuntimeDirectoryMode=0700
Restart=always
RestartSec=5
KillMode=process

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable terminus-console >/dev/null 2>&1
systemctl restart terminus-console
sleep 2
systemctl is-active --quiet terminus-console || { journalctl -u terminus-console -n 30 --no-pager; die "It didn't start (log above)."; }

say "Done. Open the Terminals tab on your Terminus Lab dashboard (over Tailscale), e.g. http://$(hostname):PORT/#tab=term"
echo "   (PORT is your dashboard's port, usually 8091.) Sign in with the password you just chose."
echo "   New password later:   sudo RESET_PASSWORD=1 ./console/install-console.sh"
echo "   Remove it:            sudo ./console/uninstall-console.sh"
