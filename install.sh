#!/usr/bin/env bash
# Terminus Lab installer. Run from inside the unpacked folder:
#   sudo ./install.sh
# Options (environment variables):
#   PORT=8090        port to serve on
#   NO_DOCKER=1      do not add the dashboard user to the docker group
set -euo pipefail

# Port: what you asked for, else what the last install used, else the first free one from 8090.
UNIT=/etc/systemd/system/terminus-lab.service
PORT_ASKED="${PORT:-}"
if [ -z "$PORT_ASKED" ] && [ -f "$UNIT" ]; then PORT="$(sed -n 's/^Environment=PORT=//p' "$UNIT")"; fi
PORT="${PORT:-8090}"
DEST=/opt/terminus-lab
SVC_USER=termlab
SRC="$(cd "$(dirname "$0")" && pwd)"

say() { printf '\033[1;32m>>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m!!\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run with sudo: sudo ./install.sh"

NODE="$(command -v node || true)"
[ -n "$NODE" ] || die "Node.js not found. Install it with: sudo apt install nodejs"
NODE_MAJOR="$("$NODE" -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || die "Node $NODE_MAJOR is too old; Terminus Lab needs Node 18 or newer."
say "Using Node $("$NODE" -v) at $NODE"

port_busy() { ss -tlnH "sport = :$1" 2>/dev/null | grep -q .; }
systemctl is-active --quiet terminus-lab 2>/dev/null && systemctl stop terminus-lab
if port_busy "$PORT"; then
  [ -n "$PORT_ASKED" ] && die "Port $PORT is already in use. See what has it: sudo ss -tlnp 'sport = :$PORT'"
  say "Port $PORT is taken by something else ($(ss -tlnpH "sport = :$PORT" 2>/dev/null | grep -o 'users:(("[^"]*' | head -1 | cut -d'"' -f2 || echo unknown)); looking for a free one"
  for p in $(seq 8091 8099); do if ! port_busy "$p"; then PORT=$p; break; fi; done
  port_busy "$PORT" && die "No free port between 8090 and 8099. Choose one: sudo PORT=9090 ./install.sh"
fi
say "Using port $PORT"

# 1. A dedicated, unprivileged user (least privilege: it can only see what it is allowed to)
if ! id "$SVC_USER" >/dev/null 2>&1; then
  say "Creating system user '$SVC_USER'"
  useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$SVC_USER"
fi
for g in adm systemd-journal; do getent group "$g" >/dev/null && usermod -aG "$g" "$SVC_USER"; done
if [ -z "${NO_DOCKER:-}" ] && getent group docker >/dev/null; then
  say "Adding '$SVC_USER' to the docker group so the dashboard can list containers (NO_DOCKER=1 to skip)"
  usermod -aG docker "$SVC_USER"
fi

# 2. Copy the app. Files are owned by root so the service cannot change its own code.
say "Installing to $DEST"
mkdir -p "$DEST/public"
KEEP_APPS=""
[ -f "$DEST/apps.json" ] && KEEP_APPS="$(mktemp)" && cp "$DEST/apps.json" "$KEEP_APPS"
install -m 0644 "$SRC/server.js" "$DEST/server.js"
install -m 0644 "$SRC/apps.json" "$DEST/apps.json"
install -m 0644 "$SRC"/public/* "$DEST/public/"
install -m 0644 "$SRC/README.md" "$DEST/README.md" 2>/dev/null || true
if [ -n "$KEEP_APPS" ]; then
  # keep your apps.json, but add any new apps that come with this version
  "$NODE" -e 'const fs=require("fs");const mine=JSON.parse(fs.readFileSync(process.argv[1]));const def=JSON.parse(fs.readFileSync(process.argv[2]));for(const a of def)if(!mine.some(m=>m.name===a.name))mine.push(a);fs.writeFileSync(process.argv[3],JSON.stringify(mine,null,2)+"\n")' "$KEEP_APPS" "$SRC/apps.json" "$DEST/apps.json" || cp "$KEEP_APPS" "$DEST/apps.json"
  rm -f "$KEEP_APPS"; say "Kept your apps.json (and added any new apps)"
fi
chown -R root:root "$DEST"

# 3. systemd service
say "Installing systemd service"
sed -e "s#@NODE@#$NODE#" -e "s#@PORT@#$PORT#" "$SRC/terminus-lab.service" > /etc/systemd/system/terminus-lab.service
systemctl daemon-reload
systemctl enable terminus-lab >/dev/null 2>&1
systemctl restart terminus-lab
sleep 1
systemctl is-active --quiet terminus-lab || { journalctl -u terminus-lab -n 30 --no-pager; die "Service failed to start (log above)."; }

# 4. The TERMINUS ARCADE (from Terminus Zero): add SIGNAL and the Neural Map as neon signs
if [ -z "${NO_ARCADE:-}" ] && [ -f /opt/terminus-zero/make_lobby.py ]; then
  say "Adding SIGNAL and the Neural Map to the TERMINUS ARCADE"
  python3 "$SRC/arcade/add_to_arcade.py" "$PORT" "$SRC/arcade" | tail -1 || say "(couldn't update the arcade; later run: sudo python3 $SRC/arcade/add_to_arcade.py $PORT)"
fi

# 5. Terminus Console (browser terminals): refresh it too, if you installed it
if [ -f /etc/systemd/system/terminus-console.service ]; then
  say "Updating Terminus Console"
  "$SRC/console/install-console.sh" | tail -n 3 || say "(couldn't update Terminus Console; run: sudo ./console/install-console.sh)"
fi

# 6. Firewall hint
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  say "ufw is active. To allow the dashboard from your LAN and Tailscale:"
  echo "     sudo ufw allow $PORT/tcp"
fi

say "Terminus Lab is running."
for ip in $(hostname -I); do case "$ip" in *:*) ;; *) echo "     http://$ip:$PORT" ;; esac; done
echo "     http://$(hostname):$PORT   (works over Tailscale MagicDNS)"
echo
echo "   SIGNAL (the game):  http://$(hostname):$PORT/signal.html"
echo "   Neural map only:    http://$(hostname):$PORT/map.html"
echo
echo "   status:   systemctl status terminus-lab"
echo "   logs:     journalctl -u terminus-lab -f"
echo "   your app list: sudo nano $DEST/apps.json   (then: sudo systemctl restart terminus-lab)"
