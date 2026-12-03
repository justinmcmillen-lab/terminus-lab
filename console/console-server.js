#!/usr/bin/env node
// Terminus Console helper: the engine behind the dashboard's Terminals tab.
//
// You never open this directly. The Terminus Lab dashboard (port 8090/8091) shows the terminals
// in its Terminals tab and passes them through to this helper, only for visitors on your tailnet.
//
//  * Listens only on 127.0.0.1 (Terminus itself), never on any network.
//  * Every terminal needs your password (stored only as a scrypt hash). Wrong guesses lock you out.
//  * Runs as you, so the terminals are exactly like SSHing in from your iMac (sudo included).
//    The dashboard runs as the locked-down user "termlab", which is why this helper exists.
//  * The terminals themselves come from ttyd, started here on a private socket only you can open.
//
// Zero dependencies: Node's built-in modules only (Node 18+).
'use strict';
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

// `node console-server.js --hash` reads a password on stdin and prints its hash (used by the installer).
if (process.argv[2] === '--hash') {
  let pw = '';
  process.stdin.on('data', (d) => (pw += d));
  process.stdin.on('end', () => {
    const salt = crypto.randomBytes(16);
    const key = crypto.scryptSync(pw.replace(/\r?\n$/, ''), salt, 64, { N: 16384, r: 8, p: 1 });
    process.stdout.write(`scrypt$${salt.toString('hex')}$${key.toString('hex')}\n`);
  });
  return;
}

const PORT = parseInt(process.env.PORT || '7681', 10);
const BIND = process.env.BIND || '127.0.0.1';
const HOME = os.homedir();
const CONF = path.join(HOME, '.config', 'terminus-console');
const HASH_FILE = path.join(CONF, 'password.hash');
const RUN = process.env.RUNTIME_DIRECTORY || path.join(CONF, 'run');
const SOCK = path.join(RUN, 'ttyd.sock');
const SESSION_DAYS = 7;
const CONNECT = process.env.TC_CONNECT || '/usr/local/bin/terminus-connect';

fs.mkdirSync(RUN, { recursive: true, mode: 0o700 });
try { fs.chmodSync(RUN, 0o700); } catch {}

// ------------------------------------------------------------------ password + sessions
function checkPassword(pw) {
  let line;
  try { line = fs.readFileSync(HASH_FILE, 'utf8').trim(); } catch { return false; }
  const [algo, saltHex, keyHex] = line.split('$');
  if (algo !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = crypto.scryptSync(String(pw), Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(keyHex, 'hex');
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}
const sessions = new Map();                      // token -> expiry (ms)
function newSession() { const t = crypto.randomBytes(32).toString('hex'); sessions.set(t, Date.now() + SESSION_DAYS * 864e5); return t; }
function cookies(req) { const o = {}; for (const p of (req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } return o; }
function authed(req) { const t = cookies(req).tc; const exp = t && sessions.get(t); if (!exp) return false; if (exp < Date.now()) { sessions.delete(t); return false; } return true; }
setInterval(() => { const now = Date.now(); for (const [t, e] of sessions) if (e < now) sessions.delete(t); }, 3600e3);
// Slow down password guessing: 5 wrong from one address = 1 minute wait, doubling after that.
// Also a global limit, in case someone tries from many addresses.
const fails = new Map(); let globalFails = [];
function clientIp(req) { return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '?').split(',')[0].trim(); }
function locked(ip) {
  const now = Date.now(); globalFails = globalFails.filter((t) => now - t < 10 * 60e3);
  if (globalFails.length >= 25) return 300;
  const f = fails.get(ip); return f && f.until > now ? Math.ceil((f.until - now) / 1000) : 0;
}
function failed(ip) { globalFails.push(Date.now()); const f = fails.get(ip) || { n: 0, until: 0 }; f.n++; if (f.n >= 5) f.until = Date.now() + 60e3 * Math.pow(2, Math.min(5, f.n - 5)); fails.set(ip, f); }

// ------------------------------------------------------------------ ttyd (the terminal engine)
const THEME = { background: '#020402', foreground: '#c8f7c5', cursor: '#39ff14', selectionBackground: '#1d4a22', black: '#0b0f0b', green: '#39ff14', brightGreen: '#7dff5c', blue: '#4aa8ff', brightBlue: '#7cc0ff', cyan: '#00e5ff', yellow: '#ffd23a', red: '#ff5f7a', magenta: '#ff4fd8', white: '#d8f5d4' };
let ttyd = null;
function startTtyd() {
  try { fs.unlinkSync(SOCK); } catch {}
  const args = ['-i', SOCK, '-b', '/tty', '-W', '-a', '-q',
    '-t', 'fontSize=15', '-t', 'disableLeaveAlert=true', '-t', 'titleFixed=Terminus',
    '-t', 'fontFamily=JetBrains Mono, Fira Code, DejaVu Sans Mono, Menlo, monospace',
    '-t', 'theme=' + JSON.stringify(THEME), CONNECT];
  ttyd = spawn(process.env.TTYD || 'ttyd', args, { stdio: ['ignore', 'inherit', 'inherit'] });
  ttyd.on('error', (e) => console.error('ttyd could not start:', e.message));
  ttyd.on('exit', (code) => { console.error(`ttyd stopped (${code}); restarting in 3s`); setTimeout(startTtyd, 3000); });
}
process.on('SIGTERM', () => { if (ttyd) ttyd.kill(); process.exit(0); });

// ------------------------------------------------------------------ devices (from Tailscale)
function devices() {
  return new Promise((resolve) => execFile('tailscale', ['status', '--json'], { timeout: 5000 }, (err, out) => {
    let j; try { j = err ? null : JSON.parse(out); } catch { j = null; }
    if (!j) return resolve({ tailscale: false, devices: [] });
    const magic = !!(j.CurrentTailnet && j.CurrentTailnet.MagicDNSEnabled);
    const list = Object.values(j.Peer || {}).map((p) => {
      const short = (p.DNSName || '').split('.')[0];
      return { name: p.HostName || short, target: magic && short ? short : (p.TailscaleIPs || [])[0], ip: (p.TailscaleIPs || [])[0], os: p.OS, online: !!p.Online };
    }).filter((d) => d.target).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
    resolve({ tailscale: true, devices: list });
  }));
}

// ------------------------------------------------------------------ http
const HDR = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "frame-ancestors 'self'" };
function json(res, code, obj, extra = {}) { res.writeHead(code, { 'Content-Type': 'application/json', ...HDR, ...extra }); res.end(JSON.stringify(obj)); }
function readBody(req, max = 4096) { return new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; if (b.length > max) req.destroy(); }); req.on('end', () => resolve(b)); }); }
const prefixOf = (req) => (String(req.headers['x-forwarded-prefix'] || '').match(/^\/[\w-]+$/) || [''])[0];
function proxy(req, res) {
  const headers = { ...req.headers }; delete headers.cookie;
  const p = http.request({ socketPath: SOCK, path: req.url, method: req.method, headers }, (r) => { res.writeHead(r.statusCode, { ...r.headers, ...HDR }); r.pipe(res); });
  p.on('error', () => { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('The terminal engine (ttyd) is not running yet. On Terminus: systemctl status terminus-console'); });
  req.pipe(p);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = clientIp(req), prefix = prefixOf(req);
  const cookie = (t, age) => `tc=${t}; HttpOnly; SameSite=Strict; Path=${prefix || ''}/; Max-Age=${age}`;
  if (url.pathname === '/api/session') return json(res, 200, { authed: authed(req), passwordSet: fs.existsSync(HASH_FILE) });
  if (url.pathname === '/api/login' && req.method === 'POST') {
    const wait = locked(ip);
    if (wait) return json(res, 429, { error: `Too many wrong passwords. Try again in ${wait} seconds.` });
    let pw = ''; try { pw = JSON.parse(await readBody(req)).password || ''; } catch {}
    if (!checkPassword(pw)) { failed(ip); return json(res, 401, { error: 'Wrong password.' }); }
    fails.delete(ip);
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookie(newSession(), SESSION_DAYS * 86400) });
  }
  if (url.pathname === '/api/logout' && req.method === 'POST') { sessions.delete(cookies(req).tc); return json(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) }); }
  if (!authed(req)) {
    if (url.pathname.startsWith('/tty') && !url.pathname.includes('.')) { res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', ...HDR }); return res.end('<body style="background:#020402;color:#c8f7c5;font:14px monospace;padding:20px">Signed out. Sign in again on the dashboard\'s Terminals tab.</body>'); }
    return json(res, 401, { error: 'Sign in first.' });
  }
  if (url.pathname.startsWith('/tty')) return proxy(req, res);
  if (url.pathname === '/api/devices') return json(res, 200, await devices());
  json(res, 404, { error: 'Terminus Console lives in the Terminals tab of the Terminus Lab dashboard.' });
});

// terminals talk over WebSockets: pass those straight through to ttyd, after the password check
server.on('upgrade', (req, sock, head) => {
  if (!authed(req) || !req.url.startsWith('/tty')) { sock.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
  const up = net.connect(SOCK, () => {
    let h = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) if (!/^cookie$/i.test(req.rawHeaders[i])) h += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    up.write(h + '\r\n');
    if (head && head.length) up.write(head);
    sock.pipe(up).pipe(sock);
  });
  up.on('error', () => sock.destroy());
  sock.on('error', () => up.destroy());
});

if (!fs.existsSync(HASH_FILE)) console.error(`No password set (${HASH_FILE}). Run: sudo ./console/install-console.sh`);
startTtyd();
server.listen(PORT, BIND, () => console.log(`Terminus Console helper on ${BIND}:${PORT} (only the dashboard talks to it)`));
server.on('error', (e) => { console.error(e.message); process.exit(1); });
