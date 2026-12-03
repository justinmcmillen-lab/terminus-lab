# Terminus Lab

A read-only dashboard, file-system explorer, network map and Linux learning tool for **Terminus**.
It runs on Terminus itself at **http://terminus:8090** and has two themes: **Hacker** and **Professional**.

## What's inside

| Tab | What you get |
|---|---|
| **Dashboard** | **Terminus in 3D**: Terminus's real folder tree drawn as a neural network. Folders are neurons and their connections are glowing axons. Running processes orbit the folder their program runs from, and busy ones fire signals from `/` down the path to it, lighting the pathway as they go. Dashed pink arcs link each process to the one that started it, your router, the Internet and every device on your Tailscale network sit around it, with packets travelling those links in time with real traffic. Background sparks fire faster as the CPU gets busier. Switch between **3D** and a flat **2D** radial map (one ring per folder level) with every feature in both. Drag to rotate (3D) or move (2D), scroll to zoom, click a folder to open it, F for full screen. Below that: live CPU (per core), memory, swap, load, network speed, disks, temperatures and fans, your apps' up/down lights, Docker containers, top processes, services, logged-in users and recent warnings from the system log. Every card says where the number comes from and which command shows the same thing. |
| **File system** | A clickable tree of the whole Linux file system, colour-coded by purpose (programs, config, changing data, virtual, your apps…). Every important folder is explained. Click a file to look inside it. Click a permission string to open an interactive `chmod` decoder. A guided tour shows you the folders worth knowing. |
| **Network** | A live diagram: Internet → router → Terminus's interfaces → listening ports → your apps, plus your Tailscale peers. Tables explain each interface (eth, wlan, docker0, veth, tailscale0) and each open port. A subnet calculator shows the network bits and host bits of an IP address. |
| **SIGNAL** (`/signal.html`) | A game for learning real Linux. Type actual commands (`cd`, `ls -l`, `cat`, `ps aux | grep`, `ss -tln`, `df -h`, `whoami`, pipes…) into a real, read-only terminal into Terminus, and the neural map reacts to each one. **Missions**: 14 short lessons (where am I, moving around, absolute and relative paths, hidden files, everything is a file, permissions, processes, where a program lives, pipes, ports, your network, your tailnet (`tailscale status`), disk and memory, users and root), each done for real with stars and XP. **Route**: fly the signal to target folders in as few moves as you can, with arrow keys or a controller (PS5-friendly). Even rounds are riddles about what a folder is for. **Free roam**: a sandbox terminal. Commands that would change something (`rm`, `sudo`, `chmod`…) explain what they would do instead. |
| **Neural map** (`/map.html`) | The 3D/2D map on its own, full window. |
| **Learn** | About 110 commands in a searchable cheat sheet, marked safe, careful or dangerous (click an example to copy it, tick the ones you've learned). There are also 20 best practices, 9 short lessons and a quiz. |

## Install (on Terminus)

```bash
git clone https://github.com/justinmcmillen-lab/terminus-lab.git ~/terminus-lab
cd ~/terminus-lab
sudo ./install.sh
```

Then open **http://terminus:8090** (or Terminus's IP) from any device on your LAN or tailnet.

## Update

```bash
cd ~/terminus-lab && ./update.sh
```

That pulls the latest code from GitHub and reinstalls it. Your `apps.json` is kept.

The only requirement is Node.js 18+, which Terminus already has for Dusty Gulch. There's nothing to `npm install`.

Options: the installer uses port 8090, or the next free port up to 8099 if 8090 is taken, and remembers it for updates. `sudo PORT=8095 ./install.sh` forces a port, `sudo NO_DOCKER=1 ./install.sh` to keep it out of the docker group.

## TERMINUS ARCADE

If the Terminus Zero arcade lobby is installed, `install.sh` adds **SIGNAL** and the **Terminus Neural Map** to it as neon signs (`sudo NO_ARCADE=1 ./install.sh` skips that). Re-running it just refreshes their port.

## Terminals tab (optional)

Real terminal windows right in the dashboard: a shell on Terminus, and one-click `ssh` to every device on your tailnet (the Cardputer, Proxmox, your iMac…). Turn it on once:

```bash
cd ~/terminus-lab && git pull && sudo ./console/install-console.sh
```

- **Tailnet only.** The Terminals tab only works when you've opened the dashboard over Tailscale (e.g. `http://terminus:8091`) or on Terminus itself, never from plain home Wi-Fi.
- **Password protected.** You choose it at install. It's stored only as a scrypt hash, and wrong guesses lock you out for longer each time.
- **Runs as you,** like SSHing in from your iMac, so `sudo` works. Behind the scenes a small helper, `terminus-console`, does the terminal work as you, because the dashboard itself runs as the locked-down `termlab` user and stays look-only. The helper listens only on 127.0.0.1 and uses [ttyd](https://github.com/tsl0922/ttyd) on a private socket.
- **Sessions survive.** Every window runs in tmux. Close it and it keeps running; open the same device again, from any computer, and you're back where you were. Type `exit` to really end one.
- **Usernames are asked the first time** for each device and remembered. Use *change user* to switch. The first time, it also offers to make an SSH key and copy it to the device, so after that you won't need a password.

New password: `sudo RESET_PASSWORD=1 ./console/install-console.sh` · Remove: `sudo ./console/uninstall-console.sh`

## Safety

- **Read-only.** The server only answers GET requests. It never runs a command with anything you typed in, and systemd mounts the whole disk read-only for it (`ProtectSystem=strict`).
- **Its own user.** It runs as `termlab`, a system user with no login and no password. It sees only what that user is allowed to see, so "Permission denied" in the explorer is Linux permissions at work.
- **Secrets stay hidden.** The file viewer refuses SSH keys, `/etc/shadow`, `.env` files, anything named like a password/secret/token, and Ragnar's data folders.
- **Docker caveat.** Membership in the `docker` group is effectively root. The dashboard only runs `docker ps`, but if you'd rather not grant it, install with `NO_DOCKER=1`.
- Anyone who can reach port 8090 can see your file *names* and system info. Keep it on the LAN and Tailscale. Don't forward it on your router.

## Everyday commands

```bash
systemctl status terminus-lab        # is it running?
sudo systemctl restart terminus-lab  # restart after editing apps.json
journalctl -u terminus-lab -f        # watch its log
sudo nano /opt/terminus-lab/apps.json  # add or rename apps and ports
sudo ./uninstall.sh                  # remove it completely
```

## Files

```
server.js            Node server (built-in modules only)
apps.json            your apps and their ports (the green/red lights)
public/index.html    the page
public/app.css       both themes
public/app.js        dashboard, explorer, network map, learn tab
public/fs3d.js       the 3D folder + process map
public/knowledge.js  folder explanations, ports, commands, lessons, quiz
console/             the Terminals tab's helper (optional; tailnet only, password protected)
arcade/              neon logos + add_to_arcade.py (puts SIGNAL and the map on the arcade)
public/signal.*      SIGNAL, the Linux learning game
public/map.html      the neural map on its own page
install.sh           installer      uninstall.sh  remover      update.sh  pull + reinstall
terminus-lab.service systemd unit template
```
