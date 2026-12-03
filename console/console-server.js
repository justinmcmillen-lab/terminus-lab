#!/usr/bin/env node
// Terminus Console — real terminals in the browser, for your tailnet only.
//
//  * Listens ONLY on Terminus's Tailscale address (100.x.y.z), never on your home Wi-Fi.
//  * Every page and terminal needs your password (stored as a scrypt hash, never in plain text).
//  * The terminals come from ttyd, which this program starts on a private Unix socket that only
//    your own user can open, so nothing else on Terminus can reach a shell through it.
//  * Runs as you, so the terminals are exactly like SSHing in from your iMac (sudo included).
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
const HOME = os.homedir();
const CONF = path.join(HOME, '.config', 'terminus-console');
const HASH_FILE = path.join(CONF, 'password.hash');
const RUN = process.env.RUNTIME_DIRECTORY || path.join(CONF, 'run');
const SOCK = path.join(RUN, 'ttyd.sock');
const PUB = __dirname;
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
// slow down password guessing: 5 wrong tries from one address = 60 second wait, doubling after that
const fails = new Map();
function locked(ip) { const f = fails.get(ip); return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0; }
function failed(ip) { const f = fails.get(ip) || { n: 0, until: 0 }; f.n++; if (f.n >= 5) { f.until = Date.now() + 60e3 * Math.pow(2, Math.min(5, f.n - 5)); } fails.set(ip, f); }

// ------------------------------------------------------------------ ttyd (the terminal engine)
const THEME = { background: '#020402', foreground: '#c8f7c5', cursor: '#39ff14', selectionBackground: '#1d4a22', black: '#0b0f0b', green: '#39ff14', brightGreen: '#7dff5c', blue: '#4aa8ff', brightBlue: '#7cc0ff', cyan: '#00e5ff', yellow: '#ffd23a', red: '#ff5f7a', magenta: '#ff4fd8', white: '#d8f5d4' };
let ttyd = null;
function startTtyd() {
  try { fs.unlinkSync(SOCK); } catch {}
  const args = ['-i', SOCK, '-b', '/tty', '-W', '-a', '-q',
    '-t', 'fontSize=15', '-t', 'disableLeaveAlert=true', '-t', 'titleFixed=Terminus Console',
    '-t', 'fontFamily=JetBrains Mono, Fira Code, DejaVu Sans Mono, Menlo, monospace',
    '-t', 'theme=' + JSON.stringify(THEME), CONNECT];
  ttyd = spawn(process.env.TTYD || 'ttyd', args, { stdio: ['ignore', 'inherit', 'inherit'] });
  ttyd.on('error', (e) => console.error('ttyd could not start:', e.message, '(install it: sudo apt install ttyd)'));
  ttyd.on('exit', (code) => { console.error(`ttyd stopped (${code}); restarting in 3s`); setTimeout(startTtyd, 3000); });
}
process.on('SIGTERM', () => { if (ttyd) ttyd.kill(); process.exit(0); });

// ------------------------------------------------------------------ devices (from Tailscale)
function tailscaleStatus() {
  return new Promise((resolve) => execFile('tailscale', ['status', '--json'], { timeout: 5000 }, (err, out) => {
    if (err) return resolve(null);
    try { resolve(JSON.parse(out)); } catch { resolve(null); }
  }));
}
async function devices() {
  const j = await tailscaleStatus();
  if (!j) return { tailscale: false, devices: [] };
  const magic = !!(j.CurrentTailnet && j.CurrentTailnet.MagicDNSEnabled);
  const list = Object.values(j.Peer || {}).map((p) => {
    const short = (p.DNSName || '').split('.')[0];
    return { name: p.HostName || short, target: magic && short ? short : (p.TailscaleIPs || [])[0], ip: (p.TailscaleIPs || [])[0], os: p.OS, online: !!p.Online };
  }).filter((d) => d.target).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
  return { tailscale: true, self: j.Self && j.Self.HostName, devices: list };
}

// ------------------------------------------------------------------ http
function send(res, code, body, type = 'text/html; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra });
  res.end(body);
}
function frameHeaders(req) {
  // the Terminus Lab dashboard (same host, another port) may show the console in a frame
  const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/[^\w.\-[\]:]/g, '');
  return { 'Content-Security-Policy': `frame-ancestors 'self' http://${host}:*` };
}
function loginPage(msg = '') {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Terminus Console · sign in</title>
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 50% 30%,#0b2a0f,#020402 70%);color:#c8f7c5;font:15px "JetBrains Mono","DejaVu Sans Mono",Menlo,monospace}
form{border:1px solid #1d4a22;padding:28px 30px;width:min(340px,86vw);background:rgba(8,20,10,.8);box-shadow:0 0 30px rgba(57,255,20,.08)}
h1{margin:0 0 4px;font-size:18px;color:#39ff14;letter-spacing:.12em;text-shadow:0 0 8px rgba(57,255,20,.5)}p{margin:0 0 18px;color:#6fbf6a;font-size:12.5px}
input{width:100%;box-sizing:border-box;background:#020402;border:1px solid #1d4a22;color:#eaffea;padding:10px;font:inherit;margin-bottom:12px;outline:none}input:focus{border-color:#39ff14}
button{width:100%;padding:10px;background:#39ff14;color:#020402;border:0;font:inherit;font-weight:700;cursor:pointer}.m{color:#ff6b8b;font-size:13px;margin:0 0 12px}</style></head>
<body><form method="post" action="/login"><h1>&gt;_ TERMINUS CONSOLE</h1><p>Real terminals on Terminus. Tailnet only.</p>${msg ? `<div class="m">${msg}</div>` : ''}
<input type="password" name="password" placeholder="password" autofocus autocomplete="current-password"><button>Sign in</button></form></body></html>`;
}
function readBody(req, max = 4096) {
  return new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; if (b.length > max) req.destroy(); }); req.on('end', () => resolve(b)); });
}
function proxy(req, res) {
  const headers = { ...req.headers }; delete headers.cookie;
  const p = http.request({ socketPath: SOCK, path: req.url, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode, { ...r.headers, ...frameHeaders(req) }); r.pipe(res);
  });
  p.on('error', () => send(res, 502, 'The terminal engine (ttyd) is not running yet. Check: systemctl status terminus-console'));
  req.pipe(p);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = req.socket.remoteAddress;
  if (url.pathname === '/ping') return send(res, 204, '', 'text/plain', { 'Access-Control-Allow-Origin': '*' });
  if (url.pathname === '/login' && req.method === 'POST') {
    const wait = locked(ip);
    if (wait) return send(res, 429, loginPage(`Too many wrong passwords. Try again in ${wait}s.`), undefined, frameHeaders(req));
    const pw = new URLSearchParams(await readBody(req)).get('password') || '';
    if (!checkPassword(pw)) { failed(ip); return send(res, 401, loginPage('Wrong password.'), undefined, frameHeaders(req)); }
    fails.delete(ip);
    const t = newSession();
    res.writeHead(303, { Location: '/', 'Set-Cookie': `tc=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`, 'Cache-Control': 'no-store' });
    return res.end();
  }
  if (url.pathname === '/logout') {
    sessions.delete(cookies(req).tc);
    res.writeHead(303, { Location: '/', 'Set-Cookie': 'tc=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' }); return res.end();
  }
  if (!authed(req)) return send(res, url.pathname.startsWith('/tty') || url.pathname.startsWith('/api') ? 401 : 200, loginPage(), undefined, frameHeaders(req));
  if (url.pathname.startsWith('/tty')) return proxy(req, res);
  if (url.pathname === '/api/devices') return send(res, 200, JSON.stringify(await devices()), 'application/json');
  if (url.pathname === '/' || url.pathname === '/index.html') {
    const html = fs.readFileSync(path.join(PUB, 'console.html'), 'utf8');
    return send(res, 200, html, undefined, frameHeaders(req));
  }
  send(res, 404, 'Not found', 'text/plain');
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

// ------------------------------------------------------------------ start: bind to the Tailscale address only
function tailscaleIp() {
  if (process.env.BIND) return Promise.resolve(process.env.BIND);        // for testing
  return new Promise((resolve) => execFile('tailscale', ['ip', '-4'], { timeout: 5000 }, (err, out) => resolve(err ? null : String(out).trim().split('\n')[0] || null)));
}
(async function start() {
  if (!fs.existsSync(HASH_FILE)) console.error(`No password set (${HASH_FILE}). Run the installer: sudo ./console/install-console.sh`);
  let ip;
  while (!(ip = await tailscaleIp())) { console.error('Waiting for Tailscale to come up…'); await new Promise((r) => setTimeout(r, 5000)); }
  startTtyd();
  server.listen(PORT, ip, () => console.log(`Terminus Console on http://${ip}:${PORT} (tailnet only)`));
  server.on('error', (e) => { console.error(e.message); process.exit(1); });
})();
