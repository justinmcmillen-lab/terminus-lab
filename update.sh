#!/usr/bin/env bash
# Pull the latest Terminus Lab from GitHub and reinstall it.
# Run on Terminus from inside the cloned folder:  ./update.sh
set -euo pipefail
cd "$(dirname "$0")"
echo ">> Pulling the latest code from GitHub"
git pull --ff-only
echo ">> Reinstalling (your apps.json is kept)"
sudo ./install.sh
