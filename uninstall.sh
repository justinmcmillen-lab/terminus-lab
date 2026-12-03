#!/usr/bin/env bash
# Removes Terminus Lab completely: sudo ./uninstall.sh
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo"; exit 1; }
systemctl disable --now terminus-lab 2>/dev/null || true
rm -f /etc/systemd/system/terminus-lab.service
systemctl daemon-reload
rm -rf /opt/terminus-lab
userdel termlab 2>/dev/null || true
echo "Terminus Lab removed."
