'use strict';
// SIGNAL — learn real Linux by flying a signal through Terminus's live neural map.
// Every command reads the REAL Terminus (folders, files, processes, ports) through
// Terminus Lab's read-only API. Nothing can be changed from here.

// =============================================================== state
const G = {
  tree: [], byPath: new Map(), sys: null, procs: [], ready: false,
  cwd: '/', prev: '/', home: '/home', user: 'you', host: 'terminus',
  mode: store.get('sig.mode', 'missions'), hist: store.get('sig.hist', []), hi: -1,
  xp: store.get('sig.xp', 0), done: store.get('sig.done', {}), sound: store.get('sig.sound', true),
  lsCache: new Map(),
};

// =============================================================== tiny sound engine (soft, optional)
let AC = null;
function tone(freq, dur = 0.25, vol = 0.05, type = 'sine', when = 0) {
  if (!G.sound) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const t = AC.currentTime + when, o = AC.createOscillator(), g = AC.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(AC.destination); o.start(t); o.stop(t + dur + 0.05);
  } catch {}
}
const SFX = {
  step: (d) => tone(330 * Math.pow(1.122, d), 0.35, 0.04),
  ok: () => { [523, 659, 784].forEach((f, i) => tone(f, 0.6, 0.035, 'sine', i * 0.09)); },
  big: () => { [392, 523, 659, 784, 1047].forEach((f, i) => tone(f, 0.9, 0.03, 'sine', i * 0.11)); },
  err: () => tone(150, 0.3, 0.035, 'triangle'),
  key: () => tone(900, 0.04, 0.008, 'square'),
};

// =============================================================== paths
function norm(p) {
  const out = [];
  for (const x of p.split('/')) { if (!x || x === '.') continue; if (x === '..') out.pop(); else out.push(x); }
  return '/' + out.join('/');
}
function resolve(arg) {
  if (arg == null || arg === '' || arg === '~') return G.home;
  if (arg === '-') return G.prev;
  if (arg.startsWith('~/')) return norm(G.home + '/' + arg.slice(2));
  return norm(arg.startsWith('/') ? arg : G.cwd + '/' + arg);
}
const tildify = (p) => (p === G.home ? '~' : p.startsWith(G.home + '/') ? '~' + p.slice(G.home.length) : p);
const parentOf = (p) => (p === '/' ? '/' : p.replace(/\/[^/]+$/, '') || '/');
const baseOf = (p) => (p === '/' ? '/' : p.split('/').pop());
function nodeFor(p) { let q = p; while (!G.byPath.has(q) && q !== '/') q = parentOf(q); return G.byPath.get(q) || G.tree[0]; }
async function listDir(p) {
  const hit = G.lsCache.get(p);
  if (hit && Date.now() - hit.t < 15000) return hit.d;
  const d = await api('/api/fs?path=' + encodeURIComponent(p));
  G.lsCache.set(p, { t: Date.now(), d });
  return d;
}

// =============================================================== map renderer (2D radial, calm)
const cv = $('#map'), ctx = cv.getContext('2d'), wrap = $('#stagewrap');
let W = 0, H = 0, DPR = 1, colors = {}, dust = [], edges = [], pulses = [], blooms = [], projected = [], hoverNode = null;
const cam = { x: 0, y: 0, z: 1, tx: 0, ty: 0, tz: 1, rot: 0 };
let SC = 1;   // pixels per map unit at zoom 1, from the canvas size
const R2 = [0, 165, 305, 410, 490, 550];
const fx = { procBoost: 0, packetBoost: 0, lsNode: null, lsT: 0, sel: null, target: null, huntPid: null };
function resize() { DPR = Math.min(2, devicePixelRatio || 1); W = wrap.clientWidth; H = wrap.clientHeight; cv.width = W * DPR; cv.height = H * DPR; }
new ResizeObserver(resize).observe(wrap);
const rgbCache = new Map();
function rgb(c) {
  if (Array.isArray(c)) return c;
  if (rgbCache.has(c)) return rgbCache.get(c);
  const m = /^#([0-9a-f]{6})$/i.exec(c || ''); const r = m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : [128, 128, 128];
  rgbCache.set(c, r); return r;
}
const rgba = (c, a) => { const r = rgb(c); return `rgba(${r[0]},${r[1]},${r[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`; };
const glowCache = new Map();
function glowAt(c, x, y, r, a) {
  if (r < 0.5 || a <= 0.01) return;
  const k = String(c); let g = glowCache.get(k);
  if (!g) {
    const v = rgb(c); g = document.createElement('canvas'); g.width = g.height = 64;
    const x2 = g.getContext('2d'), gr = x2.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${v},0.85)`); gr.addColorStop(0.25, `rgba(${v},0.35)`); gr.addColorStop(1, `rgba(${v},0)`);
    x2.fillStyle = gr; x2.fillRect(0, 0, 64, 64); glowCache.set(k, g);
  }
  ctx.globalAlpha = Math.min(1, a); ctx.drawImage(g, x - r, y - r, r * 2, r * 2); ctx.globalAlpha = 1;
}
function readColors() {
  const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
  colors = { font: getComputedStyle(document.body).fontFamily, accent: v('--accent'), accent2: v('--accent2'), warn: v('--warn'), bad: v('--bad'), ok: v('--ok'), head: v('--head'), muted: v('--muted'), pink: v('--pink'), pro: document.documentElement.dataset.theme === 'pro', cat: {} };
  for (const k of Object.keys(window.FHS_CATS)) colors.cat[k] = v('--c-' + k);
  G.tree.forEach((n) => { n.color = colors.cat[n.cat] || colors.muted; });
}
new MutationObserver(readColors).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

function layout() {
  const kids = new Map();
  G.tree.forEach((n) => { n.kids = []; if (n.parent >= 0) G.tree[n.parent].kids.push(n); });
  const weight = (n) => { n.w = (n.depth === 1 ? 4 : 1) + Math.pow(n.kids.reduce((a, c) => a + weight(c), 0), 0.7); return n.w; };
  weight(G.tree[0]);
  const place = (n, a0, a1) => {
    const tot = n.kids.reduce((a, c) => a + c.w, 0) || 1; let a = a0;
    for (const c of n.kids) { const span = (a1 - a0) * c.w / tot; c.ang = a + span / 2; c.x = Math.cos(c.ang) * R2[c.depth]; c.y = Math.sin(c.ang) * R2[c.depth]; place(c, a, a + span); a += span; }
  };
  const root = G.tree[0]; root.x = 0; root.y = 0; root.ang = 0;
  place(root, -Math.PI / 2, Math.PI * 1.5);
  edges = [];
  for (const n of G.tree) {
    n.act = 0; n.target = 0; n.phase = Math.random() * 6.28;
    n.size = 2 + Math.min(6, Math.log2(2 + n.dirs + n.files) * 0.8);
    if (n.parent < 0) continue;
    const p = G.tree[n.parent], rm = (R2[p.depth] + R2[n.depth]) / 2;
    n.edge = { a: p, b: n, cx: Math.cos(n.ang) * rm, cy: Math.sin(n.ang) * rm, act: 0, col: null };
    edges.push(n.edge);
  }
  dust = []; NET.key = '';
}
// ---- the network around Terminus: Internet ─ router ─ network card ─ "/" ─ Tailscale ─ devices
const NET = { nodes: [], wires: [], key: '', byId: new Map(), acc: new Map(), prev: new Map(), projected: [] };
function buildNet() {
  const sys = G.sys; if (!sys || !G.tree.length) return;
  const ts = sys.net.tailscale || {}, gw = sys.net.gateway;
  const nics = sys.net.interfaces.filter((i) => !/^(lo|veth|docker|br-|tailscale|virbr|wg)/.test(i.name) && i.addrs.some((a) => a.family === 'IPv4'));
  const peers = ts.available ? ts.peers.slice().sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name)).slice(0, 16) : [];
  const key = [gw && gw.ip, nics.map((i) => i.name).join(), ts.available, peers.map((p) => p.name).join()].join('|');
  if (key === NET.key) { for (const p of peers) { const n = NET.byId.get('peer:' + p.name); if (n) { n.peer = p; n.online = p.online; } } return; }
  NET.key = key; NET.nodes = []; NET.wires = [];
  const node = (id, kind, label, sub, x, y, col) => { const o = NET.byId.get(id); const n = { id, kind, label, sub, x, y, col, size: kind === 'internet' ? 9 : kind === 'nic' ? 5 : 6.5, act: o ? o.act : 0, target: o ? o.target : 0, online: true }; NET.byId.set(id, n); NET.nodes.push(n); return n; };
  const wire = (a, b, bend, kind) => { const L = Math.hypot(b.x - a.x, b.y - a.y) || 1; const w = { a, b, cx: (a.x + b.x) / 2 - (b.y - a.y) / L * L * bend, cy: (a.y + b.y) / 2 + (b.x - a.x) / L * L * bend, act: 0, col: null, len: L, kind: kind || 'wire' }; NET.wires.push(w); return w; };
  const root = G.tree[0];
  const inet = node('internet', 'internet', 'Internet', '', 730, -90, colors.pink);
  const router = node('router', 'router', 'Router', gw ? gw.ip : 'no gateway', 600, 0, colors.warn);
  wire(router, inet, 0.15);
  nics.forEach((i, k) => { const v4 = i.addrs.find((a) => a.family === 'IPv4'); const n = node('nic:' + i.name, 'nic', i.name, v4 ? v4.cidr : '', 470, (k - (nics.length - 1) / 2) * 60, colors.accent2); n.iface = i.name; wire(root, n, 0.12); wire(n, router, 0.1); });
  if (ts.available) {
    const hub = node('tailscale', 'hub', 'Tailscale', (ts.self && ts.self.ip) || '', -470, 0, colors.cat.virt || colors.accent2);
    wire(root, hub, -0.12);
    const ride = wire(hub, inet, 0, 'overlay'); ride.cx = 0; ride.cy = -700;
    const m = peers.length, spread = Math.min(0.32, 2.4 / Math.max(1, m));
    peers.forEach((p, k) => { const a = (k - (m - 1) / 2) * spread; const n = node('peer:' + p.name, 'peer', p.name, p.ip, -Math.cos(a) * 590, Math.sin(a) * 590, colors.cat.virt || colors.accent2); n.peer = p; n.online = p.online; wire(hub, n, 0.08); });
  }
}
function netRoute(chain, col, speed = 1.3) {
  const segs = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i], b = chain[i + 1]; if (!a || !b) return;
    const w = NET.wires.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a)); if (!w) return;
    segs.push({ e: w, rev: w.a !== a });
  }
  if (segs.length && pulses.length < 300) pulses.push({ segs, i: 0, t: 0, col, speed });
}
// live internet speed: what is flowing through the network card that leads to the router
const SPEED = { hist: [], peakDown: 0, peakUp: 0, t: 0, down: 0, up: 0 };
function mbps(bytesPerSec) { const b = bytesPerSec * 8; return b >= 1e6 ? (b / 1e6).toFixed(b >= 1e8 ? 0 : 1) + ' Mbps' : b >= 1e3 ? Math.round(b / 1e3) + ' kbps' : Math.round(b) + ' bps'; }
function updateSpeed() {
  const sys = G.sys; if (!sys || sys.time === SPEED.t || !sys.net.gateway) return;
  const gi = sys.net.interfaces.find((i) => i.name === sys.net.gateway.iface); if (!gi || !gi.rates) return;
  SPEED.t = sys.time; SPEED.down = gi.rates.rxRate; SPEED.up = gi.rates.txRate; SPEED.iface = gi.name;
  SPEED.peakDown = Math.max(SPEED.peakDown, SPEED.down); SPEED.peakUp = Math.max(SPEED.peakUp, SPEED.up);
  SPEED.hist.push([SPEED.down, SPEED.up]); if (SPEED.hist.length > 60) SPEED.hist.shift();
}
function drawSpeedSpark(x, y, w, h, align) {
  if (SPEED.hist.length < 2) return;
  const x0 = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
  const max = Math.max(1, ...SPEED.hist.map((v) => Math.max(v[0], v[1])));
  [[0, colors.pink], [1, colors.accent2]].forEach(([k, col]) => {
    ctx.beginPath();
    SPEED.hist.forEach((v, i) => { const px = x0 + (i / (SPEED.hist.length - 1)) * w, py = y + h - (v[k] / max) * h; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.strokeStyle = rgba(col, 0.9); ctx.lineWidth = 1.3; ctx.stroke();
  });
  ctx.lineWidth = 1;
}
function netSpawn(dt) {
  const sys = G.sys; if (!sys) return;
  buildNet(); updateSpeed();
  const root = G.tree[0], inet = NET.byId.get('internet'), router = NET.byId.get('router');
  const nic = sys.net.gateway && NET.byId.get('nic:' + sys.net.gateway.iface);
  const bump = (k, rate, extra = 0) => { const v = (NET.acc.get(k) || 0) + (Math.min(5, Math.log10(1 + rate / 400) * 1.3) + extra) * dt * 0.35; NET.acc.set(k, v); return v; };
  const gi = nic && sys.net.interfaces.find((i) => i.name === nic.iface);
  const boost = fx.packetBoost > 0 ? 6 : 0;                 // after `ip` or `ss`, show more traffic
  if (gi && gi.rates) {
    if (bump('rx', gi.rates.rxRate, boost) >= 1) { NET.acc.set('rx', 0); netRoute([inet, router, nic, root], colors.pink); }
    if (bump('tx', gi.rates.txRate, boost / 2) >= 1) { NET.acc.set('tx', 0); netRoute([root, nic, router, inet], colors.accent2); }
  }
  const hub = NET.byId.get('tailscale'), ts = sys.net.tailscale;
  if (hub && ts && ts.available) {
    const now = Date.now(), col = colors.cat.virt || colors.accent2;
    for (const p of ts.peers) {
      const n = NET.byId.get('peer:' + p.name); if (!n) continue;
      const pr = NET.prev.get(p.name);
      if (!pr || pr.rx !== p.rx || pr.tx !== p.tx) { if (pr) { const sec = Math.max(1, (now - pr.t) / 1000); n.rxRate = Math.max(0, (p.rx - pr.rx) / sec); n.txRate = Math.max(0, (p.tx - pr.tx) / sec); } NET.prev.set(p.name, { rx: p.rx, tx: p.tx, t: now }); }
      else if (now - pr.t > 12000) { n.rxRate = 0; n.txRate = 0; }
      if (n.rxRate && bump('prx:' + p.name, n.rxRate) >= 1) { NET.acc.set('prx:' + p.name, 0); netRoute([n, hub, root], col); }
      if (n.txRate && bump('ptx:' + p.name, n.txRate) >= 1) { NET.acc.set('ptx:' + p.name, 0); netRoute([root, hub, n], col); }
      if (p.online && Math.random() < 0.06 * dt) netRoute([hub, n], col, 1);
    }
  }
}
function catFor(p, parentCat) { const k = nearestFhs(p); if (k && k.key !== '/') return k.cat; return parentCat && parentCat !== 'root' ? parentCat : 'tmp'; }
async function loadTree() {
  const d = await api('/api/tree3d?depth=3');
  G.tree = d.nodes;
  G.tree.forEach((n) => { n.cat = n.path === '/' ? 'root' : catFor(n.path, n.parent >= 0 ? G.tree[n.parent].cat : null); });
  G.byPath = new Map(G.tree.map((n) => [n.path, n]));
  readColors(); layout();
}
const proj = (x, y) => [W / 2 + (x - cam.x) * cam.z * SC, H * 0.5 + (y - cam.y) * cam.z * SC];   // focus sits above the terminal
function focusOn(path, zoom) {
  const n = nodeFor(path);
  const z = zoom || [0.42, 0.95, 1.6, 2.4][Math.min(3, n.depth)];
  cam.tx = n.x; cam.ty = n.y; cam.tz = z;
}
// signals: walk the tree path between two folders
function treePath(a, b) {
  const up = [], down = [];
  let x = a, y = b;
  while (x.depth > y.depth) { up.push({ e: x.edge, rev: true }); x = G.tree[x.parent]; }
  while (y.depth > x.depth) { down.unshift({ e: y.edge, rev: false }); y = G.tree[y.parent]; }
  while (x !== y) { up.push({ e: x.edge, rev: true }); x = G.tree[x.parent]; down.unshift({ e: y.edge, rev: false }); y = G.tree[y.parent]; }
  return up.concat(down);
}
function signal(fromPath, toPath, col, speed = 1) {
  const a = nodeFor(fromPath), b = nodeFor(toPath);
  const segs = a === b ? [] : treePath(a, b);
  if (!segs.length) { b.target = Math.min(1.3, b.target + 0.8); return; }
  pulses.push({ segs, i: 0, t: 0, col: col || colors.accent2, speed: 2.6 * speed });
}
function bloom(path, col, big) { const n = nodeFor(path); blooms.push({ n, t: performance.now(), col: col || colors.ok, big }); n.target = 1.3; }

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!G.ready || !W) return;
  SC = Math.min(W * 0.6, H) / 362;   // at the widest zoom the whole map fits the frame
  const e = 1 - Math.exp(-dt * 3);
  cam.x += (cam.tx - cam.x) * e; cam.y += (cam.ty - cam.y) * e; cam.z += (cam.tz - cam.z) * e;
  fx.procBoost = Math.max(0, fx.procBoost - dt); fx.packetBoost = Math.max(0, fx.packetBoost - dt);

  // gentle ambient sparks so the network feels alive
  if (Math.random() < 0.35 * dt && G.tree.length > 1) { const n = G.tree[1 + ((Math.random() * (G.tree.length - 1)) | 0)]; signal('/', n.path, colors.accent2, 0.5); }
  // packets travel the real links: internet ⇄ router ⇄ Terminus, and Terminus ⇄ each Tailscale device
  netSpawn(dt);

  // advance pulses
  for (const p of pulses) {
    const s = p.segs[p.i];
    p.t += dt * p.speed * (140 / Math.max(60, s.e.len ? s.e.len * 0.8 : R2[s.e.b.depth] - R2[s.e.a.depth] + 40));
    s.e.act = Math.min(0.9, s.e.act + dt * 3); s.e.col = p.col;
    if (p.t >= 1) { const to = s.rev ? s.e.a : s.e.b; to.target = Math.min(1.2, to.target + 0.5); to.fireCol = p.col; p.i++; p.t = 0; if (p.i >= p.segs.length) p.dead = true; }
  }
  pulses = pulses.filter((p) => !p.dead);
  const ed = Math.exp(-dt * 0.8), nd = Math.exp(-dt * 0.7), ea = Math.min(1, dt * 2);
  for (const x of edges) x.act *= ed;
  for (const x of NET.wires) x.act *= ed;
  for (const n of G.tree) { n.target *= nd; n.act += (n.target - n.act) * ea; }
  for (const n of NET.nodes) { n.target *= nd; n.act += (n.target - n.act) * ea; }
  // the path from / to where you are stays softly lit: your breadcrumb trail
  for (let n = nodeFor(G.cwd); n && n.edge; n = n.edge.a) { n.edge.act = Math.max(n.edge.act, 0.45); n.edge.col = colors.accent; }

  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, W, H);
  const glow = !colors.pro;
  // level rings
  const c0 = proj(0, 0);
  ctx.setLineDash([2, 7]);
  for (let d = 1; d <= 3; d++) { ctx.strokeStyle = rgba(colors.pro ? [120, 140, 170] : colors.accent2, colors.pro ? 0.22 : 0.09); ctx.beginPath(); ctx.arc(c0[0], c0[1], R2[d] * cam.z * SC, 0, 6.283); ctx.stroke(); }
  ctx.setLineDash([]);
  if (glow) ctx.globalCompositeOperation = 'lighter';
  // edges
  for (const x of edges) {
    const [ax, ay] = proj(x.a.x, x.a.y), [cx, cy] = proj(x.cx, x.cy), [bx, by] = proj(x.b.x, x.b.y);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(cx, cy, bx, by);
    if (x.act > 0.04) {
      if (glow) { ctx.strokeStyle = rgba(x.col || colors.accent2, x.act * 0.25); ctx.lineWidth = 3 + x.act * 5; ctx.stroke(); }
      ctx.strokeStyle = rgba(x.col || colors.accent2, 0.15 + x.act * 0.8); ctx.lineWidth = 1 + x.act * 1.6;
    } else { ctx.strokeStyle = rgba(x.b.color, colors.pro ? 0.22 : 0.14); ctx.lineWidth = 1; }
    ctx.stroke();
  }
  ctx.lineWidth = 1;
  // network wires and nodes
  NET.projected = [];
  for (const w of NET.wires) {
    const off = w.b.kind === 'peer' && !w.b.online, col = w.kind === 'overlay' ? (colors.cat.virt || colors.accent2) : w.b.col;
    const [ax, ay] = proj(w.a.x, w.a.y), [cx, cy] = proj(w.cx, w.cy), [bx, by] = proj(w.b.x, w.b.y);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(cx, cy, bx, by);
    if (w.kind === 'overlay' || off) ctx.setLineDash([2, 6]);
    if (w.act > 0.04 && glow) { ctx.strokeStyle = rgba(w.col || col, w.act * 0.25); ctx.lineWidth = 3 + w.act * 5; ctx.stroke(); }
    ctx.strokeStyle = rgba(w.act > 0.04 ? (w.col || col) : col, (w.kind === 'overlay' ? 0.18 : off ? 0.12 : colors.pro ? 0.4 : 0.3) + w.act * 0.7);
    ctx.lineWidth = 1.3 + w.act * 1.6; ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
  }
  for (const n of NET.nodes) {
    const [x, y] = proj(n.x, n.y), dim = n.kind === 'peer' && !n.online, col = dim ? colors.muted : n.col;
    const r = Math.max(2.5, n.size * Math.min(2.2, Math.sqrt(cam.z * SC)) * (1 + n.act * 0.5));
    if (!dim) glowAt(col, x, y, r * (3.2 + n.act * 2.5), (glow ? 0.35 : 0.18) + n.act * 0.5);
    ctx.fillStyle = rgba(col, dim ? 0.45 : 0.95); ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
    ctx.strokeStyle = rgba(col, dim ? 0.4 : 0.8); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x, y, r + 3, 0, 6.283); ctx.stroke(); ctx.lineWidth = 1;
    NET.projected.push({ n, x, y, r: r + 4 });
  }
  // nodes
  projected = [];
  const here = nodeFor(G.cwd);
  const neighbours = new Set([...(here.kids || []), here.parent >= 0 ? G.tree[here.parent] : null].filter(Boolean));
  for (const n of G.tree) {
    const [x, y] = proj(n.x, n.y);
    if (x < -50 || y < -50 || x > W + 50 || y > H + 50) continue;
    const wave = Math.sin(now / 2600 + n.phase);
    const isHere = n === here, nb = neighbours.has(n);
    let r = Math.max(1.2, n.size * Math.min(2.2, Math.sqrt(cam.z * SC)) * (1 + n.act * 0.6) * (1 + 0.05 * wave)) * (n.depth === 0 ? 1.8 : 1);
    if (isHere) r *= 1.6;
    if (glow && (n.depth <= 1 || n.act > 0.08 || isHere || nb)) glowAt(n.act > 0.08 && n.fireCol ? n.fireCol : n.color, x, y, r * (3 + n.act * 3), (n.depth <= 1 ? 0.3 + 0.15 * wave : nb ? 0.25 : 0) + n.act * 0.6 + (isHere ? 0.5 : 0));
    ctx.fillStyle = rgba(n.color, (colors.pro ? 0.85 : 0.7) + n.act * 0.3);
    ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
    if (n.locked) { ctx.strokeStyle = rgba(colors.warn, 0.8); ctx.beginPath(); ctx.arc(x, y, r + 2, 0, 6.283); ctx.stroke(); }
    projected.push({ n, x, y, r: Math.max(r, 6) });
  }
  // you are here: a breathing ring
  { const [x, y] = proj(here.x, here.y), b = 1 + 0.12 * Math.sin(now / 900);
    ctx.strokeStyle = rgba(colors.accent, 0.9); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, (14 + here.size) * b, 0, 6.283); ctx.stroke();
    glowAt(colors.accent, x, y, 34 * b, glow ? 0.45 : 0.25); ctx.lineWidth = 1; }
  // route-mode selection and target beacon
  if (fx.sel) { const [x, y] = proj(fx.sel.x, fx.sel.y); ctx.strokeStyle = rgba(colors.warn, 0.95); ctx.setLineDash([4, 4]); ctx.lineDashOffset = -now / 80; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 12 + fx.sel.size, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1; }
  if (fx.target) { const t = nodeFor(fx.target), [x, y] = proj(t.x, t.y), b = 0.5 + 0.5 * Math.sin(now / 700); glowAt(colors.pink, x, y, 26 + 14 * b, 0.35 + 0.3 * b); }
  // ls: children light one after another
  if (fx.lsNode) {
    const k = (now - fx.lsT) / 90;
    fx.lsNode.kids.forEach((c, i) => { if (i < k && i > k - 12) c.target = Math.max(c.target, 0.7); });
    if (k > fx.lsNode.kids.length + 12) fx.lsNode = null;
  }
  // pulses
  for (const p of pulses) {
    const s = p.segs[p.i], t = s.rev ? 1 - p.t : p.t, u = 1 - t;
    const x = u * u * s.e.a.x + 2 * u * t * s.e.cx + t * t * s.e.b.x, y = u * u * s.e.a.y + 2 * u * t * s.e.cy + t * t * s.e.b.y;
    const [px, py] = proj(x, y);
    glowAt(p.col, px, py, 16, glow ? 0.65 : 0.4);
    ctx.fillStyle = rgba(p.col, 0.8); ctx.beginPath(); ctx.arc(px, py, 2.4, 0, 6.283); ctx.fill();
  }
  // processes orbit the folder their program runs from (brighter after `ps`)
  for (const p of G.procs) {
    if (p.kernel || !p.node) continue;
    const hunt = fx.huntPid === p.pid;
    const vis = hunt ? 1 : 0.25 + Math.min(0.75, fx.procBoost / 3) + Math.min(0.3, p.cpu / 20);
    if (vis < 0.3 && cam.z < 0.8) continue;
    const a = now / 1000 * (0.12 + Math.min(1, p.cpu / 30)) + p.phase, orb = 9 + p.orbit;
    const [x, y] = proj(p.node.x + Math.cos(a) * orb / Math.sqrt(cam.z) * 1.5, p.node.y + Math.sin(a) * orb / Math.sqrt(cam.z) * 1.5);
    const col = hunt ? colors.pink : p.cpu > 20 ? colors.bad : p.cpu > 2 ? colors.warn : colors.accent2;
    const throb = 0.5 + 0.5 * Math.sin(now / 1300 + p.phase);
    glowAt(col, x, y, hunt ? 22 + 8 * throb : 8 + Math.min(10, p.cpu), vis * (0.35 + 0.3 * throb));
    ctx.fillStyle = rgba(col, vis); ctx.beginPath(); ctx.arc(x, y, hunt ? 3.5 : 1.6 + Math.sqrt(p.cpu) * 0.5, 0, 6.283); ctx.fill();
    if ((fx.procBoost > 0 && p.cpu > 3) || hunt) { ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = rgba(col, 0.9); ctx.font = `11px ${colors.font}`; ctx.fillText(hunt ? `${p.name} (pid ${p.pid})` : p.name, x + 6, y - 6); if (glow) ctx.globalCompositeOperation = 'lighter'; }
  }
  // blooms and packets
  blooms = blooms.filter((b) => now - b.t < (b.packet ? 1600 : b.big ? 3000 : 2200));
  for (const b of blooms) {
    if (b.packet) {
      const t = (now - b.t) / 1600, [x, y] = proj(b.a[0] * (1 - t), b.a[1] * (1 - t));
      glowAt(b.col, x, y, 10, Math.sin(Math.PI * t) * 0.7); continue;
    }
    const L = b.big ? 3000 : 2200, t = (now - b.t) / L, [x, y] = proj(b.n.x, b.n.y);
    glowAt(b.col, x, y, (16 + t * (b.big ? 120 : 60)), Math.sin(Math.PI * t) * 0.6);
  }
  // labels
  ctx.globalCompositeOperation = 'source-over';
  ctx.font = `${colors.pro ? 600 : 500} 12px ${colors.font}`; ctx.textBaseline = 'middle';
  for (const h of NET.projected) {
    const n = h.n, dim = n.kind === 'peer' && !n.online;
    const lines = [[n.label + (dim ? ' (offline)' : ''), true]];
    if (n.sub) lines.push([n.sub, false]);
    if (n.kind === 'peer' && (n.rxRate || n.txRate)) lines.push([`▼${bytes(n.rxRate || 0)}/s ▲${bytes(n.txRate || 0)}/s`, false]);
    if (n.kind === 'internet' && SPEED.t) { lines.push([`▼ ${mbps(SPEED.down)}   ▲ ${mbps(SPEED.up)}`, 'speed'], [`peak ▼ ${mbps(SPEED.peakDown)} ▲ ${mbps(SPEED.peakUp)}`, false]); }
    let ax = n.x >= 0 ? 'left' : 'right', dx = n.x >= 0 ? h.r + 6 : -h.r - 6, dy = -((lines.length - 1) * 13) / 2;
    if (n.kind === 'router' || n.kind === 'hub') { ax = 'center'; dx = 0; dy = -h.r - 8 - (lines.length - 1) * 13; }
    if (n.kind === 'nic') { ax = 'center'; dx = 0; dy = h.r + 10; }
    if (n.kind === 'internet') { ax = 'center'; dx = 0; dy = -h.r - 30 - (lines.length - 1) * 14; drawSpeedSpark(h.x, h.y - h.r - 24, 120, 16, 'center'); }
    ctx.textAlign = ax;
    lines.forEach(([t, main], i) => { ctx.font = main === 'speed' ? `700 13px ${colors.font}` : main ? `${colors.pro ? 700 : 600} 12px ${colors.font}` : `10.5px ${colors.font}`; ctx.fillStyle = main === 'speed' ? rgba(colors.head, 1) : main ? rgba(dim ? colors.muted : colors.pro ? colors.head : n.col, dim ? 0.7 : 1) : rgba(colors.muted, 0.9); ctx.fillText(t, h.x + dx, h.y + dy + i * (n.kind === 'internet' ? 14 : 13)); });
  }
  ctx.textAlign = 'left';
  // most important labels first; skip any that would overlap one already drawn
  const prio = (h) => (h.n === here ? 0 : fx.sel === h.n ? 1 : hoverNode === h.n ? 2 : h.n.depth === 0 ? 3 : here.parent >= 0 && h.n === G.tree[here.parent] ? 4 : neighbours.has(h.n) ? 5 : 6);
  const boxes = [];
  for (const h of projected.slice().sort((a, b) => prio(a) - prio(b))) {
    const n = h.n, isHere = n === here, nb = neighbours.has(n), sel = fx.sel === n;
    const show = isHere || nb || n.depth === 0 || (n.depth === 1 && cam.z < 1.3) || hoverNode === n || n.act > 0.6;
    if (!show) continue;
    const a = (n.ang || 0), ca = Math.cos(a), sa = Math.sin(a), off = h.r + 6;
    const text = n.depth === 0 ? '/' : (nb && n === G.tree[here.parent] && !isHere) ? '.. (' + baseOf(n.path) + ')' : n.depth === 1 && !isHere ? n.path : n.name;
    ctx.font = `${isHere || sel ? 700 : colors.pro ? 600 : 500} ${isHere ? 14 : 12}px ${colors.font}`;
    const w = ctx.measureText(text).width, left = n.depth === 0 || ca >= 0;
    const tx = h.x + (n.depth === 0 ? off : ca * off), ty = h.y + (n.depth === 0 ? 0 : sa * off);
    const box = [left ? tx : tx - w, ty - 7, left ? tx + w : tx, ty + 7];
    if (prio(h) > 2 && boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    boxes.push(box);
    ctx.textAlign = left ? 'left' : 'right';
    ctx.fillStyle = isHere ? (colors.pro ? colors.accent : '#ffffff') : sel ? colors.warn : rgba(colors.pro ? colors.head : n.color, nb || hoverNode === n ? 1 : 0.75);
    ctx.fillText(text, tx, ty);
  }
  ctx.textAlign = 'left';
}
requestAnimationFrame(frame);

// hover + click on the map
wrap.addEventListener('pointermove', (e) => {
  if (e.target.closest('.term')) { hoverNode = null; $('#maptip').style.display = 'none'; return; }
  const r = wrap.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  let best = null, bd = 1e9;
  for (const h of projected) { const d = Math.hypot(h.x - mx, h.y - my); if (d < h.r + 4 && d < bd) { best = h; bd = d; } }
  let nb = null; for (const h of NET.projected) if (Math.hypot(h.x - mx, h.y - my) < h.r + 4) nb = h;
  hoverNet = nb ? nb.n : null;
  hoverNode = nb ? null : best ? best.n : null;
  const tip = $('#maptip');
  if (nb) { const n = nb.n; tip.style.display = 'block'; tip.style.left = (mx + 14) + 'px'; tip.style.top = (my + 10) + 'px'; tip.textContent = `${n.label} ${n.kind === 'internet' && SPEED.t ? `▼ ${mbps(SPEED.down)} ▲ ${mbps(SPEED.up)} (in use now)` : n.sub || ''}  ·  click: ${n.kind === 'peer' || n.kind === 'hub' ? 'tailscale status' : 'ip route'}`; wrap.style.cursor = 'pointer'; n.target = Math.max(n.target, 0.6); return; }
  if (best) { tip.style.display = 'block'; tip.style.left = (mx + 14) + 'px'; tip.style.top = (my + 10) + 'px'; tip.textContent = best.n.path + '  ·  click: cd here'; wrap.style.cursor = 'pointer'; }
  else { tip.style.display = 'none'; wrap.style.cursor = ''; }
});
let hoverNet = null;
wrap.addEventListener('click', (e) => {
  if (!e.target.closest('.term') && hoverNet) return typeAndRun(hoverNet.kind === 'peer' || hoverNet.kind === 'hub' ? 'tailscale status' : 'ip route');
  if (e.target.closest('.term') || !hoverNode) return;
  if (G.mode === 'route') return routeClick(hoverNode);
  typeAndRun('cd ' + relPathTo(hoverNode.path));
});
function relPathTo(p) {
  if (p === G.cwd) return '.';
  if (parentOf(G.cwd) === p) return '..';
  if (parentOf(p) === G.cwd) return baseOf(p);
  return p;
}

// =============================================================== terminal
const tout = $('#tout'), tin = $('#tin');
function banner(text, ms = 2600) { const b = $('#banner'); b.textContent = text; b.classList.add('show'); clearTimeout(banner.t); banner.t = setTimeout(() => b.classList.remove('show'), ms); }
function promptHTML() { return `<span class="p-user">${esc(G.user)}@${esc(G.host)}</span><span class="p-sym">:</span><span class="p-path">${esc(tildify(G.cwd))}</span><span class="p-sym">$</span>`; }
function setPrompt() { $('#prompt').innerHTML = askMode() ? '<span class="o-warn">answer&gt;</span>' : promptHTML(); $('#ttitle').textContent = `bash — ${G.user}@${G.host}: ${tildify(G.cwd)}`; }
function out(lines) {
  const frag = document.createDocumentFragment();
  for (const l of lines) {
    const d = document.createElement('div');
    if (l.h != null) d.innerHTML = l.h; else { d.textContent = l.t; if (l.c) d.className = l.c; }
    frag.appendChild(d);
  }
  tout.appendChild(frag);
  while (tout.childNodes.length > 500) tout.removeChild(tout.firstChild);
  tout.scrollTop = tout.scrollHeight;
}
const L = (t, c) => ({ t: String(t), c });
const note = (t) => L(t, 'o-note');
const teach = (t) => L('💡 ' + t, 'o-teach');
function echoCmd(line) { out([{ h: promptHTML() + ' <span class="o-cmd">' + esc(line) + '</span>', t: line }]); }
function typeAndRun(line) { tin.value = ''; submit(line); }

tin.addEventListener('keydown', async (e) => {
  if (G.mode === 'route' && routeKeys(e)) return;
  if (e.key === 'Enter') { const v = tin.value; tin.value = ''; submit(v); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); if (!G.hist.length) return; G.hi = G.hi < 0 ? G.hist.length - 1 : Math.max(0, G.hi - 1); tin.value = G.hist[G.hi]; }
  else if (e.key === 'ArrowDown') { e.preventDefault(); if (G.hi < 0) return; G.hi++; if (G.hi >= G.hist.length) { G.hi = -1; tin.value = ''; } else tin.value = G.hist[G.hi]; }
  else if (e.key === 'Tab') { e.preventDefault(); await complete(); }
  else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); tout.innerHTML = ''; }
  else if (e.key === 'c' && e.ctrlKey) { e.preventDefault(); echoCmd(tin.value + '^C'); tin.value = ''; }
  else if (e.key.length === 1) SFX.key();
});
$('#term').addEventListener('click', (e) => { if (!window.getSelection().toString()) tin.focus(); });
$('#termSize').addEventListener('click', () => { const t = $('#term'); t.style.height = t.style.height ? '' : '52vh'; });

// Tab completion: commands for the first word, folder/file names after that
async function complete() {
  const v = tin.value, m = v.match(/^(.*?)(\S*)$/), before = m[1], word = m[2];
  if (!before.trim()) {
    const c = Object.keys(CMDS).filter((k) => k.startsWith(word));
    if (c.length === 1) tin.value = c[0] + ' '; else if (c.length) out([L(c.join('  '), 'o-dim')]);
    return;
  }
  const dirPart = word.includes('/') ? word.slice(0, word.lastIndexOf('/') + 1) : '';
  const base = word.slice(dirPart.length);
  const dir = resolve(dirPart || '.');
  let d; try { d = await listDir(dir); } catch { return; }
  const names = (d.entries || []).filter((x) => x.name.startsWith(base) && (base.startsWith('.') || !x.name.startsWith('.')));
  if (names.length === 1) { const x = names[0]; tin.value = before + dirPart + x.name + (x.type === 'dir' || x.targetType === 'dir' ? '/' : ' '); }
  else if (names.length) {
    let pre = names[0].name; for (const x of names) while (!x.name.startsWith(pre)) pre = pre.slice(0, -1);
    if (pre.length > base.length) tin.value = before + dirPart + pre;
    else out([L(names.map((x) => x.name + (x.type === 'dir' ? '/' : '')).join('  '), 'o-dim')]);
  }
}

// =============================================================== command parsing + pipes
function tokenize(s) {
  const out = []; let cur = '', q = null, any = false;
  for (const ch of s) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (cur || any) { out.push(cur); cur = ''; any = false; } continue; }
    cur += ch;
  }
  if (cur || any) out.push(cur);
  return out;
}
function expandVars(s) {
  const env = envVars();
  return s.replace(/\$(\w+)|\$\{(\w+)\}/g, (m, a, b) => env[a || b] ?? '');
}
function envVars() { return { USER: G.user, HOME: G.home, PWD: G.cwd, OLDPWD: G.prev, HOSTNAME: G.host, SHELL: '/bin/bash', PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color' }; }
function flags(args) { const f = new Set(), rest = []; for (const a of args) { if (/^-[a-zA-Z]+$/.test(a)) for (const c of a.slice(1)) f.add(c); else if (/^--[\w-]+$/.test(a)) f.add(a); else rest.push(a); } return { f, rest }; }

async function submit(raw) {
  const line = raw.trim();
  if (askMode() && line && !CMDS[tokenize(line)[0]]) { echoAnswer(line); return answer(line); }
  echoCmd(raw);
  if (!line) return;
  if (G.hist[G.hist.length - 1] !== line) { G.hist.push(line); if (G.hist.length > 200) G.hist.shift(); store.set('sig.hist', G.hist); }
  G.hi = -1;
  // a ; b runs both; a && b runs b only if a worked (just like bash)
  const parts = line.split(/\s*(;|&&)\s*/);
  for (let i = 0; i < parts.length; i += 2) {
    if (!parts[i]) continue;
    const ok = await runOne(parts[i]);
    if (!ok && parts[i + 1] === '&&') break;
  }
}
async function runOne(line) {
  const ctx = { line, cwdBefore: G.cwd, ok: true, segs: [], text: '' };
  try {
    const parts = expandVars(line).split('|').map((p) => tokenize(p.trim()));
    ctx.segs = parts.map((p) => ({ cmd: p[0], args: p.slice(1) }));
    const [first, ...filters] = ctx.segs;
    const fn = CMDS[first.cmd];
    let lines;
    if (!fn) { lines = [L(`bash: ${first.cmd}: command not found`, 'o-err')]; ctx.ok = false; const near = Object.keys(CMDS).find((k) => lev(k, first.cmd) <= 1); if (near) lines.push(note(`did you mean ${near}?`)); lines.push(note('type help to see the commands SIGNAL understands')); }
    else {
      lines = await fn(first.args, { piped: filters.length > 0, ctx });
      for (const f of filters) {
        const ff = FILTERS[f.cmd];
        if (!ff) { lines = [L(`${f.cmd}: can't be used after | here (try grep, head, tail, wc, sort, uniq)`, 'o-err')]; ctx.ok = false; break; }
        lines = ff(lines.filter((l) => !l.meta), f.args);
      }
    }
    if (lines.some((l) => l.c === 'o-err')) ctx.ok = false;
    ctx.text = lines.filter((l) => !l.meta).map((l) => l.t).join('\n');
    out(lines);
  } catch (e) { out([L('error: ' + (e.message || e), 'o-err')]); ctx.ok = false; }
  ctx.cwd = G.cwd; ctx.cmd = ctx.segs[0] && ctx.segs[0].cmd; ctx.args = ctx.segs[0] ? ctx.segs[0].args : [];
  if (!ctx.ok) SFX.err();
  setPrompt();
  onCommand(ctx);
  return ctx.ok;
}
function lev(a, b) { if (Math.abs(a.length - b.length) > 1) return 9; const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }

// things that come after a pipe
const FILTERS = {
  grep(lines, args) {
    const { f, rest } = flags(args); const pat = rest[0] || '';
    let re; try { re = new RegExp(pat, f.has('i') ? 'i' : ''); } catch { re = { test: (s) => s.includes(pat) }; }
    const hit = lines.filter((l) => re.test(l.t) !== f.has('v'));
    if (f.has('c')) return [L(hit.length)];
    return hit.map((l) => ({ t: l.t, h: esc(l.t).replace(new RegExp(esc(pat).replace(/[.*+?^${}()[\]\\]/g, '\\$&') || '$^', f.has('i') ? 'gi' : 'g'), (m) => `<span class="o-err" style="font-weight:700">${m}</span>`), c: l.c }));
  },
  head(lines, args) { const n = num(args, 10); return lines.slice(0, n); },
  tail(lines, args) { const n = num(args, 10); return lines.slice(-n); },
  wc(lines, args) { const { f } = flags(args); if (f.has('l')) return [L(lines.length)]; const words = lines.reduce((a, l) => a + l.t.split(/\s+/).filter(Boolean).length, 0); return [L(`${lines.length} ${words} ${lines.reduce((a, l) => a + l.t.length + 1, 0)}`)]; },
  sort(lines, args) { const { f } = flags(args); const s = [...lines].sort((a, b) => (f.has('n') ? parseFloat(a.t) - parseFloat(b.t) : a.t.localeCompare(b.t))); return f.has('r') ? s.reverse() : s; },
  uniq(lines, args) { const { f } = flags(args); const res = []; for (const l of lines) { const p = res[res.length - 1]; if (p && p.l.t === l.t) p.n++; else res.push({ l, n: 1 }); } return res.map((r) => (f.has('c') ? L(String(r.n).padStart(7) + ' ' + r.l.t) : r.l)); },
  cat(lines) { return lines; }, less(lines) { return lines; }, more(lines) { return lines; },
};
function num(args, d) { const a = args.join(' '); const m = a.match(/-n\s*(\d+)/) || a.match(/-(\d+)/) || a.match(/^(\d+)$/); return m ? +m[1] : d; }

// =============================================================== the commands
const READONLY_MSG = 'SIGNAL is read-only: nothing on Terminus can be changed from here.';
function refuse(cmd, what) {
  const k = window.COMMANDS.find((c) => c[0].split(/[\s/]/)[0] === cmd);
  const lines = [L(`${cmd}: ${READONLY_MSG}`, 'o-warn')];
  if (what) lines.push(teach(what));
  if (k) lines.push(note(`On a real terminal: ${k[1]}  e.g. ${k[2]}  [${['safe', 'careful', 'dangerous'][k[4]]}]`));
  return lines;
}
function lsName(e) {
  const cls = e.type === 'dir' ? 'o-dir' : e.type === 'link' ? 'o-link' : /chardev|blockdev/.test(e.type) ? 'o-dev' : e.type === 'file' && /x/.test((e.mode || '').slice(1)) ? 'o-exec' : '';
  return { cls, name: e.name };
}
function fmtDate(ms) {
  const d = new Date(ms), mon = d.toLocaleString('en-US', { month: 'short' }), day = String(d.getDate()).padStart(2, ' ');
  return Date.now() - ms > 182 * 864e5 ? `${mon} ${day}  ${d.getFullYear()}` : `${mon} ${day} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function hsize(n) { if (n < 1024) return String(n); const u = ['K', 'M', 'G', 'T']; let i = -1; do { n /= 1024; i++; } while (n >= 1024 && i < 3); return (n < 10 ? n.toFixed(1) : Math.round(n)) + u[i]; }
async function fsErr(cmd, p, code) {
  const msg = code === 'EACCES' ? 'Permission denied' : code === 'ENOTDIR' ? 'Not a directory' : code === 'ENOENT' ? 'No such file or directory' : code;
  return L(`${cmd}: ${p}: ${msg}`, 'o-err');
}
function procsAll() { return G.procs.filter((p) => !p.gone); }
async function refreshSys() { try { G.sys = await api('/api/system'); } catch {} }

const CMDS = {
  async help() {
    return [L('SIGNAL understands these real Linux commands (all read-only):', 'o-head'),
      L('  moving     pwd  cd  ls [-l -a -h]  tree  find'),
      L('  files      cat  head  tail  less  file  stat  wc  grep  du'),
      L('  processes  ps [aux|-ef]  pgrep [-a]  top  systemctl status|--failed  docker ps  journalctl'),
      L('  system     whoami  id  hostname  uname [-a]  uptime  free -h  df -h  date  who  w'),
      L('  network    ip a  ip -br a  ip route  ss -tln  hostname -I  tailscale status|ip'),
      L('  shell      echo  env  history  which  type  man  clear'),
      L('  pipes      cmd | grep word | head -n 5 | wc -l | sort | uniq -c'),
      note('Tab completes names · ↑ ↓ scroll your history · Ctrl+L clears · click a folder on the map to cd there')];
  },
  async man(args) {
    const k = args[0]; if (!k) return [L('What manual page do you want?', 'o-err')];
    const hits = window.COMMANDS.filter((c) => c[0].split(/[\s/|]+/).includes(k) || c[0].startsWith(k + ' '));
    if (!hits.length) return [L(`No manual entry for ${k}`, 'o-err'), note('try: man ls, man cd, man grep, man ps')];
    return hits.flatMap((c) => [L(c[0].toUpperCase(), 'o-head'), L('  ' + c[1]), L('  example: ' + c[2], 'o-dim'), L('  risk: ' + ['safe', 'careful', 'dangerous'][c[4]], c[4] === 2 ? 'o-err' : c[4] ? 'o-warn' : 'o-ok')])
      .concat([note('(a real man page has much more; on Terminus press q to quit man)')]);
  },
  async pwd() { fx.lsNode = null; bloom(G.cwd, colors.accent, false); return [L(G.cwd)]; },
  async cd(args) {
    const target = resolve(args[0]);
    let d; try { d = await listDir(target); } catch { return [L('cd: lost contact with Terminus', 'o-err')]; }
    if (d.error) return [await fsErr('bash: cd', args[0] || target, d.error)];
    const from = G.cwd; G.prev = from; G.cwd = d.path;
    signal(from, G.cwd, colors.accent2, 1.2); focusOn(G.cwd); SFX.step(nodeFor(G.cwd).depth);
    const lines = [];
    if (args[0] === '-') lines.push(L(G.cwd));
    if (!G.byPath.has(G.cwd)) lines.push(note(`(${G.cwd} is deeper than the map draws; the signal waits at ${nodeFor(G.cwd).path})`));
    return lines;
  },
  async ls(args, o) {
    const { f, rest } = flags(args);
    const paths = rest.length ? rest : ['.'];
    const lines = [];
    for (const a of paths) {
      const p = resolve(a);
      const d = await listDir(p);
      if (d.error === 'ENOTDIR') { const pd = await listDir(parentOf(p)); const e = (pd.entries || []).find((x) => x.name === baseOf(p)); if (e) lines.push(...lsFormat([e], f, o)); continue; }
      if (d.error) { lines.push(await fsErr('ls: cannot open directory', a, d.error)); continue; }
      if (paths.length > 1) lines.push(L(a + ':', 'o-head'));
      let ents = (d.entries || []).filter((e) => f.has('a') || f.has('A') || !e.name.startsWith('.'));
      if (f.has('a') && d.self) ents = [{ ...d.self, name: '.' }, ...ents];
      if (f.has('t')) ents.sort((x, y) => y.mtime - x.mtime);
      if (f.has('S')) ents.sort((x, y) => y.size - x.size);
      if (f.has('r')) ents.reverse();
      lines.push(...lsFormat(ents, f, o));
      if (d.truncated) lines.push(note(`(showing the first ${d.entries.length} of ${d.total})`));
      const n = G.byPath.get(p); if (n) { fx.lsNode = n; fx.lsT = performance.now(); }
    }
    return lines;
  },
  async tree(args) {
    const p = resolve(args[0] || '.'), n = G.byPath.get(p);
    if (!n) return [L(`tree: ${p}: not on the map (the map knows 3 levels of folders)`, 'o-err')];
    const lines = [L(p, 'o-dir')]; let count = 0;
    const walk = (x, pre, depth) => x.kids.forEach((c, i) => { const last = i === x.kids.length - 1; count++; lines.push({ t: pre + (last ? '└── ' : '├── ') + c.name, h: esc(pre + (last ? '└── ' : '├── ')) + `<span class="o-dir">${esc(c.name)}</span>` }); if (depth < 1) walk(c, pre + (last ? '    ' : '│   '), depth + 1); });
    walk(n, '', 0);
    lines.push(L(`\n${count} directories (folders only, 2 levels)`, 'o-dim'));
    n.kids.forEach((c, i) => setTimeout(() => signal(n.path, c.path, colors.accent2, 1.4), i * 60));
    return lines;
  },
  async find(args) {
    const start = resolve(args[0] && !args[0].startsWith('-') ? args[0] : '.');
    const i = args.indexOf('-name') >= 0 ? args.indexOf('-name') : args.indexOf('-iname');
    const pat = i >= 0 ? args[i + 1] : '*';
    const re = new RegExp('^' + (pat || '*').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', args.includes('-iname') ? 'i' : '');
    const hits = G.tree.filter((n) => (n.path === start || n.path.startsWith(start === '/' ? '/' : start + '/')) && re.test(n.name));
    hits.slice(0, 20).forEach((n, k) => setTimeout(() => bloom(n.path, colors.warn), k * 120));
    return hits.slice(0, 200).map((n) => L(n.path)).concat([note(`(SIGNAL searches the ${G.tree.length} folders on the map; real find also searches files and every level)`)]);
  },
  async cat(args, o, name = 'cat') {
    if (!args.length) return [L(`${name}: give it a file, e.g. ${name} /etc/hostname`, 'o-err')];
    const lines = [];
    for (const a of args.filter((x) => !x.startsWith('-'))) {
      const p = resolve(a);
      const r = await api('/api/peek?path=' + encodeURIComponent(p));
      if (r.denied) { lines.push(L(`${name}: ${a}: Permission denied`, 'o-err'), teach('This file can hold secrets (passwords, keys). Only root may read it, which is Linux permissions protecting you.')); continue; }
      if (r.error) { lines.push(r.error === 'EACCES' ? L(`${name}: ${a}: Permission denied`, 'o-err') : /regular file \(it is a dir/.test(r.error) ? L(`${name}: ${a}: Is a directory`, 'o-err') : await fsErr(name, a, r.error)); continue; }
      if (r.binary) { lines.push(L(`${name}: ${a}: binary file (${r.kind})`, 'o-warn'), teach('Programs are binary, not text. Try: file ' + a)); continue; }
      lines.push(...r.text.replace(/\n$/, '').split('\n').map((t) => L(t)));
      if (r.truncated) lines.push(note('(first 64 KB only)'));
      bloom(parentOf(p), colors.accent2);
      if (p.startsWith('/proc/')) lines.push({ ...teach('/proc files are not on the disk. The kernel writes them the moment you read them.'), meta: true });
    }
    return lines;
  },
  async less(args, o) { const l = await CMDS.cat(args, o, 'less'); l.push({ ...note('(less lets you scroll a long file: space = next page, / = search, q = quit)'), meta: true }); return l; },
  async more(args, o) { return CMDS.less(args, o); },
  async head(args, o) { const n = num(args, 10); const files = args.filter((a, i) => !a.startsWith('-') && !(args[i - 1] === '-n')); return (await CMDS.cat(files, o, 'head')).filter((l) => !l.meta).slice(0, n); },
  async tail(args, o) { const n = num(args, 10); const files = args.filter((a, i) => !a.startsWith('-') && !(args[i - 1] === '-n')); return (await CMDS.cat(files, o, 'tail')).filter((l) => !l.meta).slice(-n); },
  async wc(args, o) { const { f, rest } = flags(args); const l = (await CMDS.cat(rest, o, 'wc')).filter((x) => !x.meta && x.c !== 'o-note'); return f.has('l') ? [L(`${l.length} ${rest[0]}`)] : FILTERS.wc(l, []); },
  async grep(args, o) {
    const { f, rest } = flags(args);
    if (rest.length < 2) return [L('grep: usage: grep [-i -v -c] WORD FILE   (or: some-command | grep WORD)', 'o-err')];
    const l = (await CMDS.cat(rest.slice(1), o, 'grep')).filter((x) => !x.meta);
    const fl = [...f].map((c) => '-' + c);
    return FILTERS.grep(l, [...fl, rest[0]]);
  },
  async file(args) {
    const lines = [];
    for (const a of args) {
      const p = resolve(a), d = await listDir(p);
      if (!d.error) { lines.push(L(`${a}: directory`)); continue; }
      const r = await api('/api/peek?path=' + encodeURIComponent(p));
      lines.push(L(`${a}: ${r.kind || (r.denied ? 'unknown (not readable here)' : r.error === 'EACCES' ? 'regular file, no read permission' : r.error || '?')}`));
    }
    return lines;
  },
  async stat(args) {
    const lines = [];
    for (const a of args) {
      const p = resolve(a), pd = await listDir(parentOf(p));
      const e = p === '/' ? (await listDir('/')).self : (pd.entries || []).find((x) => x.name === baseOf(p));
      if (!e) { lines.push(L(`stat: cannot statx '${a}': No such file or directory`, 'o-err')); continue; }
      lines.push(L(`  File: ${p}${e.target ? ' -> ' + e.target : ''}`), L(`  Size: ${e.size}\t\tType: ${e.type}`), L(`Access: (${e.octal}/${e.mode})  Uid: ${e.owner}  Gid: ${e.group}`), L(`  Inode: ${e.inode}\tLinks: ${e.nlink}`), L(`Modify: ${new Date(e.mtime).toISOString().replace('T', ' ').slice(0, 19)}`));
    }
    return lines;
  },
  async du(args) {
    const { rest } = flags(args); const p = resolve(rest[0] || '.');
    const r = await api('/api/du?path=' + encodeURIComponent(p));
    return r.error ? [L(`du: ${p}: ${r.error}`, 'o-err')] : [L(`${hsize(r.bytes)}\t${rest[0] || '.'}`)];
  },
  async ps(args, o) {
    await refreshProcs(); fx.procBoost = 5;
    const a = args.join(' ');
    const total = G.sys ? G.sys.mem.total : 1;
    if (!a) return [L('    PID TTY          TIME CMD'), L('   4242 pts/0    00:00:00 bash'), L('   4243 pts/0    00:00:00 ps'), teach('Plain ps only shows programs started from THIS terminal. To see everything on Terminus: ps aux')];
    if (/e/.test(a) && /f/.test(a)) return [L('UID          PID    PPID  C CMD', 'o-head'), ...procsAll().map((p) => L(`${p.user.padEnd(12).slice(0, 12)} ${String(p.pid).padStart(6)} ${String(p.ppid).padStart(7)} ${String(Math.round(p.cpu)).padStart(2)} ${p.args}`))];
    const list = procsAll().slice().sort((x, y) => x.pid - y.pid);
    return [L('USER         PID %CPU %MEM    RSS COMMAND', 'o-head'), ...list.map((p) => L(`${p.user.padEnd(10).slice(0, 10)} ${String(p.pid).padStart(5)} ${p.cpu.toFixed(1).padStart(4)} ${(p.rss / total * 100).toFixed(1).padStart(4)} ${String(Math.round(p.rss / 1024)).padStart(6)} ${p.args}`))];
  },
  async pgrep(args) {
    await refreshProcs(); fx.procBoost = 4;
    const { f, rest } = flags(args); const pat = rest[0];
    if (!pat) return [L('pgrep: no matching criteria specified', 'o-err')];
    const re = new RegExp(pat, f.has('i') ? 'i' : '');
    const hits = procsAll().filter((p) => re.test(f.has('f') ? p.args : p.name));
    hits.forEach((p) => p.node && bloom(p.node.path, colors.pink));
    return hits.map((p) => L(f.has('a') ? `${p.pid} ${p.args}` : f.has('l') ? `${p.pid} ${p.name}` : p.pid));
  },
  async top() {
    await refreshProcs(); await refreshSys(); fx.procBoost = 5; const s = G.sys;
    const t = procsAll().slice().sort((a, b) => b.cpu - a.cpu).slice(0, 12);
    return [L(`top - up ${Math.floor(s.uptime / 3600)}h, load average: ${s.load.map((x) => x.toFixed(2)).join(', ')}`), L(`Tasks: ${s.processes.count} total   %Cpu(s): ${s.cpu.usage.total.toFixed(1)} us`), L(`MiB Mem: ${(s.mem.total / 1048576).toFixed(0)} total, ${(s.mem.available / 1048576).toFixed(0)} avail`), L(''),
      L('    PID USER       %CPU    RES COMMAND', 'o-head'), ...t.map((p) => L(`${String(p.pid).padStart(7)} ${p.user.padEnd(10).slice(0, 10)} ${p.cpu.toFixed(1).padStart(5)} ${hsize(p.rss).padStart(6)} ${p.name}`)),
      note('(a snapshot; real top refreshes every few seconds; press q to quit it)')];
  },
  async kill(args) { return refuse('kill', 'kill sends a signal to a process. kill PID asks it to stop (SIGTERM); kill -9 PID forces it.'); },
  async whoami() { return [L(G.user)]; },
  async id() { return [L(G.sys ? G.sys.me.id : 'uid=?')].concat(G.user === 'termlab' ? [teach('Every program runs as some user. This terminal runs as termlab, a locked-down user with no password, so it can only look, never change.')] : []); },
  async hostname(args) { await refreshSys(); if (args.includes('-I')) return [L(G.sys.net.interfaces.flatMap((i) => i.addrs.filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)).join(' '))]; return [L(G.host)]; },
  async uname(args) { const s = G.sys; const a = args.join(''); if (/a/.test(a)) return [L(`Linux ${s.hostname} ${s.kernel} #1 SMP ${s.arch === 'x64' ? 'x86_64' : s.arch} GNU/Linux`)]; if (/r/.test(a)) return [L(s.kernel)]; return [L('Linux')]; },
  async uptime() { await refreshSys(); const s = G.sys, d = Math.floor(s.uptime / 86400), h = Math.floor(s.uptime % 86400 / 3600), m = Math.floor(s.uptime % 3600 / 60); return [L(` ${new Date().toTimeString().slice(0, 8)} up ${d ? d + ' days, ' : ''}${h}:${String(m).padStart(2, '0')},  ${s.users.length} user${s.users.length === 1 ? '' : 's'},  load average: ${s.load.map((x) => x.toFixed(2)).join(', ')}`)]; },
  async date() { return [L(new Date().toString().replace(/ GMT.*/, ''))]; },
  async who() { await refreshSys(); return G.sys.users.length ? G.sys.users.map((u) => L(`${u.user.padEnd(9)} ${u.tty.padEnd(8)} ${u.since} ${u.from ? '(' + u.from + ')' : ''}`)) : [note('(nobody is logged in to a terminal on Terminus right now)')]; },
  async w() { const u = await CMDS.uptime(); return u.concat(await CMDS.who()); },
  async free(args) {
    await refreshSys(); const m = G.sys.mem, h = args.join('').includes('h'), f = (n) => (h ? (n < 1024 ? n + 'B' : hsize(n) + 'i') : String(Math.round(n / 1024)));
    return [L('               total        used        free  buff/cache   available', 'o-head'), L(`Mem:  ${f(m.total).padStart(13)} ${f(m.total - m.available).padStart(11)} ${f(m.free).padStart(11)} ${f(m.cached + m.buffers).padStart(11)} ${f(m.available).padStart(11)}`), L(`Swap: ${f(m.swapTotal).padStart(13)} ${f(m.swapUsed).padStart(11)} ${f(m.swapTotal - m.swapUsed).padStart(11)}`), { ...teach('"available" is the number that matters: Linux lends spare RAM to the disk cache and hands it back when programs need it.'), meta: true }];
  },
  async df(args) {
    await refreshSys(); const h = args.join('').includes('h'), f = (n) => (h ? hsize(n) : String(Math.round(n / 1024)));
    return [L('Filesystem      Size  Used Avail Use% Mounted on', 'o-head'), ...G.sys.disks.map((d) => L(`${d.device.padEnd(15).slice(0, 15)} ${f(d.size).padStart(4)} ${f(d.used).padStart(5)} ${f(d.avail).padStart(5)} ${(Math.round(d.used / d.size * 100) + '%').padStart(4)} ${d.mount}`))];
  },
  async ip(args) {
    await refreshSys(); fx.packetBoost = 3; const a = args.join(' '), s = G.sys;
    if (args.some((x) => /^(r|ro|rou|route)$/.test(x))) {
      const lines = [];
      if (s.net.gateway) lines.push(L(`default via ${s.net.gateway.ip} dev ${s.net.gateway.iface}`));
      for (const i of s.net.interfaces) for (const ad of i.addrs) if (ad.family === 'IPv4' && !ad.internal && ad.cidr) lines.push(L(`${netOf(ad.cidr)} dev ${i.name} proto kernel scope link src ${ad.address}`));
      lines.push({ ...teach('"default via" is your router, the door to everything that is not on your local network.'), meta: true });
      return lines;
    }
    if (/-br/.test(a)) return s.net.interfaces.map((i) => L(`${i.name.padEnd(16)} ${(i.state || (i.addrs.length ? 'UP' : 'DOWN')).padEnd(9)} ${i.addrs.map((x) => x.cidr).join(' ')}`));
    return s.net.interfaces.flatMap((i, k) => [L(`${k + 1}: ${i.name}: <${i.name === 'lo' ? 'LOOPBACK' : 'BROADCAST,MULTICAST'},UP> mtu ${i.mtu || 1500} state ${i.state || 'UNKNOWN'}`), ...(i.mac ? [L(`    link/${i.name === 'lo' ? 'loopback' : 'ether'} ${i.mac}`)] : []), ...i.addrs.map((x) => L(`    ${x.family === 'IPv4' ? 'inet' : 'inet6'} ${x.cidr}`))]);
  },
  async ss(args) {
    await refreshSys(); fx.packetBoost = 4; const a = args.join(''), s = G.sys;
    const list = s.listening.filter((l) => a.includes('u') || l.proto === 'tcp');
    return [L('Netid State  Local Address:Port      Process', 'o-head'), ...list.map((l) => L(`${l.proto.padEnd(5)} LISTEN ${(fmtAddr(l.addr) + ':' + l.port).padEnd(24)} ${a.includes('p') && l.process ? 'users:(("' + l.process + '"))' : ''}`)), { ...teach('Each line is a door into Terminus: a program waiting for visitors on that port. 0.0.0.0 means "from any network".'), meta: true }];
  },
  async netstat(args) { const l = await CMDS.ss(args); l.unshift(note('netstat is the old tool; modern Linux uses ss. Here is ss:')); return l; },
  async tailscale(args) {
    await refreshSys(); const ts = G.sys.net.tailscale, sub = args[0] || 'status';
    const hub = NET.byId.get('tailscale'), root = G.tree[0];
    if (!ts || !ts.available) return [L('tailscale: not available to this user (or Tailscale is not installed)', 'o-err')];
    if (sub === 'ip') return [L(ts.self.ip || '?')];
    if (sub === 'status') {
      for (const p of ts.peers) { const n = NET.byId.get('peer:' + p.name); if (n && p.online) setTimeout(() => netRoute([root, hub, n], colors.cat.virt || colors.accent2, 1.6), Math.random() * 500); }
      const lines = [L(`${(ts.self.ip || '').padEnd(16)} ${String(ts.self.name || G.host).padEnd(16)} linux   -`)];
      for (const p of ts.peers) lines.push(L(`${(p.ip || '').padEnd(16)} ${p.name.padEnd(16)} ${(p.os || '').padEnd(7)} ${p.online ? (p.active ? `active; ${p.direct ? 'direct' : 'relay "' + (p.relay || '?') + '"'}` : '-') : 'offline'}`, p.online ? '' : 'o-dim'));
      lines.push({ ...teach('Every device on your tailnet gets a 100.x.y.z address. "direct" means the two devices found a straight path; "relay" means traffic bounces through a Tailscale DERP server.'), meta: true });
      return lines;
    }
    if (/^(up|down|logout|set|login)$/.test(sub)) return refuse('tailscale', `tailscale ${sub} changes your connection and needs sudo.`);
    return [L(`tailscale ${sub}: SIGNAL knows tailscale status and tailscale ip`, 'o-warn')];
  },
  async ping(args) { return [L(`ping: SIGNAL can't send packets from your browser.`, 'o-warn'), note(`On Terminus: ping -c 4 ${args.filter((x) => !x.startsWith('-')).pop() || '1.1.1.1'}  (Ctrl+C stops it). It measures how long a round trip takes.`)]; },
  async echo(args) { return [L(args.join(' '))]; },
  async env() { return Object.entries(envVars()).map(([k, v]) => L(`${k}=${v}`)).concat([{ ...teach('These are environment variables. Use one with a $, like: echo $HOME'), meta: true }]); },
  async printenv(args) { const e = envVars(); return args.length ? args.map((a) => L(e[a] ?? '')) : CMDS.env(); },
  async history() { return G.hist.map((h, i) => L(`${String(i + 1).padStart(5)}  ${h}`)); },
  async which(args) { return args.map((a) => (['cd', 'echo', 'pwd', 'history', 'type'].includes(a) ? L(`${a}: shell builtin (no file; bash does it itself)`, 'o-dim') : CMDS[a] ? L(`/usr/bin/${a}`) : L(`${a} not found`, 'o-err'))); },
  async type(args) { return args.map((a) => (['cd', 'echo', 'pwd', 'history', 'type'].includes(a) ? L(`${a} is a shell builtin`) : CMDS[a] ? L(`${a} is /usr/bin/${a}`) : L(`bash: type: ${a}: not found`, 'o-err'))); },
  async clear() { tout.innerHTML = ''; return []; },
  async exit() { return [note('There is no leaving the network… (on a real terminal, exit closes the session)')]; },
  async systemctl(args) {
    await refreshSys(); const sv = G.sys.services, a = args.join(' ');
    if (/--failed/.test(a)) return sv.failed.length ? sv.failed.map((u) => L(`● ${u.unit} ${u.active} ${u.sub}`, 'o-err')) : [L('0 loaded units listed.'), teach('No failed services. Terminus is healthy.')];
    if (/^status\b/.test(a)) {
      const n = args[1]; if (!n) return [L('systemctl status: which service? e.g. systemctl status ssh', 'o-err')];
      const u = sv.running.find((x) => x.unit === n || x.unit === n + '.service'), f = sv.failed.find((x) => x.unit === n || x.unit === n + '.service');
      if (u) return [{ h: `<span class="o-ok">●</span> ${esc(u.unit)} - ${esc(u.desc)}`, t: u.unit }, { h: `     Active: <span class="o-ok">active (${esc(u.sub)})</span>`, t: 'active' }];
      if (f) return [{ h: `<span class="o-err">×</span> ${esc(f.unit)}`, t: f.unit }, L(`     Active: failed`, 'o-err')];
      return [L(`Unit ${n}.service could not be found (or isn't running).`, 'o-err')];
    }
    if (/^(start|stop|restart|enable|disable)/.test(a)) return refuse('systemctl', `systemctl ${args[0]} needs sudo on a real terminal.`);
    return [L('UNIT                         ACTIVE SUB     DESCRIPTION', 'o-head'), ...sv.running.map((u) => L(`${u.unit.padEnd(28).slice(0, 28)} active ${u.sub.padEnd(7)} ${u.desc}`))];
  },
  async docker(args) {
    await refreshSys(); const d = G.sys.docker;
    if (!/^ps/.test(args.join(' '))) return refuse('docker', 'Only docker ps works in SIGNAL.');
    if (!d.available) return [L('permission denied while trying to connect to the Docker daemon socket', 'o-err'), teach('Only root and the docker group may talk to Docker, because Docker access is as powerful as root.')];
    return [L('NAMES            IMAGE                    STATUS', 'o-head'), ...d.containers.filter((c) => args.includes('-a') || c.state === 'running').map((c) => L(`${c.name.padEnd(16)} ${c.image.padEnd(24).slice(0, 24)} ${c.status}`))];
  },
  async journalctl() { const l = await api('/api/logs'); return l.available ? l.lines.map((x) => L(x)) : [L('No journal files were opened due to insufficient permissions.', 'o-err')]; },
  async sudo(args) { return [L(`[sudo] password for ${G.user}: `), L(`${G.user} is not in the sudoers file.  This incident will be reported.`, 'o-err'), teach('sudo runs ONE command as root (the all-powerful admin). On your own Terminus login you can use it. Read a command carefully before you sudo it.')]; },
  async su() { return CMDS.sudo([]); },
  async rm() { return refuse('rm', 'rm deletes for good. Linux has no recycle bin.'); },
  async rmdir() { return refuse('rmdir'); }, async mv() { return refuse('mv'); }, async cp() { return refuse('cp'); },
  async touch() { return refuse('touch'); }, async mkdir() { return refuse('mkdir'); },
  async chmod() { return refuse('chmod', 'chmod changes permissions: r=4 w=2 x=1, for owner, group and others. 755 = rwxr-xr-x.'); },
  async chown() { return refuse('chown'); }, async nano() { return refuse('nano'); }, async vim() { return refuse('nano', 'vim is a powerful editor. To escape it: Esc then :q! and Enter.'); }, async vi() { return CMDS.vim(); },
  async apt() { return refuse('apt', 'apt installs and updates software. It needs sudo.'); }, async 'apt-get'() { return CMDS.apt(); },
  async dd() { return refuse('dd', 'dd copies raw disks byte by byte. One typo in of= can erase a drive.'); }, async mkfs() { return refuse('mkfs'); },
  async reboot() { return refuse('reboot'); }, async shutdown() { return refuse('reboot'); }, async pkill() { return CMDS.kill(); }, async killall() { return CMDS.kill(); },
};
function lsFormat(ents, f, o) {
  if (f.has('l')) {
    const w = Math.max(1, ...ents.map((e) => String(f.has('h') ? hsize(e.size) : e.size).length));
    return ents.map((e) => {
      const { cls, name } = lsName(e), size = String(f.has('h') ? hsize(e.size) : e.size).padStart(w);
      const pre = `${e.mode || '??????????'} ${String(e.nlink || 1).padStart(2)} ${(e.owner || '?').padEnd(8)} ${(e.group || '?').padEnd(8)} ${size} ${fmtDate(e.mtime || 0)} `;
      return { t: pre + name + (e.target ? ' -> ' + e.target : ''), h: esc(pre) + `<span class="${cls}">${esc(name)}</span>` + (e.target ? ' -> ' + esc(e.target) : '') };
    });
  }
  if (o && o.piped) return ents.map((e) => L(e.name));
  if (!ents.length) return [];
  return [{ t: ents.map((e) => e.name).join('  '), h: ents.map((e) => { const { cls, name } = lsName(e); return cls ? `<span class="${cls}">${esc(name)}</span>` : esc(name); }).join('  ') }];
}
const fmtAddr = (a) => (a.includes(':') ? `[${a}]` : a);
function netOf(cidr) { const [ip, pre] = cidr.split('/'); const n = ip.split('.').reduce((a, x) => (a << 8) + +x, 0) >>> 0, m = pre === '0' ? 0 : (0xffffffff << (32 - pre)) >>> 0, x = (n & m) >>> 0; return [24, 16, 8, 0].map((s) => (x >>> s) & 255).join('.') + '/' + pre; }
async function refreshProcs() {
  try {
    const d = await api('/api/procs3d');
    const old = new Map(G.procs.map((p) => [p.pid, p]));
    G.procs = d.procs.map((p) => { const o = old.get(p.pid); return { ...p, phase: o ? o.phase : Math.random() * 6.28, orbit: o ? o.orbit : Math.random() * 10, node: p.kernel ? null : nodeFor(p.anchor) }; });
  } catch {}
}

// =============================================================== missions
// Each mission teaches one idea by doing it for real on Terminus.
// step.do: check(ctx) after each command. step.ask: a question; the answer is typed at "answer>".
function pickProc() {
  const ps = procsAll().filter((p) => !p.kernel && p.node && p.node.depth >= 2 && !/^(bash|sh|ps|sudo|sshd|login|systemd|\(sd-pam\))$/.test(p.name));
  return ps.find((p) => p.anchor.startsWith('/opt/')) || ps.sort((a, b) => b.cpu - a.cpu)[0] || procsAll().find((p) => !p.kernel);
}
const MISSIONS = [
  { id: 'whereami', title: 'Where am I?', concept: 'A terminal always sits in one folder, the working directory. The prompt shows it: ~ means your home folder. pwd prints the full path.',
    steps: [
      { say: 'Ask Terminus where you are: <code>pwd</code>', hint: 'Type pwd and press Enter.', check: (c) => c.cmd === 'pwd' },
      { say: 'List what is here: <code>ls</code>', hint: 'Type ls and press Enter.', check: (c) => c.cmd === 'ls' && c.ok },
      { ask: 'Your home folder is a folder inside which top-level folder? (type its name, like /something)', hint: 'Look at what pwd printed: the first part after the first /.', answer: (v) => norm(v) === '/' + G.home.split('/')[1] },
    ] },
  { id: 'moving', title: 'Moving around', concept: 'cd (change directory) moves you. cd name goes into a folder inside this one. cd .. goes up one level, to the parent folder. Watch the signal travel.',
    steps: [
      { say: 'Jump to the very top, the root of everything: <code>cd /</code>', hint: 'cd, a space, then a single slash.', check: (c) => c.cmd === 'cd' && c.cwd === '/' },
      { say: 'Look around the root: <code>ls</code>', hint: 'Just ls.', check: (c) => c.cmd === 'ls' && c.cwd === '/' },
      { say: 'Go into the settings folder: <code>cd etc</code>', hint: 'No slash needed: etc is inside where you are.', check: (c) => c.cmd === 'cd' && c.cwd === '/etc' },
      { say: 'Go back up one level: <code>cd ..</code>', hint: 'Two dots means "the parent folder".', check: (c) => c.cmd === 'cd' && c.args[0] && c.args[0].replace(/\/$/, '') === '..' && c.cwd === '/' },
    ] },
  { id: 'paths', title: 'Absolute and relative paths', concept: 'A path starting with / is absolute: it works from anywhere. A path without / is relative: it starts from where you are. ~ is a shortcut for home, and cd - jumps back to where you just were.',
    steps: [
      { say: 'From anywhere, jump straight to the logs folder with one absolute path: <code>cd /var/log</code>', hint: 'cd /var/log', check: (c) => c.cmd === 'cd' && c.cwd === '/var/log' && (c.args[0] || '').startsWith('/') },
      { say: 'Go home with the shortcut: <code>cd ~</code> (or just <code>cd</code>)', hint: 'cd ~', check: (c) => c.cmd === 'cd' && c.cwd === G.home },
      { say: 'Jump back to where you were: <code>cd -</code>', hint: 'cd, space, dash.', check: (c) => c.cmd === 'cd' && c.args[0] === '-' },
      { say: 'Use a relative path to go up and over in one move: <code>cd ../lib</code>', hint: 'From /var/log, ../lib means: up to /var, then into lib.', check: (c) => c.cmd === 'cd' && c.cwd === '/var/lib' },
    ] },
  { id: 'hidden', title: 'Hidden files', concept: 'Names starting with a dot are hidden: ls skips them so they do not clutter your view. Settings files like .bashrc hide this way. ls -a shows all of them, and . means "this folder" while .. means "the parent".',
    steps: [
      { say: 'Go home and list normally: <code>cd ~</code> then <code>ls</code>', hint: 'Two commands: cd ~ then ls.', check: (c) => c.cmd === 'ls' && c.cwd === G.home && !c.args.join('').includes('a') },
      { say: 'Now show everything, hidden too: <code>ls -a</code>', hint: 'The -a flag means "all".', check: (c) => c.cmd === 'ls' && /-\w*a/.test(c.args.join(' ')) },
      { ask: 'What do two dots (..) stand for?  (type: parent  or  current)', hint: 'cd .. moved you UP a level.', answer: (v) => /^parent/i.test(v) },
    ] },
  { id: 'files', title: 'Everything is a file', concept: 'Linux keeps its settings as plain text files you can read with cat. Even live system facts appear as files: /proc is invented by the kernel the moment you read it.',
    steps: [
      { say: 'Read the file that holds this machine\'s name: <code>cat /etc/hostname</code>', hint: 'cat /etc/hostname', check: (c) => c.cmd === 'cat' && /\/etc\/hostname$/.test(resolve(c.args[0] || '')) && c.ok },
      { say: 'Read the kernel\'s live memory report: <code>cat /proc/meminfo</code>', hint: 'cat /proc/meminfo', check: (c) => ['cat', 'head', 'less'].includes(c.cmd) && /\/proc\/meminfo$/.test(resolve(c.args.filter((a) => !a.startsWith('-'))[0] || '')) },
      { say: 'Peek at just the first 3 lines: <code>head -n 3 /proc/meminfo</code>', hint: 'head -n 3 /proc/meminfo', check: (c) => (c.cmd === 'head' || c.line.includes('| head')) && c.line.includes('meminfo') },
      { ask: 'What is the first word in /proc/meminfo? (it ends in a colon)', hint: 'Look at the top line of the output.', answer: (v) => /^memtotal:?$/i.test(v) },
    ] },
  { id: 'perms', title: 'Permissions', concept: 'Every file has an owner, a group, and three sets of rwx: for the owner, the group, and everyone else. r = read, w = write, x = run. ls -l shows them, like -rw-r--r-- root root.',
    steps: [
      { say: 'See the long listing of the user list file: <code>ls -l /etc/passwd</code>', hint: 'ls -l /etc/passwd', check: (c) => c.cmd === 'ls' && c.args.join(' ').includes('l') && c.line.includes('/etc/passwd') },
      { ask: 'Which user owns /etc/passwd?', hint: 'In ls -l, the owner is the first name after the link count.', answer: (v) => v.toLowerCase() === 'root' },
      { say: 'Try to read the secret password file: <code>cat /etc/shadow</code>', hint: 'cat /etc/shadow (it should fail, and that is the lesson).', check: (c) => c.cmd === 'cat' && c.line.includes('/etc/shadow') },
      { say: 'Look at why: <code>ls -l /etc/shadow</code>', hint: 'ls -l /etc/shadow', check: (c) => c.cmd === 'ls' && c.line.includes('/etc/shadow') },
      { ask: 'Others (the last 3 letters) on /etc/shadow can do: read, write, run, or nothing?', hint: 'The last three characters are ---.', answer: (v) => /^(nothing|none|---|no)/i.test(v) },
    ] },
  { id: 'procs', title: 'Processes', setup: () => ({ p: pickProc() }), concept: 'A running program is a process. Each one has a number, its PID, and runs as some user. ps aux lists them all. Watch them light up on the map, circling the folder each program runs from.',
    steps: [
      { say: 'List every process on Terminus: <code>ps aux</code>', hint: 'ps aux', check: (c) => c.cmd === 'ps' && /aux|-e/.test(c.args.join(' ')) },
      { say: (m) => `Find <b>${esc(m.p.name)}</b> by name: <code>pgrep -a ${esc(m.p.name)}</code>`, hint: (m) => `pgrep -a ${m.p.name}`, check: (c, m) => (c.cmd === 'pgrep' || c.line.includes('grep')) && c.line.includes(m.p.name) },
      { ask: (m) => `What is the PID of ${esc(m.p.name)}? (the number at the start)`, hint: 'pgrep -a prints: PID then the command.', answer: (v, m) => procsAll().some((p) => p.name === m.p.name && String(p.pid) === v.trim()) },
    ] },
  { id: 'home', title: 'Where does a program live?', setup: () => ({ p: pickProc() }), concept: 'The command that started a process often shows the full path of its program. Read the path, then cd there and see the program\'s home: the pink light orbiting that folder.',
    steps: [
      { say: (m) => `Show the full command of <b>${esc(m.p.name)}</b>: <code>ps aux | grep ${esc(m.p.name)}</code>`, hint: (m) => `ps aux | grep ${m.p.name}`, check: (c, m) => c.cmd === 'ps' && c.line.includes('grep'), onStart: (m) => { fx.huntPid = m.p.pid; } },
      { say: (m) => `Now <code>cd</code> to the folder its program lives in (the pink light).`, hint: (m) => `Look for a path in its command. Its folder is ${m.p.anchor.replace(/\/[^/]+$/, '/…')}`, check: (c, m) => c.cmd === 'cd' && (c.cwd === m.p.anchor || c.cwd === m.p.node.path) },
      { say: 'Look inside its home: <code>ls -l</code>', hint: 'ls -l', check: (c) => c.cmd === 'ls', onDone: () => { fx.huntPid = null; } },
    ] },
  { id: 'pipes', title: 'Pipes', concept: 'The | (pipe) sends one command\'s output into the next command. Small tools chained together: grep keeps matching lines, wc -l counts lines, head keeps the first few, sort sorts.',
    steps: [
      { say: 'Count the programs installed in /usr/bin: <code>ls /usr/bin | wc -l</code>', hint: 'ls /usr/bin | wc -l', check: (c) => c.line.includes('/usr/bin') && c.line.includes('wc') },
      { say: 'Find settings files with "conf" in their name: <code>ls /etc | grep conf</code>', hint: 'ls /etc | grep conf', check: (c) => c.line.includes('/etc') && c.line.includes('grep') },
      { say: 'Chain three tools: the last 5 names in /etc, alphabetically: <code>ls /etc | sort | tail -n 5</code>', hint: 'ls /etc | sort | tail -n 5', check: (c) => c.segs.length >= 3 },
    ] },
  { id: 'ports', title: 'Ports: doors into Terminus', setup: () => { const ups = (G.sys.apps || []).filter((a) => a.up && String(a.port) !== location.port); return { app: ups.find((a) => /pond/i.test(a.name)) || ups[0] || { name: 'Terminus Lab', port: +location.port || 80 } }; },
    concept: 'One IP address, many programs: each program listens on its own port number. ss -tln lists the ports that are open and listening. Packets fly in on the map.',
    steps: [
      { say: 'See every listening port: <code>ss -tln</code>', hint: 'ss -tln  (t = TCP, l = listening, n = numbers)', check: (c) => c.cmd === 'ss' || c.cmd === 'netstat' },
      { ask: (m) => `Which port is <b>${esc(m.app.name)}</b> on?`, hint: (m) => `Look for ${m.app.name} on the Dashboard, or think about the address you use to open it.`, answer: (v, m) => v.replace(/\D/g, '') === String(m.app.port) },
    ] },
  { id: 'net', title: 'Your network', concept: 'ip a shows this machine\'s addresses. ip route shows where traffic goes: anything not on your local network goes "default via" your router.',
    steps: [
      { say: 'Brief list of network interfaces: <code>ip -br a</code>', hint: 'ip -br a', check: (c) => c.cmd === 'ip' && !c.args.some((x) => /^(r|ro|route)$/.test(x)) },
      { say: 'Where does traffic go? <code>ip route</code>', hint: 'ip route', check: (c) => c.cmd === 'ip' && c.args.some((x) => /^(r|ro|route)$/.test(x)) },
      { ask: 'What is your router\'s (gateway\'s) IP address?', hint: 'It\'s the address after "default via".', answer: (v) => G.sys.net.gateway && v.trim() === G.sys.net.gateway.ip },
    ] },
  { id: 'tailnet', title: 'Your tailnet', setup: () => { const ts = G.sys.net.tailscale || {}; return { online: ts.available ? ts.peers.filter((p) => p.online).length : 0, ok: !!ts.available }; },
    concept: 'Tailscale joins your devices into one private network over the internet, a tailnet. Each device gets a 100.x.y.z address, and traffic travels encrypted. That is how you and your friends reach Terminus from anywhere without opening router ports.',
    steps: [
      { say: 'List the devices on your tailnet: <code>tailscale status</code>', hint: 'tailscale status', check: (c) => c.cmd === 'tailscale' },
      { say: "Terminus's own Tailscale address: <code>tailscale ip</code>", hint: 'tailscale ip', check: (c) => c.cmd === 'tailscale' && c.args[0] === 'ip' },
      { ask: 'How many OTHER devices are online on your tailnet right now?', hint: 'Count the lines in tailscale status that do not say offline (not counting Terminus, the first line).', answer: (v, m) => +v.replace(/\D/g, '') === m.online },
    ] },
  { id: 'space', title: 'Disk and memory', concept: 'df -h shows how full each disk is; free -h shows memory. -h means human-readable (G, M) instead of raw numbers.',
    steps: [
      { say: 'How full are the disks? <code>df -h</code>', hint: 'df -h', check: (c) => c.cmd === 'df' },
      { ask: 'What percent of / (the main disk) is used? (just the number)', hint: 'Find the line ending in / and read the Use% column.', answer: (v) => { const r = G.sys.disks.find((d) => d.mount === '/'); return r && Math.abs(+v.replace(/\D/g, '') - Math.round(r.used / r.size * 100)) <= 1; } },
      { say: 'And memory: <code>free -h</code>', hint: 'free -h', check: (c) => c.cmd === 'free' },
    ] },
  { id: 'whoami', title: 'Who am I?', concept: 'Every command runs as a user, and users belong to groups. Root can do anything; everyone else is limited. This terminal runs as a locked-down user on purpose: least privilege.',
    steps: [
      { say: 'Who is this terminal? <code>whoami</code>', hint: 'whoami', check: (c) => c.cmd === 'whoami' },
      { say: 'User and group numbers: <code>id</code>', hint: 'id', check: (c) => c.cmd === 'id' },
      { say: 'Try to become root: <code>sudo ls /root</code>', hint: 'sudo ls /root (it will refuse, and that is the lesson)', check: (c) => c.cmd === 'sudo' },
      { ask: 'What is the all-powerful admin user called on Linux?', hint: 'It is also the name of the top folder /.', answer: (v) => v.trim().toLowerCase() === 'root' },
    ] },
];
const M = { cur: null, step: 0, vars: {}, hints: 0 };
function askMode() { if (G.mode !== 'missions' || !M.cur) return false; const s = M.cur.steps[M.step]; return !!(s && s.ask); }
const val = (x) => (typeof x === 'function' ? x(M.vars) : x);
function startMission(id) {
  const m = MISSIONS.find((x) => x.id === id) || MISSIONS[0];
  M.cur = m; M.step = 0; M.hints = 0; M.vars = m.setup ? m.setup() : {}; fx.huntPid = null;
  store.set('sig.mission', m.id);
  if (m.id === 'whereami' || m.id === 'hidden') { G.cwd = G.home; focusOn(G.cwd); }
  enterStep();
  out([L(''), L(`── Mission: ${m.title} ──`, 'o-head'), L(m.concept, 'o-teach')]);
  renderSide(); setPrompt(); tin.focus();
}
function enterStep() { const s = M.cur.steps[M.step]; if (s && s.onStart) s.onStart(M.vars); }
function stepDone() {
  const s = M.cur.steps[M.step];
  if (s.onDone) s.onDone(M.vars);
  M.step++;
  SFX.ok(); bloom(G.cwd, colors.ok);
  if (M.step >= M.cur.steps.length) return missionDone();
  enterStep(); renderSide(); setPrompt();
}
function missionDone() {
  const stars = Math.max(1, 3 - M.hints), prev = G.done[M.cur.id] || 0;
  if (stars > prev) { G.done[M.cur.id] = stars; store.set('sig.done', G.done); }
  addXP(50 + stars * 25);
  SFX.big(); bloom('/', colors.ok, true);
  for (const n of G.tree.filter((x) => x.depth === 1)) setTimeout(() => signal('/', n.path, colors.ok, 0.8), Math.random() * 600);
  out([L(`✔ Mission complete: ${M.cur.title}  ${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`, 'o-ok')]);
  banner(`Mission complete · ${'★'.repeat(stars)}`);
  M.step = M.cur.steps.length; renderSide(true); setPrompt();
}
function onCommand(c) {
  if (G.mode === 'route') return routeAfterCommand(c);
  if (G.mode !== 'missions' || !M.cur) return;
  const s = M.cur.steps[M.step];
  if (s && s.check && s.check(c, M.vars)) stepDone();
}
function echoAnswer(v) { out([{ h: '<span class="o-warn">answer&gt;</span> ' + esc(v), t: v }]); }
function answer(v) {
  const s = M.cur.steps[M.step];
  if (s.answer(v.trim(), M.vars)) { out([L('✔ correct', 'o-ok')]); stepDone(); }
  else { SFX.err(); out([L('not quite. Try again, or press the hint button. (You can still run commands to look.)', 'o-warn')]); }
}
function addXP(n) { G.xp += n; store.set('sig.xp', G.xp); renderXP(); }
function renderXP() {
  const done = Object.keys(G.done).length, stars = Object.values(G.done).reduce((a, b) => a + b, 0), best = store.get('sig.routeBest', null);
  $('#xp').innerHTML = `<b>${G.xp}</b> xp · ${done}/${MISSIONS.length} missions · ${stars}★${best != null ? ` · route best <b>${best}</b>` : ''}`;
}

// =============================================================== route mode (arrow keys / controller friendly)
const R = { round: 0, rounds: 8, target: null, riddle: null, moves: 0, par: 0, score: 0, t0: 0, sel: 0, active: false };
function routePool() {
  const good = G.tree.filter((n) => n.depth >= 2 && !n.locked && !/^\/(proc|sys|dev|run)/.test(n.path));
  const famous = good.filter((n) => window.FHS[n.path] || n.path.startsWith('/opt/') || n.path.startsWith('/home/'));
  return { good, famous };
}
function riddlePool() { return Object.entries(window.FHS).filter(([p]) => G.byPath.has(p) && p !== '/' && !/^\/(proc|sys)\//.test(p)); }
function startRoute() {
  R.round = 0; R.score = 0; R.active = true;
  G.prev = G.cwd; G.cwd = '/'; focusOn('/');
  out([L(''), L('── ROUTE: fly the signal to each target in as few moves as you can ──', 'o-head'), note('← → pick a folder · ↓ or Enter go in · ↑ go up (cd ..) · or type real cd commands: an absolute path counts as ONE move')]);
  nextRound();
}
function treeDist(a, b) { let x = a, y = b, d = 0; while (x.depth > y.depth) { x = G.tree[x.parent]; d++; } while (y.depth > x.depth) { y = G.tree[y.parent]; d++; } while (x !== y) { x = G.tree[x.parent]; y = G.tree[y.parent]; d += 2; } return d; }
function nextRound() {
  R.round++;
  if (R.round > R.rounds) return routeOver();
  const { good, famous } = routePool(), rid = riddlePool();
  R.riddle = null;
  if (R.round % 2 === 0 && rid.length) {
    const [p, k] = rid[(Math.random() * rid.length) | 0];
    const rx = (x) => new RegExp(x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'gi');
    const mask = (t) => t.replace(rx(p), '▒▒▒').replace(rx(baseOf(p)), '▒▒▒');
    R.riddle = { title: mask(k.title), text: mask(k.text) }; R.target = p;
  } else {
    const pool = famous.length && Math.random() < 0.6 ? famous : good;
    let n; do { n = pool[(Math.random() * pool.length) | 0]; } while (pool.length > 1 && n.path === G.cwd);
    R.target = n.path;
  }
  R.moves = 0; R.par = treeDist(nodeFor(G.cwd), nodeFor(R.target)); R.t0 = performance.now(); R.sel = 0;
  fx.target = R.riddle ? null : R.target;
  updateSel(); renderSide();
  out([L(`Round ${R.round}/${R.rounds}: ${R.riddle ? 'riddle: ' + R.riddle.title : 'go to ' + R.target}  (par ${R.par})`, 'o-warn')]);
}
function routeOptions() { const n = nodeFor(G.cwd); return n.kids || []; }
function updateSel() { const o = routeOptions(); fx.sel = o.length ? o[((R.sel % o.length) + o.length) % o.length] : null; }
function routeMove(path) {
  const from = G.cwd; G.prev = from; G.cwd = path; R.moves++;
  signal(from, path, colors.accent2, 1.5); focusOn(path); SFX.step(nodeFor(path).depth);
  echoCmd('cd ' + relPathTo2(from, path)); R.sel = 0; updateSel(); setPrompt(); routeCheck();
}
function relPathTo2(from, to) { return parentOf(from) === to ? '..' : parentOf(to) === from ? baseOf(to) : to; }
function routeClick(n) { const here = nodeFor(G.cwd); if (n === here) return; if (n.parent === here.id || (here.parent >= 0 && G.tree[here.parent] === n)) routeMove(n.path); else banner('one step at a time: pick a folder next to you (or type an absolute cd)'); }
function routeKeys(e) {
  if (tin.value.trim()) return false;
  const o = routeOptions();
  if (e.key === 'ArrowRight') { e.preventDefault(); R.sel++; updateSel(); SFX.key(); return true; }
  if (e.key === 'ArrowLeft') { e.preventDefault(); R.sel--; updateSel(); SFX.key(); return true; }
  if ((e.key === 'ArrowDown' || e.key === 'Enter') && fx.sel && R.active) { e.preventDefault(); routeMove(fx.sel.path); return true; }
  if (e.key === 'ArrowUp' && G.cwd !== '/' && R.active) { e.preventDefault(); routeMove(nodeFor(G.cwd).parent >= 0 ? G.tree[nodeFor(G.cwd).parent].path : '/'); return true; }
  if (e.key === 'Enter' && !R.active) { e.preventDefault(); startRoute(); return true; }
  return false;
}
function routeAfterCommand(c) { if (!R.active) return; if (c.cmd === 'cd' && c.ok && c.cwd !== c.cwdBefore) { R.moves++; R.sel = 0; updateSel(); if ((c.args[0] || '').startsWith('/') && c.cwd === R.target) out([teach('Pro move: an absolute path gets there in one command.')]); routeCheck(); } }
function routeCheck() {
  if (G.cwd !== R.target) return renderSide();
  const secs = (performance.now() - R.t0) / 1000, under = R.par - R.moves;
  const pts = 100 + Math.max(0, under) * 40 + (R.moves <= R.par ? 50 : 0) + Math.max(0, Math.round(30 - secs));
  R.score += pts; SFX.ok(); bloom(R.target, colors.ok); fx.target = null;
  const k = window.FHS[R.target];
  out([L(`✔ ${R.target}  ·  ${R.moves} move${R.moves === 1 ? '' : 's'} (par ${R.par})  ·  ${secs.toFixed(1)}s  ·  +${pts}`, 'o-ok')].concat(k ? [teach(`${k.title}: ${k.text}`)] : []));
  banner(R.moves <= R.par ? `+${pts} · on par!` : `+${pts}`);
  setTimeout(nextRound, 900);
}
function routeOver() {
  R.active = false; fx.sel = null; fx.target = null;
  const best = store.get('sig.routeBest', 0);
  if (R.score > best) store.set('sig.routeBest', R.score);
  addXP(Math.round(R.score / 10)); SFX.big(); bloom('/', colors.ok, true);
  out([L(`── Route complete: ${R.score} points${R.score > best ? ' · NEW BEST!' : ''} ──`, 'o-head'), note('Press Enter (or Start) to fly again.')]);
  renderSide();
}
// controllers (Gamepad API): d-pad + A/✕
let padPrev = {};
function pollPad() {
  requestAnimationFrame(pollPad);
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const p = pads && [...pads].find(Boolean); if (!p || G.mode !== 'route') return;
  const btn = (i) => p.buttons[i] && p.buttons[i].pressed;
  const map = { up: btn(12) || p.axes[1] < -0.6, down: btn(13) || p.axes[1] > 0.6, left: btn(14) || p.axes[0] < -0.6, right: btn(15) || p.axes[0] > 0.6, a: btn(0), start: btn(9) };
  const press = (k, key) => { if (map[k] && !padPrev[k]) routeKeys({ key, preventDefault() {} }); };
  press('left', 'ArrowLeft'); press('right', 'ArrowRight'); press('down', 'ArrowDown'); press('up', 'ArrowUp'); press('a', 'Enter'); press('start', 'Enter');
  padPrev = map;
}
requestAnimationFrame(pollPad);

// =============================================================== side panel
function renderSide(celebrate) {
  const side = $('#side');
  if (G.mode === 'missions') {
    const m = M.cur;
    let html = '';
    if (m) {
      const finished = M.step >= m.steps.length;
      html += `<div class="card mcard${finished ? ' celebrate' : ''}"><h4>Mission ${MISSIONS.indexOf(m) + 1}</h4><div class="mtitle">${esc(m.title)}</div><p class="concept">${esc(m.concept)}</p><ul class="steps">`;
      m.steps.forEach((s, i) => {
        const st = i < M.step ? 'done' : i === M.step ? 'cur' : '';
        const text = s.ask ? '❓ ' + val(s.ask) : val(s.say);
        html += `<li class="${st}"><span class="mk">${i < M.step ? '✔' : i === M.step ? '▶' : '·'}</span><span>${text}</span></li>`;
      });
      html += '</ul>';
      if (finished) {
        const next = MISSIONS[MISSIONS.indexOf(m) + 1];
        html += `<div class="row2">${next ? `<button class="btn sm" data-go="${next.id}">Next: ${esc(next.title)} →</button>` : '<span class="o-ok">All missions done. You know your way around Linux!</span>'}<button class="btn ghost sm" data-go="${m.id}">replay</button></div>`;
      } else html += `<div class="row2"><button class="btn ghost sm" id="hintBtn">hint (costs a ★)</button></div><div class="hintbox" id="hintBox"></div>`;
      html += '</div>';
    }
    html += `<div class="card"><h4>Missions</h4><div class="mlist">${MISSIONS.map((x, i) => `<button data-go="${x.id}" class="${m && m.id === x.id ? 'on' : ''}"><span class="n">${String(i + 1).padStart(2, '0')}</span><span>${esc(x.title)}</span><span class="st">${G.done[x.id] ? '★'.repeat(G.done[x.id]) : ''}</span></button>`).join('')}</div></div>`;
    html += keysCard();
    side.innerHTML = html;
    $$('[data-go]', side).forEach((b) => b.addEventListener('click', () => startMission(b.dataset.go)));
    const hb = $('#hintBtn'); if (hb) hb.addEventListener('click', () => { M.hints++; $('#hintBox').innerHTML = '💡 ' + esc(val(m.steps[M.step].hint)); SFX.key(); });
  } else if (G.mode === 'route') {
    const best = store.get('sig.routeBest', null);
    let html = `<div class="card mcard"><h4>Route ${R.active ? `· round ${R.round}/${R.rounds}` : ''}</h4>`;
    if (R.active) {
      html += R.riddle ? `<div class="mtitle">Riddle</div><div class="riddle">${esc(R.riddle.title)}</div><p class="concept">${esc(R.riddle.text)}</p>` : `<div class="mtitle">Fly to</div><div class="bigtarget">${esc(R.target)}</div>`;
      html += `<div class="stat3"><div><b>${R.moves}</b><span>moves</span></div><div><b>${R.par}</b><span>par</span></div><div><b>${R.score}</b><span>score</span></div></div>`;
      html += `<p class="concept" style="margin-top:10px">You are at <code>${esc(G.cwd)}</code>${fx.sel ? ` · selected <code>${esc(fx.sel.name)}</code>` : ''}</p>`;
    } else html += `<div class="mtitle">Fly the signal</div><p class="concept">8 rounds. Reach each folder in as few moves as you can. Odd rounds show the path; even rounds give a riddle about what the folder is for. Teaches the Linux folder layout by heart.</p><div class="row2"><button class="btn" id="routeGo">Start ▶</button></div>${best != null ? `<p class="concept" style="margin-top:10px">Best: <b>${best}</b></p>` : ''}`;
    html += '</div>' + keysCard();
    side.innerHTML = html;
    const go = $('#routeGo'); if (go) go.addEventListener('click', () => { startRoute(); tin.focus(); });
  } else {
    side.innerHTML = `<div class="card mcard"><h4>Free roam</h4><div class="mtitle">Explore Terminus</div><p class="concept">A real terminal into the real Terminus, but it can only look. Nothing you type can change or break anything, so try whatever you like.</p>
      <h4 style="margin-top:12px">Try</h4><ul class="steps">${['ls -la ~', 'cd /etc && ls', 'cat /etc/os-release', 'ps aux | grep node', 'ss -tln', 'ls /usr/bin | wc -l', 'tree /opt', 'find / -name "*ssh*"', 'echo $HOME', 'man grep'].map((t) => `<li class="cur"><span class="mk">›</span><span><code data-try="${esc(t)}" style="cursor:pointer">${esc(t)}</code></span></li>`).join('')}</ul></div>` + keysCard();
    $$('[data-try]', side).forEach((c) => c.addEventListener('click', () => { tin.value = c.dataset.try; tin.focus(); }));
  }
}
function keysCard() {
  return `<div class="card keys"><h4>Keys</h4>${G.mode === 'route' ? '<kbd>←</kbd><kbd>→</kbd> pick a folder · <kbd>↓</kbd>/<kbd>Enter</kbd> go in · <kbd>↑</kbd> go up<br>controller: d-pad + ✕ / A<br>' : '<kbd>↑</kbd><kbd>↓</kbd> command history · '}<kbd>Tab</kbd> complete names · <kbd>Ctrl</kbd>+<kbd>L</kbd> clear<br>click a folder on the map to cd there · <code>help</code> lists commands</div>`;
}
function setMode(m) {
  G.mode = m; store.set('sig.mode', m);
  $$('.modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  fx.sel = null; fx.target = null; fx.huntPid = null; R.active = false;
  if (m === 'missions') startMission(store.get('sig.mission', 'whereami'));
  else if (m === 'route') { out([L(''), L('── ROUTE ──', 'o-head'), note('Press Enter (or the Start button) to begin.')]); renderSide(); }
  else { out([L(''), L('── FREE ROAM ── type help for the command list', 'o-head')]); renderSide(); }
  setPrompt(); tin.focus();
}
$$('.modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
$('#soundBtn').addEventListener('click', () => { G.sound = !G.sound; store.set('sig.sound', G.sound); $('#soundBtn').textContent = G.sound ? '🔈' : '🔇'; if (G.sound) SFX.ok(); });

// =============================================================== boot
(async function boot() {
  initTheme(); readColors();
  $('#soundBtn').textContent = G.sound ? '🔈' : '🔇';
  out([L('SIGNAL · connecting to Terminus…', 'o-dim')]);
  try {
    await Promise.all([loadTree(), refreshSys()]);
    G.host = G.sys.hostname; G.user = G.sys.me.user || 'you';
    const homes = (G.byPath.get('/home') || { kids: [] }).kids.filter((n) => !n.locked);
    G.home = (homes.find((n) => n.name === 'justin') || homes[0] || { path: '/home' }).path;
    G.cwd = G.home; focusOn(G.cwd); cam.x = cam.tx; cam.y = cam.ty; cam.z = cam.tz * 0.3;
    await refreshProcs();
    G.ready = true;
    setInterval(refreshProcs, 3000); setInterval(refreshSys, 5000);
    out([L(`Connected to ${G.host}: ${G.tree.length} folders on the map, ${G.procs.length} processes running.`, 'o-ok'), note('This is a real terminal into the real Terminus, read-only. Every command you type lights up the map.')]);
    renderXP(); setMode(G.mode);
  } catch (e) { out([L('Could not reach Terminus Lab: ' + e.message, 'o-err')]); }
})();
window.addEventListener('keydown', (e) => { if (document.activeElement !== tin && !e.target.closest('input,select,textarea') && e.key.length === 1 && !e.ctrlKey && !e.metaKey) tin.focus(); });
