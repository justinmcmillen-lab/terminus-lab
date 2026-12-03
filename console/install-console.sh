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

command -v tailscale >/dev/null || die "Tailscale isn't installed. Terminus Console only listens on your tailnet, so it needs Tailscale."
tailscale ip -4 >/dev/null 2>&1 || die "Tailscale isn't connected. Run: sudo tailscale up"
NODE="$(command -v node || true)"; [ -n "$NODE" ] || die "Node.js not found (sudo apt install nodejs)"

# 1. the terminal engine (ttyd) and tmux
need=()
command -v ttyd >/dev/null || need+=(ttyd)
command -v tmux >/dev/null || need+=(tmux)
if [ ${#need[@]} -gt 0 ]; then say "Installing ${need[*]}"; apt-get update -qq && apt-get install -y "${need[@]}"; fi
ttyd --help 2>&1 | grep -q -- '--writable' || die "This ttyd is too old (it needs --writable, ttyd 1.7+)."

# 2. the program files (owned by root so nothing can quietly change them)
say "Installing to $DEST (terminals will run as $CUSER)"
install -d -m 0755 "$DEST"
install -m 0644 "$SRC/console-server.js" "$SRC/console.html" "$SRC/tmux.conf" "$DEST/"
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
Description=Terminus Console - browser terminals for the tailnet (password protected)
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
User=$CUSER
Environment=PORT=$PORT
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

TSIP="$(tailscale ip -4 | head -n1)"
say "Terminus Console is running, for your tailnet only:"
echo "     http://$(hostname):$PORT     (or http://$TSIP:$PORT)"
echo "   It's also in the Terminals tab of the Terminus Lab dashboard."
echo "   New password later:   sudo RESET_PASSWORD=1 ./console/install-console.sh"
echo "   Remove it:            sudo ./console/uninstall-console.sh"
