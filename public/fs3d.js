'use strict';
// Terminus in 3D: the real folder tree drawn like a neural network.
//  - folders are neurons, parent→child folders are curved axons
//  - running processes orbit the folder their program runs from
//  - busy processes fire signals from "/" down the path to their folder
//  - dashed arcs link each process to its parent process (PPID)
//  - real network traffic flies in and out as packets
// Plain canvas, no libraries.
(() => {
  const canvas = document.getElementById('g3');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const stage = canvas.parentElement, tip = document.getElementById('g3tip');
  const GOLD = Math.PI * (3 - Math.sqrt(5));
  const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Two moods. Calm (default): slow, soft, glowing. Lively: the energetic version.
  const MOODS = {
    calm: { ambient: 0.22, ambientCpu: 0.025, procBase: 0.03, procCpu: 0.02, procCap: 0.6, speed: 0.42, edgeRise: 1.5, edgeMax: 0.75, edgeDecay: 0.55,
      nodeGain: 0.45, nodeEase: 1.8, nodeDecay: 0.55, trail: false, spin: 0.04, orbit: 0.3, packetRate: 0.3, packetSpeed: 0.38, linkRate: 0.35,
      twinkle: 3200, breathe: 2600, fireLabels: false, procLabelCpu: 15, hoverFire: false, newPath: false, dash: 160 },
    lively: { ambient: 0.8, ambientCpu: 0.12, procBase: 0.08, procCpu: 0.09, procCap: 4, speed: 1, edgeRise: 6, edgeMax: 1.4, edgeDecay: 2.2,
      nodeGain: 0.9, nodeEase: 30, nodeDecay: 3, trail: true, spin: 0.1, orbit: 1, packetRate: 1, packetSpeed: 1, linkRate: 1,
      twinkle: 900, breathe: 1300, fireLabels: true, procLabelCpu: 5, hoverFire: true, newPath: true, dash: 60 },
  };
  let M = MOODS.calm;
  const view = { net: true, mode: '3d', panX: 0, panY: 0, yaw: 0.6, pitch: -0.35, zoom: 1, spin: !reduceMotion, procs: true, signals: !reduceMotion, family: true, kern: false, labels: false, depth: 3 };
  let nodes = [], byPath = new Map(), procs = [], procMap = new Map(), bursts = [], feed = [], focusPid = null, hover = null;
  let colors = {}, W = 0, H = 0, DPR = 1, projected = [];
  let edges = [], links = [], pulses = [], dust = [];

  // ---------------------------------------------------------------- colours
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    colors = { accent: v('--accent'), accent2: v('--accent2'), warn: v('--warn'), bad: v('--bad'), ok: v('--ok'), ink: v('--ink'), muted: v('--muted'), line: v('--line'), head: v('--head'), pink: v('--pink'), pro: document.documentElement.dataset.theme === 'pro', cat: {} };
    for (const k of Object.keys(window.FHS_CATS)) colors.cat[k] = v('--c-' + k);
    colors.signal = colors.pro ? colors.accent : colors.accent2;
    nodes.forEach((n) => { n.color = colors.cat[n.cat] || colors.muted; n.rgb = rgb(n.color); });
    drawLegend();
  }
  new MutationObserver(readColors).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  function drawLegend() {
    document.getElementById('g3legend').innerHTML = Object.entries(window.FHS_CATS).filter(([k]) => k !== 'root')
      .map(([k, c]) => `<span><span class="sw" style="background:${colors.cat[k]}"></span>${esc(c.label)}</span>`).join('')
      + `<span><span class="sw" style="background:${colors.accent2};border-radius:50%"></span>process</span><span><span class="sw" style="background:${colors.bad};border-radius:50%"></span>busy process</span><span><span class="sw" style="background:${colors.signal};border-radius:50%;box-shadow:0 0 6px ${colors.signal}"></span>signal</span><span><span class="sw" style="background:${colors.pink};border-radius:50%"></span>internet packet / family link</span><span><span class="sw" style="background:${colors.warn};border-radius:50%"></span>router</span><span><span class="sw" style="background:${colors.cat.virt};border-radius:50%"></span>Tailscale device</span>`;
  }
  const rgbCache = new Map();
  function rgb(c) {
    if (rgbCache.has(c)) return rgbCache.get(c);
    let r = [128, 128, 128];
    const m = /^#([0-9a-f]{6})$/i.exec(c || '');
    if (m) r = [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
    rgbCache.set(c, r); return r;
  }
  const rgba = (c, a) => { const r = Array.isArray(c) ? c : rgb(c); return `rgba(${r[0]},${r[1]},${r[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`; };
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t].map(Math.round);

  // Pre-drawn glow sprites: far cheaper than canvas shadowBlur.
  const glowCache = new Map();
  function glowSprite(c) {
    const key = Array.isArray(c) ? c.join(',') : c;
    let g = glowCache.get(key);
    if (g) return g;
    const r = Array.isArray(c) ? c : rgb(c);
    g = document.createElement('canvas'); g.width = g.height = 64;
    const x = g.getContext('2d'), grad = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${r[0]},${r[1]},${r[2]},0.85)`);
    grad.addColorStop(0.25, `rgba(${r[0]},${r[1]},${r[2]},0.35)`);
    grad.addColorStop(1, `rgba(${r[0]},${r[1]},${r[2]},0)`);
    x.fillStyle = grad; x.fillRect(0, 0, 64, 64);
    if (glowCache.size > 300) glowCache.clear();
    glowCache.set(key, g); return g;
  }
  function glowAt(c, x, y, r, a) { if (r < 0.5 || a <= 0) return; ctx.globalAlpha = Math.min(1, a); ctx.drawImage(glowSprite(c), x - r, y - r, r * 2, r * 2); ctx.globalAlpha = 1; }

  // ---------------------------------------------------------------- vectors
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  function norm(v) { const l = len(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function bez(a, c, b, t) { const u = 1 - t; return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1], u * u * a[2] + 2 * u * t * c[2] + t * t * b[2]]; }
  function rnd(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; }; }

  // ---------------------------------------------------------------- layout
  const RADIUS = [0, 130, 235, 315, 375, 420];
  const R2 = [0, 165, 305, 410, 490, 550];          // 2D: one ring per folder level
  function layout2d(list, kids) {
    const weight = (n) => { const ch = kids.get(n.id) || []; n.w = (n.depth === 1 ? 4 : 1) + Math.pow(ch.reduce((a, c) => a + weight(c), 0), 0.7); return n.w; };
    weight(list[0]);
    const place = (n, a0, a1) => {
      const ch = kids.get(n.id) || []; n.kids = ch;
      const tot = ch.reduce((a, c) => a + c.w, 0) || 1;
      let a = a0;
      for (const c of ch) {
        const span = (a1 - a0) * c.w / tot;
        c.ang = a + span / 2;
        c.dir = [Math.cos(c.ang), Math.sin(c.ang), 0];
        c.pos = [c.dir[0] * R2[c.depth], c.dir[1] * R2[c.depth], 0];
        place(c, a, a + span); a += span;
      }
    };
    list[0].dir = [0, 0, 0]; list[0].pos = [0, 0, 0];
    place(list[0], -Math.PI / 2, Math.PI * 1.5);
  }
  function layout(list) {
    const kids = new Map();
    list.forEach((n) => { if (n.parent >= 0) { if (!kids.has(n.parent)) kids.set(n.parent, []); kids.get(n.parent).push(n); } });
    if (view.mode === '2d') layout2d(list, kids); else layout3d(list, kids);
    links = [];
    // curved "axons"
    edges = [];
    for (const n of list) {
      if (n.parent < 0) continue;
      const p = list[n.parent], r = rnd(n.id * 9973 + 7);
      const L = len(add(n.pos, scl(p.pos, -1)));
      let c;
      if (view.mode === '2d') {                       // radial tree curve: leave the parent, bend toward the child's angle
        const rm = (R2[p.depth] + R2[n.depth]) / 2;
        c = [Math.cos(n.ang) * rm, Math.sin(n.ang) * rm, 0];
      } else {                                         // 3D: pushed outward and nudged sideways
        const mid = scl(add(p.pos, n.pos), 0.5);
        const jit = [(r() - 0.5) * L * 0.35, (r() - 0.5) * L * 0.35, (r() - 0.5) * L * 0.35];
        c = add(add(scl(mid, p.depth === 0 ? 1.0 : 1.1), jit), p.depth === 0 ? scl(norm(cross(n.dir, [0.3, 1, 0.2])), L * 0.25) : [0, 0, 0]);
      }
      const e = { a: p, b: n, c, act: 0, col: colors.signal, len: L * 1.1 };
      n.edge = e; edges.push(e);
    }
    dust = [];
    net.key = '';                                      // network nodes are placed for this view
    buildNet();
  }
  function layout3d(list, kids) {
    list[0].dir = [0, 0, 0]; list[0].pos = [0, 0, 0];
    const top = kids.get(0) || [];
    top.forEach((n, i) => {
      const y = 1 - 2 * (i + 0.5) / top.length, r = Math.sqrt(1 - y * y), t = i * GOLD;
      n.dir = [Math.cos(t) * r, y, Math.sin(t) * r];
    });
    const queue = [...top];
    while (queue.length) {
      const n = queue.shift();
      n.pos = n.dir.map((c) => c * RADIUS[n.depth]);
      const ch = kids.get(n.id) || [];
      n.kids = ch;
      if (!ch.length) continue;
      const d = n.dir, helper = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const u = norm(cross(d, helper)), w = cross(d, u);
      const spread = Math.min(0.75, 0.16 + ch.length * 0.012) / n.depth;
      ch.forEach((c, j) => {
        const a = j * GOLD, rad = spread * Math.sqrt((j + 0.5) / ch.length);
        c.dir = norm([d[0] + (u[0] * Math.cos(a) + w[0] * Math.sin(a)) * rad, d[1] + (u[1] * Math.cos(a) + w[1] * Math.sin(a)) * rad, d[2] + (u[2] * Math.cos(a) + w[2] * Math.sin(a)) * rad]);
        queue.push(c);
      });
    }
    list[0].kids = top;
  }
  function catFor(p, parentCat) {
    const k = typeof nearestFhs === 'function' ? nearestFhs(p) : null;
    if (k && k.key !== '/') return k.cat;
    return parentCat && parentCat !== 'root' ? parentCat : 'tmp';
  }

  async function loadTree() {
    document.getElementById('g3stat').textContent = '· mapping folders…';
    let d;
    try { d = await api('/api/tree3d?depth=' + view.depth); } catch { document.getElementById('g3stat').textContent = '· could not load the folder map'; return; }
    nodes = d.nodes;
    nodes.forEach((n) => { n.cat = n.path === '/' ? 'root' : catFor(n.path, n.parent >= 0 ? nodes[n.parent].cat : null); n.size = 2 + Math.min(7, Math.log2(2 + n.dirs + n.files) * 0.9); n.act = 0; n.phase = Math.random() * 6.28; });
    readColors();
    layout(nodes);
    byPath = new Map(nodes.map((n) => [n.path, n]));
    pulses = [];
    attachProcs();
    const files = nodes.reduce((a, n) => a + n.files, 0);
    document.getElementById('g3stat').textContent = `· ${nodes.length.toLocaleString()} folders, ${files.toLocaleString()} files shown`;
  }

  // ---------------------------------------------------------------- processes
  function anchorNode(p) {
    let q = p;
    while (q && !byPath.has(q)) { if (q === '/') break; q = q.replace(/\/[^/]*$/, '') || '/'; }
    return byPath.get(q) || nodes[0];
  }
  function attachProcs() { procs.forEach((p) => { p.node = anchorNode(p.anchor); }); buildLinks(); }
  function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; }
  // family links: process → its parent process, when they live in different folders
  function buildLinks() {
    const old = new Map(links.map((l) => [l.key, l]));
    const seen = new Map();
    for (const p of procs) {
      if (p.gone || p.kernel || !p.node) continue;
      const pp = procMap.get(p.ppid);
      if (!pp || pp.kernel || !pp.node || pp.node === p.node) continue;
      const key = pp.node.id + '>' + p.node.id;
      if (seen.has(key)) { seen.get(key).procs.push(p); continue; }
      const prev = old.get(key);
      const a = pp.node.pos, b = p.node.pos, mid = scl(add(a, b), 0.5);
      const out = len(mid) < 20 ? norm(cross(add(b, [0.1, 0.2, 0.3]), [0, 1, 0.1])) : norm(mid);
      const c = scl(out, Math.max(len(a), len(b)) * 1.35 + 60);
      seen.set(key, prev ? Object.assign(prev, { procs: [p], parent: pp }) : { key, a: pp.node, b: p.node, c, act: 0, col: colors.pink, procs: [p], parent: pp, len: len(add(b, scl(a, -1))) * 1.6 + 80 });
    }
    links = [...seen.values()];
  }
  function log(cls, text) { feed.unshift({ cls, text, t: Date.now() }); feed = feed.slice(0, 12); renderFeed(); }
  function renderFeed() { document.getElementById('g3feed').innerHTML = feed.map((f) => `<div class="${f.cls}">${new Date(f.t).toLocaleTimeString([], { hour12: false })} ${esc(f.text)}</div>`).join('') || '<div class="muted">watching…</div>'; }
  let firstLoad = true;
  async function loadProcs() {
    try {
      const d = await api('/api/procs3d');
      const seen = new Set();
      for (const p of d.procs) {
        seen.add(p.pid);
        const old = procMap.get(p.pid);
        if (old) { Object.assign(old, p); old.gone = 0; }
        else {
          const np = { ...p, phase: hash(p.pid) * Math.PI * 2, tilt: hash(p.pid * 7 + 1) * Math.PI, born: firstLoad ? 0 : performance.now(), gone: 0 };
          np.node = nodes.length ? anchorNode(p.anchor) : null;
          procMap.set(p.pid, np);
          if (!firstLoad && !p.kernel && np.node) {
            bursts.push({ node: np.node, t: performance.now(), color: colors.ok });
            if (M.newPath) firePath(np.node, colors.ok, 2.2, 1.8);      // lively: light the whole path
            else np.node.target = Math.min(1.2, (np.node.target || 0) + 0.7);
            log('new', `+ ${p.name} (pid ${p.pid}) → ${np.node.path}`);
          }
        }
      }
      for (const [pid, p] of procMap) if (!seen.has(pid)) {
        if (!p.gone) { p.gone = performance.now(); if (!p.kernel) log('gone', `− ${p.name} (pid ${pid}) ended`); }
        else if (performance.now() - p.gone > 1500) procMap.delete(pid);
      }
      procs = [...procMap.values()];
      firstLoad = false;
      buildLinks();
      renderTop();
    } catch {}
  }
  function renderTop() {
    const top = procs.filter((p) => !p.gone).sort((a, b) => b.cpu - a.cpu || b.rss - a.rss).slice(0, 7);
    document.getElementById('g3top').innerHTML = top.map((p) => `<div class="g3p${focusPid === p.pid ? ' on' : ''}" data-pid="${p.pid}"><span class="n">${esc(p.name)}</span><span class="c" style="color:${p.cpu > 20 ? colors.bad : p.cpu > 2 ? colors.warn : colors.ink}">${p.cpu.toFixed(1)}%</span><span class="a">${esc(p.node ? p.node.path : p.anchor)} · ${bytes(p.rss)}</span></div>`).join('');
    document.querySelectorAll('#g3top .g3p').forEach((el) => el.addEventListener('click', () => {
      const pid = +el.dataset.pid; focusPid = focusPid === pid ? null : pid; renderTop();
      const p = procMap.get(pid); if (focusPid && p && p.node) firePath(p.node, procColor(p), 2, 1.6);
    }));
  }
  const procColor = (p) => (p.cpu > 20 ? colors.bad : p.cpu > 2 ? colors.warn : p.kernel ? colors.muted : colors.accent2);

  // ---------------------------------------------------------------- signals
  // A pulse rides a list of curved segments; the wire it is on lights up behind it.
  const MAX_PULSES = 450;
  function seg(w, rev) { return rev ? { A: w.b.pos, C: w.c, B: w.a.pos, w, to: w.a, len: w.len } : { A: w.a.pos, C: w.c, B: w.b.pos, w, to: w.b, len: w.len }; }
  function pathDown(node) { const s = []; for (let n = node; n && n.edge; n = n.edge.a) s.unshift(seg(n.edge, false)); return s; }
  function pathUp(node) { return pathDown(node).reverse().map((x) => seg(x.w, true)); }
  function firePath(node, col, size = 1.4, speed = 1) {
    if (!view.signals || pulses.length > MAX_PULSES || !node) return;
    const segs = pathDown(node);
    if (segs.length) pulses.push({ segs, i: 0, t: 0, col, rgbc: rgb(col), size, speed: 260 * speed * M.speed, trail: [] });
  }
  function fireLink(l, col) {
    if (!view.signals || pulses.length > MAX_PULSES) return;
    pulses.push({ segs: [{ A: l.a.pos, C: l.c, B: l.b.pos, w: l, to: l.b, len: l.len }], i: 0, t: 0, col, rgbc: rgb(col), size: 1.3, speed: 300 * M.speed, trail: [] });
  }
  // ---------------------------------------------------------------- the network around Terminus
  // Internet ── router ── network card ── "/"   and   "/" ── Tailscale ── each tailnet device
  const net = { nodes: [], wires: [], key: '', byId: new Map(), acc: new Map(), prev: new Map() };
  function netNode(id, kind, label, sub, pos, col) {
    const old = net.byId.get(id);
    const n = { id, kind, label, sub, pos, col, size: kind === 'internet' ? 9 : kind === 'router' || kind === 'hub' ? 6.5 : kind === 'nic' ? 5 : 5.5, act: old ? old.act : 0, target: old ? old.target : 0, online: true };
    net.byId.set(id, n); return n;
  }
  function netWire(a, b, bend, kind) {
    const mid = scl(add(a.pos, b.pos), 0.5), L = len(add(b.pos, scl(a.pos, -1)));
    const side = [-(b.pos[1] - a.pos[1]) / (L || 1), (b.pos[0] - a.pos[0]) / (L || 1), 0];
    return { a, b, c: add(mid, scl(side, L * (bend || 0))), act: 0, col: null, len: L * 1.05, kind: kind || 'wire' };
  }
  function buildNet() {
    const sys = window.lastSys;
    if (!sys || !nodes.length) return;
    const ts = sys.net.tailscale || {}, gw = sys.net.gateway;
    const nics = sys.net.interfaces.filter((i) => !/^(lo|veth|docker|br-|tailscale|virbr|wg)/.test(i.name) && i.addrs.some((a) => a.family === 'IPv4'));
    const peers = ts.available ? ts.peers.slice().sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name)).slice(0, 16) : [];
    const key = [view.mode, gw && gw.ip, gw && gw.iface, nics.map((i) => i.name).join(','), ts.available, peers.map((p) => p.name).join(',')].join('|');
    if (key === net.key) {                               // same layout: just refresh the live details
      for (const p of peers) { const n = net.byId.get('peer:' + p.name); if (n) { n.online = p.online; n.peer = p; } }
      return;
    }
    net.key = key; net.nodes = []; net.wires = [];
    const flat = view.mode === '2d';
    const R = flat ? { nic: 470, router: 600, inet: 730, hub: 470, peer: 590 } : { nic: 420, router: 505, inet: 590, hub: 410, peer: 520 };
    const right = [1, 0, 0], left = [-1, 0, 0];
    const root = nodes[0];
    // the internet side
    const inet = netNode('internet', 'internet', 'Internet', '', add(scl(right, R.inet), [0, flat ? -90 : -70, 0]), colors.pink);
    const router = netNode('router', 'router', 'Router', gw ? gw.ip : 'no gateway', scl(right, R.router), colors.warn);
    net.nodes.push(inet, router);
    net.wires.push(netWire(router, inet, 0.15));
    nics.forEach((i, k) => {
      const off = (k - (nics.length - 1) / 2) * 60;
      const v4 = i.addrs.find((a) => a.family === 'IPv4');
      const n = netNode('nic:' + i.name, 'nic', i.name, v4 ? v4.cidr : '', add(scl(right, R.nic), [0, off, 0]), colors.accent2);
      n.iface = i.name; net.nodes.push(n);
      net.wires.push(netWire(root, n, 0.12), netWire(n, router, 0.1));
    });
    // the tailnet side
    if (ts.available) {
      const hub = netNode('tailscale', 'hub', 'Tailscale', (ts.self && ts.self.ip) || '', scl(left, R.hub), colors.cat.virt || colors.accent2);
      net.nodes.push(hub);
      net.wires.push(netWire(root, hub, -0.12));
      const ride = netWire(hub, inet, 0, 'overlay');     // the tailnet rides over the internet
      ride.c = [0, -R.inet * 0.95, 0];
      net.wires.push(ride);
      const m = peers.length, spread = Math.min(0.32, 2.4 / Math.max(1, m));
      peers.forEach((p, k) => {
        const a = (k - (m - 1) / 2) * spread;
        const dir = [-Math.cos(a), Math.sin(a), flat ? 0 : (k % 2 ? 40 : -40) / R.peer];
        const n = netNode('peer:' + p.name, 'peer', p.name, p.ip, scl(dir, R.peer), colors.cat.virt || colors.accent2);
        n.peer = p; n.online = p.online; net.nodes.push(n);
        const w = netWire(hub, n, 0.08); w.peer = p.name; net.wires.push(w);
      });
    }
  }
  const wireTo = (a, b) => net.wires.find((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a));
  function netSeg(a, b) { const w = wireTo(a, b); if (!w) return null; return { A: a.pos, C: w.c, B: b.pos, w, to: b, len: w.len, fixed: true }; }
  function fireRoute(chain, col, size = 1.2) {
    if (!view.signals || pulses.length > MAX_PULSES) return;
    const segs = [];
    for (let i = 0; i < chain.length - 1; i++) { const sg = netSeg(chain[i], chain[i + 1]); if (sg) segs.push(sg); }
    if (segs.length) pulses.push({ segs, i: 0, t: 0, col, rgbc: rgb(col), size, speed: 300 * M.packetSpeed, trail: [], packet: true });
  }
  // live internet speed: what is flowing through the network card that leads to the router
  const SPEED = { hist: [], peakDown: 0, peakUp: 0, t: 0, down: 0, up: 0 };
  function mbps(bytesPerSec) { const b = bytesPerSec * 8; return b >= 1e6 ? (b / 1e6).toFixed(b >= 1e8 ? 0 : 1) + ' Mbps' : b >= 1e3 ? Math.round(b / 1e3) + ' kbps' : Math.round(b) + ' bps'; }
  function updateSpeed() {
    const sys = window.lastSys; if (!sys || sys.time === SPEED.t || !sys.net.gateway) return;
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
    const sys = window.lastSys;
    if (!sys || !view.net) return;
    buildNet(); updateSpeed();
    const root = nodes[0], inet = net.byId.get('internet'), router = net.byId.get('router');
    const gwNic = sys.net.gateway && net.byId.get('nic:' + sys.net.gateway.iface);
    const bump = (k, rate) => { const v = (net.acc.get(k) || 0) + Math.min(6, Math.log10(1 + rate / 400) * 1.5) * M.packetRate * dt; net.acc.set(k, v); return v; };
    // internet traffic: in through the router to "/", and back out
    const gi = gwNic && sys.net.interfaces.find((i) => i.name === gwNic.iface);
    if (gi && gi.rates && inet && router) {
      while (bump('rx', gi.rates.rxRate) >= 1) { net.acc.set('rx', net.acc.get('rx') - 1); fireRoute([inet, router, gwNic, root], colors.pink); }
      while (bump('tx', gi.rates.txRate) >= 1) { net.acc.set('tx', net.acc.get('tx') - 1); fireRoute([root, gwNic, router, inet], colors.accent2); }
    }
    // tailnet traffic, per device, from Tailscale's own byte counters
    const hub = net.byId.get('tailscale'), ts = sys.net.tailscale;
    if (hub && ts && ts.available) {
      const now = Date.now();
      for (const p of ts.peers) {
        const n = net.byId.get('peer:' + p.name); if (!n) continue;
        const pr = net.prev.get(p.name);
        if (!pr || pr.rx !== p.rx || pr.tx !== p.tx) {
          if (pr) { const sec = Math.max(1, (now - pr.t) / 1000); n.rxRate = Math.max(0, (p.rx - pr.rx) / sec); n.txRate = Math.max(0, (p.tx - pr.tx) / sec); }
          net.prev.set(p.name, { rx: p.rx, tx: p.tx, t: now });
        } else if (now - pr.t > 12000) { n.rxRate = 0; n.txRate = 0; }
        const col = colors.cat.virt || colors.accent2;
        if (n.rxRate && bump('p-rx:' + p.name, n.rxRate) >= 1) { net.acc.set('p-rx:' + p.name, 0); fireRoute([n, hub, root], col); }
        if (n.txRate && bump('p-tx:' + p.name, n.txRate) >= 1) { net.acc.set('p-tx:' + p.name, 0); fireRoute([root, hub, n], col); }
        // a slow heartbeat on links to devices that are online, so you can see they're connected
        if (p.online && Math.random() < 0.025 * dt * M.packetRate * 3) fireRoute([hub, n], col, 0.8);
      }
    }
  }
  function randomLeaf() {
    let n = nodes[0];
    for (let k = 0; k < 6 && n.kids && n.kids.length; k++) { if (k > 0 && Math.random() < 0.25) break; n = n.kids[(Math.random() * n.kids.length) | 0]; }
    return n;
  }
  function spawn(dt) {
    if (!view.signals || !nodes.length) return;
    const sys = window.lastSys;
    const cpuTotal = sys ? sys.cpu.usage.total : 5;
    // ambient "thoughts": random paths, faster when the machine is busier
    if (Math.random() < (M.ambient + cpuTotal * M.ambientCpu) * dt) {
      const leaf = randomLeaf();
      if (Math.random() < 0.5) firePath(leaf, colors.signal, 1, 0.9);
      else { const segs = pathUp(leaf); if (segs.length) pulses.push({ segs, i: 0, t: 0, col: colors.signal, rgbc: rgb(colors.signal), size: 1, speed: 230 * M.speed, trail: [] }); }
    }
    // processes: signals proportional to CPU
    if (view.procs) for (const p of procs) {
      if (p.gone || !p.node || (p.kernel && !view.kern) || p.cpu < 0.2) continue;
      if (Math.random() < Math.min(M.procCap, M.procBase + p.cpu * M.procCpu) * dt) firePath(p.node, procColor(p), 1.1 + Math.min(1.4, p.cpu / 25), 1 + Math.min(1.5, p.cpu / 30));
    }
    // family links fire now and then, more often when the child is busy
    if (view.family && view.procs) for (const l of links) {
      const busy = l.procs.reduce((a, p) => a + p.cpu, 0);
      if (Math.random() < (0.03 + busy * 0.02) * M.linkRate * dt) fireLink(l, colors.pink);
    }
    netSpawn(dt);
  }
  function advance(dt) {
    for (const p of pulses) {
      const s = p.segs[p.i];
      p.t += (p.speed * dt) / Math.max(30, s.len);
      if (s.w) { s.w.act = Math.min(M.edgeMax, s.w.act + dt * M.edgeRise); s.w.col = p.col; }
      if (p.t >= 1) {
        if (s.to) { s.to.target = Math.min(1.2, (s.to.target || 0) + M.nodeGain); s.to.fireCol = p.rgbc; }
        p.i++; p.t = 0;
        if (p.i >= p.segs.length) p.dead = true;
      }
    }
    pulses = pulses.filter((p) => !p.dead);
    const decay = Math.exp(-dt * M.edgeDecay);
    for (const e of edges) e.act *= decay;
    for (const l of links) l.act *= decay;
    for (const w of net.wires) w.act *= decay;
    const nd = Math.exp(-dt * M.nodeDecay), ease = Math.min(1, dt * M.nodeEase);
    for (const n of nodes) { n.target = (n.target || 0) * nd; n.act += (n.target - n.act) * ease; }
    for (const n of net.nodes) { n.target = (n.target || 0) * nd; n.act += (n.target - n.act) * ease; }
  }

  // ---------------------------------------------------------------- rendering
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = stage.clientWidth; H = stage.clientHeight;
    canvas.width = W * DPR; canvas.height = H * DPR;
  }
  new ResizeObserver(resize).observe(stage);
  let cam;
  function project(p) {
    if (view.mode === '2d') {
      const { cy, sy, scale } = cam;
      const x = p[0] * cy - p[1] * sy, y = p[0] * sy + p[1] * cy;
      return [W / 2 + view.panX + x * scale, H / 2 + view.panY + y * scale, -200, scale];
    }
    const { cy, sy, cp, sp, scale } = cam;
    const x1 = p[0] * cy - p[2] * sy, z1 = p[0] * sy + p[2] * cy;
    const y2 = p[1] * cp - z1 * sp, z2 = p[1] * sp + z1 * cp;
    const dist = 900, k = (dist / Math.max(80, dist + z2)) * scale;
    return [W / 2 + x1 * k, H / 2 + y2 * k, z2, k];
  }
  // the world outside Terminus doesn't spin: only the folders and processes do
  function projectFixed(p) { const y0 = view.yaw, p0 = view.pitch, c = cam; cam = { ...c, cy: 1, sy: 0, cp: 1, sp: 0 }; const r = project(p); cam = c; return r; }
  const nearF = (z) => Math.max(0.18, Math.min(1, (700 - z) / 900));
  function drawCurve(A, C, B, fixed) {
    const P = fixed ? projectFixed : project;
    const a = P(A), c = P(C), b = P(B);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(c[0], c[1], b[0], b[1]);
    return (a[2] + b[2]) / 2;
  }

  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const visible = !document.hidden && document.getElementById('tab-dash').classList.contains('active');
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!visible || !nodes.length || !W) return;
    if (view.spin && !drag.on) view.yaw += dt * M.spin * (view.mode === '2d' ? 0.35 : 1);
    cam = { cy: Math.cos(view.yaw), sy: Math.sin(view.yaw), cp: Math.cos(view.pitch), sp: Math.sin(view.pitch),
      scale: view.mode === '2d' ? Math.min(W, H) / 900 * view.zoom : Math.min(W * 0.75, H) / 700 * view.zoom };
    spawn(dt); advance(dt);

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    const glow = !colors.pro;
    const signalRGB = rgb(colors.signal), white = colors.pro ? [20, 30, 50] : [255, 255, 255];

    if (view.mode === '2d') {                           // faint rings: one per folder level
      const c = project([0, 0, 0]), maxD = nodes.reduce((m, n) => Math.max(m, n.depth), 0);
      ctx.setLineDash([2, 6]); ctx.lineWidth = 1;
      ctx.font = `10px ${getComputedStyle(document.body).fontFamily}`; ctx.textBaseline = 'middle';
      for (let d = 1; d <= maxD; d++) {
        const r = R2[d] * c[3];
        ctx.strokeStyle = rgba(colors.pro ? [120, 140, 170] : signalRGB, colors.pro ? 0.25 : 0.12);
        ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = rgba(colors.muted, 0.7); ctx.fillText(`level ${d}`, c[0] + 4, c[1] - r - 7);
      }
      ctx.setLineDash([]);
    }
    if (glow) ctx.globalCompositeOperation = 'lighter';
    for (const n of nodes) n.p = project(n.pos);

    // axons: dim at rest, bright and thick while a signal passes
    for (const e of edges) {
      const act = Math.min(1, e.act);
      const z = drawCurve(e.a.pos, e.c, e.b.pos);
      const near = nearF(z);
      const base = (colors.pro ? 0.22 : 0.16) * near * (e.a.depth === 0 ? 1.5 : 1);
      if (act > 0.03) {
        const c = mix(e.b.rgb, rgb(e.col), 0.7);
        if (glow) { ctx.strokeStyle = rgba(c, act * 0.25 * near); ctx.lineWidth = 3 + act * 6; ctx.stroke(); }
        ctx.strokeStyle = rgba(c, base + act * 0.85 * near);
        ctx.lineWidth = 1 + act * 1.8;
      } else { ctx.strokeStyle = rgba(e.b.rgb, base); ctx.lineWidth = 1; }
      ctx.stroke();
    }
    // family links between processes (dashed arcs out in space)
    if (view.family && view.procs) {
      ctx.setLineDash([3, 6]);
      ctx.lineDashOffset = -now / M.dash;
      for (const l of links) {
        const act = Math.min(1, l.act);
        const z = drawCurve(l.a.pos, l.c, l.b.pos);
        const dim = focusPid && !l.procs.some((p) => p.pid === focusPid) && l.parent.pid !== focusPid ? 0.3 : 1;
        ctx.strokeStyle = rgba(colors.pink, (0.1 + act * 0.7) * nearF(z) * dim);
        ctx.lineWidth = 1 + act * 1.5;
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    ctx.lineWidth = 1;

    projected = [];
    // the network: wires to the router, internet and tailnet devices
    if (view.net) {
      for (const w of net.wires) {
        const act = Math.min(1, w.act), off = (w.b.kind === 'peer' && !w.b.online);
        const z = drawCurve(w.a.pos, w.c, w.b.pos, true);
        const col = w.kind === 'overlay' ? (colors.cat.virt || colors.accent2) : w.b.col;
        if (w.kind === 'overlay' || off) ctx.setLineDash([2, 6]);
        if (act > 0.04 && glow) { ctx.strokeStyle = rgba(w.col || col, act * 0.25); ctx.lineWidth = 3 + act * 5; ctx.stroke(); }
        ctx.strokeStyle = rgba(act > 0.04 ? (w.col || col) : col, (w.kind === 'overlay' ? 0.18 : off ? 0.12 : colors.pro ? 0.35 : 0.28) * nearF(z) + act * 0.7);
        ctx.lineWidth = 1 + act * 1.6 + (w.kind === 'overlay' || off ? 0 : 0.4);
        ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
      }
      for (const n of net.nodes) {
        n.p = projectFixed(n.pos);
        const [x, y, z, k] = n.p, act = Math.min(1.2, n.act), dim = n.kind === 'peer' && !n.online;
        const r = Math.max(2, n.size * k * (1 + act * 0.5) * (1 + 0.05 * Math.sin(now / M.breathe + n.size)));
        const col = dim ? colors.muted : n.col;
        if (!dim) glowAt(col, x, y, r * (3.2 + act * 2.5), (glow ? 0.35 : 0.18) + act * 0.5);
        ctx.fillStyle = rgba(col, dim ? 0.45 : 0.95); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = rgba(col, dim ? 0.4 : 0.8); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(x, y, r + 3, 0, Math.PI * 2); ctx.stroke();
        if (n.kind === 'internet') { ctx.beginPath(); ctx.ellipse(x, y, r * 0.45, r, 0, 0, Math.PI * 2); ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); ctx.strokeStyle = rgba(colors.pro ? '#ffffff' : '#000000', 0.55); ctx.stroke(); }
        if (n.kind === 'peer' && n.peer && n.peer.active) { ctx.strokeStyle = rgba(col, 0.5 + 0.4 * Math.sin(now / 500)); ctx.beginPath(); ctx.arc(x, y, r + 7, 0, Math.PI * 2); ctx.stroke(); }
        ctx.lineWidth = 1;
        projected.push({ x, y, r: Math.max(r + 3, 8), z, net: n });
      }
    }

    // neurons (folders), far to near; they swell and flash when a signal arrives
    const order = nodes.slice().sort((a, b) => b.p[2] - a.p[2]);
    for (const n of order) {
      const [x, y, z, k] = n.p;
      const act = Math.min(1.2, n.act);
      const wave = Math.sin(now / M.breathe + n.phase), breathe = 1 + 0.06 * wave;
      const r = Math.max(1, n.size * k * (n.depth === 0 ? 2.2 : 1) * breathe * (1 + act * 0.7));
      const near = nearF(z);
      const col = act > 0.05 && n.fireCol ? mix(n.rgb, mix(n.fireCol, white, 0.35), Math.min(1, act)) : n.rgb;
      if (glow && (n.depth <= 1 || act > 0.08)) glowAt(act > 0.08 ? col : n.rgb, x, y, r * (3.2 + act * 3), (n.depth <= 1 ? 0.38 + 0.2 * wave : 0) + act * 0.6);
      else if (!glow && act > 0.2) glowAt(col, x, y, r * (2.5 + act * 2), act * 0.5);
      ctx.fillStyle = rgba(col, Math.min(1, near + act * 0.5));
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      if (n.depth === 0) { // the core: a slow halo
        const h = 1 + 0.15 * Math.sin(now / (M.breathe * 0.6));
        ctx.strokeStyle = rgba(signalRGB, 0.25 + act * 0.4); ctx.beginPath(); ctx.arc(x, y, r * 2.2 * h, 0, Math.PI * 2); ctx.stroke();
      }
      if (n.locked) { ctx.strokeStyle = rgba(colors.warn, near); ctx.beginPath(); ctx.arc(x, y, r + 2, 0, Math.PI * 2); ctx.stroke(); }
      if (hover && hover.node === n) { ctx.strokeStyle = colors.head; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r + 4, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1; }
      projected.push({ x, y, r: Math.max(r, 5), z, node: n });
    }

    // signals: bright head with a fading tail
    for (const p of pulses) {
      const s = p.segs[p.i];
      const pos = (s.fixed ? projectFixed : project)(bez(s.A, s.C, s.B, p.t));
      if (p.lastSeg !== p.i) { p.trail = []; p.lastSeg = p.i; }
      p.trail.push(pos); if (p.trail.length > (p.packet ? 7 : 10)) p.trail.shift();
      const near = nearF(pos[2]);
      if (!M.trail) {                                                  // calm: a soft drifting glow
        const fade = Math.min(1, p.t * 4, (1 - p.t) * 4 + (p.i < p.segs.length - 1 ? 1 : 0));
        const pr = Math.max(1.2, p.size * 1.6 * pos[3]);
        glowAt(p.rgbc, pos[0], pos[1], pr * 7, near * (glow ? 0.55 : 0.35) * fade);
        ctx.fillStyle = rgba(p.rgbc, near * 0.55 * fade);
        ctx.beginPath(); ctx.arc(pos[0], pos[1], pr * 0.8, 0, Math.PI * 2); ctx.fill();
        continue;
      }
      for (let i = 0; i < p.trail.length - 1; i++) {
        const a = p.trail[i], b = p.trail[i + 1];
        ctx.strokeStyle = rgba(p.rgbc, (i / p.trail.length) * 0.8 * near);
        ctx.lineWidth = p.size * 1.6 * pos[3] * (i / p.trail.length) + 0.5;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      const pr = Math.max(1.3, p.size * 2.1 * pos[3]);
      glowAt(p.rgbc, pos[0], pos[1], pr * 5, near * (glow ? 0.9 : 0.5));
      ctx.fillStyle = rgba(mix(p.rgbc, white, 0.45), near);
      ctx.beginPath(); ctx.arc(pos[0], pos[1], pr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.lineWidth = 1;

    // processes orbiting their folders
    if (view.procs) {
      for (const p of procs) {
        if (!p.node || (p.kernel && !view.kern && p.cpu < 0.5)) continue;
        const n = p.node;
        const orbit = 10 + (p.kernel ? 8 : 0) + hash(p.pid * 3) * 14 + Math.min(10, Math.log2(1 + p.rss / 1048576));
        const speed = (0.4 + Math.min(3, p.cpu / 10) + hash(p.pid) * 0.3) * M.orbit;
        const a = now / 1000 * speed + p.phase;
        const flat = view.mode === '2d';
        const ox = Math.cos(a) * orbit, oy = Math.sin(a) * orbit * (flat ? 1 : Math.cos(p.tilt)), oz = flat ? 0 : Math.sin(a) * orbit * Math.sin(p.tilt);
        const [x, y, z, k] = project([n.pos[0] + ox, n.pos[1] + oy, n.pos[2] + oz]);
        const col = procColor(p);
        const throb = Math.sin(now / (M.trail ? 200 : 1400 - Math.min(700, p.cpu * 20)) + p.phase);
        const pulse = M.trail ? 1 + 0.25 * throb * Math.min(1, p.cpu / 5) : 1;
        let r = (1.4 + Math.sqrt(p.cpu) * 0.9) * k * pulse;
        let al = 0.85;
        if (p.born) { const age = (now - p.born) / 800; if (age < 1) r *= 1 + (1 - age) * 2; }
        if (p.gone) al *= Math.max(0, 1 - (now - p.gone) / 1500);
        if (focusPid && focusPid !== p.pid) al *= 0.25;
        if (glow || p.cpu > 2) glowAt(col, x, y, Math.max(1.2, r) * (3 + Math.min(3, p.cpu / 8)), al * (M.trail ? 0.8 : 0.35 + 0.3 * (0.5 + 0.5 * throb) * Math.min(1, 0.3 + p.cpu / 10)));
        ctx.fillStyle = rgba(col, al);
        ctx.beginPath(); ctx.arc(x, y, Math.max(1.2, r), 0, Math.PI * 2); ctx.fill();
        projected.push({ x, y, r: Math.max(r, 4), z: z - 1, proc: p, lx: x + r, ly: y, col });
      }
    }

    // ripples for new processes
    const BL = M.newPath ? 1400 : 3200;
    bursts = bursts.filter((b) => now - b.t < BL);
    for (const b of bursts) {
      const t = (now - b.t) / BL, [x, y, , k] = b.node.p;
      if (!M.newPath) { glowAt(b.color, x, y, (12 + t * 45) * k, Math.sin(Math.PI * t) * 0.55); continue; }
      ctx.strokeStyle = rgba(b.color, 1 - t); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, (6 + t * 40) * k, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, (6 + t * 22) * k, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1;
    }

    // labels last, on top, normal blending
    ctx.globalCompositeOperation = 'source-over';
    ctx.font = `${colors.pro ? 600 : 500} 11px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textBaseline = 'middle';
    for (const n of order) {
      const hov = hover && hover.node === n;
      const always = n.depth <= 1 || hov || (view.labels && n.depth === 2 && n.p[2] < 0);
      const flash = M.fireLabels && !always && n.act > 0.6 && n.depth === 2;           // deeper folders name themselves briefly as they fire
      if (!always && !flash) continue;
      const [x, y, z] = n.p;
      const a = Math.max(0.3, nearF(z)) * (flash ? Math.min(1, (n.act - 0.6) * 2.5) : 1);
      ctx.fillStyle = rgba(colors.pro ? colors.head : n.color, a);
      const text = n.depth === 0 ? '/' : n.depth === 1 ? n.path : n.name;
      if (view.mode === '2d' && n.depth > 0) {             // 2D: labels point outward from the centre
        const a = (n.ang || 0) + view.yaw, ca = Math.cos(a), sa = Math.sin(a), off = n.size * n.p[3] + 5;
        ctx.textAlign = ca >= 0 ? 'left' : 'right';
        ctx.fillText(text, x + ca * off, y + sa * off);
        ctx.textAlign = 'left';
      } else ctx.fillText(text, x + n.size * n.p[3] + 5, y);
    }
    if (view.net) for (const n of net.nodes) {
      const [x, y, , k] = n.p, dim = n.kind === 'peer' && !n.online, r = n.size * k + 9;
      const lines = [[n.label + (dim ? ' (offline)' : ''), true]];
      if (n.sub) lines.push([n.sub, false]);
      if (n.kind === 'peer' && (n.rxRate || n.txRate)) lines.push([`▼${bytes(n.rxRate || 0)}/s ▲${bytes(n.txRate || 0)}/s`, false]);
      if (n.kind === 'internet' && SPEED.t) { lines.push([`▼ ${mbps(SPEED.down)}   ▲ ${mbps(SPEED.up)}`, 'speed'], [`peak ▼ ${mbps(SPEED.peakDown)} ▲ ${mbps(SPEED.peakUp)}`, false]); }
      // where the words go: router above, network card below, everything else outward
      let ax = n.pos[0] >= 0 ? 'left' : 'right', dx = n.pos[0] >= 0 ? r : -r, dy = -((lines.length - 1) * 13) / 2;
      if (n.kind === 'router' || n.kind === 'hub') { ax = 'center'; dx = 0; dy = -r - 6 - (lines.length - 1) * 13; }
      if (n.kind === 'nic') { ax = 'center'; dx = 0; dy = r + 8; }
      if (n.kind === 'internet') { ax = 'center'; dx = 0; dy = -r - 30 - (lines.length - 1) * 14; drawSpeedSpark(x, y - r - 24, 120, 16, 'center'); }
      ctx.textAlign = ax;
      lines.forEach(([t, main], i) => {
        const ff = getComputedStyle(document.body).fontFamily;
        ctx.font = main === 'speed' ? `700 13px ${ff}` : main ? `${colors.pro ? 700 : 600} 12px ${ff}` : `10.5px ${ff}`;
        ctx.fillStyle = main === 'speed' ? rgba(colors.head, 1) : main ? rgba(dim ? colors.muted : colors.pro ? colors.head : n.col, dim ? 0.7 : 1) : rgba(colors.muted, 0.9);
        ctx.fillText(t, x + dx, y + dy + i * (n.kind === 'internet' ? 14 : 13));
      });
      ctx.textAlign = 'left';
    }
    for (const h of projected) {
      if (!h.proc) continue;
      const p = h.proc;
      if (focusPid === p.pid || (hover && hover.proc === p)) {
        ctx.strokeStyle = h.col; ctx.beginPath(); ctx.arc(h.x, h.y, h.r + 5, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = colors.head; ctx.fillText(`${p.name} ${p.cpu.toFixed(1)}%`, h.lx + 8, h.ly);
      } else if (p.cpu >= M.procLabelCpu) { ctx.fillStyle = rgba(h.col, 0.8); ctx.fillText(p.name, h.lx + 4, h.ly); }
    }
  }
  requestAnimationFrame(frame);

  // ---------------------------------------------------------------- interaction
  const drag = { on: false, x: 0, y: 0, moved: 0 };
  stage.addEventListener('pointerdown', (e) => { drag.on = true; drag.x = e.clientX; drag.y = e.clientY; drag.moved = 0; stage.classList.add('drag'); stage.setPointerCapture(e.pointerId); });
  stage.addEventListener('pointermove', (e) => {
    const rect = stage.getBoundingClientRect(), mx = e.clientX - rect.left, my = e.clientY - rect.top;
    if (drag.on) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (view.mode === '2d') { view.panX += dx; view.panY += dy; }
      else { view.yaw += dx * 0.006; view.pitch = Math.max(-1.45, Math.min(1.45, view.pitch + dy * 0.006)); }
      drag.x = e.clientX; drag.y = e.clientY;
    }
    let best = null, bd = 1e9;
    for (const h of projected) { const d = Math.hypot(h.x - mx, h.y - my); if (d < h.r + 4 && (d < bd - 2 || (Math.abs(d - bd) <= 2 && h.z < best.z))) { best = h; bd = d; } }
    if (best && best.net && (!hover || hover.net !== best.net) && !drag.on) best.net.target = Math.max(best.net.target || 0, 0.7);
    if (best && best.node && (!hover || hover.node !== best.node) && !drag.on) { if (M.hoverFire) firePath(best.node, colors.signal, 1.6, 2.2); else best.node.target = Math.max(best.node.target || 0, 0.6); } // hovering a folder sends a signal to it
    hover = best;
    if (best) {
      tip.style.display = 'block';
      tip.style.left = Math.min(mx + 14, W - 330) + 'px'; tip.style.top = Math.min(my + 14, H - 110) + 'px';
      if (best.net) {
        const n = best.net, sys = window.lastSys || { net: {} };
        const tipText = {
          internet: `<b>The Internet</b><br>Everything outside your home. Traffic to and from it passes through your router.<br>Right now: <b>▼ ${mbps(SPEED.down)}</b> down · <b>▲ ${mbps(SPEED.up)}</b> up${SPEED.iface ? ` <span class="muted">(through ${esc(SPEED.iface)})</span>` : ''}<br><span class="muted">This is what Terminus is using, not the most your connection can do. The sparkline shows the last few minutes: pink = down, blue = up.</span>`,
          router: `<b>Your router</b> <span class="mono">${esc(n.sub)}</span><br>The gateway: the door between your home network and the internet. Try <code>ip route</code>: it's the "default via" address.`,
          nic: `<b>Network card ${esc(n.label)}</b> <span class="mono">${esc(n.sub)}</span><br>Terminus's connection to your home network.${(() => { const i = (sys.net.interfaces || []).find((x) => x.name === n.iface); return i && i.rates ? `<br>▼ ${bytes(i.rates.rxRate)}/s · ▲ ${bytes(i.rates.txRate)}/s` : ''; })()}`,
          hub: `<b>Tailscale</b> <span class="mono">${esc(n.sub)}</span><br>Your private network. Each device gets a 100.x.y.z address, and traffic travels encrypted (WireGuard) over the internet. That's the dotted line.`,
          peer: (() => { const p = n.peer || {}; return `<b>${esc(p.name)}</b> <span class="muted">${esc(p.os || '')}</span><br><span class="mono">${esc(p.ip || '')}</span> ${p.dns ? `<span class="muted">${esc(p.dns)}</span>` : ''}<br>${p.online ? (p.active ? '<span style="color:var(--ok)">online · talking to Terminus now</span>' : '<span style="color:var(--ok)">online</span>') : '<span class="muted">offline</span>'}${p.online ? ` · ${p.direct ? 'direct connection' : p.relay ? `relayed via DERP (${esc(p.relay)})` : ''}` : ''}<br><span class="muted">total: got ${bytes(p.rx)} · sent ${bytes(p.tx)}</span>`; })(),
        }[n.kind];
        tip.innerHTML = tipText + '<br><span class="muted">click for the Network tab</span>';
      } else if (best.node) {
        const n = best.node, k = window.FHS[n.path];
        tip.innerHTML = `<b class="mono">${esc(n.path)}</b><br>${n.dirs} folders · ${n.files} files${n.more ? ` <span class="muted">(${n.more} subfolders not drawn)</span>` : ''}${n.locked ? '<br><span style="color:var(--warn)">🔒 not readable by the dashboard user</span>' : ''}${k ? `<br><span class="muted">${esc(k.title)}</span>` : ''}<br><span class="muted">click to open in File system</span>`;
      } else {
        const p = best.proc, pp = procMap.get(p.ppid);
        tip.innerHTML = `<b>${esc(p.name)}</b> <span class="muted">pid ${p.pid} · ${esc(p.user)}</span><br>CPU ${p.cpu.toFixed(1)}% · RAM ${bytes(p.rss)}<br><span class="mono muted" style="font-size:11px">${esc(p.args)}</span><br><span class="muted">orbiting ${esc(p.node.path)}${pp ? ` · started by ${esc(pp.name)} (pid ${pp.pid})` : ''}</span>`;
      }
      stage.style.cursor = 'pointer';
    } else { tip.style.display = 'none'; stage.style.cursor = ''; }
  });
  stage.addEventListener('pointerup', () => {
    stage.classList.remove('drag');
    const wasClick = drag.moved < 5; drag.on = false;
    if (!wasClick || !hover) return;
    if (hover.net) { if (document.getElementById('tab-net')) { if (isFull()) toggleFull(); showTab('net'); } else location.href = '/#tab=net'; return; }
    if (hover.node && typeof showTab === 'function') { const path = hover.node.path; const go = () => { showTab('files'); openDir(path); }; if (isFull()) toggleFull().then(go); else go(); }
    else if (hover.proc) {
      const p = hover.proc;
      focusPid = focusPid === p.pid ? null : p.pid; renderTop();
      if (focusPid) { firePath(p.node, procColor(p), 2, 1.6); links.filter((l) => l.procs.includes(p)).forEach((l) => fireLink(l, colors.pink)); }
    }
  });
  stage.addEventListener('pointerleave', () => { hover = null; tip.style.display = 'none'; });
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const z0 = view.zoom, z1 = Math.max(0.4, Math.min(8, z0 * Math.exp(-e.deltaY * 0.0012)));
    if (view.mode === '2d') {                            // keep the point under the mouse still
      const rect = stage.getBoundingClientRect(), mx = e.clientX - rect.left - W / 2, my = e.clientY - rect.top - H / 2;
      view.panX = mx - (mx - view.panX) * (z1 / z0); view.panY = my - (my - view.panY) * (z1 / z0);
    }
    view.zoom = z1;
  }, { passive: false });

  function toggle(id, key, after) {
    const b = document.getElementById(id);
    if (!b) return;
    b.classList.toggle('on', view[key]);
    b.addEventListener('click', () => { view[key] = !view[key]; b.classList.toggle('on', view[key]); if (after) after(); });
  }
  toggle('g3spin', 'spin'); toggle('g3procs', 'procs'); toggle('g3kern', 'kern'); toggle('g3labels', 'labels');
  toggle('g3signals', 'signals', () => { if (!view.signals) pulses = []; });
  toggle('g3family', 'family');
  toggle('g3net', 'net');
  document.getElementById('g3reset').addEventListener('click', resetView);
  function resetView() { view.yaw = view.mode === '2d' ? 0 : 0.6; view.pitch = -0.35; view.zoom = 1; view.panX = 0; view.panY = 0; focusPid = null; renderTop(); }
  // 3D / 2D switch
  function setMode(m) {
    view.mode = m === '2d' ? '2d' : '3d'; store.set('g3mode', view.mode);
    document.querySelectorAll('#g3modeSw button').forEach((b) => b.classList.toggle('on', b.dataset.m === view.mode));
    document.getElementById('g3name').textContent = view.mode === '2d' ? 'Terminus in 2D' : 'Terminus in 3D';
    document.querySelector('.g3hint').textContent = (view.mode === '2d' ? 'drag to move · scroll to zoom' : 'drag to rotate · scroll to zoom') + ' · click a folder to open it · F for full screen';
    resetView();
    if (nodes.length) { layout(nodes); pulses = []; attachProcs(); }
  }
  document.querySelectorAll('#g3modeSw button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.m)));
  view.mode = store.get('g3mode', '3d'); setMode(view.mode);
  const moodSel = document.getElementById('g3mood');
  if (moodSel) {
    moodSel.value = store.get('g3mood', 'calm'); M = MOODS[moodSel.value] || MOODS.calm;
    moodSel.addEventListener('change', () => { M = MOODS[moodSel.value] || MOODS.calm; store.set('g3mood', moodSel.value); pulses = []; });
  }
  const depthSel = document.getElementById('g3depth');
  depthSel.value = String(store.get('g3depth', 3)); view.depth = +depthSel.value;
  depthSel.addEventListener('change', () => { view.depth = +depthSel.value; store.set('g3depth', view.depth); loadTree(); });

  // ---------------------------------------------------------------- full screen
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const isFull = () => fsEl() === stage || stage.classList.contains('g3max');
  function setFullLabels() {
    const on = isFull();
    document.getElementById('g3fsbtn').textContent = on ? '✕' : '⤢';
    document.getElementById('g3fsbtn').title = on ? 'Exit full screen (Esc)' : 'Full screen (F)';
    document.getElementById('g3full').classList.toggle('on', on);
  }
  async function toggleFull() {
    if (isFull()) {
      if (fsEl()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      stage.classList.remove('g3max'); document.body.style.overflow = '';
    } else {
      const req = stage.requestFullscreen || stage.webkitRequestFullscreen;
      try { if (!req) throw 0; await req.call(stage); }
      catch { stage.classList.add('g3max'); document.body.style.overflow = 'hidden'; }   // fallback: fill the window
    }
    setFullLabels(); setTimeout(resize, 50);
  }
  document.getElementById('g3full').addEventListener('click', toggleFull);
  const fsBtn = document.getElementById('g3fsbtn');
  ['pointerdown', 'pointerup', 'pointermove'].forEach((ev) => fsBtn.addEventListener(ev, (e) => e.stopPropagation()));
  fsBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleFull(); });
  ['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) => document.addEventListener(ev, () => { setFullLabels(); setTimeout(resize, 50); }));
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!document.getElementById('tab-dash').classList.contains('active')) return;
    if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFull(); }
    else if (e.key === 'Escape' && stage.classList.contains('g3max')) toggleFull();
  });

  // ---------------------------------------------------------------- start
  readColors(); renderFeed();
  loadTree().then(loadProcs);
  setInterval(() => { if (!document.hidden) loadProcs(); }, 2000);
  setInterval(() => { if (!document.hidden) loadTree(); }, 5 * 60 * 1000);
})();
