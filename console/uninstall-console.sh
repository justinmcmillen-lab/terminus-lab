#!/usr/bin/env bash
# Removes Terminus Console (the browser terminals). Your SSH keys and saved usernames are kept.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo"; exit 1; }
systemctl disable --now terminus-console 2>/dev/null || true
rm -f /etc/systemd/system/terminus-console.service /usr/local/bin/terminus-connect
systemctl daemon-reload
rm -rf /opt/terminus-console
echo "Terminus Console removed. (ttyd and tmux are still installed; your ~/.ssh keys are untouched.)"
