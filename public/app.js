'use strict';
// ------------------------------------------------------------ utilities
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('tl.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tl.' + k, JSON.stringify(v)); } catch {} },
};
function bytes(n, d = 1) {
  if (n == null || isNaN(n)) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (Math.abs(n) >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n.toFixed(0) : n.toFixed(d)) + ' ' + u[i];
}
const rate = (n) => bytes(n) + '/s';
function mbpsFmt(bytesPerSec) { const b = (bytesPerSec || 0) * 8; return b >= 1e6 ? (b / 1e6).toFixed(b >= 1e8 ? 0 : 1) + ' Mbps' : b >= 1e3 ? Math.round(b / 1e3) + ' kbps' : Math.round(b) + ' bps'; }
function dur(s) {
  s = Math.floor(s); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}
function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  if (s < 86400 * 60) return Math.floor(s / 86400) + ' days ago';
  return new Date(ms).toISOString().slice(0, 10);
}
const lvl = (p) => (p >= 90 ? 'bad' : p >= 70 ? 'warn' : '');
const bar = (p, cls) => `<div class="bar"><i class="${cls == null ? lvl(p) : cls}" style="width:${Math.max(0, Math.min(100, p)).toFixed(1)}%"></i></div>`;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1600); }
function copy(text) {
  const done = () => toast('copied: ' + (text.length > 40 ? text.slice(0, 40) + '…' : text));
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallback());
  else fallback();
  function fallback() { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch {} ta.remove(); }
}
async function api(path) { const r = await fetch(path, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); return r.json(); }
function spark(values, max, color = 'var(--accent)') {
  if (values.length < 2) return '';
  const m = max || Math.max(1, ...values), w = 200, h = 38;
  const pts = values.map((v, i) => `${(i / (values.length - 1) * w).toFixed(1)},${(h - (v / m) * (h - 4) - 2).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="0,${h} ${pts} ${w},${h}" fill="${color}" fill-opacity=".12" stroke="none"/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

// ------------------------------------------------------------ theme + tabs
function setTheme(t) {
  document.documentElement.dataset.theme = t; store.set('theme', t);
  $$('[data-theme-set]').forEach((b) => b.classList.toggle('on', b.dataset.themeSet === t));
  if (window.lastSys) renderNetMap(window.lastSys);
}
$$('[data-theme-set]').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.themeSet)));
setTheme(store.get('theme', 'hacker'));

function showTab(name) {
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
  store.set('tab', name);
  if (name === 'files' && !fsState.loaded) openDir(fsState.path);
  if (name === 'net' && window.lastSys) renderNet(window.lastSys);
  if (name === 'term' && window.lastSys) renderTerm(window.lastSys);
}
$$('.tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

// ============================================================ DASHBOARD
const hist = { cpu: [], mem: [], rx: [], tx: [] };
let procKey = 'topCpu';
$$('#procSeg button').forEach((b) => b.addEventListener('click', () => {
  procKey = b.dataset.k; $$('#procSeg button').forEach((x) => x.classList.toggle('on', x === b)); if (window.lastSys) renderProcs(window.lastSys);
}));
function push(a, v) { a.push(v); if (a.length > 90) a.shift(); }

function renderDash(s) {
  const memPct = s.mem.total ? s.mem.used / s.mem.total * 100 : 0;
  const swapPct = s.mem.swapTotal ? s.mem.swapUsed / s.mem.swapTotal * 100 : 0;
  const gwIf = s.net.gateway ? s.net.interfaces.find((i) => i.name === s.net.gateway.iface) : null;
  push(hist.cpu, s.cpu.usage.total); push(hist.mem, memPct);
  push(hist.rx, gwIf && gwIf.rates ? gwIf.rates.rxRate : 0); push(hist.tx, gwIf && gwIf.rates ? gwIf.rates.txRate : 0);
  const root = s.disks.find((d) => d.mount === '/') || s.disks[0];
  const hottest = s.sensors.filter((x) => x.kind === 'temp').sort((a, b) => b.value - a.value)[0];
  const tiles = [
    ['CPU', s.cpu.usage.total.toFixed(0) + '%', `${s.cpu.count} cores`, spark(hist.cpu, 100), 'How busy the processor is, averaged over all cores. From /proc/stat.'],
    ['Memory', memPct.toFixed(0) + '%', `${bytes(s.mem.used)} of ${bytes(s.mem.total)}`, spark(hist.mem, 100, 'var(--accent2)'), 'Used = total minus "available". Linux borrows idle RAM for disk cache, and gives it back instantly when apps need it.'],
    ['Swap', s.mem.swapTotal ? swapPct.toFixed(0) + '%' : 'none', s.mem.swapTotal ? `${bytes(s.mem.swapUsed)} of ${bytes(s.mem.swapTotal)}` : 'no swap space', '', 'Disk space used as overflow RAM. Some use is fine; a lot means the machine needs more RAM or fewer services.'],
    ['Load', s.load[0].toFixed(2), `5m ${s.load[1].toFixed(2)} · 15m ${s.load[2].toFixed(2)}`, '', `Average number of processes wanting the CPU over 1, 5, 15 minutes. Below ${s.cpu.count} (your core count) means it is keeping up.`],
    ['Internet', '▼ ' + mbpsFmt(gwIf && gwIf.rates ? gwIf.rates.rxRate : 0), `▲ ${mbpsFmt(gwIf && gwIf.rates ? gwIf.rates.txRate : 0)} on ${gwIf ? gwIf.name : '?'}`, spark(hist.rx, 0, 'var(--pink)'), 'How fast data is flowing right now through the network card that leads to your router: download (▼) and upload (▲), in megabits per second like your internet plan. This is what is in use, not the most your connection can do. From /proc/net/dev.'],
    ['Disk /', root ? (root.used / root.size * 100).toFixed(0) + '%' : '–', root ? `${bytes(root.avail)} free` : '', '', 'Space used on the main partition. Keep it under about 85%.'],
    ['Temp', hottest ? hottest.value.toFixed(0) + '°C' : '–', hottest ? `${hottest.chip} ${hottest.label}` : 'no sensors found', '', 'Hottest sensor reading. Mac mini CPUs are comfortable under about 80°C.'],
    ['Uptime', dur(s.uptime), `${s.processes.count} processes`, '', 'Time since the last boot. Run "uptime" to see the same.'],
  ];
  $('#tiles').innerHTML = tiles.map(([k, v, sub, sp, help]) => `<div class="card tile"><span class="help" title="${esc(help)}">?</span><div class="k">${k}</div><div class="v">${v}</div><div class="s">${esc(sub)}</div>${sp}</div>`).join('');

  $('#cores').innerHTML = s.cpu.usage.cores.map((p, i) => `<div class="row"><span class="lbl">cpu${i}${s.cpu.mhz[i] ? ` · ${s.cpu.mhz[i]} MHz` : ''}</span>${bar(p)}<span class="num">${p.toFixed(0)}%</span></div>`).join('')
    + `<div class="muted" style="font-size:12px;margin-top:6px">${esc(s.cpu.model)}</div>`;

  const m = s.mem, apps = Math.max(0, m.total - m.available), cache = Math.min(m.cached + m.buffers, m.total - apps), free = Math.max(0, m.total - apps - cache);
  const pc = (x) => (x / m.total * 100).toFixed(1);
  $('#membar').innerHTML = `<div class="bar" style="height:22px"><i style="width:${pc(apps)}%;background:var(--accent)"></i><i style="width:${pc(cache)}%;background:var(--accent2);opacity:.6"></i><i style="width:${pc(free)}%;background:transparent"></i></div>
    <div class="legendrow"><span><span class="sw" style="background:var(--accent)"></span>apps ${bytes(apps)}</span><span><span class="sw" style="background:var(--accent2);opacity:.6"></span>cache ${bytes(cache)}</span><span><span class="sw" style="border:1px solid var(--line)"></span>free ${bytes(free)}</span><span>available <b>${bytes(m.available)}</b></span></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">"Cache" is file data Linux keeps in spare RAM to go faster. It is released whenever apps need it, which is why <b>available</b> is the number to watch.</p>
    ${m.swapTotal ? `<div class="row"><span class="lbl">swap</span>${bar(m.swapUsed / m.swapTotal * 100)}<span class="num">${bytes(m.swapUsed)} / ${bytes(m.swapTotal)}</span></div>` : ''}`;

  const host = location.hostname;
  $('#apps').innerHTML = s.apps.length ? `<table><tr><th>App</th><th>Port</th><th>What</th><th></th></tr>${s.apps.map((a) => `<tr><td><span class="dot ${a.up ? 'up' : 'down'}"></span>${esc(a.name)}</td><td class="mono">${a.port}</td><td class="muted">${esc(a.kind || '')}<br><span class="mono" style="font-size:11px">${esc(a.where || '')}</span></td><td>${a.up && String(a.port) !== (location.port || '80') ? `<a href="http://${esc(host)}:${a.port}/" target="_blank" rel="noopener">open ↗</a>` : a.up ? '<span class="muted">you are here</span>' : '<span class="pill bad">down</span>'}</td></tr>`).join('')}</table>` : '<p class="muted">No apps.json found.</p>';

  $('#disks').innerHTML = s.disks.map((d) => { const p = d.used / d.size * 100; return `<div class="row" title="${esc(d.device)} (${esc(d.fstype)})"><span class="lbl">${esc(d.mount)}</span>${bar(p)}<span class="num">${bytes(d.used)} / ${bytes(d.size)}</span></div>`; }).join('')
    + `<div class="muted" style="font-size:12px">${s.disks.map((d) => `${esc(d.device)} → ${esc(d.mount)} (${esc(d.fstype)})`).join('<br>')}</div>`;

  renderProcs(s);

  const dk = s.docker;
  $('#docker').innerHTML = !dk.available ? '<p class="muted">Docker info not available (the dashboard user is not in the docker group, or Docker is not installed).</p>'
    : !dk.containers.length ? '<p class="muted">No containers.</p>'
    : `<table><tr><th>Name</th><th>Image</th><th>State</th><th>Ports</th></tr>${dk.containers.map((c) => `<tr><td><span class="dot ${c.state === 'running' ? 'up' : 'down'}"></span>${esc(c.name)}</td><td class="mono">${esc(c.image)}</td><td>${esc(c.status)}</td><td class="mono" style="font-size:11px">${esc((c.ports || '').replace(/, /g, '\n')).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>`;

  const temps = s.sensors.filter((x) => x.kind === 'temp'), fans = s.sensors.filter((x) => x.kind === 'fan');
  $('#sensors').innerHTML = (temps.length || fans.length) ? temps.map((t) => `<div class="row"><span class="lbl" title="${esc(t.chip)}">${esc(t.label)}</span>${bar(t.value)}<span class="num">${t.value.toFixed(0)}°C</span></div>`).join('')
    + fans.map((f) => `<div class="row"><span class="lbl">${esc(f.chip)} ${esc(f.label)}</span>${bar(f.value / 60)}<span class="num">${f.value} rpm</span></div>`).join('')
    : '<p class="muted">No sensors exposed. Try <code>sudo apt install lm-sensors</code> then <code>sudo sensors-detect</code>.</p>';

  const sv = s.services;
  $('#services').innerHTML = !sv.available ? '<p class="muted">systemctl unavailable</p>'
    : `<div class="bigoct">${sv.running.length}</div><div class="muted">services running</div>`
    + (sv.failed.length ? `<p class="err" style="margin:8px 0 2px">${sv.failed.length} failed:</p>${sv.failed.map((f) => `<div class="mono err" style="font-size:12px">✗ ${esc(f.unit)}</div>`).join('')}<p class="muted" style="font-size:12px">See why: <code>systemctl status ${esc(sv.failed[0].unit)}</code></p>` : '<p style="margin:8px 0 0"><span class="pill ok">no failed units</span></p>')
    + `<details style="margin-top:8px"><summary class="muted" style="cursor:pointer;font-size:12px">show running services</summary><div style="max-height:220px;overflow:auto;font-size:12px;margin-top:6px">${sv.running.map((u) => `<div title="${esc(u.desc)}"><span class="mono">${esc(u.unit.replace(/\.service$/, ''))}</span> <span class="muted">${esc(u.desc)}</span></div>`).join('')}</div></details>`;

  $('#who').innerHTML = (s.users.length ? s.users.map((u) => `<div><b>${esc(u.user)}</b> <span class="muted">on ${esc(u.tty)} since ${esc(u.since)}${u.from ? ' from ' + esc(u.from) : ''}</span></div>`).join('') : '<p class="muted">Nobody logged in right now.</p>')
    + `<p class="muted" style="font-size:12px;margin-top:10px">This dashboard runs as <b>${esc(s.me.user)}</b>, so it can only see what that user may see. <span class="mono">${esc(s.me.id)}</span></p>`;

  $('#sysinfo').innerHTML = `<dl class="kv"><dt>host</dt><dd>${esc(s.hostname)}</dd><dt>os</dt><dd>${esc(s.os)}</dd><dt>kernel</dt><dd>${esc(s.kernel)} (${esc(s.arch)})</dd><dt>packages</dt><dd>${s.packages ? `${s.packages.installed} installed${s.packages.upgradable != null ? ` · <span class="${s.packages.upgradable ? 'pill warn' : 'pill ok'}">${s.packages.upgradable} updates</span>` : ''}` : 'checking…'}</dd><dt>node</dt><dd>${esc(s.node)}</dd></dl>`;

  $('#hostline').innerHTML = `${esc(s.me.user)}@<b style="color:var(--accent)">${esc(s.hostname)}</b> · ${esc(s.os)} · up ${dur(s.uptime)} · load ${s.load[0].toFixed(2)}`;
}
function renderProcs(s) {
  const list = s.processes[procKey] || [];
  $('#procs').innerHTML = `<table><tr><th>PID</th><th>User</th><th>Command</th><th>CPU</th><th>RAM</th><th>Running</th></tr>${list.map((p) => `<tr><td class="mono">${p.pid}</td><td>${esc(p.user)}</td><td class="mono">${esc(p.cmd)}</td><td class="mono">${p.cpu.toFixed(1)}%</td><td class="mono">${bytes(p.rss)}</td><td class="mono muted">${esc(p.elapsed)}</td></tr>`).join('')}</table>`;
}
async function loadLogs() {
  try {
    const l = await api('/api/logs');
    $('#logs').textContent = !l.available ? 'Journal not readable. The installer adds the dashboard user to the systemd-journal group; restart the service after that.' : (l.lines.join('\n') || 'No warnings. Nice.');
  } catch { $('#logs').textContent = 'Could not load logs.'; }
}

// ============================================================ FILE SYSTEM
const fsState = { path: store.get('path', '/'), loaded: false, data: null, sel: null };
const fhs = (p) => window.FHS[p];
function catColor(cat) { return (window.FHS_CATS[cat] || {}).color || 'var(--muted)'; }
function permHTML(mode) {
  if (!mode) return '';
  return `<span class="perm" title="click to decode">${esc(mode[0])}<b class="pu">${esc(mode.slice(1, 4))}</b><b class="pg">${esc(mode.slice(4, 7))}</b><b class="po">${esc(mode.slice(7, 10))}</b></span>`;
}
const ICON = { dir: '📁', file: '📄', link: '🔗', chardev: '⌨', blockdev: '💽', pipe: '⇶', socket: '🔌', other: '?', unknown: '?' };
function nameClass(e) {
  if (e.type === 'dir' || e.targetType === 'dir') return e.type === 'link' ? 't-link' : 't-dir';
  if (e.type === 'link') return 't-link';
  if (e.type === 'chardev' || e.type === 'blockdev') return 't-dev';
  if (e.type === 'file' && /x/.test((e.mode || '').slice(1))) return 't-exec';
  if (e.type !== 'file') return 't-other';
  return '';
}
function explainEntry(e) {
  const map = { chardev: 'character device: hardware you read/write one stream of bytes at a time (terminals, serial ports, /dev/null)', blockdev: 'block device: a disk or partition', pipe: 'named pipe (FIFO): one program writes, another reads', socket: 'socket: a door for programs to talk to each other', link: 'symbolic link: a shortcut pointing somewhere else' };
  return map[e.type] || '';
}
async function openDir(p, opts = {}) {
  fsState.path = p; store.set('path', p); fsState.loaded = true;
  $('#gopath').value = p;
  renderCrumbs(p);
  $('#lstable').innerHTML = '<tr><td class="muted">loading…</td></tr>';
  let d;
  try { d = await api('/api/fs?path=' + encodeURIComponent(p)); } catch (e) { $('#lstable').innerHTML = `<tr><td class="err">Could not reach Terminus Lab (${esc(e.message)})</td></tr>`; return; }
  fsState.data = d;
  if (d.path !== p) { fsState.path = d.path; renderCrumbs(d.path); }
  renderAbout(d);
  renderList(d);
  if (d.self) renderPerm(d.self);
  if (!opts.fromTree) revealInTree(d.path);
}
function renderCrumbs(p) {
  const parts = p.split('/').filter(Boolean);
  let acc = '';
  $('#crumbs').innerHTML = `<a data-p="/">/</a>` + parts.map((x, i) => { acc += '/' + x; return `${i ? '<span class="sep">/</span>' : ''}<a data-p="${esc(acc)}">${esc(x)}</a>`; }).join('');
  $$('#crumbs a').forEach((a) => a.addEventListener('click', () => openDir(a.dataset.p)));
}
function nearestFhs(p) {
  let q = p;
  while (q && !fhs(q)) { if (q === '/') break; q = q.replace(/\/[^/]*$/, '') || '/'; }
  return fhs(q) ? { key: q, ...fhs(q) } : null;
}
function renderAbout(d) {
  const exact = fhs(d.path), near = nearestFhs(d.path);
  const k = exact || near;
  const cat = k ? window.FHS_CATS[k.cat] : null;
  let html = `<div class="title"><span class="mono">${esc(d.path)}</span>${cat ? `<span class="catpill" style="background:${catColor(k.cat)}">${esc(cat.label)}</span>` : ''}</div>`;
  if (exact) html += `<p><b>${esc(exact.title)}.</b> ${esc(exact.text)}</p>${exact.tip ? `<p class="muted">💡 ${esc(exact.tip)}</p>` : ''}`;
  else if (near) html += `<p class="muted">Inside <b class="mono">${esc(near.key)}</b>: ${esc(near.title)}. ${esc(near.text)}</p>`;
  if (/^\/proc\/\d+$/.test(d.path)) html += `<p>This is a <b>running process</b>. Its number is the PID. Open <span class="mono">status</span> to see its name and memory, or <span class="mono">cwd</span> / <span class="mono">exe</span> links (if allowed).</p>`;
  if (d.error) html += `<p class="err">${d.error === 'EACCES' ? '🔒 Permission denied. This folder is not readable by the dashboard user. That is Linux permissions doing their job: look at the owner and the rwx bits on the right.' : esc(d.error)}</p>`;
  html += `<p class="muted" style="font-size:12px">Same thing in a terminal: <code>ls -la ${esc(shq(d.path))}</code> · <code>cd ${esc(shq(d.path))}</code></p>`;
  if (!/^\/(proc|sys|dev|run)?$/.test(d.path) && !/^\/(proc|sys|dev|run)\//.test(d.path)) html += `<button class="btn ghost" id="duBtn" style="font-size:12px;padding:3px 10px">measure folder size (du)</button> <span id="duOut" class="mono" style="font-size:12px"></span>`;
  $('#about').innerHTML = html;
  $('#about').style.borderLeftColor = k ? catColor(k.cat) : 'var(--accent)';
  const b = $('#duBtn');
  if (b) b.addEventListener('click', async () => {
    $('#duOut').textContent = 'measuring…';
    const r = await api('/api/du?path=' + encodeURIComponent(d.path)).catch(() => ({ error: 'failed' }));
    $('#duOut').innerHTML = r.error ? `<span class="err">${esc(r.error)}</span>` : `${bytes(r.bytes)} <span class="muted">(<code>du -sh ${esc(shq(d.path))}</code>)</span>`;
  });
}
function shq(p) { return /^[\w./+-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`; }
function renderList(d) {
  const showHidden = $('#showHidden').checked;
  const rows = (d.entries || []).filter((e) => showHidden || !e.name.startsWith('.'));
  $('#listcount').textContent = d.entries ? `${rows.length} items${d.truncated ? ` (first ${d.entries.length} of ${d.total})` : ''}` : '';
  const up = d.path !== '/' ? `<tr class="clickable" data-up="1"><td></td><td></td><td></td><td></td><td></td><td class="t-dir"><span class="ico">↰</span>..</td></tr>` : '';
  $('#lstable').innerHTML = `<tr><th>Permissions</th><th>Owner</th><th>Group</th><th style="text-align:right">Size</th><th>Modified</th><th>Name</th></tr>` + up + rows.map((e, i) => {
    const k = fhs(e.path);
    const dot = k ? `<span class="sw" style="background:${catColor(k.cat)}" title="${esc(k.title)}"></span>` : '';
    return `<tr class="clickable" data-i="${i}"><td>${permHTML(e.mode)}</td><td>${esc(e.owner || '')}</td><td>${esc(e.group || '')}</td><td style="text-align:right">${e.type === 'dir' ? '<span class="muted">–</span>' : bytes(e.size)}</td><td class="muted">${e.mtime ? ago(e.mtime) : ''}</td><td>${dot}<span class="ico">${ICON[e.type] || '?'}</span><span class="${nameClass(e)}">${esc(e.name)}</span>${e.type === 'link' ? ` <span class="muted">→ ${esc(e.target || '?')}${e.targetType === 'broken' ? ' <span class="err">(broken)</span>' : ''}</span>` : ''}${k ? ` <span class="muted" style="font-family:var(--font)">— ${esc(k.title)}</span>` : ''}</td></tr>`;
  }).join('');
  $$('#lstable tr.clickable').forEach((tr) => tr.addEventListener('click', (ev) => {
    if (tr.dataset.up) return openDir(d.path.replace(/\/[^/]+$/, '') || '/');
    const e = rows[+tr.dataset.i];
    $$('#lstable tr.sel').forEach((x) => x.classList.remove('sel')); tr.classList.add('sel');
    renderPerm(e);
    if (ev.target.closest('.perm')) return;
    if (e.type === 'dir' || (e.type === 'link' && e.targetType === 'dir')) openDir(e.type === 'link' ? resolveLink(d.path, e.target) : e.path);
    else peek(e);
  }));
}
$('#showHidden').addEventListener('change', () => fsState.data && renderList(fsState.data));
function resolveLink(dir, target) {
  if (!target) return dir;
  const parts = (target.startsWith('/') ? target : dir + '/' + target).split('/');
  const out = [];
  for (const x of parts) { if (!x || x === '.') continue; if (x === '..') out.pop(); else out.push(x); }
  return '/' + out.join('/');
}
$('#goform').addEventListener('submit', (e) => { e.preventDefault(); let p = $('#gopath').value.trim() || '/'; if (p.startsWith('~')) p = '/home'; openDir(p.startsWith('/') ? p : '/' + p); });

async function peek(e) {
  const el = $('#peek');
  const extra = explainEntry(e);
  el.innerHTML = `<h3>File viewer</h3><div class="mono" style="word-break:break-all">${esc(e.path)}</div>${extra ? `<p class="muted">${esc(extra)}</p>` : ''}<p class="muted">loading…</p>`;
  if (e.type !== 'file' && e.type !== 'link') { el.querySelector('p:last-child').remove(); return; }
  const r = await api('/api/peek?path=' + encodeURIComponent(e.type === 'link' ? resolveLink(fsState.path, e.target) : e.path)).catch((x) => ({ error: x.message }));
  let body = '';
  if (r.denied) body = `<p class="denied">🛡 ${esc(r.denied)}</p>`;
  else if (r.error) body = `<p class="err">${r.error === 'EACCES' ? '🔒 Permission denied: the dashboard user cannot read this file. In a terminal you would need <code>sudo</code>.' : esc(r.error)}</p>`;
  else {
    body = `<div class="kind">type: <b>${esc(r.kind || '?')}</b> · ${r.size ? bytes(r.size) : 'size 0 (virtual file, made up on the fly)'}</div>`;
    if (r.binary) body += `<p class="muted" style="font-size:12px">Binary file, so here are the first bytes as hex (like <code>xxd ${esc(shq(r.path))} | head</code>). The text on the right shows printable characters.</p><pre>${esc(r.hex)}</pre>`;
    else body += `<pre>${esc(r.text)}</pre>${r.truncated ? '<p class="muted">…only the first 64 KB is shown</p>' : ''}`;
    body += `<p class="muted" style="font-size:12px">In a terminal: <code>less ${esc(shq(r.path))}</code></p>`;
  }
  el.innerHTML = `<h3>File viewer</h3><div class="mono" style="word-break:break-all;margin-bottom:6px">${esc(e.path)}</div>${body}`;
}

// permission decoder: interactive chmod teacher
function renderPerm(e) {
  const mode = e.mode || '----------';
  const bits = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => mode[i] !== '-' && mode[i] !== 'S' && mode[i] !== 'T');
  const special = { suid: /[sS]/.test(mode[3]), sgid: /[sS]/.test(mode[6]), sticky: /[tT]/.test(mode[9]) };
  const el = $('#permcard');
  function draw() {
    const oct = [0, 3, 6].map((o) => (bits[o] ? 4 : 0) + (bits[o + 1] ? 2 : 0) + (bits[o + 2] ? 1 : 0)).join('');
    const str = [0, 3, 6].map((o) => (bits[o] ? 'r' : '-') + (bits[o + 1] ? 'w' : '-') + (bits[o + 2] ? 'x' : '-')).join('');
    const isDir = mode[0] === 'd';
    const who = [['owner', e.owner, 'pu'], ['group', e.group, 'pg'], ['others', 'everyone else', 'po']];
    el.innerHTML = `<h3>Permissions decoder</h3>
      <div class="mono" style="word-break:break-all">${esc(e.name)}</div>
      <div style="display:flex;gap:16px;align-items:baseline;margin:6px 0"><span class="bigoct">${oct}</span><span class="mono" style="font-size:16px">${mode[0]}<span class="pu">${str.slice(0, 3)}</span><span class="pg">${str.slice(3, 6)}</span><span class="po">${str.slice(6)}</span></span></div>
      <div class="pgrid"><span></span><span class="h">read 4</span><span class="h">write 2</span><span class="h">${isDir ? 'enter 1' : 'run 1'}</span><span class="h">=</span>
      ${who.map(([w, name, c], r) => `<span class="who"><b class="${c}">${w}</b><br><span class="muted" style="font-size:11px">${esc(name || '')}</span></span>${[0, 1, 2].map((b) => `<label><input type="checkbox" data-b="${r * 3 + b}" ${bits[r * 3 + b] ? 'checked' : ''}></label>`).join('')}<span class="oct">${oct[r]}</span>`).join('')}</div>
      <p class="muted" style="font-size:12px;margin-top:8px">${isDir ? 'For folders: <b>r</b> lists names, <b>w</b> creates/deletes inside, <b>x</b> lets you enter (cd).' : 'For files: <b>r</b> read, <b>w</b> change, <b>x</b> run it as a program.'}
      ${special.suid ? '<br><b class="pt">setuid</b>: runs as the file owner (e.g. passwd runs as root).' : ''}${special.sgid ? '<br><b class="pt">setgid</b>: runs as / inherits the group.' : ''}${special.sticky ? '<br><b class="pt">sticky bit</b>: people can only delete their own files here.' : ''}</p>
      <p style="font-size:12px;margin:6px 0 0">Tick the boxes to experiment. The command would be <code>chmod ${oct} ${esc(shq(e.name))}</code> <span class="muted">(this page never changes anything)</span></p>`;
    $$('input[data-b]', el).forEach((cb) => cb.addEventListener('change', () => { bits[+cb.dataset.b] = cb.checked; draw(); }));
  }
  draw();
}

// lazy tree in the sidebar
const treeCache = new Map();
async function treeChildren(p) {
  if (treeCache.has(p)) return treeCache.get(p);
  const d = await api('/api/fs?path=' + encodeURIComponent(p)).catch(() => ({ entries: [] }));
  const kids = (d.entries || []).filter((e) => e.type === 'dir' || (e.type === 'link' && e.targetType === 'dir' && p === '/'));
  treeCache.set(p, kids); return kids;
}
function treeNode(e, depth) {
  const li = document.createElement('li');
  const k = fhs(e.path);
  li.dataset.path = e.path;
  li.innerHTML = `<span class="tw">${e.type === 'link' ? '↪' : '▸'}</span><span class="tn"${k ? ` style="color:${catColor(k.cat)}"` : ''} title="${esc(k ? k.title : e.path)}">${esc(e.name)}</span>`;
  const tw = li.firstChild, tn = li.children[1];
  tw.addEventListener('click', () => toggleNode(li, e));
  tn.addEventListener('click', () => { openDir(e.type === 'link' ? resolveLink('/', e.target) : e.path, { fromTree: true }); markTree(e.path); if (!li.querySelector('ul')) toggleNode(li, e); });
  return li;
}
async function toggleNode(li, e) {
  if (e.type === 'link') return;
  const ul = li.querySelector('ul');
  if (ul) { ul.remove(); li.firstChild.textContent = '▸'; return; }
  li.firstChild.textContent = '▾';
  const kids = await treeChildren(e.path);
  const nu = document.createElement('ul');
  kids.slice(0, 400).forEach((k) => nu.appendChild(treeNode(k)));
  if (!kids.length) nu.innerHTML = '<li class="muted">(no subfolders or no access)</li>';
  li.appendChild(nu);
}
async function buildTree() {
  const kids = await treeChildren('/');
  const ul = document.createElement('ul');
  const rootLi = document.createElement('li'); rootLi.dataset.path = '/';
  rootLi.innerHTML = `<span class="tw">▾</span><span class="tn">/</span>`;
  rootLi.children[1].addEventListener('click', () => { openDir('/', { fromTree: true }); markTree('/'); });
  const inner = document.createElement('ul');
  kids.forEach((k) => inner.appendChild(treeNode(k)));
  rootLi.appendChild(inner); ul.appendChild(rootLi);
  $('#tree').innerHTML = ''; $('#tree').appendChild(ul);
  revealInTree(fsState.path);
}
async function revealInTree(p) {
  if (!$('#tree ul')) return;
  const parts = p.split('/').filter(Boolean);
  let acc = '';
  for (const part of parts) {
    acc += '/' + part;
    const li = $$('#tree li').find((x) => x.dataset.path === acc);
    if (!li) break;
    if (!li.querySelector('ul') && acc !== p) await toggleNode(li, { path: acc, type: 'dir' });
  }
  markTree(p);
}
function markTree(p) {
  $$('#tree .tn.cur').forEach((x) => x.classList.remove('cur'));
  const li = $$('#tree li').find((x) => x.dataset.path === p);
  if (li) { li.children[1].classList.add('cur'); li.children[1].scrollIntoView({ block: 'nearest' }); }
}
function buildLegend() {
  const tops = Object.entries(window.FHS).filter(([p]) => /^\/[^/]+$/.test(p));
  $('#legend').innerHTML = Object.entries(window.FHS_CATS).filter(([k]) => k !== 'root').map(([k, c]) => {
    const dirs = tops.filter(([, v]) => v.cat === k).map(([p]) => `<a class="mono" data-p="${esc(p)}" style="cursor:pointer;color:${c.color}">${esc(p)}</a>`).join(' ');
    return dirs ? `<div class="lg"><span class="sw" style="background:${c.color}"></span><span><b>${esc(c.label)}</b><br>${dirs}</span></div>` : '';
  }).join('');
  $$('#legend a').forEach((a) => a.addEventListener('click', () => openDir(a.dataset.p)));
  const tour = ['/etc', '/etc/os-release', '/etc/passwd', '/home', '/opt', '/var/log', '/proc', '/proc/meminfo', '/proc/cpuinfo', '/sys/class/hwmon', '/dev', '/tmp', '/usr/bin', '/boot', '/etc/systemd/system'];
  $('#tour').innerHTML = tour.map((p) => `<button data-p="${p}">${p}</button>`).join('');
  $$('#tour button').forEach((b) => b.addEventListener('click', () => {
    const p = b.dataset.p;
    if (/\/(os-release|passwd|meminfo|cpuinfo)$/.test(p)) { const dir = p.replace(/\/[^/]+$/, ''); openDir(dir).then(() => peek({ path: p, name: p.split('/').pop(), type: 'file' })); }
    else openDir(p);
  }));
}

// ============================================================ NETWORK
function ifUp(i) { return i.state ? (i.state === 'UP' || i.state === 'UNKNOWN') : i.addrs.length > 0; }
function ifaceKind(n) {
  if (n === 'lo') return ['loopback', 'Talks to itself. 127.0.0.1 always means "this machine".'];
  if (/^(eth|enp|eno|ens)/.test(n)) return ['wired ethernet', 'The network cable port.'];
  if (/^(wlan|wlp|wlo)/.test(n)) return ['Wi-Fi', 'The wireless card.'];
  if (/^tailscale/.test(n)) return ['Tailscale VPN', 'Your private tailnet (100.x.y.z addresses).'];
  if (n === 'docker0') return ['Docker bridge', 'A virtual switch that Docker containers plug into.'];
  if (/^br-/.test(n)) return ['Docker network', 'A user-defined Docker network (from docker compose).'];
  if (/^veth/.test(n)) return ['container cable', 'A virtual cable from one container to a Docker bridge.'];
  if (/^(wg)/.test(n)) return ['WireGuard', 'VPN tunnel.'];
  return ['interface', ''];
}
function renderNet(s) {
  renderNetMap(s);
  $('#ifaces').innerHTML = `<table><tr><th>Name</th><th>Kind</th><th>Addresses</th><th>Traffic</th></tr>${s.net.interfaces.filter((i) => !/^veth/.test(i.name)).map((i) => {
    const [kind, help] = ifaceKind(i.name);
    return `<tr><td class="mono"><span class="dot ${ifUp(i) ? 'up' : 'down'}"></span>${esc(i.name)}</td><td title="${esc(help)}">${esc(kind)}<br><span class="muted" style="font-size:11px">${esc(help)}</span></td><td class="mono" style="font-size:12px">${i.addrs.map((a) => esc(a.cidr || a.address)).join('<br>')}${i.mac && i.mac !== '00:00:00:00:00:00' ? `<br><span class="muted">mac ${esc(i.mac)}</span>` : ''}${i.wifi ? `<br><span class="muted">signal ${i.wifi.signalDbm} dBm</span>` : ''}</td><td class="mono" style="font-size:12px">${i.rates ? `▼ ${rate(i.rates.rxRate)}<br>▲ ${rate(i.rates.txRate)}` : ''}</td></tr>`;
  }).join('')}</table>
  <p class="muted" style="font-size:12px">${s.net.interfaces.filter((i) => /^veth/.test(i.name)).length} container cables (veth) hidden. Gateway: <b class="mono">${esc(s.net.gateway ? s.net.gateway.ip : '?')}</b> · DNS: <b class="mono">${esc(s.net.dns.join(', ') || '?')}</b></p>`;

  $('#ports').innerHTML = `<table><tr><th>Port</th><th>Proto</th><th>Listening on</th><th>What it is</th></tr>${s.listening.map((l) => {
    const known = window.PORTS[l.port];
    const where = l.addr === '0.0.0.0' || l.addr === '*' ? 'all IPv4 (LAN + Tailscale)' : l.addr === '::' ? 'all IPv6 (and often IPv4)' : /^127\.|^::1$/.test(l.addr) ? 'this machine only' : l.addr;
    return `<tr><td class="mono"><b>${l.port}</b></td><td>${esc(l.proto)}</td><td class="mono" style="font-size:12px">${esc(l.addr)}<br><span class="muted">${esc(where)}</span></td><td>${known ? `<b>${esc(known[0])}</b> <span class="muted">${esc(known[1])}</span>` : `<span class="muted">${esc(l.process || 'unknown')}</span>`}${l.process && known ? ` <span class="muted mono">(${esc(l.process)})</span>` : ''}</td></tr>`;
  }).join('')}</table>`;

  const ts = s.net.tailscale;
  $('#tsinfo').innerHTML = !ts.available ? '<p class="muted">Tailscale CLI not available to the dashboard user.</p>'
    : `<dl class="kv"><dt>state</dt><dd>${esc(ts.state)}</dd><dt>this machine</dt><dd>${esc(ts.self.name)} · ${esc(ts.self.ip)}</dd><dt>tailnet</dt><dd>${esc(ts.tailnet || '')}</dd></dl>
      <table style="margin-top:8px"><tr><th>Peer</th><th>IP</th><th>OS</th></tr>${ts.peers.map((p) => `<tr><td><span class="dot ${p.online ? 'up' : ''}"></span>${esc(p.name)}</td><td class="mono">${esc(p.ip)}</td><td>${esc(p.os)}</td></tr>`).join('')}</table>
      <p class="muted" style="font-size:12px">Friends on your tailnet can open <span class="mono">http://${esc(ts.self.ip)}:8081</span> to play Pond Drop. No router ports needed.</p>`;

  if (!$('#subnet').dataset.init) {
    const lan = s.net.interfaces.flatMap((i) => i.addrs.filter((a) => a.family === 'IPv4' && !a.internal && !/^100\./.test(a.address) && !/^172\.(1[7-9]|2\d|3[01])\./.test(a.address)).map((a) => a.cidr))[0] || '192.168.1.37/24';
    $('#subnet').dataset.init = 1;
    $('#subnet').innerHTML = `<form class="subform" id="subForm"><input id="subIn" value="${esc(lan)}" spellcheck="false"><button class="btn">Calculate</button></form><div id="subOut"></div>`;
    $('#subForm').addEventListener('submit', (e) => { e.preventDefault(); calcSubnet($('#subIn').value); });
    calcSubnet(lan);
  }
}
function calcSubnet(v) {
  const m = v.trim().match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)(?:\/(\d+))?$/);
  const out = $('#subOut');
  if (!m || m.slice(1, 5).some((x) => +x > 255) || (m[5] && +m[5] > 32)) { out.innerHTML = '<p class="err">Type something like 192.168.1.37/24</p>'; return; }
  const ip = ((+m[1] << 24) >>> 0) + (+m[2] << 16) + (+m[3] << 8) + +m[4];
  const pre = m[5] == null ? 24 : +m[5];
  const mask = pre === 0 ? 0 : (0xffffffff << (32 - pre)) >>> 0;
  const net = (ip & mask) >>> 0, bc = (net | (~mask >>> 0)) >>> 0;
  const d = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
  const hosts = pre >= 31 ? 2 ** (32 - pre) : 2 ** (32 - pre) - 2;
  const bin = ip.toString(2).padStart(32, '0');
  const bits = bin.split('').map((b, i) => `<span class="${i < pre ? 'n' : 'h'}">${b}</span>${i % 8 === 7 && i < 31 ? ' . ' : ''}`).join('');
  out.innerHTML = `<div class="bits">${bits}</div><p class="muted" style="font-size:12px;margin:2px 0 8px"><span style="color:var(--accent)">■</span> ${pre} network bits &nbsp; <span style="color:var(--warn)">■</span> ${32 - pre} host bits</p>
    <dl class="kv"><dt>network</dt><dd>${d(net)}/${pre}</dd><dt>netmask</dt><dd>${d(mask)}</dd><dt>first host</dt><dd>${pre >= 31 ? d(net) : d(net + 1)}</dd><dt>last host</dt><dd>${pre >= 31 ? d(bc) : d(bc - 1)}</dd><dt>broadcast</dt><dd>${d(bc)}</dd><dt>usable hosts</dt><dd>${hosts.toLocaleString()}</dd><dt>private?</dt><dd>${/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(d(ip)) ? 'yes: private LAN range, not reachable from the internet' : /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(d(ip)) ? 'CGNAT range (Tailscale uses this)' : /^127\./.test(d(ip)) ? 'loopback' : 'public'}</dd></dl>
    <p class="muted" style="font-size:12px">Every device from ${pre >= 31 ? d(net) : d(net + 1)} to ${pre >= 31 ? d(bc) : d(bc - 1)} is on the same local network and can talk directly. Anything else goes through the gateway.</p>`;
}
function renderNetMap(s) {
  const el = $('#netmap');
  if (!el || !s) return;
  const ifs = s.net.interfaces.filter((i) => !/^(veth|lo)/.test(i.name));
  const gw = s.net.gateway, ts = s.net.tailscale;
  const W = 1100, colX = { inet: 20, router: 200, host: 420, ports: 800 };
  const portsShown = s.listening.filter((l) => !/^127\.|^::1$/.test(l.addr) && l.port < 50000);
  const uniq = [...new Map(portsShown.map((p) => [p.port, p])).values()].slice(0, 14);
  const ifH = 44, hostTop = 50;
  const hostH = Math.max(140, 60 + ifs.length * (ifH + 8));
  const portsH = uniq.length * 30;
  const peers = ts.available ? ts.peers.slice(0, 8) : [];
  const H = Math.max(hostTop + hostH, 40 + portsH) + (peers.length ? 150 : 30);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Network diagram">`;
  // internet + router
  const ry = hostTop + 40;
  svg += `<rect class="box" x="${colX.inet}" y="${ry}" width="130" height="56" rx="28"/><text x="${colX.inet + 65}" y="${ry + 26}" text-anchor="middle">Internet</text><text class="sub" x="${colX.inet + 65}" y="${ry + 42}" text-anchor="middle">the world</text>`;
  svg += `<rect class="box" x="${colX.router}" y="${ry}" width="150" height="56" rx="6"/><text x="${colX.router + 75}" y="${ry + 24}" text-anchor="middle">Router / gateway</text><text class="sub" x="${colX.router + 75}" y="${ry + 42}" text-anchor="middle">${esc(gw ? gw.ip : '?')}</text>`;
  svg += `<path class="wire" d="M${colX.inet + 130},${ry + 28} L${colX.router},${ry + 28}"/>`;
  // host
  svg += `<rect class="box hl" x="${colX.host}" y="${hostTop}" width="280" height="${hostH}" rx="8"/><text x="${colX.host + 14}" y="${hostTop + 22}" style="font-weight:700;fill:var(--accent)">${esc(s.hostname)}</text><text class="sub" x="${colX.host + 14}" y="${hostTop + 38}">${esc(s.os)}</text>`;
  const ifPos = {};
  ifs.forEach((i, k) => {
    const y = hostTop + 52 + k * (ifH + 8);
    const v4 = i.addrs.find((a) => a.family === 'IPv4');
    const up = ifUp(i);
    ifPos[i.name] = y + ifH / 2;
    svg += `<rect class="box" x="${colX.host + 12}" y="${y}" width="256" height="${ifH}" rx="4"/><text x="${colX.host + 24}" y="${y + 18}">${esc(i.name)} <tspan class="sub">${esc(ifaceKind(i.name)[0])}</tspan></text><text class="sub" x="${colX.host + 24}" y="${y + 34}">${esc(v4 ? v4.cidr : up ? 'no IPv4' : 'down')}${i.rates ? ` · ▼${esc(rate(i.rates.rxRate))}` : ''}</text>`;
  });
  if (gw && ifPos[gw.iface] != null) svg += `<path class="wire" d="M${colX.router + 150},${ry + 28} C${colX.router + 200},${ry + 28} ${colX.host - 40},${ifPos[gw.iface]} ${colX.host + 12},${ifPos[gw.iface]}"/>`;
  // ports
  const py0 = Math.max(20, hostTop + hostH / 2 - portsH / 2);
  svg += `<text class="sub" x="${colX.ports}" y="${py0 - 8}">listening ports (doors into Terminus)</text>`;
  uniq.forEach((p, k) => {
    const y = py0 + k * 30;
    const known = window.PORTS[p.port];
    const appUp = s.apps.find((a) => a.port === p.port);
    svg += `<rect class="box${appUp ? ' hl' : ''}" x="${colX.ports}" y="${y}" width="280" height="24" rx="4"/><text x="${colX.ports + 10}" y="${y + 16}"><tspan style="font-weight:700">:${p.port}</tspan> <tspan class="sub">${esc(p.proto)}</tspan> ${esc(known ? known[0] : p.process || '')}</text>`;
    svg += `<path class="wire${appUp ? '' : ' dead'}" d="M${colX.host + 280},${hostTop + hostH / 2} C${colX.host + 330},${hostTop + hostH / 2} ${colX.ports - 50},${y + 12} ${colX.ports},${y + 12}"/>`;
  });
  // tailscale peers
  if (peers.length && ifPos.tailscale0 != null) {
    const ty = hostTop + hostH + 60;
    svg += `<text class="sub" x="${colX.inet}" y="${ty - 14}">tailnet ${esc(ts.tailnet || '')} — WireGuard tunnels over the internet, no open router ports</text>`;
    const pw = 128, gap = 10;
    peers.forEach((p, k) => {
      const x = colX.inet + k * (pw + gap);
      svg += `<rect class="box${p.online ? ' hl' : ''}" x="${x}" y="${ty}" width="${pw}" height="44" rx="6" style="${p.online ? 'stroke:var(--accent2)' : ''}"/><text x="${x + 8}" y="${ty + 18}">${esc((p.name || '').slice(0, 14))}</text><text class="sub" x="${x + 8}" y="${ty + 34}">${esc(p.ip || '')}</text>`;
      svg += `<path class="wire ts${p.online ? '' : ' dead'}" d="M${x + pw / 2},${ty} C${x + pw / 2},${ty - 40} ${colX.host - 30},${ifPos.tailscale0} ${colX.host + 12},${ifPos.tailscale0}"/>`;
    });
  }
  svg += '</svg>';
  el.innerHTML = svg;
}

// ============================================================ TERMINALS
// Real terminals right here in the dashboard. The dashboard passes them to the Terminus Console
// helper (runs as you, asks for your password) and only for visitors on your tailnet.
const TERM = { state: null, tabs: [], cur: null, devs: [] };
const TVALID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
async function termCheck(s) {
  const c = s.console || { installed: false };
  if (!c.installed) return 'notinstalled';
  try {
    const r = await fetch('/term/api/session', { cache: 'no-store' });
    if (r.status === 403) return 'offtailnet';
    if (r.status === 404) return 'notinstalled';
    if (r.status === 502) return 'notrunning';
    const j = await r.json();
    return j.authed ? 'ready' : 'login';
  } catch { return 'notrunning'; }
}
async function renderTerm(s) {
  if (TERM.busy) return; TERM.busy = true;
  let st; try { st = await termCheck(s); } finally { TERM.busy = false; }
  if (st === TERM.state) { if (st === 'ready') termLoadDevices(); return; }
  TERM.state = st;
  const body = $('#termbody'), ts = s.net.tailscale || {};
  $('#termstat').textContent = st === 'ready' ? '· tailnet only · password protected' : '';
  $('#termtools').innerHTML = st === 'ready' ? '<button id="tSignout" title="Sign out of the terminals">sign out</button>' : '';
  if (st === 'notinstalled') {
    body.innerHTML = `<p>Real terminal windows for Terminus and every device on your tailnet (the Cardputer, Proxmox, your iMac…), right here.</p>
      <ul class="steps2"><li>Works only when you've opened this dashboard over <b>Tailscale</b></li><li>Asks for a <b>password</b> before any terminal opens</li><li>Windows keep running when you close them, so you can pick up from any device</li><li>Asks your username on each device the first time, and offers to set up an SSH key so you won't need passwords after that</li></ul>
      <p style="margin-top:14px">To turn it on, run this on Terminus once (it asks you to choose a password):</p>
      <pre>cd ~/terminus-lab && git pull && sudo ./console/install-console.sh</pre>`;
  } else if (st === 'notrunning') {
    body.innerHTML = `<p class="err">The terminal helper isn't running.</p><pre>sudo systemctl restart terminus-console\njournalctl -u terminus-console -n 30</pre>`;
  } else if (st === 'offtailnet') {
    const port = location.port || '80', host = ts.self && ts.self.name ? ts.self.name.toLowerCase() : s.hostname.toLowerCase();
    body.innerHTML = `<p>For safety, terminals only open when you reach this dashboard over <b>Tailscale</b>. You opened it as <b class="mono">${esc(location.hostname)}</b>, which is your home network.</p>
      <p><a class="btn" href="http://${esc(host)}:${esc(port)}/#tab=term">open the dashboard via Tailscale</a> ${ts.self && ts.self.ip ? `<a class="btn ghost" href="http://${esc(ts.self.ip)}:${esc(port)}/#tab=term">or http://${esc(ts.self.ip)}:${esc(port)}</a>` : ''}</p>
      <p class="muted" style="font-size:12px">Tailscale must be switched on for this device.</p>`;
  } else if (st === 'login') {
    body.innerHTML = `<form class="tlogin" id="tLogin"><div class="tl-title">&gt;_ Sign in to the terminals</div><p class="muted">The password you chose when you turned terminals on.</p>
      <input type="password" id="tPw" placeholder="password" autocomplete="current-password"><button class="btn">Sign in</button><div class="err" id="tErr"></div></form>`;
    $('#tPw').focus();
    $('#tLogin').addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await fetch('/term/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('#tPw').value }) }).catch(() => null);
      if (r && r.ok) { TERM.state = null; renderTerm(window.lastSys); return; }
      const j = r ? await r.json().catch(() => ({})) : {};
      $('#tErr').textContent = j.error || 'Could not reach the terminal helper.';
      $('#tPw').select();
    });
  } else if (st === 'ready') {
    body.innerHTML = `<div class="tlayout">
      <aside class="tside">
        <button class="tdev" data-t="terminus" data-l="Terminus"><span class="dot up"></span><span><b>Terminus</b> <span class="muted">this server</span></span><span class="muted">shell</span></button>
        <div class="th">Your tailnet</div><div id="tDevs"><p class="muted">loading…</p></div>
        <div class="th">Something else</div>
        <form class="tother" id="tOther"><input id="tOtherIn" placeholder="name or IP" spellcheck="false" autocomplete="off"><button class="btn sm">ssh</button></form>
        <p class="tnote">Close a window and it keeps running: open the same device again to pick up where you left off. Type <code>exit</code> to really end one.</p>
      </aside>
      <div class="tmain">
        <div class="ttabs" id="tTabs"><span class="ttools"><button id="tAsk" title="Ask for the username again on this device">change user</button><button id="tRe" title="Reconnect this window">↻ reconnect</button><button id="tPop" title="Open this terminal in its own browser tab">⤢ pop out</button></span></div>
        <div class="tframes" id="tFrames"><div class="tempty" id="tEmpty">Pick a device on the left.<br><b>Terminus</b> gives you a shell right here on the server.<br>Tailnet devices open with <b>ssh</b>. The first time, it asks your username and offers to set up a key so you won't need a password again.</div></div>
      </div></div>`;
    TERM.tabs = []; TERM.cur = null;
    $('.tdev[data-t="terminus"]').addEventListener('click', () => termOpen('terminus', 'Terminus'));
    $('#tOther').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#tOtherIn').value.trim(); if (v) { termOpen(v, v); $('#tOtherIn').value = ''; } });
    $('#tAsk').addEventListener('click', () => { if (TERM.cur && TERM.cur.t !== 'terminus') termOpen(TERM.cur.t, TERM.cur.l, true); });
    $('#tRe').addEventListener('click', () => { if (TERM.cur) TERM.cur.frame.src = termUrl(TERM.cur.t); });
    $('#tPop').addEventListener('click', () => { if (TERM.cur) window.open(termUrl(TERM.cur.t), '_blank'); });
    $('#tSignout').addEventListener('click', async () => { await fetch('/term/api/logout', { method: 'POST' }).catch(() => {}); TERM.state = null; renderTerm(window.lastSys); });
    termLoadDevices();
    for (const [t, l] of store.get('term.open', [])) termOpen(t, l, false, true);
    const c = TERM.tabs.find((x) => x.t === store.get('term.cur', null)); if (c) termShow(c);
  }
}
const termUrl = (t, ask) => '/term/tty/' + (t === 'terminus' && !ask ? '' : '?' + [t === 'terminus' ? null : t, ask ? 'ask' : null].filter(Boolean).map((a) => 'arg=' + encodeURIComponent(a)).join('&'));
function termOpen(t, label, ask, quiet) {
  if (!TVALID.test(t)) { if (!quiet) toast('That isn\'t a device name or IP'); return; }
  let tab = TERM.tabs.find((x) => x.t === t);
  if (tab && ask) tab.frame.src = termUrl(t, true);
  if (!tab) {
    const frame = document.createElement('iframe');
    frame.src = termUrl(t, ask); frame.title = 'Terminal: ' + (label || t); frame.setAttribute('allow', 'clipboard-read; clipboard-write');
    $('#tFrames').appendChild(frame);
    const el = document.createElement('div'); el.className = 'ttab';
    el.innerHTML = `<b>${esc(label || t)}</b><span class="x" title="Close this window (its session keeps running)">✕</span>`;
    $('#tTabs').insertBefore(el, $('#tTabs .ttools'));
    tab = { t, l: label || t, frame, el };
    el.addEventListener('click', (e) => { if (e.target.classList.contains('x')) termClose(tab); else termShow(tab); });
    TERM.tabs.push(tab);
  }
  termShow(tab);
}
function termShow(tab) {
  TERM.cur = tab;
  TERM.tabs.forEach((x) => { x.el.classList.toggle('on', x === tab); x.frame.classList.toggle('on', x === tab); });
  const e = $('#tEmpty'); if (e) e.style.display = tab ? 'none' : '';
  if (tab) setTimeout(() => { try { tab.frame.contentWindow.focus(); } catch {} }, 60);
  store.set('term.open', TERM.tabs.map((x) => [x.t, x.l])); store.set('term.cur', tab ? tab.t : null);
}
function termClose(tab) { tab.frame.remove(); tab.el.remove(); TERM.tabs.splice(TERM.tabs.indexOf(tab), 1); termShow(TERM.tabs[TERM.tabs.length - 1] || null); }
async function termLoadDevices() {
  if (termLoadDevices.t && Date.now() - termLoadDevices.t < 30000) return;
  termLoadDevices.t = Date.now();
  const r = await fetch('/term/api/devices', { cache: 'no-store' }).catch(() => null);
  if (!r || r.status === 401) { TERM.state = null; return; }
  const d = await r.json();
  const box = $('#tDevs'); if (!box) return;
  box.innerHTML = !d.tailscale ? '<p class="muted">Tailscale status isn\'t available.</p>' : d.devices.map((x) => `<button class="tdev${x.online ? '' : ' off'}" data-t="${esc(x.target)}" data-l="${esc(x.name)}" title="ssh ${esc(x.target)} (${esc(x.ip || '')})"><span class="dot${x.online ? ' up' : ''}"></span><span><b>${esc(x.name)}</b></span><span class="muted">${esc(x.os || '')}</span></button>`).join('') || '<p class="muted">No other devices.</p>';
  $$('#tDevs .tdev').forEach((b) => b.addEventListener('click', () => termOpen(b.dataset.t, b.dataset.l)));
}

// ============================================================ LEARN
$$('.sub').forEach((b) => b.addEventListener('click', () => {
  $$('.sub').forEach((x) => x.classList.toggle('on', x === b));
  $$('.subpanel').forEach((p) => p.classList.toggle('on', p.id === 'sub-' + b.dataset.sub));
}));
let cmdCat = 'All';
const learned = new Set(store.get('learned', []));
function renderCats() {
  const cats = ['All', ...new Set(window.COMMANDS.map((c) => c[3]))];
  $('#cats').innerHTML = cats.map((c) => `<button class="${c === cmdCat ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`).join('');
  $$('#cats button').forEach((b) => b.addEventListener('click', () => { cmdCat = b.dataset.c; renderCats(); renderCmds(); }));
}
function renderCmds() {
  const q = $('#cmdsearch').value.trim().toLowerCase();
  const list = window.COMMANDS.filter((c) => (cmdCat === 'All' || c[3] === cmdCat) && (!q || c.join(' ').toLowerCase().includes(q)));
  $('#cmds').innerHTML = list.map((c) => {
    const id = c[0];
    return `<div class="card cmd${learned.has(id) ? ' learned' : ''}"><div class="c"><span>${esc(c[0])}</span><span class="risk r${c[4]}">${['safe', 'careful', 'dangerous'][c[4]]}</span></div><div class="d">${esc(c[1])}</div><pre title="click to copy">${esc(c[2])}</pre><div class="foot2"><span>${esc(c[3])} · <a href="#" data-man="${esc(c[0].split(/[\s/|]/)[0])}">man page cmd</a></span><label><input type="checkbox" data-l="${esc(id)}" ${learned.has(id) ? 'checked' : ''}> learned</label></div></div>`;
  }).join('') || '<p class="muted">No matches.</p>';
  $('#learnedCount').textContent = `· ${learned.size} of ${window.COMMANDS.length} learned`;
  $$('#cmds pre').forEach((p) => p.addEventListener('click', () => copy(p.textContent)));
  $$('#cmds [data-man]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); copy('man ' + a.dataset.man); }));
  $$('#cmds [data-l]').forEach((cb) => cb.addEventListener('change', () => { cb.checked ? learned.add(cb.dataset.l) : learned.delete(cb.dataset.l); store.set('learned', [...learned]); renderCmds(); }));
}
$('#cmdsearch').addEventListener('input', renderCmds);
function renderStatic() {
  $('#practices').innerHTML = window.PRACTICES.map(([tag, h, p]) => `<div class="card practice"><div class="tag">${esc(tag)}</div><h4>${esc(h)}</h4><p>${esc(p)}</p></div>`).join('');
  $('#lessons').innerHTML = window.LESSONS.map(([h, p], i) => `<div class="card lesson"><div class="muted mono" style="font-size:11px">LESSON ${String(i + 1).padStart(2, '0')}</div><h4>${esc(h)}</h4><p>${esc(p)}</p></div>`).join('');
}
const quiz = { i: 0, score: 0, order: [] };
function startQuiz() { quiz.i = 0; quiz.score = 0; quiz.order = window.QUIZ.map((_, i) => i).sort(() => Math.random() - 0.5); drawQuiz(); }
function drawQuiz() {
  const el = $('#quiz');
  if (quiz.i >= quiz.order.length) { el.innerHTML = `<h3>Quiz</h3><div class="q">Score: ${quiz.score} / ${quiz.order.length}</div><p class="muted">${quiz.score === quiz.order.length ? 'Perfect. You are dangerous now (in a good way).' : 'Check the Lessons and Cheat sheet, then try again.'}</p><button class="btn" id="qr">Play again</button>`; $('#qr').onclick = startQuiz; return; }
  const [q, opts, ans] = window.QUIZ[quiz.order[quiz.i]];
  const shuffled = opts.map((o, i) => [o, i]).sort(() => Math.random() - 0.5);
  el.innerHTML = `<h3>Quiz · ${quiz.i + 1} of ${quiz.order.length} · score ${quiz.score}</h3><div class="q">${esc(q)}</div><div class="opts">${shuffled.map(([o, i]) => `<button data-i="${i}">${esc(o)}</button>`).join('')}</div>`;
  $$('.opts button', el).forEach((b) => b.addEventListener('click', () => {
    const right = +b.dataset.i === ans;
    if (right) quiz.score++;
    $$('.opts button', el).forEach((x) => { x.disabled = true; if (+x.dataset.i === ans) x.classList.add('right'); });
    if (!right) b.classList.add('wrong');
    setTimeout(() => { quiz.i++; drawQuiz(); }, right ? 700 : 1500);
  }));
}

// ============================================================ main loop
let failures = 0;
async function tick() {
  try {
    const s = await api('/api/system');
    window.lastSys = s; failures = 0;
    renderDash(s);
    if ($('#tab-net').classList.contains('active')) renderNet(s);
    if ($('#tab-term').classList.contains('active')) renderTerm(s);
  } catch (e) {
    failures++;
    $('#hostline').innerHTML = `<span class="err">lost contact with Terminus (${esc(e.message)}) · retrying…</span>`;
  }
  setTimeout(tick, document.hidden ? 10000 : failures ? 5000 : 3000);
}
renderCats(); renderCmds(); renderStatic(); startQuiz(); buildLegend(); buildTree();
tick(); loadLogs(); setInterval(loadLogs, 30000);
showTab(store.get('tab', 'dash'));

// Deep links from the standalone pages: /#files=/etc/ssh opens that folder, /#tab=learn opens a tab.
(function deepLink() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('files=')) { showTab('files'); openDir(h.slice(6) || '/'); }
  else if (h.startsWith('tab=')) showTab(h.slice(4));
  if (h) history.replaceState(null, '', location.pathname);
})();
