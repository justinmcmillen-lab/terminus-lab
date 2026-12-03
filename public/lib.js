'use strict';
// Small helpers shared by the standalone pages (map.html, signal.html).
// The main dashboard defines the same names in app.js.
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
async function api(path) { const r = await fetch(path, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); return r.json(); }
const fhs = (p) => window.FHS[p];
function nearestFhs(p) {
  let q = p;
  while (q && !fhs(q)) { if (q === '/') break; q = q.replace(/\/[^/]*$/, '') || '/'; }
  return fhs(q) ? { key: q, ...fhs(q) } : null;
}
function setTheme(t) {
  document.documentElement.dataset.theme = t; store.set('theme', t);
  $$('[data-theme-set]').forEach((b) => b.classList.toggle('on', b.dataset.themeSet === t));
}
function initTheme() {
  $$('[data-theme-set]').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.themeSet)));
  setTheme(store.get('theme', 'hacker'));
}
// Keep window.lastSys fresh (network packets and CPU-driven sparks use it).
function pollSystem(ms = 3000) {
  const tick = async () => { try { window.lastSys = await api('/api/system'); } catch {} setTimeout(tick, document.hidden ? 10000 : ms); };
  tick();
}
// Clicking a folder on a standalone page opens it in the dashboard's File system tab.
function showTab() {}
function openDir(p) { location.href = '/#files=' + encodeURIComponent(p); }
