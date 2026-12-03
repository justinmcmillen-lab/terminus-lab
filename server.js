#!/usr/bin/env node
// Terminus Lab — a read-only dashboard, file-system explorer, network map and
// Linux learning tool for the Terminus home server.
// Zero dependencies: uses only Node's built-in modules (Node 18+).
//
// SAFETY: nothing here changes the system. Commands are run with execFile and
// fixed arguments (never a shell, never user input in a command line).

'use strict';
const http = require('http');
const net = require('net');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const PORT = parseInt(process.env.PORT || '8090', 10);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC = path.join(__dirname, 'public');
const APPS_FILE = path.join(__dirname, 'apps.json');
const MAX_LIST = 3000;          // max entries returned for one directory
const MAX_PEEK = 64 * 1024;     // max bytes shown from a file

// ---------------------------------------------------------------- helpers
function run(cmd, args, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } },
      (err, stdout) => resolve(err && !stdout ? null : String(stdout || '')));
  });
}
async function readText(p, max = 256 * 1024) {
  try {
    const fh = await fsp.open(p, 'r');
    try {
      const buf = Buffer.alloc(max);
      const { bytesRead } = await fh.read(buf, 0, max, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally { await fh.close(); }
  } catch { return null; }
}
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}
function withTimeout(promise, ms, fallback) {
  return Promise.race([promise, new Promise((r) => setTimeout(() => r(fallback), ms))]);
}

// ------------------------------------------------------- users and groups
let userMap = {}, groupMap = {};
async function loadIds() {
  const pw = (await readText('/etc/passwd')) || '';
  userMap = {};
  for (const line of pw.split('\n')) { const f = line.split(':'); if (f.length > 2) userMap[f[2]] = f[0]; }
  const gr = (await readText('/etc/group')) || '';
  groupMap = {};
  for (const line of gr.split('\n')) { const f = line.split(':'); if (f.length > 2) groupMap[f[2]] = f[0]; }
}

// --------------------------------------------- background samplers (CPU, net)
let cpuPrev = null, cpuNow = { total: 0, cores: [] };
let netPrev = null, netRates = {};
async function sampleCpu() {
  const txt = await readText('/proc/stat', 32 * 1024);
  if (!txt) return;
  const rows = txt.split('\n').filter((l) => /^cpu\d*\s/.test(l)).map((l) => {
    const n = l.trim().split(/\s+/).slice(1).map(Number);
    const idle = n[3] + (n[4] || 0);
    const total = n.reduce((a, b) => a + b, 0);
    return { idle, total };
  });
  if (cpuPrev && cpuPrev.length === rows.length) {
    const pct = rows.map((r, i) => {
      const dt = r.total - cpuPrev[i].total, di = r.idle - cpuPrev[i].idle;
      return dt > 0 ? Math.max(0, Math.min(100, (1 - di / dt) * 100)) : 0;
    });
    cpuNow = { total: pct[0], cores: pct.slice(1) };
  }
  cpuPrev = rows;
}
async function sampleNet() {
  const txt = await readText('/proc/net/dev');
  if (!txt) return;
  const now = Date.now();
  const cur = {};
  for (const line of txt.split('\n').slice(2)) {
    const m = line.match(/^\s*([^:]+):\s*(.*)$/);
    if (!m) continue;
    const n = m[2].trim().split(/\s+/).map(Number);
    cur[m[1]] = { rx: n[0], tx: n[8], t: now };
  }
  if (netPrev) {
    for (const k of Object.keys(cur)) {
      const p = netPrev[k];
      if (!p) continue;
      const dt = (cur[k].t - p.t) / 1000;
      if (dt > 0) netRates[k] = { rxRate: Math.max(0, (cur[k].rx - p.rx) / dt), txRate: Math.max(0, (cur[k].tx - p.tx) / dt), rxTotal: cur[k].rx, txTotal: cur[k].tx };
    }
  }
  netPrev = cur;
}
setInterval(() => { sampleCpu(); sampleNet(); }, 2000);

// ------------------------------------------------------------ system info
async function osRelease() {
  const t = (await readText('/etc/os-release')) || '';
  const o = {};
  for (const l of t.split('\n')) { const m = l.match(/^(\w+)=(.*)$/); if (m) o[m[1]] = m[2].replace(/^"|"$/g, ''); }
  return o.PRETTY_NAME || 'Linux';
}
async function memInfo() {
  const t = (await readText('/proc/meminfo')) || '';
  const o = {};
  for (const l of t.split('\n')) { const m = l.match(/^(\w+):\s+(\d+)/); if (m) o[m[1]] = Number(m[2]) * 1024; }
  return {
    total: o.MemTotal || 0, available: o.MemAvailable || 0, free: o.MemFree || 0,
    buffers: o.Buffers || 0, cached: (o.Cached || 0) + (o.SReclaimable || 0),
    used: (o.MemTotal || 0) - (o.MemAvailable || 0),
    swapTotal: o.SwapTotal || 0, swapUsed: (o.SwapTotal || 0) - (o.SwapFree || 0),
  };
}
async function disks() {
  const out = await run('df', ['-B1', '-T', '-x', 'tmpfs', '-x', 'devtmpfs', '-x', 'squashfs', '-x', 'overlay', '-x', 'efivarfs']);
  if (!out) return [];
  return out.trim().split('\n').slice(1).map((l) => {
    const f = l.trim().split(/\s+/);
    return { device: f[0], fstype: f[1], size: +f[2], used: +f[3], avail: +f[4], mount: f.slice(6).join(' ') };
  }).filter((d) => d.size > 0);
}
async function temps() {
  const res = [];
  let dirs = [];
  try { dirs = await fsp.readdir('/sys/class/hwmon'); } catch { return res; }
  for (const d of dirs) {
    const base = path.join('/sys/class/hwmon', d);
    const name = ((await readText(path.join(base, 'name'))) || d).trim();
    let files = [];
    try { files = await fsp.readdir(base); } catch { continue; }
    for (const f of files) {
      let m = f.match(/^(temp|fan)(\d+)_input$/);
      if (!m) continue;
      const raw = Number(((await readText(path.join(base, f))) || '').trim());
      if (!isFinite(raw)) continue;
      const label = ((await readText(path.join(base, `${m[1]}${m[2]}_label`))) || '').trim();
      if (m[1] === 'temp') { if (raw > 0) res.push({ kind: 'temp', chip: name, label: label || `temp${m[2]}`, value: raw / 1000 }); }
      else res.push({ kind: 'fan', chip: name, label: label || `fan${m[2]}`, value: raw });
    }
  }
  return res;
}
async function processes() {
  const out = await run('ps', ['-eo', 'pid,user:12,pcpu,pmem,rss,etime,comm', '--sort=-pcpu', '--no-headers']);
  if (!out) return { count: 0, top: [] };
  const lines = out.trim().split('\n');
  const parse = (l) => { const f = l.trim().split(/\s+/); return { pid: +f[0], user: f[1], cpu: +f[2], mem: +f[3], rss: +f[4] * 1024, elapsed: f[5], cmd: f.slice(6).join(' ') }; };
  const all = lines.map(parse).filter((p) => p.cmd !== 'ps');
  const byMem = [...all].sort((a, b) => b.rss - a.rss).slice(0, 12);
  return { count: all.length, topCpu: all.slice(0, 12), topMem: byMem };
}
async function services() {
  const running = await run('systemctl', ['list-units', '--type=service', '--state=running', '--no-legend', '--plain', '--no-pager']);
  const failed = await run('systemctl', ['list-units', '--state=failed', '--no-legend', '--plain', '--no-pager']);
  const parse = (o) => (o || '').trim().split('\n').filter(Boolean).map((l) => {
    const f = l.trim().split(/\s+/); return { unit: f[0], load: f[1], active: f[2], sub: f[3], desc: f.slice(4).join(' ') };
  });
  return { running: parse(running), failed: parse(failed), available: running !== null };
}
async function docker() {
  const out = await run('docker', ['ps', '-a', '--format', '{{json .}}']);
  if (out === null) return { available: false, containers: [] };
  const containers = out.trim().split('\n').filter(Boolean).map((l) => {
    try { const j = JSON.parse(l); return { name: j.Names, image: j.Image, state: j.State, status: j.Status, ports: j.Ports }; } catch { return null; }
  }).filter(Boolean);
  return { available: true, containers };
}
async function listening() {
  let out = await run('ss', ['-tulnpH']);
  if (out === null) out = await run('ss', ['-tulnH']);
  if (out === null) return procNetListening();
  if (!out) return [];
  const seen = new Set();
  return out.trim().split('\n').map((l) => {
    const f = l.trim().split(/\s+/);
    const local = f[4] || '';
    const i = local.lastIndexOf(':');
    const addr = local.slice(0, i).replace(/^\[|\]$/g, '').replace(/%.*/, '');
    const port = Number(local.slice(i + 1));
    const pm = (f.slice(6).join(' ').match(/\(\("([^"]+)"/) || [])[1] || null;
    return { proto: f[0], addr, port, process: pm };
  }).filter((x) => {
    const k = `${x.proto}/${x.addr}/${x.port}`; if (seen.has(k)) return false; seen.add(k); return x.port > 0;
  }).sort((a, b) => a.port - b.port);
}
// Fallback when `ss` is missing: read the kernel's socket tables directly.
async function procNetListening() {
  const res = [], seen = new Set();
  const hex4 = (h) => [6, 4, 2, 0].map((i) => parseInt(h.substr(i, 2), 16)).join('.');
  for (const [file, proto] of [['tcp', 'tcp'], ['tcp6', 'tcp'], ['udp', 'udp'], ['udp6', 'udp']]) {
    const t = (await readText('/proc/net/' + file, 1024 * 1024)) || '';
    for (const l of t.split('\n').slice(1)) {
      const f = l.trim().split(/\s+/);
      if (f.length < 4) continue;
      if (proto === 'tcp' && f[3] !== '0A') continue;           // 0A = LISTEN
      if (proto === 'udp' && f[3] !== '07') continue;           // 07 = unconnected
      const [ah, ph] = f[1].split(':');
      const port = parseInt(ph, 16);
      const addr = ah.length === 8 ? hex4(ah) : (/^0+$/.test(ah) ? '::' : ah === '00000000000000000000000001000000' ? '::1' : 'ipv6');
      const k = `${proto}/${addr}/${port}`;
      if (!seen.has(k) && port > 0) { seen.add(k); res.push({ proto, addr, port, process: null }); }
    }
  }
  return res.sort((a, b) => a.port - b.port);
}
async function gateway() {
  const t = (await readText('/proc/net/route')) || '';
  for (const l of t.split('\n').slice(1)) {
    const f = l.trim().split(/\s+/);
    if (f[1] === '00000000' && f[2]) {
      const h = f[2];
      const ip = [6, 4, 2, 0].map((i) => parseInt(h.substr(i, 2), 16)).join('.');
      return { iface: f[0], ip };
    }
  }
  return null;
}
async function dns() {
  const t = (await readText('/etc/resolv.conf')) || '';
  return t.split('\n').filter((l) => /^nameserver\s/.test(l)).map((l) => l.split(/\s+/)[1]);
}
async function linkInfo() {
  const out = await run('ip', ['-j', 'link']);
  const map = {};
  try { for (const l of JSON.parse(out || '[]')) map[l.ifname] = { state: l.operstate, mac: l.address, mtu: l.mtu, type: l.link_type }; } catch {}
  return map;
}
async function wireless() {
  const t = (await readText('/proc/net/wireless')) || '';
  const o = {};
  for (const l of t.split('\n').slice(2)) {
    const m = l.match(/^\s*([^:]+):\s+\S+\s+([\d.]+)\.?\s+(-?[\d.]+)/);
    if (m) o[m[1]] = { quality: Number(m[2]), signalDbm: Number(m[3]) };
  }
  return o;
}
async function tailscale() {
  const out = await run('tailscale', ['status', '--json'], 3000);
  if (!out) return { available: false };
  try {
    const j = JSON.parse(out);
    const peers = Object.values(j.Peer || {}).map((p) => ({
      name: (p.HostName || (p.DNSName || '').split('.')[0] || '').replace(/\.$/, ''), dns: (p.DNSName || '').replace(/\.$/, ''),
      ip: (p.TailscaleIPs || [])[0], os: p.OS, online: !!p.Online, active: !!p.Active,
      rx: p.RxBytes || 0, tx: p.TxBytes || 0,                       // bytes this machine got from / sent to that device
      direct: !!p.CurAddr, relay: p.Relay || '', lastSeen: p.LastSeen || null, exitNode: !!p.ExitNode,
    }));
    return { available: true, state: j.BackendState, self: { name: j.Self && j.Self.HostName, ip: j.Self && (j.Self.TailscaleIPs || [])[0] }, tailnet: j.CurrentTailnet && j.CurrentTailnet.Name, peers };
  } catch { return { available: false }; }
}
async function loggedIn() {
  const out = await run('who', []);
  return (out || '').trim().split('\n').filter(Boolean).map((l) => { const f = l.trim().split(/\s+/); return { user: f[0], tty: f[1], since: f.slice(2, 4).join(' '), from: (l.match(/\(([^)]+)\)/) || [])[1] || '' }; });
}
async function packages() {
  return cached('packages', 30 * 60 * 1000, async () => {
    const st = (await readText('/var/lib/dpkg/status', 64 * 1024 * 1024)) || '';
    const installed = (st.match(/^Status: install ok installed$/gm) || []).length;
    const up = await run('apt', ['list', '--upgradable'], 20000);
    const upgradable = up === null ? null : up.split('\n').filter((l) => l.includes('[upgradable')).length;
    return { installed, upgradable };
  });
}
async function recentLogs() {
  const out = await run('journalctl', ['-p', 'warning', '-n', '40', '--no-pager', '-o', 'short-iso', '-q']);
  if (out === null) return { available: false, lines: [] };
  return { available: true, lines: out.trim().split('\n').filter(Boolean).slice(-40) };
}
async function consoleInfo() {
  const unit = await readText('/etc/systemd/system/terminus-console.service');
  if (!unit) return { installed: false };
  const port = Number((unit.match(/^Environment=PORT=(\d+)/m) || [])[1] || 7681);
  const st = await run('systemctl', ['is-active', 'terminus-console']);
  return { installed: true, active: (st || '').trim() === 'active', port };
}
async function appsStatus(listen) {
  let apps = [];
  try { apps = JSON.parse(await fsp.readFile(APPS_FILE, 'utf8')); } catch {}
  const ports = new Set(listen.map((l) => l.port));
  return apps.map((a) => {
    const port = a.name === 'Terminus Lab' ? PORT : a.port;   // always show the port we really run on
    return { ...a, port, up: ports.has(port) };
  });
}
async function identity() {
  const out = await run('id', []);
  return { user: os.userInfo().username, id: (out || '').trim() };
}

async function system() {
  const [osName, mem, dsk, tmp, procs, svc, dock, listen, gw, ns, links, wifi, ts, who, pk, me, con] = await Promise.all([
    cached('os', 3600e3, osRelease), memInfo(), cached('df', 10e3, disks), temps(),
    cached('ps', 2500, processes), cached('svc', 10e3, services), cached('docker', 5e3, docker),
    cached('ss', 4e3, listening), gateway(), cached('dns', 60e3, dns), cached('links', 10e3, linkInfo),
    wireless(), cached('ts', 4e3, tailscale), cached('who', 15e3, loggedIn), withTimeout(packages(), 300, null),
    cached('id', 3600e3, identity), cached('console', 10e3, consoleInfo),
  ]);
  const cpus = os.cpus();
  const ifaces = Object.entries(os.networkInterfaces()).map(([name, addrs]) => ({
    name, addrs: addrs.map((a) => ({ family: a.family, address: a.address, cidr: a.cidr, internal: a.internal })),
    ...(links[name] || {}), wifi: wifi[name] || null, rates: netRates[name] || null,
  }));
  return {
    time: Date.now(), hostname: os.hostname(), os: osName, kernel: os.release(), arch: os.arch(),
    uptime: os.uptime(), load: os.loadavg(), cpu: { model: cpus[0] ? cpus[0].model.replace(/\s+/g, ' ') : '?', count: cpus.length, mhz: cpus.map((c) => c.speed), usage: cpuNow },
    mem, disks: dsk, sensors: tmp, processes: procs, services: svc, docker: dock, listening: listen,
    apps: await appsStatus(listen), net: { interfaces: ifaces, gateway: gw, dns: ns, tailscale: ts }, users: who, packages: pk,
    me, node: process.version, console: con,
  };
}

// ------------------------------------------------------- file system (read-only)
const DENY_PEEK = [
  /^\/etc\/(g?shadow|sudoers)(-|$)/, /\/\.ssh\//, /\/\.gnupg\//, /\.(pem|key|p12|pfx|kdbx)$/i,
  /(^|\/)\.env(\.|$)/, /(passw|secret|token|credential|private)/i,
  /^\/proc\/(kcore|kmsg|kallsyms)$/, /^\/proc\/\d+\/(mem|pagemap|environ|cmdline)$/, /^\/proc\/self\//,
  /^\/sys\/kernel\/debug/, /^\/home\/ragnar\/Ragnar\/(data|resources\/cracked|config)/i,
];
function modeString(m) {
  const t = (m & 0o170000) === 0o040000 ? 'd' : (m & 0o170000) === 0o120000 ? 'l' : (m & 0o170000) === 0o020000 ? 'c'
    : (m & 0o170000) === 0o060000 ? 'b' : (m & 0o170000) === 0o010000 ? 'p' : (m & 0o170000) === 0o140000 ? 's' : '-';
  const r = (b, c) => (m & b ? c : '-');
  let s = t + r(0o400, 'r') + r(0o200, 'w') + (m & 0o4000 ? (m & 0o100 ? 's' : 'S') : r(0o100, 'x'))
    + r(0o040, 'r') + r(0o020, 'w') + (m & 0o2000 ? (m & 0o010 ? 's' : 'S') : r(0o010, 'x'))
    + r(0o004, 'r') + r(0o002, 'w') + (m & 0o1000 ? (m & 0o001 ? 't' : 'T') : r(0o001, 'x'));
  return s;
}
function typeOf(st) {
  if (st.isDirectory()) return 'dir'; if (st.isSymbolicLink()) return 'link'; if (st.isFile()) return 'file';
  if (st.isCharacterDevice()) return 'chardev'; if (st.isBlockDevice()) return 'blockdev';
  if (st.isFIFO()) return 'pipe'; if (st.isSocket()) return 'socket'; return 'other';
}
function describeStat(name, full, st) {
  return {
    name, path: full, type: typeOf(st), size: st.size, mode: modeString(st.mode), octal: (st.mode & 0o7777).toString(8).padStart(4, '0'),
    owner: userMap[st.uid] || String(st.uid), group: groupMap[st.gid] || String(st.gid), mtime: st.mtimeMs, nlink: st.nlink, inode: st.ino,
  };
}
async function listDir(p) {
  const dir = path.resolve('/', p || '/');
  let st;
  try { st = await fsp.lstat(dir); } catch (e) { return { path: dir, error: e.code || e.message }; }
  const self = describeStat(path.basename(dir) || '/', dir, st);
  if (!st.isDirectory()) return { path: dir, self, error: 'ENOTDIR' };
  let names;
  try { names = await fsp.readdir(dir); } catch (e) { return { path: dir, self, error: e.code || e.message, entries: [] }; }
  const truncated = names.length > MAX_LIST;
  names = names.sort((a, b) => a.localeCompare(b)).slice(0, MAX_LIST);
  const entries = await Promise.all(names.map(async (n) => {
    const full = path.join(dir, n);
    try {
      const s = await fsp.lstat(full);
      const d = describeStat(n, full, s);
      if (s.isSymbolicLink()) {
        try { d.target = await fsp.readlink(full); } catch {}
        try { const t = await fsp.stat(full); d.targetType = typeOf(t); } catch { d.targetType = 'broken'; }
      }
      return d;
    } catch (e) { return { name: n, path: full, type: 'unknown', error: e.code }; }
  }));
  entries.sort((a, b) => {
    const da = a.type === 'dir' || a.targetType === 'dir', db = b.type === 'dir' || b.targetType === 'dir';
    return da === db ? a.name.localeCompare(b.name) : da ? -1 : 1;
  });
  return { path: dir, self, entries, truncated, total: names.length };
}
async function peekFile(p) {
  const file = path.resolve('/', p || '/');
  const SAFE = ['/etc/passwd', '/etc/group'];
  if (!SAFE.includes(file) && DENY_PEEK.some((re) => re.test(file))) return { path: file, denied: 'Terminus Lab will not display this file because it may hold passwords, keys or other secrets. Look at it yourself in a terminal if you really need to.' };
  let st;
  try { st = await fsp.stat(file); } catch (e) { return { path: file, error: e.code }; }
  if (!st.isFile()) return { path: file, error: 'Not a regular file (it is a ' + typeOf(st) + ')' };
  const kind = await run('file', ['-b', '--', file], 3000);
  const read = withTimeout((async () => {
    const fh = await fsp.open(file, 'r');
    try {
      const buf = Buffer.alloc(MAX_PEEK);
      const { bytesRead } = await fh.read(buf, 0, MAX_PEEK, 0);
      return buf.subarray(0, bytesRead);
    } finally { await fh.close(); }
  })().catch((e) => ({ err: e.code || e.message })), 2500, { err: 'Timed out reading' });
  const buf = await read;
  if (buf && buf.err) return { path: file, error: buf.err, kind: (kind || '').trim() };
  const binary = buf.subarray(0, 8192).includes(0);
  const res = { path: file, size: st.size, kind: (kind || '').trim(), truncated: buf.length >= MAX_PEEK, binary };
  if (binary) {
    const rows = [];
    for (let i = 0; i < Math.min(buf.length, 512); i += 16) {
      const chunk = buf.subarray(i, i + 16);
      rows.push(i.toString(16).padStart(8, '0') + '  ' + [...chunk].map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(48) + ' |' + [...chunk].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('') + '|');
    }
    res.hex = rows.join('\n');
  } else res.text = buf.toString('utf8');
  return res;
}
async function dirSize(p) {
  const dir = path.resolve('/', p || '/');
  if (dir === '/' || /^\/(proc|sys|dev|run)(\/|$)/.test(dir)) return { path: dir, error: 'Skipped: too big or a virtual file system' };
  const out = await run('du', ['-sb', '--', dir], 15000);
  if (!out) return { path: dir, error: 'Could not measure (permission denied or took too long)' };
  return { path: dir, bytes: Number(out.split(/\s+/)[0]) };
}

// ------------------------------------------------- 3D map: folder tree + processes
// Walks the real folder tree breadth-first (shallow levels first), with caps so
// a huge folder like /usr/share cannot blow up the picture.
async function tree3d(maxDepth) {
  maxDepth = Math.max(1, Math.min(5, maxDepth || 3));
  const PER_NODE = 28, TOTAL = 2200;
  const NO_DESCEND = /^\/(proc|sys|dev|run)$/;   // virtual: show, but don't walk inside
  const nodes = [{ id: 0, path: '/', name: '/', parent: -1, depth: 0, dirs: 0, files: 0, more: 0 }];
  let level = [0];
  while (level.length && nodes.length < TOTAL) {
    const next = [];
    await Promise.all(level.map(async (id) => {
      const n = nodes[id];
      let ents;
      try { ents = await fsp.readdir(n.path, { withFileTypes: true }); } catch (e) { n.locked = e.code === 'EACCES'; return; }
      const dirs = ents.filter((e) => e.isDirectory()).map((e) => e.name).sort();
      n.dirs = dirs.length; n.files = ents.length - dirs.length;
      if (n.depth >= maxDepth || NO_DESCEND.test(n.path)) { n.more = dirs.length; return; }
      const shown = dirs.slice(0, PER_NODE);
      n.more = dirs.length - shown.length;
      for (const name of shown) {
        if (nodes.length >= TOTAL) { n.more++; continue; }
        const child = { id: nodes.length, path: path.join(n.path, name), name, parent: id, depth: n.depth + 1, dirs: 0, files: 0, more: 0 };
        nodes.push(child); next.push(child.id);
      }
    }));
    level = next;
  }
  return { time: Date.now(), maxDepth, nodes };
}
const INTERP = /^\/(usr\/)?(s?bin|lib|lib64|libexec)\//;
function anchorFor(args) {
  if (/^\[.*\]$/.test(args)) return '/proc';                       // kernel thread
  const toks = args.split(/\s+/).map((t) => t.replace(/^-{1,2}[\w-]+=/, '').replace(/^["']|["',;]$/g, ''));
  const paths = toks.filter((t) => t.startsWith('/') && t.length > 1);
  const good = paths.find((p) => !INTERP.test(p)) || paths[0];
  if (!good) return '/usr/bin';
  return good.endsWith('/') ? good.replace(/\/+$/, '') || '/' : path.dirname(good);
}
async function procs3d() {
  const out = await run('ps', ['-eo', 'pid=,ppid=,user:20=,pcpu=,rss=,args=']);
  if (!out) return { time: Date.now(), procs: [] };
  const procs = out.split('\n').filter(Boolean).map((l) => {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(.*)$/);
    if (!m) return null;
    const args = m[6];
    const kernel = /^\[.*\]$/.test(args);
    const first = kernel ? args.slice(1, -1) : args.split(/\s+/)[0];
    return { pid: +m[1], ppid: +m[2], user: m[3], cpu: +m[4], rss: +m[5] * 1024, name: path.basename(first), args: args.slice(0, 200), kernel, anchor: anchorFor(args) };
  }).filter((p) => p && p.ppid !== process.pid);   // hide the helper commands this dashboard runs itself
  return { time: Date.now(), procs };
}

// ------------------------------------------------- Terminals tab (passes through to Terminus Console)
// The dashboard itself never runs a shell. The Terminals tab's requests are passed to the Terminus
// Console helper (which runs as you, listens only on 127.0.0.1 and asks for your password), and only
// for visitors who reached the dashboard over Tailscale or on Terminus itself: never plain home Wi-Fi.
function viaTailnet(req) {
  const a = String(req.socket.localAddress || '').replace(/^::ffff:/, '');
  if (a === '127.0.0.1' || a === '::1') return true;                          // on Terminus itself
  const m = a.match(/^100\.(\d+)\./); if (m && +m[1] >= 64 && +m[1] <= 127) return true;   // Tailscale 100.64.0.0/10
  return /^fd7a:115c:a1e0:/i.test(a);                                        // Tailscale IPv6
}
async function consolePort() { const c = await cached('console', 10e3, consoleInfo); return c.installed ? c.port : null; }
function termHeaders(req) {
  const h = { ...req.headers, 'x-forwarded-prefix': '/term', 'x-forwarded-for': String(req.socket.remoteAddress || '').replace(/^::ffff:/, '') };
  delete h.host; return h;
}
async function termProxy(req, res) {
  if (!viaTailnet(req)) return send(res, 403, { error: 'tailnet-only' });
  const port = await consolePort();
  if (!port) return send(res, 404, { error: 'not-installed' });
  const p = http.request({ host: '127.0.0.1', port, path: req.url.slice(5) || '/', method: req.method, headers: { ...termHeaders(req), host: '127.0.0.1' } }, (r) => {
    res.writeHead(r.statusCode, r.headers); r.pipe(res);
  });
  p.on('error', () => send(res, 502, { error: 'not-running' }));
  req.pipe(p);
}

// ------------------------------------------------------------- http server
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/term' || req.url.startsWith('/term/')) return termProxy(req, res);
    if (req.method !== 'GET') return send(res, 405, { error: 'Terminus Lab is read-only' });
    const url = new URL(req.url, 'http://x');
    const q = url.searchParams;
    switch (url.pathname) {
      case '/api/system': return send(res, 200, await system());
      case '/api/fs': return send(res, 200, await listDir(q.get('path')));
      case '/api/peek': return send(res, 200, await peekFile(q.get('path')));
      case '/api/du': return send(res, 200, await dirSize(q.get('path')));
      case '/api/tree3d': { const d = parseInt(q.get('depth') || '3', 10); return send(res, 200, await cached('tree3d:' + d, 5 * 60e3, () => tree3d(d))); }
      case '/api/procs3d': return send(res, 200, await cached('procs3d', 1500, procs3d));
      case '/api/logs': return send(res, 200, await cached('logs', 10e3, recentLogs));
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden', 'text/plain');
    const data = await fsp.readFile(file).catch(() => null);
    if (!data) return send(res, 404, 'Not found', 'text/plain');
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  } catch (e) {
    send(res, 500, { error: String(e && e.message || e) });
  }
});

// terminals stream over WebSockets: pass /term/ ones to the helper (tailnet visitors only)
server.on('upgrade', async (req, sock, head) => {
  const port = req.url.startsWith('/term/') && viaTailnet(req) ? await consolePort() : null;
  if (!port) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
  const up = net.connect(port, '127.0.0.1', () => {
    let h = `${req.method} ${req.url.slice(5)} HTTP/1.1\r\n`;
    const hd = termHeaders(req); hd.host = '127.0.0.1';
    for (const [k, v] of Object.entries(hd)) h += `${k}: ${v}\r\n`;
    up.write(h + '\r\n'); if (head && head.length) up.write(head);
    sock.pipe(up).pipe(sock);
  });
  up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
});

(async () => {
  await loadIds();
  setInterval(loadIds, 5 * 60 * 1000);
  await sampleCpu(); await sampleNet();
  packages(); // warm the slow apt check
  server.listen(PORT, HOST, () => console.log(`Terminus Lab listening on http://${HOST}:${PORT}`));
})();
