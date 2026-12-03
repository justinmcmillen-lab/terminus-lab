'use strict';
// Terminus in 3D: the real folder tree as a rotating constellation, with live
// processes orbiting the folders their programs run from. Plain canvas, no libraries.
(() => {
  const canvas = document.getElementById('g3');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const stage = canvas.parentElement, tip = document.getElementById('g3tip');
  const GOLD = Math.PI * (3 - Math.sqrt(5));
  const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const view = { yaw: 0.6, pitch: -0.35, zoom: 1, spin: !reduceMotion, procs: true, kern: false, labels: false, depth: 3 };
  let nodes = [], byPath = new Map(), procs = [], procMap = new Map(), bursts = [], feed = [], focusPid = null, hover = null;
  let colors = {}, W = 0, H = 0, DPR = 1, projected = [];

  // ---------------------------------------------------------------- colours
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    colors = { accent: v('--accent'), accent2: v('--accent2'), warn: v('--warn'), bad: v('--bad'), ok: v('--ok'), ink: v('--ink'), muted: v('--muted'), line: v('--line'), head: v('--head'), pink: v('--pink'), pro: document.documentElement.dataset.theme === 'pro', cat: {} };
    for (const k of Object.keys(window.FHS_CATS)) colors.cat[k] = v('--c-' + k);
    nodes.forEach((n) => { n.color = colors.cat[n.cat] || colors.muted; });
    drawLegend();
  }
  new MutationObserver(readColors).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  function drawLegend() {
    document.getElementById('g3legend').innerHTML = Object.entries(window.FHS_CATS).filter(([k]) => k !== 'root')
      .map(([k, c]) => `<span><span class="sw" style="background:${colors.cat[k]}"></span>${esc(c.label)}</span>`).join('')
      + `<span><span class="sw" style="background:${colors.accent2};border-radius:50%"></span>process</span><span><span class="sw" style="background:${colors.bad};border-radius:50%"></span>busy process</span>`;
  }

  // ---------------------------------------------------------------- layout
  // Top-level folders spread over a whole sphere; each folder's children fan out
  // in a cone pointing away from the centre, tighter at each level.
  const RADIUS = [0, 130, 235, 315, 375, 420];
  function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function layout(list) {
    const kids = new Map();
    list.forEach((n) => { if (n.parent >= 0) { if (!kids.has(n.parent)) kids.set(n.parent, []); kids.get(n.parent).push(n); } });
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
    nodes.forEach((n) => { n.cat = n.path === '/' ? 'root' : catFor(n.path, n.parent >= 0 ? nodes[n.parent].cat : null); n.size = 2 + Math.min(7, Math.log2(2 + n.dirs + n.files) * 0.9); });
    layout(nodes);
    byPath = new Map(nodes.map((n) => [n.path, n]));
    readColors();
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
  function attachProcs() { procs.forEach((p) => { p.node = anchorNode(p.anchor); }); }
  function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; }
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
          if (!firstLoad && !p.kernel && np.node) { bursts.push({ node: np.node, t: performance.now(), color: colors.ok }); log('new', `+ ${p.name} (pid ${p.pid}) → ${np.node.path}`); }
        }
      }
      for (const [pid, p] of procMap) if (!seen.has(pid)) {
        if (!p.gone) { p.gone = performance.now(); if (!p.kernel) log('gone', `− ${p.name} (pid ${pid}) ended`); }
        else if (performance.now() - p.gone > 1500) procMap.delete(pid);
      }
      procs = [...procMap.values()];
      firstLoad = false;
      renderTop();
    } catch {}
  }
  function renderTop() {
    const top = procs.filter((p) => !p.gone).sort((a, b) => b.cpu - a.cpu || b.rss - a.rss).slice(0, 7);
    document.getElementById('g3top').innerHTML = top.map((p) => `<div class="g3p${focusPid === p.pid ? ' on' : ''}" data-pid="${p.pid}"><span class="n">${esc(p.name)}</span><span class="c" style="color:${p.cpu > 20 ? colors.bad : p.cpu > 2 ? colors.warn : colors.ink}">${p.cpu.toFixed(1)}%</span><span class="a">${esc(p.node ? p.node.path : p.anchor)} · ${bytes(p.rss)}</span></div>`).join('');
    document.querySelectorAll('#g3top .g3p').forEach((el) => el.addEventListener('click', () => { const pid = +el.dataset.pid; focusPid = focusPid === pid ? null : pid; renderTop(); }));
  }

  // ---------------------------------------------------------------- rendering
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = stage.clientWidth; H = stage.clientHeight;
    canvas.width = W * DPR; canvas.height = H * DPR;
  }
  new ResizeObserver(resize).observe(stage);
  function project(p, cy, sy, cp, sp, scale) {
    const x1 = p[0] * cy - p[2] * sy, z1 = p[0] * sy + p[2] * cy;
    const y2 = p[1] * cp - z1 * sp, z2 = p[1] * sp + z1 * cp;
    const dist = 900, k = (dist / (dist + z2)) * scale;
    return [W / 2 + x1 * k, H / 2 + y2 * k, z2, k];
  }
  function alpha(hex, a) {
    if (!hex) return `rgba(128,128,128,${a})`;
    if (hex.startsWith('#') && hex.length === 7) return `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
    return hex;
  }
  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const visible = !document.hidden && document.getElementById('tab-dash').classList.contains('active');
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!visible || !nodes.length || !W) return;
    if (view.spin && !drag.on) view.yaw += dt * 0.12;
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const scale = Math.min(W * 0.75, H) / 640 * view.zoom;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const glow = !colors.pro;

    for (const n of nodes) n.p = project(n.pos, cy, sy, cp, sp, scale);
    // links: faint, fade with depth and distance
    ctx.lineWidth = 1;
    for (const n of nodes) {
      if (n.parent < 0) continue;
      const a = n.p, b = nodes[n.parent].p;
      const depthFade = Math.max(0.15, Math.min(1, (900 - (a[2] + b[2]) / 2) / 900));
      ctx.strokeStyle = alpha(n.color, (colors.pro ? 0.35 : 0.3) * depthFade * (n.depth === 1 ? 1.4 : 1));
      ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.lineTo(a[0], a[1]); ctx.stroke();
    }
    // folders, far to near
    projected = [];
    const order = nodes.slice().sort((a, b) => b.p[2] - a.p[2]);
    for (const n of order) {
      const [x, y, z, k] = n.p;
      const r = Math.max(1, n.size * k * (n.depth === 0 ? 2.2 : 1));
      const near = Math.max(0.25, Math.min(1, (700 - z) / 900));
      ctx.fillStyle = alpha(n.color, near);
      if (glow && n.depth <= 1) { ctx.shadowColor = n.color; ctx.shadowBlur = 10; }
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      if (n.locked) { ctx.strokeStyle = alpha(colors.warn, near); ctx.beginPath(); ctx.arc(x, y, r + 2, 0, Math.PI * 2); ctx.stroke(); }
      if (hover && hover.node === n) { ctx.strokeStyle = colors.head; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r + 4, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1; }
      projected.push({ x, y, r: Math.max(r, 5), z, node: n });
    }
    // labels
    ctx.font = `${colors.pro ? 600 : 500} 11px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textBaseline = 'middle';
    for (const n of order) {
      const show = n.depth === 0 || n.depth === 1 || (view.labels && n.depth === 2 && n.p[2] < 0) || (hover && hover.node === n);
      if (!show) continue;
      const [x, y, z] = n.p;
      const near = Math.max(0.3, Math.min(1, (700 - z) / 900));
      ctx.fillStyle = alpha(colors.pro ? colors.head : n.color, near);
      ctx.fillText(n.depth === 0 ? '/' : n.depth === 1 ? n.path : n.name, x + n.size * n.p[3] + 5, y);
    }
    // processes
    if (view.procs) {
      for (const p of procs) {
        if (!p.node || (p.kernel && !view.kern && p.cpu < 0.5)) continue;
        const n = p.node;
        const orbit = 10 + (p.kernel ? 8 : 0) + hash(p.pid * 3) * 14 + Math.min(10, Math.log2(1 + p.rss / 1048576));
        const speed = 0.4 + Math.min(3, p.cpu / 10) + hash(p.pid) * 0.3;
        const a = now / 1000 * speed + p.phase;
        const ox = Math.cos(a) * orbit, oy = Math.sin(a) * orbit * Math.cos(p.tilt), oz = Math.sin(a) * orbit * Math.sin(p.tilt);
        const [x, y, z, k] = project([n.pos[0] + ox, n.pos[1] + oy, n.pos[2] + oz], cy, sy, cp, sp, scale);
        const col = p.cpu > 20 ? colors.bad : p.cpu > 2 ? colors.warn : p.kernel ? colors.muted : colors.accent2;
        const pulse = 1 + 0.25 * Math.sin(now / 200 + p.phase) * Math.min(1, p.cpu / 5);
        let r = (1.4 + Math.sqrt(p.cpu) * 0.9) * k * pulse;
        let al = 0.85;
        if (p.born) { const age = (now - p.born) / 800; if (age < 1) r *= 1 + (1 - age) * 2; }
        if (p.gone) al *= Math.max(0, 1 - (now - p.gone) / 1500);
        if (focusPid && focusPid !== p.pid) al *= 0.25;
        ctx.fillStyle = alpha(col, al);
        if (glow || p.cpu > 2) { ctx.shadowColor = col; ctx.shadowBlur = 6 + Math.min(14, p.cpu); }
        ctx.beginPath(); ctx.arc(x, y, Math.max(1.2, r), 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
        if (focusPid === p.pid || (hover && hover.proc === p)) {
          ctx.strokeStyle = col; ctx.beginPath(); ctx.arc(x, y, r + 5, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = colors.head; ctx.fillText(`${p.name} ${p.cpu.toFixed(1)}%`, x + r + 8, y);
        } else if (p.cpu >= 5) { ctx.fillStyle = alpha(col, 0.9); ctx.fillText(p.name, x + r + 4, y); }
        projected.push({ x, y, r: Math.max(r, 4), z: z - 1, proc: p });
      }
    }
    // bursts for new processes
    bursts = bursts.filter((b) => now - b.t < 1400);
    for (const b of bursts) {
      const t = (now - b.t) / 1400, [x, y, , k] = b.node.p;
      ctx.strokeStyle = alpha(b.color, 1 - t); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, (6 + t * 40) * k, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1;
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
      view.yaw += dx * 0.006; view.pitch = Math.max(-1.45, Math.min(1.45, view.pitch + dy * 0.006));
      drag.x = e.clientX; drag.y = e.clientY;
    }
    // hit test: nearest thing under the pointer, preferring the front-most
    let best = null, bd = 1e9;
    for (const h of projected) { const d = Math.hypot(h.x - mx, h.y - my); if (d < h.r + 4 && (d < bd - 2 || (Math.abs(d - bd) <= 2 && h.z < best.z))) { best = h; bd = d; } }
    hover = best;
    if (best) {
      tip.style.display = 'block';
      tip.style.left = Math.min(mx + 14, W - 330) + 'px'; tip.style.top = Math.min(my + 14, H - 110) + 'px';
      if (best.node) {
        const n = best.node, k = window.FHS[n.path];
        tip.innerHTML = `<b class="mono">${esc(n.path)}</b><br>${n.dirs} folders · ${n.files} files${n.more ? ` <span class="muted">(${n.more} subfolders not drawn)</span>` : ''}${n.locked ? '<br><span style="color:var(--warn)">🔒 not readable by the dashboard user</span>' : ''}${k ? `<br><span class="muted">${esc(k.title)}</span>` : ''}<br><span class="muted">click to open in File system</span>`;
      } else {
        const p = best.proc;
        tip.innerHTML = `<b>${esc(p.name)}</b> <span class="muted">pid ${p.pid} · ${esc(p.user)}</span><br>CPU ${p.cpu.toFixed(1)}% · RAM ${bytes(p.rss)}<br><span class="mono muted" style="font-size:11px">${esc(p.args)}</span><br><span class="muted">orbiting ${esc(p.node.path)}</span>`;
      }
      stage.style.cursor = 'pointer';
    } else { tip.style.display = 'none'; stage.style.cursor = ''; }
  });
  stage.addEventListener('pointerup', () => {
    stage.classList.remove('drag');
    const wasClick = drag.moved < 5; drag.on = false;
    if (!wasClick || !hover) return;
    if (hover.node && typeof showTab === 'function') { showTab('files'); openDir(hover.node.path); }
    else if (hover.proc) { focusPid = focusPid === hover.proc.pid ? null : hover.proc.pid; renderTop(); }
  });
  stage.addEventListener('pointerleave', () => { hover = null; tip.style.display = 'none'; });
  stage.addEventListener('wheel', (e) => { e.preventDefault(); view.zoom = Math.max(0.4, Math.min(5, view.zoom * Math.exp(-e.deltaY * 0.0012))); }, { passive: false });

  function toggle(id, key, after) {
    const b = document.getElementById(id);
    b.classList.toggle('on', view[key]);
    b.addEventListener('click', () => { view[key] = !view[key]; b.classList.toggle('on', view[key]); if (after) after(); });
  }
  toggle('g3spin', 'spin'); toggle('g3procs', 'procs'); toggle('g3kern', 'kern'); toggle('g3labels', 'labels');
  document.getElementById('g3reset').addEventListener('click', () => { view.yaw = 0.6; view.pitch = -0.35; view.zoom = 1; focusPid = null; renderTop(); });
  const depthSel = document.getElementById('g3depth');
  depthSel.value = String(store.get('g3depth', 3)); view.depth = +depthSel.value;
  depthSel.addEventListener('change', () => { view.depth = +depthSel.value; store.set('g3depth', view.depth); loadTree(); });

  // ---------------------------------------------------------------- start
  readColors(); renderFeed();
  loadTree().then(loadProcs);
  setInterval(() => { if (!document.hidden) loadProcs(); }, 2000);
  setInterval(() => { if (!document.hidden) loadTree(); }, 5 * 60 * 1000);
})();
