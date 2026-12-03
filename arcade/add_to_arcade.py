#!/usr/bin/env python3
"""
add_to_arcade.py - put SIGNAL and the Terminus Neural Map on the TERMINUS ARCADE lobby.

  sudo python3 add_to_arcade.py PORT [ART_FOLDER]

It adds (or updates) two "extras" in the arcade's lobby.json, copies their neon
logos next to it, and rebuilds the lobby with terminus-lobby. Safe to run again:
it replaces its own two entries and leaves every other game alone.
Needs the Terminus Zero lobby (terminus-lobby) to be installed. Python standard library only.
"""
import json
import os
import shutil
import subprocess
import sys

LOBBY_PY = "/opt/terminus-zero/make_lobby.py"
CONTAINER = os.environ.get("LOBBY_CONTAINER", "games")
WEBROOT = "/usr/share/nginx/html"
OURS = ("SIGNAL", "Terminus Neural Map")


def sh(cmd):
    p = subprocess.run(cmd, capture_output=True, text=True)
    return p.returncode, (p.stdout + p.stderr).strip()


def cfg_dir():
    """Same place make_lobby.py keeps lobby.json: the games folder, or lobby-config/ next to it."""
    code, out = sh(["docker", "inspect", "-f", '{{range .Mounts}}{{.Source}}|{{.Destination}}{{"\\n"}}{{end}}', CONTAINER])
    if code == 0:
        for line in out.splitlines():
            src, _, dst = line.partition("|")
            if dst.rstrip("/") == WEBROOT and os.path.isdir(src):
                return src
    return os.path.join(os.path.dirname(LOBBY_PY), "lobby-config")


def rebuild():
    for cmd in (["/usr/local/bin/terminus-lobby"], ["python3", LOBBY_PY]):
        if os.path.exists(cmd[-1]) or os.path.exists(cmd[0]):
            code, out = sh(cmd)
            return code == 0, out
    return False, "terminus-lobby not found"


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    port = int(sys.argv[1])
    art = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.abspath(__file__))
    if not os.path.exists(LOBBY_PY):
        sys.exit("The TERMINUS ARCADE lobby (Terminus Zero) isn't installed, so there's nothing to add to.")
    d = cfg_dir()
    path = os.path.join(d, "lobby.json")
    if not os.path.exists(path):                 # let the lobby create its defaults first (keeps Dusty Gulch)
        rebuild()
    os.makedirs(d, exist_ok=True)
    try:
        with open(path) as f:
            cfg = json.load(f)
    except (OSError, ValueError):
        sys.exit(f"Couldn't read {path}. Run 'sudo terminus-lobby' once, then try again.")

    for name in ("signal.svg", "neural-map.svg"):
        shutil.copy2(os.path.join(art, name), os.path.join(d, "terminus-lab-" + name))
    extras = [e for e in cfg.get("extras", []) if e.get("name") not in OURS]
    extras += [
        {"name": "SIGNAL", "port": port, "path": "/signal.html",
         "description": "Fly a signal through Terminus and learn real Linux commands.",
         "color": "#00e5ff", "icon": "", "logo": "terminus-lab-signal.svg"},
        {"name": "Terminus Neural Map", "port": port, "path": "/map.html",
         "description": "Terminus as a living brain: real folders, live processes, network packets.",
         "color": "#39ff14", "icon": "", "logo": "terminus-lab-neural-map.svg"},
    ]
    cfg["extras"] = extras
    with open(path, "w") as f:
        json.dump(cfg, f, indent=2)
    print(f"Updated {path}")
    ok, out = rebuild()
    print(out)
    if not ok:
        sys.exit("Couldn't rebuild the lobby. Try: sudo terminus-lobby")
    print("SIGNAL and the Neural Map are on the TERMINUS ARCADE: http://terminus:8081/")


if __name__ == "__main__":
    main()
