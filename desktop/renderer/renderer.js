'use strict';
// The Staffwarden window (0.9.39 design: the web app's look). Sandboxed: it only talks to the main process
// through window.tracker (see preload.js).
const isMac = /Mac/.test(navigator.platform);
document.documentElement.classList.add(isMac ? 'mac' : 'solid');
const root = document.getElementById('root');
const API = window.tracker;
let projects = [], myTasks = [];
let selectedProject = '', selectedTask = '';
let lastStatus = null, settings = null, me = null, tz = 0;
let upd = null, updLater = null;
let bodyKey = null, permKey = null, noticeKey = null;
let overlay = 'none', opener = null, pickProj = 'all', pickQuery = '';
let bar = null;

const REASONS = [
  { id: 'break', label: 'Short break' }, { id: 'lunch', label: 'Lunch' }, { id: 'dinner', label: 'Dinner' }, { id: 'prayer', label: 'Prayer' },
  { id: 'personal', label: 'Personal' }, { id: 'other', label: 'Other' },
];
const reasons = () => (settings && settings.pause_reasons) || REASONS;
const reasonLabel = (id) => (reasons().find((r) => r.id === id) || { label: id === 'idle' ? 'Idle' : id === 'away' ? 'Computer asleep' : id === 'scheduled' ? 'Scheduled break' : 'Break' }).label;

// ---------- small helpers ----------
function ampmTxt(hm) { const [h, m] = String(hm).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false && c !== '') n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}
const $ = (id) => document.getElementById(id);
const clear = (n = root) => { while (n.firstChild) n.removeChild(n.firstChild); };
const pad = (n) => String(n).padStart(2, '0');
const hms = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`; };
const mmss = (s) => { s = Math.max(0, Math.floor(s || 0)); return s >= 3600 ? hms(s) : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
const dur = (s) => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${pad(m)}m` : m ? `${m}m` : `${s}s`; };
const tod = (iso) => { const d = new Date(Date.parse(iso) + tz * 60000); let h = d.getUTCHours(); const m = d.getUTCMinutes(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${pad(m)} ${ap}`; };
const dayLabel = (day) => new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const reducedMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

const ICON = {
  cup: '<path d="M5 8h11v6a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z"/><path d="M16 10h2a2 2 0 0 1 0 4h-2"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  chart: '<path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.8M12 17.2v.1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  out: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  moon: '<path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10z"/>',
  warn: '<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  screen: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/>',
  keys: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  tablet: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M11 18h2"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  pin: '<path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  login: '<path d="M10 17l5-5-5-5"/><path d="M15 12H3"/><path d="M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
};
const ico = (name, size = 16) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('class', 'ic'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = ICON[name]; return s;
};
// Warden Owl, the Staffwarden mark (the same drawing as the website's)
const OWL = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M13 42c0-14 8-22 19-22s19 8 19 22c0 13-8 20-19 20s-19-7-19-20z" fill="#8C78E8"/><path d="M24 50c2.5 2 5 3 8 3s5.5-1 8-3M26 55.5c2 1.3 4 2 6 2s4-.7 6-2" stroke="#C3B3FF" stroke-width="2.2" stroke-linecap="round" fill="none"/><circle cx="24.5" cy="37" r="8.5" fill="#E9E6F5"/><circle cx="39.5" cy="37" r="8.5" fill="#E9E6F5"/><circle cx="24.5" cy="37" r="4.2" fill="#1A1238"/><circle cx="39.5" cy="37" r="4.2" fill="#1A1238"/><circle cx="26" cy="35.5" r="1.3" fill="#fff"/><circle cx="41" cy="35.5" r="1.3" fill="#fff"/><path d="M29.5 43h5L32 47.5z" fill="#F7B544"/><path d="M13 30c0-12 8-20 19-20s19 8 19 20z" fill="#4A37A8"/><rect x="14" y="27" width="36" height="4" rx="1.5" fill="#35267F"/><path d="M13 30.5h38c-2 3-8.5 4-19 4s-17-1-19-4z" fill="#241A5C"/><circle cx="32" cy="18.5" r="4.4" fill="#C3B3FF"/><circle cx="32" cy="17.6" r="1.3" fill="#4A37A8"/><path d="M31.2 18.4h1.6l.5 2.8h-2.6z" fill="#4A37A8"/></svg>';
const owl = (cls) => { const n = el('span', { class: cls || 'mark' }); n.innerHTML = OWL; return n; };
const COLORS = ['#4B6BB5', '#2F7D6D', '#B4612A', '#7C5BD6', '#B8467A', '#2E8A4E', '#C2410C', '#4F5BC4'];
const colorOf = (t) => COLORS[[...String(t)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const projColor = (pid) => (pid ? COLORS[Math.abs(Number(pid) || 0) % COLORS.length] : null);

// ---------- one look, dark (0.9.75): an earlier light or "match my computer" choice stays saved and is not used ----------
function applyTheme() { document.documentElement.classList.remove('light'); }
applyTheme();

// ---------- what is captured, in words ----------
const shotsN = () => (lastStatus && lastStatus.active && lastStatus.shotsPer10 != null ? lastStatus.shotsPer10 : me && me.shots_per_10 != null ? me.shots_per_10 : settings && settings.shots_per_10 != null ? settings.shots_per_10 : 2);
// the stretch of minutes those screenshots are spread over (5 to 60; 10 for older servers)
const shotsW = () => (lastStatus && lastStatus.active && lastStatus.shotsWindowMin ? lastStatus.shotsWindowMin : me && me.shots_window ? me.shots_window : settings && settings.shots_window ? settings.shots_window : 10);
const everyText = () => { const n = shotsN(), w = shotsW(); return n === 1 ? `once every ${w} minutes` : `${n} times every ${w} minutes`; };
function hiddenList() {
  const parts = ['WhatsApp, Telegram, Signal and other messaging apps', 'password managers', 'private and incognito browser windows', 'banking and payment sites', 'social media', 'notification pop-ups'];
  const extra = ((settings && settings.blackout_apps) || []).filter((a) => a.toLowerCase() !== 'whatsapp');
  if (extra.length) parts.push(extra.join(', '));
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}
function dueText(t) {
  if (!t.due_day) return '';
  if (t.overdue) return 'Overdue';
  if (t.due_today) return 'Due today';
  const d = new Date(t.due_day + 'T12:00:00Z');
  return 'Due ' + d.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
}
const isPersonal = (t) => me && t.created_by === me.id && (t.assignee_id == null || t.assignee_id === me.id);
const reviewOn = () => !settings || settings.task_review_required !== false;
const seenTitles = new Map();   // a task's name stays known after it's done (and gone from the list)
async function loadTasks() { const r = await API.myTasks(); myTasks = Array.isArray(r) ? r : []; tasksLoaded = true; for (const t of myTasks) seenTitles.set(String(t.id), t.title); }
// Paid by the hour: the week's paid hours, day by day, from the server (the same numbers the manager approves)
let hoursWeek = null, hoursAt = 0, tasksLoaded = false, hoursMode = null;
const isHourly = () => !!(me && me.capabilities && me.capabilities.hourly);
async function loadHours(force) {
  if (!isHourly() || (!force && Date.now() - hoursAt < 120000)) return;
  hoursAt = Date.now();
  const r = await API.hoursMe().catch(() => null);
  if (r && !r.error) { hoursWeek = r; if (lastStatus) renderWeek(lastStatus); }
}
const hm = (s) => { const m = Math.round((s || 0) / 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
function renderWeek(st) {
  const host = $('weekhost'); if (!host) return;
  const on = isHourly();
  host.hidden = !on;
  const bh = $('barhost'), lg = $('legend');
  if (bh) bh.hidden = on;
  if (lg) lg.hidden = on;
  if (!on) return;
  const w = hoursWeek && hoursWeek.week;
  const days = w ? w.days : [];
  const max = Math.max(3600, ...days.map((d) => d.paid_secs || 0));
  const today = w ? w.days.filter((d) => !d.future).slice(-1)[0] : null;
  const key = JSON.stringify(days.map((d) => [d.day, d.paid_secs, d.future]));
  if (host.dataset.k === key) return;
  host.dataset.k = key; clear(host);
  for (const d of days) {
    const isToday = today && d.day === today.day;
    const name = isToday ? 'Today' : new Date(d.day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    host.append(el('div', { class: `wd${isToday ? ' today' : ''}${d.future || !d.paid_secs ? ' zero' : ''}`, title: `${name}: ${d.future ? 'not yet' : d.paid_secs ? hm(d.paid_secs) + ' paid' : 'nothing tracked'}` },
      el('i', { style: `height:${d.paid_secs ? Math.max(6, Math.round(40 * d.paid_secs / max)) : 4}px` }),
      el('span', { class: 'dn' }, name), el('span', { class: 'dv' }, d.future ? '\u00a0' : d.paid_secs >= 60 ? hm(d.paid_secs).replace(/^0h /, '').replace(/ 00m$/, 'h') : '–')));
  }
}

function toast(msg) {
  document.querySelectorAll('.toast').forEach((n) => n.remove());
  const t = el('div', { class: 'toast', role: 'status' }, msg);
  (document.querySelector('.win') || document.body).append(t);
  setTimeout(() => t.remove(), 6000);
}
function enter(node) { if (!reducedMotion()) node.classList.add('enter'); return node; }

// ---------- version and "Check for updates", under sign in and the first-run steps ----------
function credit() {
  const msg = el('span', { role: 'status' });
  const b = el('button', { type: 'button', class: 'btn sm ghost', onclick: async () => {
    b.disabled = true; b.textContent = 'Checking…';
    const r = await API.checkUpdate();
    b.disabled = false; b.textContent = 'Check for updates';
    msg.textContent = !r || r.error || r.answer === 'offline' ? 'Could not reach the server.' : r.answer === 'unsupported' ? 'Updates work in the installed app.' : r.answer === 'available' ? `Version ${r.latest} is ready.` : 'You have the latest version.';
    if (r && r.answer === 'available') { updLater = null; renderUpdate(r); }
  } }, 'Check for updates');
  return el('div', { class: 'foot' }, b, el('span', { class: 'ver' }, upd && upd.current ? `Version ${upd.current}` : ''), msg);
}

// ---------- signing in: email first, then the company's password ----------
const isCompanyUrl = (u) => /^https?:\/\/[a-z0-9-]+\.[^/]+\.[^/]+/i.test(u || '');
let signin = { email: '', company: null, list: null };
const TRUST = [['clock', 'Records only while your timer runs'], ['screen', 'You see every screenshot that is taken'], ['lock', 'Private windows never leave this computer']];
function hello(small) {
  return el('div', { class: `hello${small ? ' small' : ''}` }, owl('mk'), el('span', { class: 'wm' }, 'Staffwarden'), small ? null : el('p', {}, 'Keeping watch, so you don’t have to.'));
}
function solo(...kids) { clear(); bodyKey = null; overlay = 'none'; const w = el('div', { class: 'win' }, enter(el('div', { class: 'solo signin' }, ...kids))); root.append(w); return w; }
function loginView(serverUrl, message, fixedServer = false) {
  if (!signin.company && isCompanyUrl(serverUrl) && fixedServer) signin.company = { url: serverUrl, address: serverUrl.replace(/^https?:\/\//, ''), name: null };
  if (signin.company || signin.single) return passwordStep(serverUrl, message, fixedServer);
  if (signin.list) return pickStep(serverUrl, fixedServer);
  const err = el('div', { class: 'err', role: 'alert' }, message || '');
  const typeAddress = signin.typeAddress || (!fixedServer && !isCompanyUrl(serverUrl) && serverUrl && !/localhost:3000/.test(serverUrl));
  const email = el('input', { id: 'em', class: 'inp', type: typeAddress || fixedServer ? 'text' : 'email', autocapitalize: 'off', spellcheck: 'false', autocomplete: 'username', value: signin.email, placeholder: 'you@company.com' });
  const server = el('input', { id: 'srv', class: 'inp', value: serverUrl || '', placeholder: 'yourcompany.staffwarden.com', autocapitalize: 'off', spellcheck: 'false' });
  const go = el('button', { class: 'btn pri wide', type: 'submit' }, 'Continue');
  const form = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    const v = email.value.trim();
    const username = v && !v.includes('@');
    if (!v) { err.textContent = 'Type your email or username.'; email.focus(); return; }
    if (username && !typeAddress && !fixedServer) { signin.email = v; signin.typeAddress = true; return loginView(serverUrl, 'Signing in with a username? Type your company’s address too.', fixedServer); }
    if (!username && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { err.textContent = 'That doesn’t look like an email address.'; email.focus(); return; }
    signin.email = v;
    if (username && fixedServer) { signin.single = true; return loginView(serverUrl, '', fixedServer); }
    if (typeAddress) { signin.single = true; signin.server = server.value.trim(); return loginView(serverUrl, '', fixedServer); }
    go.disabled = true; go.textContent = 'Finding your company…';
    const r = await API.findCompany(v);
    go.disabled = false; go.textContent = 'Continue';
    if (r.error) { err.textContent = r.error; return; }
    if (r.single) { signin.single = true; return loginView(serverUrl, '', fixedServer); }
    if (!r.companies.length) { err.textContent = 'We couldn’t find a company with this email. Check the email in your invite, or ask whoever runs Staffwarden at your company.'; return; }
    if (r.companies.length === 1) { signin.company = r.companies[0]; return loginView(serverUrl, '', fixedServer); }
    signin.list = r.companies; return loginView(serverUrl, '', fixedServer);
  } },
  typeAddress ? el('div', { class: 'fld' }, el('label', { for: 'srv' }, 'Company address'), server) : null,
  el('div', { class: 'fld' }, el('label', { for: 'em' }, typeAddress || fixedServer ? 'Email or username' : 'Work email'), email),
  err, go);
  solo(hello(false), form,
    el('ul', { class: 'assure', 'aria-label': 'What the app records' }, TRUST.map(([i, t]) => el('li', {}, el('span', { class: 'chipi' }, ico(i)), t))),
    fixedServer ? null : el('div', { class: 'foot', style: 'margin-top:0' }, el('span', {}, typeAddress ? 'Find it by email instead?' : 'Have a company address instead?'),
      el('button', { type: 'button', class: 'linkbtn', onclick: () => { signin.typeAddress = !typeAddress; signin.single = false; loginView(serverUrl, '', fixedServer); } }, typeAddress ? 'Use my email' : 'Type it in')),
    credit());
  (typeAddress && !server.value ? server : email).focus();
}
function companyCard(c, onChange) {
  const name = c.name || c.address;
  return el('div', { class: 'found' }, el('span', { class: 'lg', style: `background:${colorOf(c.slug || c.address)}` }, (name.trim()[0] || '?').toUpperCase()),
    el('span', { style: 'flex:1;min-width:0' }, el('b', {}, name), c.name ? el('small', {}, c.address) : null),
    onChange ? el('button', { type: 'button', class: 'btn sm ghost', onclick: onChange }, 'Change') : null);
}
function passwordStep(serverUrl, message, fixedServer) {
  const c = signin.company, err = el('div', { class: 'err', role: 'alert' }, message || '');
  const email = el('input', { id: 'em', class: 'inp', type: 'text', autocapitalize: 'off', spellcheck: 'false', autocomplete: 'username', value: signin.email });
  const pw = el('input', { id: 'pw', class: 'inp', type: 'password', autocomplete: 'current-password', placeholder: 'Your password' });
  const target = c ? c.url : signin.server || serverUrl;
  const change = () => { signin = { email: email.value.trim(), company: null, list: null }; loginView(fixedServer ? '' : serverUrl, '', fixedServer); };
  const go = el('button', { class: 'btn pri wide', type: 'submit' }, c && c.name ? `Sign in to ${c.name}` : 'Sign in');
  const form = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    go.disabled = true; const label = go.textContent; go.textContent = 'Signing in…';
    const r = await API.login({ serverUrl: target, email: email.value.trim(), password: pw.value });
    go.disabled = false; go.textContent = label;
    if (r.error) { err.textContent = r.error; pw.focus(); } else { signin = { email: '', company: null, list: null }; boot(); }
  } },
  c ? companyCard(c, change) : null,
  el('div', { class: 'fld' }, el('label', { for: 'em' }, 'Email or username'), email),
  el('div', { class: 'fld' }, el('label', { for: 'pw' }, 'Password'), pw),
  err, go,
  el('button', { type: 'button', class: 'btn ghost', style: 'align-self:center', onclick: () => API.openForgot(target) }, 'Forgot your password?'),
  c ? null : el('button', { type: 'button', class: 'btn ghost', style: 'align-self:center', onclick: change }, 'Use another email'));
  solo(hello(true), form, el('div', { class: 'foot' }, c ? el('p', {}, `The app remembers ${c.name || 'your company'} on this computer.`) : null, credit()));
  (email.value ? pw : email).focus();
}
function pickStep(serverUrl, fixedServer) {
  const list = signin.list;
  solo(hello(true),
    el('div', { class: 'step' }, el('h1', {}, 'Which company?'), el('p', {}, `${signin.email} is in ${list.length} companies. Each has its own password.`)),
    el('ul', { class: 'card cos' }, list.map((c) => el('li', {}, el('button', { type: 'button', class: 'row', onclick: () => { signin.company = c; signin.list = null; loginView(serverUrl, '', fixedServer); } },
      el('span', { class: 'lg', style: `background:${colorOf(c.slug)}` }, (c.name.trim()[0] || '?').toUpperCase()), el('span', { class: 'tt' }, el('b', {}, c.name), el('small', {}, c.address)), ico('chev'))))),
    el('button', { type: 'button', class: 'btn ghost', style: 'align-self:center', onclick: () => { signin = { email: signin.email, company: null, list: null }; loginView(serverUrl, '', fixedServer); } }, 'Use another email'),
    credit());
  const first = root.querySelector('.cos button'); if (first) first.focus();
}

// ---------- the first-run walkthrough: what is recorded, before the timer can start ----------
// Shown before tracking can start (the last step is agreeing), and any time from "How it works".
function wizardSteps(review) {
  const first = me && me.name ? me.name.split(' ')[0] : '';
  const co = (me && me.account && me.account.name) || 'your company';
  const days = settings && settings.retention_days ? settings.retention_days : 60;
  const idle = settings && settings.idle_limit_min ? settings.idle_limit_min : 10;
  const canDelete = !settings || settings.employees_can_delete_shots !== false;
  const cap = (me && me.capabilities) || {};
  const list = [
    { title: first ? `Welcome, ${first}` : 'Welcome', text: 'Staffwarden records your working time, and only while you choose to. Here is exactly what it does, step by step.', points: [
      ['shield', `Only for ${co}`, 'Your time and screenshots go only to your company’s Staffwarden account. They aren’t sold or shared with anyone else.'],
      cap.always_on
        ? ['clock', 'Whenever this computer is on', 'Your company tracks this account whenever this computer is on and you are signed in: any hour and any day, also outside your shift and on days off. Nothing is recorded on a break, or while the computer is asleep or off.']
        : ['clock', 'Only while the timer runs', cap.auto_start
          ? 'Nothing is recorded outside your shift.'
          : 'Nothing is recorded before you press Start, on a break, or after you stop.']] },
    { title: 'You are in control', text: cap.always_on ? 'Your company has set this account to track by itself whenever this computer is on. Your own shift still decides whether you are on time.' : cap.auto_start ? 'Your company has set this account to start tracking by itself once your shift begins.' : 'Nothing is recorded until you press Start.', points: [
      cap.no_breaks
        ? ['cup', 'Your break happens by itself', me && me.break_start && me.break_end ? `There’s no break button on this account. Your timer goes on break by itself at ${ampmTxt(me.break_start)}, and starts again when you’re back after ${ampmTxt(me.break_end)}, or 15 minutes later at the latest.` : 'There’s no break button on this account. If your company sets a break time, the timer goes on break by itself then.']
        : ['cup', 'Breaks are yours', 'Take a break any time and pick why: a short break, lunch, prayer or something personal. Breaks are not counted.'],
      cap.no_breaks ? null : ['list', 'Every break is saved', 'Each one is kept with its start and end, so your day adds up.'],
      ['moon', 'If the computer sleeps', cap.always_on
        ? 'During your shift the timer carries on when it is back; the time it was off counts as work and shows as idle. Outside your shift, or after hours asleep, the timer stops at the moment the computer went to sleep and starts again when you open it.'
        : 'During your shift the timer carries on when it is back; the time it was off counts as work and shows as idle. After your shift, or after hours asleep, the timer stops at the moment the computer went to sleep.'],
      ['gear', 'Opening and closing', cap.always_on
        ? 'Staffwarden opens by itself when this computer starts, and your timer starts with it at any time of day. You never need to press Start.'
        : cap.auto_start
        ? 'Staffwarden opens by itself when this computer starts, and your timer starts with it once a shift begins. You never need to press Start.'
        : 'Staffwarden only opens when this computer starts if you turn that on. Closing the window keeps it in the menu bar; press Stop when you finish.'],
      cap.no_stop && cap.always_on
        ? ['check', 'The timer runs while the computer is on', 'There is no Stop button on this account. Your timer ends when the computer goes to sleep or shuts down; it doesn’t stop if you simply close or quit the app.']
        : cap.no_stop
        ? ['check', 'The timer ends with your shift', 'There is no Stop button on this account. Your timer ends automatically at the end of your shift; it doesn’t stop if you simply close or quit the app.']
        : ['check', 'A reminder at the end', 'When your shift ends you get a reminder to stop your timer before you shut down. Stop asks “are you sure?” first.']].filter(Boolean) },
    shotsN() === 0
      ? { title: 'Screenshots are off for you', text: 'Your manager has turned screenshots off for you. Only your working time, breaks and activity level are tracked.', points: [] }
      : { title: 'Screenshots while the timer runs', text: `A screenshot is taken ${everyText()}, at random moments.`, points: [
        cap.silent
          ? ['check', 'No notice each time', 'Your company has turned off the pop-up that normally appears when a screenshot is taken. Screenshots are still taken on the same schedule as everyone else — you just aren’t notified in the moment.']
          : ['check', 'You are told each time', 'A notification appears whenever one is taken.'],
        ['screen', settings && settings.capture_screens === 'all' ? 'Every screen' : 'Only the screen you are on', settings && settings.capture_screens === 'all' ? 'Every screen connected to this computer is included.' : 'Only the screen with your mouse is captured, not your other screens.'],
        settings && settings.blur_shots ? ['eye', 'Blurred first', 'Screenshots are blurred on this computer before they are sent, so only the outline of your work can be seen.'] : null,
        (me && me.capabilities && me.capabilities.no_quit) ? ['clock', 'Open for your whole shift', 'Your company keeps Staffwarden open during your shift, so it can’t be quit until your shift ends. Shutting down your computer still works.'] : null,
        (me && me.capabilities && me.capabilities.lock_on_break) ? ['lock', 'Your screen is covered on a break', 'When a break starts, your screen is covered and the computer locks, so nothing you were working on is left on view while you’re away. Nothing is captured.'] : null,
        cap.idle_shots
          ? ['cup', 'Never on a break', `While you are on a break or stopped, no screenshots are taken. When you stop using the keyboard and mouse they carry on for ${cap.idle_shots} minutes, then wait until you are back.`]
          : ['cup', 'Never on a break', 'While you are on a break, idle or stopped, no screenshots are taken.']].filter(Boolean) },
    { title: 'Private windows are blacked out', text: `Before a screenshot is saved, ${hiddenList()} are painted solid black on this computer. The original never leaves your computer.`, points: [
      ['lock', 'Only the private window', 'Only that window is painted black. The rest of the screen is captured as normal.'],
      cap.no_test_shot || cap.hide_shots ? null : ['camera', 'See it for yourself', 'Use Test a screenshot in the menu any time to see exactly what gets captured.'],
      ['warn', 'Message previews', 'Message pop-ups are not windows, so turn off message previews in your notifications.']].filter(Boolean) },
    { title: 'Activity, never keystrokes', text: 'The app measures how much you use your keyboard and mouse, as a percentage. It never records what you type, so passwords and messages are never captured.', points: [
      ['eye', 'Not which apps', 'Which apps or websites you use is not recorded.'],
      ['moon', `Idle after ${idle} minutes`, `After ${idle} minutes with no keyboard or mouse, your timer keeps running but that time is marked idle, and ${cap.idle_shots ? `screenshots stop once ${cap.idle_shots} minutes have passed without keyboard or mouse` : 'no screenshots are taken until you are back'}.`]] },
    { title: 'Work on your tasks', text: 'Your work comes as tasks in projects. Pick the task before you press Start, so your time counts towards it.', points: [
      ['list', 'Yours first', 'Your own tasks are listed first; overdue ones are marked, and the project fills itself in.'],
      ['check', 'When you finish', settings && settings.task_review_required === false ? 'Starting moves the task to In progress. When you finish, mark it done.' : 'Starting moves the task to In progress. When you finish, press Send for review; a manager or the project lead approves it.'],
      ['clock', 'A daily reminder', 'Once a day you are reminded of tasks that are overdue or due today.']] },
    { title: review ? 'That is everything' : 'Your data, your view', text: cap.hide_shots
        ? `Your manager sees your time, breaks, attendance and screenshots. Screenshots on this account are visible to your manager, not to you. They are deleted automatically after ${days} days.`
        : `Your manager sees your time, breaks, attendance and screenshots. ${canDelete ? 'You can see all of your screenshots on the website and delete any of them.' : 'You can see all of your screenshots on the website.'} They are deleted automatically after ${days} days.`, points: [
      cap.hide_shots ? null : ['eye', 'Who looked', 'On the website you can see who opened each of your screenshots, and when.'],
      settings && settings.team_visibility === 'off' ? null : ['user', 'What colleagues see', `${settings && settings.team_visibility === 'team' ? 'People in your team' : 'Everyone in the company'} can see whether you are working, on a break, idle or not started, and your hours today. Never your screenshots, activity or why you are on a break.`],
      ['help', 'You are told about changes', 'You are told whenever anyone changes your schedule, what is captured, or your time, and by whom. You can explain a late start, idle time or a screenshot, and ask for missing time to be added.'],
      ['down', 'Keep the app up to date', 'Only the newest version of this app can start the timer; updating takes about a minute.'],
      ['lock', 'Kept safe while waiting', 'Screenshots waiting to upload are kept encrypted on this computer and deleted once sent.']].filter(Boolean), accept: !review },
  ];
  if (!review && me && me.policy_updated) list[0].points.unshift(['warn', 'Some details changed', 'Some details changed since you last agreed. Please read it and agree again.']);
  return list;
}
// which company this app is signed in to: its colour and first letter (the same ones the sign-in screen showed), then its name
function companyChip() {
  const a = me && me.account, name = a && a.name;
  if (!name) return null;
  return el('span', { class: 'co', title: `Signed in to ${name}` },
    el('i', { class: 'cl', style: `background:${colorOf(a.slug || name)}`, 'aria-hidden': 'true' }, (name.trim()[0] || '?').toUpperCase()),
    el('span', { class: 'cn' }, name));
}
function topBar(menu = true) {
  return el('header', { class: 'top' }, owl(), el('span', { class: 'wm' }, 'Staffwarden'),
    companyChip(), el('span', { class: 'sp' }),
    menu ? el('button', { class: 'ib', id: 'menubtn', 'aria-label': 'Menu', title: 'Menu', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: (e) => toggleOverlay('menu', e.currentTarget) }, ico('more')) : null);
}
function factsCard(points) {
  return points.length ? el('div', { class: 'card facts' }, points.map(([i, b, t]) => el('div', { class: 'fact' }, el('span', { class: 'chipi' }, ico(i)), el('div', {}, el('b', { style: 'display:block;color:var(--ink);font-size:14px' }, b), el('span', {}, t))))) : null;
}
function policyView(review = false) {
  clear(); bodyKey = null; permKey = null; overlay = 'none';
  const steps = wizardSteps(review);
  let i = 0;
  const w = el('div', { class: 'win' }, topBar(false));
  const box = el('div', { class: 'solo', role: 'dialog', 'aria-labelledby': 'wz-t' });
  w.append(box); root.append(w);
  const render = () => {
    const st = steps[i], last = i === steps.length - 1;
    clear(box);
    const err = el('div', { class: 'err', role: 'alert' });
    let next;
    const kids = [];
    if (last && st.accept) {
      const cb = el('input', { type: 'checkbox', id: 'wz-ok' });
      next = el('button', { class: 'btn pri', id: 'wz-accept', disabled: true, onclick: async () => {
        next.disabled = true; next.textContent = 'Saving…'; err.textContent = '';
        const r = await API.acceptPolicy();
        if (r.error) { err.textContent = r.error; next.disabled = false; next.textContent = 'Agree and continue'; } else boot();
      } }, 'Agree and continue');
      cb.addEventListener('change', () => { next.disabled = !cb.checked; });
      kids.push(el('label', { class: 'check', for: 'wz-ok' }, cb, el('span', {}, 'I have read how tracking works and I agree to it.')), err);
    } else next = el('button', { class: 'btn pri', id: 'wz-next', onclick: () => (last ? boot() : go(1)) }, last ? 'Back to the timer' : 'Next');
    const back = i === 0
      ? (review ? el('button', { class: 'btn ghost', onclick: () => boot() }, 'Close') : el('button', { class: 'btn ghost', onclick: async () => { await API.logout(); boot(); } }, 'Sign out'))
      : el('button', { class: 'btn sec', onclick: () => go(-1) }, 'Back');
    const progress = el('div', { class: 'prog', style: `grid-template-columns:repeat(${steps.length},minmax(0,1fr))`, 'aria-hidden': 'true' }, steps.map((_, k) => el('i', { class: k <= i ? 'on' : '' })));
    box.append(
      el('div', { class: 'stack', style: 'gap:12px' }, progress, el('span', { class: 'lbl' }, `${review ? 'How it works' : 'Before you start'} · ${i + 1} of ${steps.length}`)),
      enter(el('div', { class: 'step stack', style: 'gap:16px' }, el('div', {}, el('h1', { id: 'wz-t' }, st.title), el('p', {}, st.text)), factsCard(st.points), ...kids)),
      el('div', { class: 'nav2' }, i === 0 ? back : null, el('span', { class: 'sp' }), i === 0 ? null : back, next));
    (next.disabled ? box.querySelector('input') : next).focus({ preventScroll: true });
  };
  const go = (d) => { const n = i + d; if (n < 0 || n >= steps.length) return; i = n; render(); };
  box.addEventListener('keydown', (e) => {
    if (e.target.closest('input')) return;
    if (e.key === 'ArrowRight' && i < steps.length - 1) go(1);
    if (e.key === 'ArrowLeft') go(-1);
  });
  render();
}
// A one-screen version of the first-run consent, for companies that turn the long walkthrough off
// (capabilities.short_intro). It still names what is recorded and still records the person's agreement;
// the full step-by-step "How it works" is one tap away here and in Settings. It shortens the
// gate, it never removes the disclosure or the consent.
function shortPolicyView() {
  clear(); bodyKey = null; permKey = null; overlay = 'none';
  const first = me && me.name ? me.name.split(' ')[0] : '';
  const co = (me && me.account && me.account.name) || 'your company';
  const cap = (me && me.capabilities) || {};
  const shots = shotsN() > 0;
  const points = [
    cap.always_on
      ? ['clock', 'Whenever this computer is on', 'Your company tracks this account whenever this computer is on and you are signed in: any hour and any day, also outside your shift. Nothing is recorded on a break, or while the computer is asleep or off.']
      : ['clock', 'Only while the timer runs', cap.auto_start ? 'Nothing is recorded outside your shift.' : 'Nothing is recorded before you press Start, on a break, or after you stop.'],
    shots
      ? ['screen', 'Screenshots while you work', `A screenshot is taken ${everyText()}, at random moments. Private and banking windows are blacked out first, on this computer, and it never records what you type.${cap.idle_shots ? ` They carry on for ${cap.idle_shots} minutes after you stop using the keyboard and mouse, and never on a break.` : ''}`]
      : ['eye', 'Time and activity', 'Your working time and keyboard and mouse activity level are recorded — never what you type.'],
    (cap.lock_on_break) ? ['lock', 'Screen covered on breaks', 'When a break starts your screen is covered and the computer locks, so nothing is left on view while you’re away.'] : null,
    ['shield', `Only for ${co}`, 'Your data goes only to your company’s Staffwarden account. It isn’t sold or shared. The full details are a tap away and in Settings.'],
  ].filter(Boolean);
  const w = el('div', { class: 'win' }, topBar(false));
  const box = el('div', { class: 'solo', role: 'dialog', 'aria-labelledby': 'wz-t' });
  const err = el('div', { class: 'err', role: 'alert' });
  const agree = el('button', { class: 'btn pri', id: 'wz-accept', onclick: async () => {
    agree.disabled = true; agree.textContent = 'Saving…'; err.textContent = '';
    const r = await API.acceptPolicy();
    if (r && r.error) { err.textContent = r.error; agree.disabled = false; agree.textContent = 'Agree and continue'; } else boot();
  } }, 'Agree and continue');
  box.append(enter(el('div', { class: 'step stack', style: 'gap:16px' },
    el('div', {}, el('h1', { id: 'wz-t' }, first ? `Welcome, ${first}` : 'Welcome to Staffwarden'),
      el('p', {}, `${co} uses Staffwarden to record your working time while your timer runs. Here is the short version.`)),
    factsCard(points),
    el('button', { type: 'button', class: 'linkbtn', id: 'wz-full', onclick: () => policyView(true) }, 'See exactly how it works, step by step'),
    el('p', { class: 'fine' }, 'By continuing you agree to how your work is tracked, shown above and in full under Settings → How it works.'),
    err,
    el('div', { class: 'nav2' }, el('button', { class: 'btn ghost', onclick: async () => { await API.logout(); boot(); } }, 'Sign out'), el('span', { class: 'sp' }), agree))));
  w.append(box); root.append(w);
  agree.focus({ preventScroll: true });
}
// "Agree on the website" (capabilities.web_consent): no welcome screen here. Until the person has agreed on the
// website, the app says where to go, opens it, and moves on by itself the moment they have agreed.
let webAgreeWait = null;
function webAgreeView() {
  clear(); bodyKey = null; permKey = null; overlay = 'none';
  const co = (me && me.account && me.account.name) || 'your company';
  const reagree = !!(me && me.policy_changes && me.policy_changes.reaccept);
  const w = el('div', { class: 'win' }, topBar(false));
  const box = el('div', { class: 'solo', role: 'dialog', 'aria-labelledby': 'wa-t' });
  box.append(enter(el('div', { class: 'step stack', style: 'gap:16px' },
    el('div', {}, el('h1', { id: 'wa-t' }, reagree ? 'One thing on the website' : 'Finish on the website'),
      el('p', {}, reagree ? `${co} changed what Staffwarden records. Open Staffwarden on the website to see what changed and agree; your timer is ready as soon as you have.`
        : `Open Staffwarden on the website and agree to how your work is tracked. It takes a minute, and your timer is ready as soon as you have.`)),
    el('div', { class: 'nav2' }, el('button', { class: 'btn ghost', onclick: async () => { await API.logout(); boot(); } }, 'Sign out'), el('span', { class: 'sp' }),
      el('button', { class: 'btn pri', id: 'wa-open', onclick: () => API.openDashboard() }, 'Open the website')),
    el('p', { class: 'fine' }, 'This screen moves on by itself once you have agreed.'))));
  w.append(box); root.append(w);
  clearInterval(webAgreeWait);
  webAgreeWait = setInterval(async () => {
    if (!document.getElementById('wa-open')) { clearInterval(webAgreeWait); return; }
    const s = await API.state().catch(() => null);
    if (s && s.user && s.user.consented) { clearInterval(webAgreeWait); boot(); }
  }, 5000);
}
// When the policy or what is captured changed: exactly what changed, before agreeing again.
function changesView(pc) {
  clear(); bodyKey = null; permKey = null; overlay = 'none';
  const err = el('div', { class: 'err', role: 'alert' });
  const cb = el('input', { type: 'checkbox', id: 'chg-ok' });
  const agree = el('button', { class: 'btn pri', id: 'chg-accept', disabled: true, onclick: async () => {
    agree.disabled = true; agree.textContent = 'Saving…'; err.textContent = '';
    const r = await API.acceptPolicy();
    if (r.error) { err.textContent = r.error; agree.disabled = false; agree.textContent = 'Agree'; } else boot();
  } }, 'Agree');
  cb.addEventListener('change', () => { agree.disabled = !cb.checked; });
  const rows = [...(pc.news || []).map((t) => el('div', { class: 'fact' }, el('span', { class: 'chipi' }, ico('help')), el('span', {}, t))),
    ...(pc.settings || []).map((l) => el('div', { class: 'fact chg-row' }, el('span', { class: 'chipi' }, ico(l.more ? 'warn' : 'gear')),
      el('div', {}, el('b', {}, l.label), el('span', {}, el('s', {}, l.from), ' → ', l.to), l.more ? el('div', {}, el('span', { class: 'tag due chg-more' }, 'Captures or shares more')) : null)))];
  const w = el('div', { class: 'win' }, topBar(false),
    el('div', { class: 'solo', role: 'dialog', 'aria-labelledby': 'chg-t' },
      enter(el('div', { class: 'step stack', style: 'gap:16px' },
        el('span', { class: 'lbl' }, 'Before your next start'),
        el('div', {}, el('h1', { id: 'chg-t' }, 'What changed since you agreed'), el('p', {}, 'Read what is different. Your timer can start again once you agree.')),
        rows.length ? el('div', { class: 'card facts' }, rows) : null,
        el('label', { class: 'check', for: 'chg-ok' }, cb, el('span', {}, 'I have read what changed and I agree.')), err)),
      el('div', { class: 'nav2' }, el('button', { class: 'btn ghost', onclick: () => policyView() }, 'Read everything'), el('span', { class: 'sp' }), agree)));
  root.append(w);
  cb.focus({ preventScroll: true });
}

// ---------- the timer ----------
function mainView(st) {
  clear(); permKey = null; bodyKey = null; noticeKey = null; overlay = 'none';
  const hero = el('section', { class: 'card hero', id: 'hero', 'aria-label': 'Today' },
    el('div', { class: 'hrow' }, el('span', { class: 'pill', id: 'pill', role: 'status' }, el('i'), el('span', { id: 'pilltxt' })), el('span', { class: 'sp' }), el('span', { class: 'shift', id: 'shiftline' })),
    el('div', { id: 'heromain' }, el('div', { class: 'big num', id: 'digits', 'aria-live': 'off' }), el('div', { class: 'sub num', id: 'heroSub' })),
    el('div', { id: 'barhost' }),
    el('div', { class: 'wk', id: 'weekhost', hidden: true }),
    el('div', { class: 'legend', id: 'legend' }, el('span', {}, el('i', { class: 'w' }), 'Working'), el('span', {}, el('i', { class: 'b' }), 'Break'), el('span', {}, el('i', { class: 'i' }), 'Idle, counted'),
      el('span', { id: 'planleg', hidden: true }, el('i', { class: 'p' }), el('span', { id: 'plantext' }))),
    el('div', { id: 'acts' }));
  const tile = (i, label, id, sub) => el('div', { class: 'card tile' }, el('span', { class: 'tl' }, el('span', { class: 'chipi' }, ico(i)), el('span', { id: id + '-h' }, label)), el('b', { class: 'tv num', id }), el('span', { class: 'ts', id: id + '-l' }, sub));
  const body = el('div', { class: 'body', id: 'body' },
    el('div', { id: 'updslot' }),
    el('div', { id: 'notices', class: 'stack' }),
    el('div', { id: 'perm' }),
    el('div', { id: 'idlebox' }),
    el('div', { id: 'donebox' }),
    el('div', { id: 'ckbox' }),
    hero,
    el('div', { class: 'err', role: 'alert', id: 'err' }),
    el('div', { id: 'taskbox' }),
    el('div', { class: 'tiles' }, tile('pause', 'Breaks', 't-break', ''), tile('camera', 'Screenshots', 't-shots', ''), tile('pulse', 'Activity', 't-act', 'Keyboard, mouse')),
    el('section', { class: 'card list', id: 'mytasks', 'aria-labelledby': 'yt-h' }),
    el('div', { class: 'card' }, el('div', { class: 'priv' }, ico('eye'), el('div', {}, el('span', { id: 'privtext' }), ' ', el('button', { class: 'linkbtn', id: 'test', onclick: testCapture }, 'Test a screenshot'))), el('div', { id: 'preview' })),
    el('div', { class: 'queued', id: 'queued' }));
  const w = el('div', { class: 'win', id: 'win' }, topBar(true), body, el('div', { id: 'ov' }));
  root.append(w);
  // a company that keeps screenshots from its staff: the main screen doesn't talk about them (Settings says what is monitored)
  if (me && me.capabilities && me.capabilities.hide_shots) {
    const t = $('t-shots'), pv = $('privtext');
    if (t && t.closest('.tile')) t.closest('.tile').style.display = 'none';
    if (pv && pv.closest('.card')) pv.closest('.card').style.display = 'none';
    const grid = w.querySelector('.tiles'); if (grid) grid.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
  }
  bar = window.WhBar.create($('barhost'));
  update(st);
  renderUpdate();
  renderCheckin();
  loadCheckin();
  enter(body);
}

// ---------- check in and check out (a company rule) ----------
// Attendance only: pressing Check in marks the person present (or late); the timer, screenshots and hours are
// not touched by it. A check-out not pressed is made at the end of the shift by itself. Shown only when the
// company has the rule on for this person (me.capabilities.check_in).
let ck = null, ckBusy = false, ckTimer = null;
const ckOn = () => !!(me && me.capabilities && me.capabilities.check_in);
const clockText = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const agoText = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)}h ${pad(m % 60)}m ago`; };
async function loadCheckin() {
  if (!ckOn()) { ck = null; renderCheckin(); return; }
  const r = await API.checkinState().catch(() => null);
  if (r && !r.error) ck = r;
  renderCheckin();
  if (!ckTimer) ckTimer = setInterval(() => { if ($('ckbox')) loadCheckin(); }, 60000);
}
function renderCheckin() {
  const box = $('ckbox'); if (!box) return;
  clear(box);
  if (!ckOn() || !ck || !ck.on) return;
  const k = ck.check_in;
  if (k) {
    // checked in: one line, with Check out (or when it was made)
    const lateMin = Math.max(0, Math.round((Date.parse(k.in_at) - Date.parse(ck.shift.start)) / 60000));
    const onTime = Date.parse(k.in_at) <= Date.parse(ck.on_time_until);
    const where = k.via === 'remote' ? 'remote' : k.place ? `at ${k.place}` : '';
    const lbl = `Checked in · ${onTime ? 'on time' : `late by ${lateMin >= 60 ? `${Math.floor(lateMin / 60)}h ${pad(lateMin % 60)}m` : `${lateMin} min`}`}`;
    const out = k.out_at ? (k.out_auto ? `Checked out by itself at ${clockText(k.out_at)}, the end of your shift` : `Checked out at ${clockText(k.out_at)}`) : agoText(k.in_at);
    box.append(el('div', { class: 'card task ckrow', id: 'ckrow' },
      el('span', { class: 'tsq ok' }, ico('check')),
      el('span', { class: 'tt' }, el('span', { class: 'lbl' }, lbl), el('b', {}, `${clockText(k.in_at)}${where ? ` ${where}` : ''}`), el('small', {}, out)),
      k.out_at ? null : el('button', { class: 'btn sm sec', id: 'ckout', 'aria-haspopup': 'dialog', onclick: (e) => openOverlay('checkout', e.currentTarget) }, 'Check out')));
    return;
  }
  // not checked in yet
  const w = ck.where || {};
  const place = w.state === 'inside' ? el('span', { class: 'ckwhere ok' }, ico('pin', 14), `At ${w.place}`)
    : w.state === 'remote_day' || w.state === 'remote_worker' ? el('span', { class: 'ckwhere' }, ico('home', 14), 'Remote today')
      : null;
  const now = Date.now(), until = Date.parse(ck.on_time_until), start = Date.parse(ck.shift.start);
  const line = !ck.workday ? 'Today isn’t one of your work days. Check in if you’re working.'
    : now <= until ? `Check in when you start your day. That’s what marks you present. You’re on time until ${clockText(ck.on_time_until)}.`
      : `Your shift started at ${clockText(ck.shift.start)}. Check in now; it counts as late.`;
  const btn = el('button', { class: 'btn go wide big', id: 'checkin', disabled: !ck.can_check_in || ckBusy, onclick: async (e) => {
    e.currentTarget.disabled = true; ckBusy = true;
    const r = await API.checkIn();
    ckBusy = false;
    if (r && r.error) { toast(r.error); await loadCheckin(); return; }
    ck = r; renderCheckin();
    toast(`Checked in at ${clockText(r.check_in.in_at)}.`);
  } }, ico('login'), 'Check in');
  const parts = [el('div', { class: 'hrow' }, el('span', { class: 'pill' }, el('i'), el('span', {}, 'Not checked in')), el('span', { class: 'sp' }), place || el('span', { class: 'shift' }, `Shift ${clockText(ck.shift.start)} – ${clockText(ck.shift.end)}`)),
    ck.can_check_in ? el('p', { class: 'cktext' }, line) : null];
  if (ck.can_check_in) parts.push(btn);
  else {
    parts.push(el('div', { class: 'note warn', role: 'status' }, ico('pin'), el('div', {}, el('b', {}, `You’re not at ${w.place || 'the office'}`), el('div', {}, ck.outside_text))));
    parts.push(el('div', { class: 'ctl' },
      el('button', { class: 'btn sec', id: 'ckagain', onclick: async (e) => { e.currentTarget.disabled = true; await loadCheckin(); } }, 'Check again'),
      el('button', { class: 'btn sec', id: 'ckremote', onclick: () => API.openRemote() }, 'Ask for a remote day')));
  }
  box.append(el('section', { class: 'card ckcard', id: 'ckcard', 'aria-label': 'Attendance' }, ...parts));
}

// the task picked now, or before Start
function taskInfo(st) {
  const id = st.active ? (st.taskId ? String(st.taskId) : '') : selectedTask;
  if (!id) return null;
  const t = myTasks.find((x) => String(x.id) === id);
  if (t) return { id, title: t.title, project: t.project || '', pid: t.project_id, status: t.status, due: t.status === 'in_review' ? 'In review' : dueText(t), late: !!t.overdue, mine: t };
  for (const p of projects) { const pt = (p.tasks || []).find((x) => String(x.id) === id); if (pt) return { id, title: pt.name, project: p.name, pid: p.id, due: '' }; }
  return { id, title: seenTitles.get(id) || 'Current task', project: '', due: '' };
}
const statusWord = (s) => ({ todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done' }[s] || '');
function buildTask(st) {
  const box = $('taskbox'); clear(box);
  const t = taskInfo(st);
  const canPick = !st.paused;
  const sq = el('span', { class: `tsq${t ? '' : ' none'}`, style: t && projColor(t.pid) ? `background:${projColor(t.pid)}` : null }, ico('folder'));
  const hourly = isHourly();
  box.append(el('div', { class: 'card task' }, sq,
    el('span', { class: 'tt' }, el('span', { class: 'lbl' }, t ? (st.active ? 'Working on' : 'Up next') : 'No task picked'),
      el('b', { title: t ? t.title : '' }, t ? t.title : hourly ? 'Pick a task to start' : 'Pick what you’re working on'),
      el('small', { class: t && t.late ? 'late' : '' }, t ? [t.project, t.status ? statusWord(t.status) : '', t.due && t.due !== 'In review' ? t.due : ''].filter(Boolean).join(' · ') || 'No project' : hourly ? 'Your hours are paid by the task you work on, so the timer needs one.' : 'Optional. Your time counts either way.')),
    el('button', { class: `btn sm ${!t && hourly ? 'pri' : 'sec'}`, id: 'pickbtn', disabled: !canPick, title: canPick ? null : 'Go back to work to change the task', 'aria-haspopup': 'dialog', onclick: (e) => openOverlay('picker', e.currentTarget) }, t ? 'Change' : hourly ? 'Pick a task' : 'Pick')));
}
function buildActs(st) {
  const box = $('acts'); clear(box);
  const allowed = st.screenPermission === 'granted';
  const err = $('err');
  if (!st.active) {
    const paused = me && me.account && me.account.paused;
    const cpx = (me && me.capabilities) || {};
    // can't stop the timer and the shift is over: nothing to start until the next shift
    if (cpx.no_stop && st.shiftOver) { box.append(el('div', { class: 'note', id: 'shiftdone', role: 'status' }, ico('clock'), el('span', {}, `Your shift is over. The timer can start again from ${st.shiftStart || 'your next shift'}.`))); return; }
    const needTask = isHourly() && !selectedTask;
    box.append(el('button', { class: 'btn go wide big', id: 'start', disabled: !allowed || paused || needTask, title: !allowed ? 'Allow screen recording first' : needTask ? 'Pick a task first' : null, onclick: async (e) => {
      err.textContent = ''; e.currentTarget.disabled = true;
      const r = await API.start(selectedProject ? Number(selectedProject) : null, selectedTask ? Number(selectedTask) : null);
      if (r.error) { e.currentTarget.disabled = false; startFailed(r, err); } else if (selectedTask) loadTasks().then(() => { bodyKey = null; if (lastStatus) update(lastStatus); });
    } }, ico('play'), 'Start working'));
    if (needTask) box.append(el('div', { class: 'hint', id: 'needtask' }, 'Pick a task first'));
    return;
  }
  const cap = (me && me.capabilities) || {};
  const ctl = el('div', { class: 'ctl', id: 'ctl' });
  if (st.running) { if (!cap.no_breaks && !cap.hourly) ctl.append(el('button', { class: 'btn sec', id: 'pause', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: (e) => toggleOverlay('reasons', e.currentTarget) }, ico('cup'), 'Take a break')); }
  else if (st.pause && st.pause.reason === 'scheduled') box.append(el('div', { class: 'note', id: 'sched-note', role: 'status' }, ico('cup'), el('span', {}, st.breakGrace ? 'Nothing to press: type or move your mouse and the timer starts again.' : 'Nothing to press: the timer starts again by itself when you’re back.')));
  else ctl.append(el('button', { class: 'btn go', id: 'resume', onclick: async () => { err.textContent = ''; const x = await API.resume(); if (x.error) err.textContent = x.error; } }, ico('play'), 'Back to work'));
  if (!cap.no_stop) ctl.append(el('button', { class: 'btn stop', id: 'stop', onclick: (e) => openOverlay('stop', e.currentTarget) }, ico('stop'), 'Stop'));
  if (ctl.children.length) box.append(ctl);
  if (cap.no_stop) box.append(el('div', { class: 'note', id: 'nostop-note' }, ico('clock'), el('span', {}, cap.always_on ? 'Runs whenever this computer is on. There’s no Stop button on this account.' : 'Ends automatically at the end of your shift. There’s no Stop button on this account.')));
}
// your open tasks; the current one can be sent for review from here
function buildMyTasks(st) {
  const box = $('mytasks'); if (!box) return; clear(box);
  const open = myTasks.filter((t) => t.status !== 'done');
  const curId = st.active ? String(st.taskId || '') : selectedTask;
  box.append(el('div', { class: 'lh' }, el('h2', { id: 'yt-h' }, 'Your tasks'), el('span', {}, open.length ? `${open.length} open` : '')));
  if (!open.length) { box.append(el('div', { class: 'empty' }, 'Nothing assigned to you. Tasks made on the Staffwarden website show up here by themselves.')); return; }
  const sorted = [...open].sort((a, b) => (String(b.id) === curId) - (String(a.id) === curId) || (a.status === 'in_review') - (b.status === 'in_review') || (b.status === 'in_progress') - (a.status === 'in_progress') || (!!b.overdue - !!a.overdue) || (!!b.due_today - !!a.due_today));
  for (const t of sorted.slice(0, 6)) {
    const isCur = String(t.id) === curId;
    const inReview = t.status === 'in_review';
    const canChoose = !st.paused && !inReview && !isCur;
    const finish = isCur && st.active && !inReview
      ? el('button', { class: 'btn sm sec', onclick: async () => {
        const done = isPersonal(t) || !reviewOn();
        const r = await API.setTaskStatus(t.id, done ? 'done' : 'in_review');
        if (r.error) { toast(r.error); return; }
        await loadTasks(); bodyKey = null; update(lastStatus || st);
        toast(done ? 'Task marked done.' : 'Sent for review. Your manager will approve it or send it back.');
      } }, isPersonal(t) || !reviewOn() ? 'Mark done' : 'Send for review') : null;
    const tag = inReview ? el('span', { class: 'tag rev' }, 'In review') : t.overdue ? el('span', { class: 'tag late' }, 'Overdue') : dueText(t) && !finish ? el('span', { class: 'tag due' }, dueText(t)) : null;
    const main = el(canChoose ? 'button' : 'div', { class: 'tt', style: 'flex-direction:row;align-items:center;gap:12px', title: canChoose ? `Work on ${t.title}` : null, onclick: canChoose ? () => choose({ id: String(t.id), pid: t.project_id ? String(t.project_id) : '', title: t.title }) : null },
      el('span', { class: `dot${t.status === 'in_progress' || isCur ? ' prog' : ''}`, 'aria-hidden': 'true' }),
      el('span', { class: 'tt' }, el('b', { title: t.title }, t.title), el('small', {}, t.project || 'No project')));
    box.append(el('div', { class: 'row' }, main, finish, tag));
  }
}
async function choose(row) {
  const st = lastStatus || {};
  if (st.running && String(st.taskId || '') !== (row ? row.id : '')) {
    // switching while the timer runs: one step on the same running timer (no stop, no Start button between)
    closeOverlay();
    selectedTask = row ? row.id : ''; selectedProject = row ? row.pid : '';
    lastStatus = { ...st, taskId: row ? Number(row.id) : null, projectId: row && row.pid ? Number(row.pid) : null };
    bodyKey = null; update(lastStatus);                   // the new task shows at once
    const b = await API.switchTask(row && row.pid ? Number(row.pid) : null, row ? Number(row.id) : null);
    if (b && b.error) toast(b.error); else toast(row ? `Now working on ${row.title}.` : 'Now working without a task.');
    loadTasks().then(() => { bodyKey = null; if (lastStatus) update(lastStatus); });
    return;
  }
  selectedTask = row ? row.id : ''; selectedProject = row ? row.pid : '';
  closeOverlay(); bodyKey = null; if (lastStatus) update(lastStatus);
}

// ---------- overlays: the menu, break reasons, the task sheet, stop, settings ----------
function toggleOverlay(name, btn) { if (overlay === name) closeOverlay(); else openOverlay(name, btn); }
function openOverlay(name, btn) {
  if (overlay !== 'none') closeOverlay(false);
  overlay = name; opener = btn || null;
  if (btn) btn.setAttribute('aria-expanded', 'true');
  if (name === 'picker') { pickQuery = ''; pickProj = 'all'; }
  renderOverlay();
}
function closeOverlay(restore = true) {
  if (overlay === 'none') return;
  const was = overlay; overlay = 'none';
  if (opener) opener.setAttribute('aria-expanded', 'false');
  const ov = $('ov');
  const sheet = ov && ov.querySelector('.sheet');
  const done = () => { if (ov && overlay === 'none') clear(ov); };
  if (sheet && !reducedMotion() && (was === 'picker' || was === 'settings')) { sheet.classList.add('out'); const s = ov.querySelector('.scrim'); if (s) s.style.opacity = '0'; setTimeout(done, 190); } else done();
  if (restore && opener && document.body.contains(opener)) opener.focus({ preventScroll: true });
  opener = null;
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && overlay !== 'none') { e.preventDefault(); closeOverlay(); } });
function renderOverlay() {
  const ov = $('ov'); if (!ov) return; clear(ov);
  if (overlay === 'none') return;
  const st = lastStatus || {};
  const scrim = el('div', { class: overlay === 'menu' || overlay === 'reasons' ? 'scrim clear' : 'scrim', onclick: () => closeOverlay() });
  ov.append(scrim);
  if (overlay === 'menu') {
    const active = !!st.active;
    const mi = (icon, label, on, extra = {}) => el('button', { class: 'mi', role: 'menuitem', ...extra, onclick: on }, ico(icon), label, extra.hint ? el('small', {}, extra.hint) : null);
    const pop = el('div', { class: 'pop menu', role: 'menu', 'aria-label': 'Menu' },
      mi('chart', 'Your day so far', () => { closeOverlay(false); showSummary(); }),
      me && me.capabilities && (me.capabilities.hide_shots || me.capabilities.no_test_shot) ? null : mi('camera', 'Test a screenshot', () => { closeOverlay(false); testCapture(); }, { disabled: st.screenPermission !== 'granted' }),
      mi('gear', 'Settings', () => { openOverlay('settings', $('menubtn')); }),
      el('div', { class: 'sepl', role: 'separator' }),
      me && me.capabilities && me.capabilities.no_open_web ? null : mi('ext', 'Open the website', () => { closeOverlay(); API.openDashboard(); }),
      mi('out', 'Sign out', async () => { closeOverlay(false); const r = await API.logout(); if (r.error) toast(r.error); else boot(); }, { disabled: active, hint: active ? 'Stop first' : '' }));
    ov.append(pop); menuKeys(pop);
  } else if (overlay === 'reasons') {
    const ctl = $('ctl'); if (!ctl) { overlay = 'none'; clear(ov); return; }
    const sh = st.shift;
    const planId = (reasons().find((r) => /lunch|dinner|meal/.test(r.id)) || {}).id;
    const pop = el('div', { class: 'pop reasons', role: 'menu', 'aria-label': 'Kind of break' },
      el('div', { class: 'ph' }, 'Not counted, no screenshots'),
      reasons().map((r) => el('button', { class: 'mi', role: 'menuitem', onclick: async () => {
        closeOverlay(false); $('err').textContent = '';
        const x = await API.pause(r.id); if (x.error) $('err').textContent = x.error;
      } }, r.label, planId && r.id === planId && sh && sh.breakText ? el('small', {}, `Planned ${sh.breakText.split(/\s*[–-]\s*/)[0]}`) : null)));
    ctl.append(pop);
    // open where the whole list can be seen: under the button when it fits there, above when it fits there,
    // otherwise under the button with the page scrolled so nothing is cut off by the top of the window
    const sc = $('body'), cr = ctl.getBoundingClientRect(), br = sc ? sc.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    const need = pop.offsetHeight + 12;
    if (br.bottom - cr.bottom >= need || cr.top - br.top < need) {
      pop.classList.add('down');
      if (br.bottom - cr.bottom < need) pop.scrollIntoView({ block: 'nearest' });
    }
    // the popover lives in the controls (so it sits on the button) but leaves with the overlay
    const obs = () => { if (overlay !== 'reasons') pop.remove(); else requestAnimationFrame(obs); }; requestAnimationFrame(obs);
    menuKeys(pop);
  } else if (overlay === 'picker') {
    ov.append(pickerSheet(st));
  } else if (overlay === 'stop') {
    const s = st;
    const keep = el('button', { class: 'btn sec', id: 'keep', onclick: () => closeOverlay() }, 'Keep working');
    const go = el('button', { class: 'btn danger', id: 'confirm-stop', onclick: async () => {
      go.disabled = true; go.textContent = 'Stopping…';
      const r = await API.stop();
      if (r.error) { toast(r.error); closeOverlay(); return; }
      overlay = 'none'; showSummary(r.summary, true);
    } }, 'Stop timer');
    ov.append(el('div', { class: 'dlg', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'st-h', 'aria-describedby': 'st-p' },
      el('h2', { id: 'st-h' }, 'Stop for today?'),
      el('p', { id: 'st-p' }, s.paused ? 'You are on a break. Stopping ends your session; you can start again any time.' : 'Your time is saved and screenshots stop. You can start again any time.'),
      el('div', { class: 'dsum' }, el('div', {}, el('b', { class: 'num' }, dur(s.todayWorkedSecs)), el('span', {}, 'Worked')), el('div', {}, el('b', { class: 'num' }, dur(s.todayBreakSecs)), el('span', {}, 'Breaks')), el('div', {}, el('b', { class: 'num' }, s.activityPct != null ? s.activityPct + '%' : '–'), el('span', {}, 'Activity'))),
      el('div', { class: 'ctl' }, keep, go)));
    keep.focus();
  } else if (overlay === 'checkout') {
    const k = ck && ck.check_in;
    const keep = el('button', { class: 'btn sec', id: 'ck-keep', onclick: () => closeOverlay() }, 'Not yet');
    const go = el('button', { class: 'btn pri', id: 'ck-confirm', onclick: async () => {
      go.disabled = true; go.textContent = 'Checking out…';
      const r = await API.checkOut();
      closeOverlay(false);
      if (r && r.error) { toast(r.error); await loadCheckin(); return; }
      ck = r; renderCheckin(); toast(`Checked out at ${clockText(r.check_in.out_at)}.`);
    } }, 'Check out');
    const early = ck && Date.now() < Date.parse(ck.shift.end);
    ov.append(el('div', { class: 'dlg', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'ck-h', 'aria-describedby': 'ck-p' },
      el('h2', { id: 'ck-h' }, 'Check out for today?'),
      el('p', { id: 'ck-p' }, `${k ? `You checked in at ${clockText(k.in_at)}. ` : ''}Checking out now ends your attendance day${early ? `, before your shift ends at ${clockText(ck.shift.end)}. The timer keeps running until then` : ''}.`),
      el('div', { class: 'ctl' }, keep, go)));
    keep.focus();
  } else if (overlay === 'settings') {
    ov.append(settingsSheet());
  }
}
// arrow keys move through a menu; the first item gets focus
function menuKeys(pop) {
  const items = () => [...pop.querySelectorAll('.mi:not(:disabled)')];
  pop.addEventListener('keydown', (e) => {
    const list = items(), i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
  });
  const f = items()[0]; if (f) f.focus();
}
function pickRows() {
  const rows = [], seen = new Set();
  for (const t of myTasks) {
    if (t.status === 'in_review' || t.status === 'done') continue;
    seen.add(t.id);
    rows.push({ id: String(t.id), title: t.title, project: t.project || 'No project', pid: t.project_id ? String(t.project_id) : '', due: dueText(t), late: !!t.overdue, group: t.status === 'in_progress' ? 'In progress' : 'To do' });
  }
  for (const p of projects) for (const t of p.tasks || []) {
    if (t.done || t.status === 'in_review' || seen.has(t.id)) continue;
    rows.push({ id: String(t.id), title: t.name, project: p.name, pid: String(p.id), due: '', group: 'Other tasks in your projects' });
  }
  const q = pickQuery.trim().toLowerCase();
  return rows.filter((r) => (pickProj === 'all' || r.pid === pickProj) && (!q || `${r.title} ${r.project}`.toLowerCase().includes(q)));
}
function pickerSheet(st) {
  const cur = st.active ? String(st.taskId || '') : selectedTask;
  const list = el('div', { class: 'scroller', role: 'radiogroup', 'aria-label': 'Task' });
  const opt = (r) => el('button', { class: 'opt', role: 'radio', 'aria-checked': String(r ? r.id === cur : !cur), onclick: () => choose(r) },
    el('span', { class: 'radio' }), el('span', { class: 'tt' }, el('b', { title: r ? r.title : '' }, r ? r.title : 'No task'), el('small', {}, r ? r.project : 'Your time still counts; it just isn’t on a task')),
    r && r.due ? el('span', { class: `tag ${r.late ? 'late' : 'due'}` }, r.due) : null);
  const fill = () => {
    clear(list);
    const rows = pickRows();
    if (!pickQuery && pickProj === 'all' && !isHourly()) list.append(opt(null));
    for (const g of ['In progress', 'To do', 'Other tasks in your projects']) {
      const these = rows.filter((r) => r.group === g);
      if (these.length) list.append(el('div', { class: 'grp' }, g), ...these.map(opt));
    }
    if (!rows.length) list.append(el('div', { class: 'empty', style: 'text-align:center' }, pickQuery ? 'No task matches that.' : 'No open tasks here. Managers add tasks on the Staffwarden website; new ones show up here by themselves.'));
  };
  const search = el('input', { type: 'search', id: 'pkq', placeholder: 'Search tasks and projects', 'aria-label': 'Search tasks and projects', value: pickQuery, oninput: (e) => { pickQuery = e.target.value; fill(); } });
  const chips = el('div', { class: 'chips', role: 'group', 'aria-label': 'Project' });
  const chipsFill = () => {
    clear(chips);
    const used = projects.filter((p) => (p.tasks || []).some((t) => !t.done) || myTasks.some((t) => t.project_id === p.id));
    for (const p of [{ id: 'all', name: 'All projects' }, ...used]) {
      const id = String(p.id);
      chips.append(el('button', { class: 'chipb', 'aria-pressed': String(pickProj === id), onclick: () => { pickProj = id; chipsFill(); fill(); } }, id === 'all' ? null : el('i', { style: `background:${projColor(p.id)}` }), p.name));
    }
  };
  chipsFill(); fill();
  setTimeout(() => search.focus({ preventScroll: true }), 30);
  return el('div', { class: 'sheet', id: 'picker', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pk-h' },
    el('div', { class: 'grab', 'aria-hidden': 'true' }),
    el('div', { class: 'sh' }, el('h2', { id: 'pk-h' }, 'What are you working on?'), el('button', { class: 'ib', 'aria-label': 'Close', onclick: () => closeOverlay() }, ico('x'))),
    el('label', { class: 'find' }, ico('search'), search), chips, list,
    el('div', { class: 'sf' }, el('i', { class: 'live', 'aria-hidden': 'true' }), st.running ? 'Switching task starts a new session; your time so far stays on the old one.' : 'New tasks from the website show up here by themselves.'));
}
function settingsSheet() {
  const cap = (me && me.capabilities) || {};
  const login = cap.auto_start
    ? el('span', { class: 'ts' }, 'Always on')
    : el('button', { class: 'sw', role: 'switch', 'aria-checked': 'false', 'aria-label': 'Open when this computer starts', onclick: async () => {
      const want = login.getAttribute('aria-checked') !== 'true';
      login.setAttribute('aria-checked', String(want));
      const r = await API.setOpenAtLogin(want); if (r && !r.error) login.setAttribute('aria-checked', String(!!r.openAtLogin));
    } });
  if (!cap.auto_start) API.prefs().then((p) => { if (p && !p.error) login.setAttribute('aria-checked', String(!!p.openAtLogin)); });
  const seg = (label, opts, value, pick) => el('div', { class: 'seg2', role: 'group', 'aria-label': label }, opts.map(([v, t]) => el('button', { 'aria-pressed': String(v === value), onclick: () => pick(v) }, t)));
  const boostRow = el('div', { class: 'set' });
  const drawBoost = (p) => {
    if (!p || p.error) return;
    boostRow.replaceChildren(el('span', { class: 'tt full' }, el('b', {}, 'Boosts from the owner'), el('small', {}, 'How a cheer reaches your screen')),
      seg('How boosts arrive', [['clip', 'Pop up in the corner'], ['note', 'Notification only']], p.popup, async (v) => drawBoost(await API.setBoostPrefs({ popup: v }))),
      p.popup === 'clip' ? seg('Which corner', [['right', 'Bottom right'], ['left', 'Bottom left']], p.corner, async (v) => drawBoost(await API.setBoostPrefs({ corner: v }))) : null);
  };
  API.boostPrefs().then(drawBoost);
  // which builds this person is offered: stable (only what the company has released to them) or early (the newest, right away)
  const chRow = el('div', { class: 'set' });
  const companyEarly = !!(me && me.update_channel_company === 'early');
  const drawChannel = () => {
    const cur = companyEarly ? 'early' : (me && me.update_channel) || 'stable';
    chRow.replaceChildren(el('span', { class: 'tt full' }, el('b', {}, 'Updates'),
      el('small', { style: 'white-space:normal;overflow:visible;text-overflow:clip' }, companyEarly ? 'Your company gets every new version as soon as it exists.' : cur === 'early' ? 'You get new versions as soon as they exist. They may have rough edges.' : 'You get versions your company has tested and released.')),
      companyEarly ? null : seg('Updates', [['stable', 'Stable'], ['early', 'Early access']], cur, async (v) => {
        const r = await API.setUpdateChannel(v);
        if (r && !r.error && me) { me.update_channel = r.update_channel; const u = await API.checkUpdate(); if (u && u.answer === 'available') { updLater = null; renderUpdate(u); } }
        drawChannel();
      }));
  };
  drawChannel();
  const verMsg = el('small', { role: 'status' }, upd && upd.status === 'available' ? `Version ${upd.latest} is ready` : 'You have the latest version');
  const chk = el('button', { class: 'btn sm sec', onclick: async () => {
    chk.disabled = true; chk.textContent = 'Checking…';
    const r = await API.checkUpdate();
    chk.disabled = false; chk.textContent = 'Check for updates';
    verMsg.textContent = !r || r.error || r.answer === 'offline' ? 'Could not reach the server' : r.answer === 'unsupported' ? 'Updates work in the installed app' : r.answer === 'available' ? `Version ${r.latest} is ready` : 'You have the latest version';
    if (r && r.answer === 'available') { updLater = null; renderUpdate(r); }
  } }, 'Check for updates');
  // Monitoring: the full first-run "How it works" walkthrough is always here — unless the company hides this link
  // (capabilities.no_how_to). Hiding it never touches the first-run consent screen, which still discloses what is
  // recorded and is still agreed to before tracking can start, and again whenever what is captured changes.
  const monitorRow = cap.no_how_to ? null : el('div', { class: 'set' },
    el('span', { class: 'tt full' }, el('b', {}, 'Monitoring')),
    el('button', { class: 'btn sm sec', onclick: () => { closeOverlay(false); policyView(true); } }, 'How it works'));

  return el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'se-h' },
    el('div', { class: 'grab', 'aria-hidden': 'true' }),
    el('div', { class: 'sh' }, el('h2', { id: 'se-h' }, 'Settings'), el('button', { class: 'ib', id: 'se-x', 'aria-label': 'Close', onclick: () => closeOverlay() }, ico('x'))),
    el('div', { class: 'scroller' },
      monitorRow,
      el('div', { class: 'set' }, el('span', { class: 'tt' }, el('b', {}, 'Open when this computer starts'), el('small', {}, cap.auto_start ? 'Your company requires this' : 'So the timer is ready when your shift begins')), login),
      boostRow, chRow,
      el('div', { class: 'set' }, el('span', { class: 'tt' }, el('b', {}, `Version ${(upd && upd.current) || ''}`), verMsg), chk)));
}

// ---------- the day ----------
async function showSummary(sum, justStopped = false) {
  if (!sum) { sum = await API.summary(); if (sum.error) { toast(sum.error); return; } }
  clear(); bodyKey = null; permKey = null; overlay = 'none';
  const segs = sum.segments || [];
  const ribbon = el('div', { class: 'ribbon', role: 'img', 'aria-label': 'Your day: working, breaks and idle time' });
  if (segs.length) {
    const a = Date.parse(segs[0].s), b = Math.max(Date.parse(segs[segs.length - 1].e), a + 60000), span = b - a;
    for (const g of segs) ribbon.append(el('span', { class: `seg ${g.t === 'b' ? 'b' : g.t === 'i' ? 'i' : 'w'}`, style: `left:${((Date.parse(g.s) - a) / span) * 100}%;width:${Math.max(0.6, ((Date.parse(g.e) - Date.parse(g.s)) / span) * 100)}%` }));
  }
  const sh = lastStatus && lastStatus.shift;
  const planned = sh && sh.endMs > sh.startMs ? (sh.endMs - sh.startMs - (sh.breakEndMs > sh.breakStartMs ? sh.breakEndMs - sh.breakStartMs : 0)) / 1000 : null;
  const breaks = sum.breaks || [];
  const done = el('button', { class: 'btn pri wide', id: 'done', onclick: () => boot() }, justStopped ? 'Done' : 'Back to the timer');
  const w = el('div', { class: 'win' }, topBar(false), enter(el('div', { class: 'body' },
    el('div', {}, el('h1', { class: 'title' }, justStopped ? 'Timer stopped' : 'Your day so far'), el('div', { class: 'sub', style: 'margin-top:4px' }, dayLabel(sum.day))),
    justStopped ? el('div', { class: 'note ok', role: 'status' }, ico('check'), el('span', {}, 'Saved. Your manager sees the same numbers.')) : null,
    el('div', { class: 'dtiles' },
      el('div', { class: 'card dt w' }, el('span', { class: 'lbl' }, 'Worked'), el('b', { class: 'num' }, dur(sum.worked_secs)), el('span', { class: 'ts' }, planned ? `of ${dur(planned)} planned` : 'Breaks left out')),
      el('div', { class: 'card dt b' }, el('span', { class: 'lbl' }, 'On breaks'), el('b', { class: 'num' }, dur(sum.break_secs)), el('span', { class: 'ts' }, sum.break_count ? `${sum.break_count} break${sum.break_count === 1 ? '' : 's'}, not counted` : 'Not counted')),
      el('div', { class: 'card dt i' }, el('span', { class: 'lbl' }, 'Idle'), el('b', { class: 'num' }, dur(sum.idle_secs)), el('span', { class: 'ts' }, 'Still counted as work')),
      el('div', { class: 'card dt a' }, el('span', { class: 'lbl' }, 'Activity'), el('b', { class: 'num' }, sum.activity_pct == null ? '–' : sum.activity_pct + '%'), el('span', { class: 'ts' }, 'Keyboard and mouse'))),
    el('section', { class: 'card stack', style: 'padding:16px' },
      el('div', { class: 'hrow' }, el('h2', { style: 'margin:0;font-size:15px;font-weight:600;flex:1' }, 'How the day went'), el('span', { class: 'shift num' }, sum.first_start ? `${tod(sum.first_start)} to ${sum.last_end ? tod(sum.last_end) : 'now'}` : 'No time yet')),
      segs.length ? ribbon : null,
      segs.length ? el('div', { class: 'legend' }, el('span', {}, el('i', { class: 'w' }), 'Working'), el('span', {}, el('i', { class: 'b' }), 'Break'), el('span', {}, el('i', { class: 'i' }), 'Idle, counted')) : null,
      me && me.capabilities && me.capabilities.no_test_shot ? null : el('div', { class: 'ts' }, `${sum.shots} screenshot${sum.shots === 1 ? '' : 's'} · ${sum.sessions} session${sum.sessions === 1 ? '' : 's'}`)),
    el('section', { class: 'card list', 'aria-labelledby': 'bp-h' },
      el('div', { class: 'lh' }, el('h2', { id: 'bp-h' }, 'Breaks and pauses'), el('span', {}, breaks.length ? String(breaks.length) : '')),
      breaks.length ? breaks.map((b) => {
        const idleish = b.type === 'idle' || b.type === 'away';
        const what = b.type === 'away' ? 'Computer asleep or off' : b.type === 'idle' ? (b.counted ? 'Idle, timer kept running' : 'Idle, timer paused itself') : reasonLabel(b.reason);
        const counted = b.counted || idleish && b.counted !== false;
        return el('div', { class: 'row' }, el('span', { class: 'chipi', style: idleish ? null : 'color:var(--am)' }, ico(idleish ? 'moon' : 'cup')),
          el('span', { class: 'tt' }, el('b', {}, what), el('small', {}, `${tod(b.started_at)} to ${b.ended_at ? tod(b.ended_at) : 'now'} · ${counted ? 'counted' : 'not counted'}`)),
          el('span', { class: 'len num' }, dur(b.secs)));
      }) : el('div', { class: 'empty' }, 'You did not take a break today.')),
    done)));
  root.append(w);
  done.focus();
}

// ---------- test screenshot ----------
async function testCapture() {
  const box = $('preview'), b = $('test');
  if (!box || !b) return;
  clear(box);
  b.disabled = true; b.textContent = 'Capturing…';
  const r = await API.testCapture();
  b.disabled = false; b.textContent = 'Test a screenshot';
  if (r.error) { box.append(el('div', { class: 'preview' }, el('div', { class: 'err' }, r.error))); return; }
  box.append(el('div', { class: 'preview' },
    el('img', { src: r.image, alt: 'Preview of what a screenshot looks like' }),
    el('p', {}, `This is exactly what gets captured (${r.screens} screen${r.screens === 1 ? '' : 's'}). Nothing was saved or uploaded.${r.full ? ' A private window is open on a screen the app could not place, so that screen is hidden.' : r.masked ? ' Black areas are private windows that are hidden.' : ''}`),
    el('button', { class: 'btn sm sec', style: 'align-self:flex-start', onclick: () => clear(box) }, 'Hide preview')));
  box.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
}

// ---------- notices: permission, a recovered session, account paused, shift over, another device ----------
// Rebuilt only when what they say changes, never on the 1-second refresh, so a click is never lost.
function renderPerm(st) {
  const box = $('perm'); if (!box) return;
  const key = `${st.screenPermission}|${st.devMode}`;
  if (key === permKey) return;
  permKey = key; clear(box);
  if (st.screenPermission === 'granted') return;
  const appName = st.devMode ? 'Electron (and the terminal you started it from)' : 'Staffwarden';
  const settingsBtn = el('button', { class: 'btn sm sec', onclick: () => API.openPermissionSettings() }, 'Open System Settings');
  if (st.screenPermission === 'not-determined') {
    box.append(enter(el('div', { class: 'note warn', role: 'alert' }, ico('warn'), el('div', {}, el('b', {}, 'Allow screen recording'), el('div', {}, 'Staffwarden needs it to take screenshots. Press Allow, then choose Allow in the dialog macOS shows.'),
      el('div', { class: 'acts2' }, el('button', { class: 'btn sm pri', onclick: () => API.requestPermission() }, 'Allow screen recording'), settingsBtn)))));
  } else {
    box.append(enter(el('div', { class: 'note warn', role: 'alert' }, ico('warn'), el('div', {}, el('b', {}, 'Screen recording is off'), el('div', {}, 'Staffwarden needs it to take screenshots. Until it’s on, the timer can’t start.'),
      el('ol', {}, el('li', {}, 'Open System Settings, Privacy and Security, Screen and System Audio Recording.'), el('li', {}, `Switch on ${appName}.`), el('li', {}, 'Come back and relaunch. macOS applies it after a restart.')),
      el('div', { class: 'acts2' }, settingsBtn, el('button', { class: 'btn sm pri', onclick: () => API.relaunch() }, 'Relaunch Staffwarden'))))));
  }
}
function renderNotices(st) {
  const box = $('notices'); if (!box) return;
  const acct = me && me.account && me.account.paused ? `${me.account.status}|${me.account.billing ? 1 : 0}` : '';
  const key = `${acct}|${st.recovered ? JSON.stringify(st.recovered) : ''}|${st.active && st.shiftOver ? st.shiftEnd : ''}|${st.otherDevice ? 1 : 0}`;
  if (key === noticeKey) return;
  noticeKey = key; clear(box);
  if (acct) box.append(el('div', { class: 'note warn', role: 'status' }, ico('warn'), el('div', {}, el('b', {}, me.account.status === 'closed' ? 'This company’s account is closed' : 'Tracking is paused'),
    el('div', {}, me.account.billing ? 'Choose a plan on the website to start tracking again. Nothing is lost.' : 'The company’s Staffwarden account needs attention, and the owner already knows. Your hours, payslips and time off are all still on the website.'))));
  if (st.recovered) box.append(el('div', { class: 'note', role: 'status' }, ico('clock'), el('div', { style: 'flex:1' },
    el('div', {}, st.recovered.continued
      ? `Your timer carried on after your computer was off from ${tod(new Date(st.recovered.endedAtMs).toISOString())} to ${tod(new Date(st.recovered.resumedAtMs).toISOString())}. That time counts as work and shows as idle.`
      : `Your last session ended at ${tod(new Date(st.recovered.endedAtMs).toISOString())} because the app was closed. The time after that was not counted.`),
    el('div', { class: 'acts2' }, el('button', { class: 'btn sm sec', onclick: async () => { await API.ackRecovered(); noticeKey = null; lastStatus = { ...lastStatus, recovered: null }; renderNotices(lastStatus); } }, 'Dismiss')))));
  if (st.active && st.shiftOver) box.append(el('div', { class: 'note warn', role: 'status' }, ico('clock'), el('div', {}, el('b', {}, `Your shift ended at ${st.shiftEnd}`), el('div', {}, 'If you’re done for the day, stop your timer before you shut down.'))));
  if (st.otherDevice) box.append(el('div', { class: 'note', role: 'status' }, ico('tablet'), el('div', {}, el('b', {}, 'Working on another device'), el('div', {}, 'While your timer is on, this computer stays awake and keyboard and mouse activity is not measured. Keep the lid open.'))));
}
// Paid by the hour, and the task the timer runs on was marked done (by them or someone else) or went away:
// they pick the next one, or after 5 minutes the timer stops, so no time is paid on a finished task.
const DONE_GRACE_MS = 5 * 60000;
let doneSince = null, doneTask = null, doneStopping = false, doneTitle = null;
const rememberTitle = (st) => { const c = st && st.taskId ? myTasks.find((t) => String(t.id) === String(st.taskId)) : null; if (c) doneTitle = c.title; };
function renderDone(st) {
  const box = $('donebox'); if (!box) return;
  const cur = st.running && isHourly() && tasksLoaded && st.taskId ? myTasks.find((t) => String(t.id) === String(st.taskId)) : undefined;
  const finished = st.running && isHourly() && tasksLoaded && st.taskId && (!cur || cur.status === 'done');
  if (cur) doneTitle = cur.title;
  if (!finished) { doneSince = null; doneTask = null; if (box.firstChild) clear(box); return; }
  if (doneTask !== String(st.taskId)) { doneTask = String(st.taskId); doneSince = Date.now(); clear(box); }
  const left = Math.max(0, DONE_GRACE_MS - (Date.now() - doneSince));
  if (left <= 0 && !doneStopping) {
    doneStopping = true;
    API.stop().then((r) => { doneStopping = false; if (r && r.error) toast(r.error); else toast('Your timer stopped: the task you were on is done. Pick the next one to start again.'); });
    return;
  }
  const mm = `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;
  const title = (cur && cur.title) || doneTitle || seenTitles.get(String(st.taskId));
  const text = `${title ? `“${title}”` : 'The task you were working on'} ${cur ? 'was marked done' : 'is done or no longer yours'}. Pick your next task to keep going. If you don’t, the timer stops in ${mm} and that time isn’t paid.`;
  if (box.firstChild) { const t = box.querySelector('.donetext'); if (t && t.textContent !== text) t.textContent = text; return; }
  box.append(enter(el('div', { class: 'note warn', role: 'alert' }, ico('warn'), el('div', { style: 'flex:1' }, el('b', {}, 'Your task is finished'), el('div', { class: 'donetext' }, text),
    el('div', { class: 'acts2' },
      el('button', { class: 'btn sm pri', onclick: (e) => openOverlay('picker', e.currentTarget) }, 'Pick the next task'),
      el('button', { class: 'btn sm sec', onclick: async () => { const r = await API.stop(); if (r && r.error) toast(r.error); } }, 'Stop for now'))))));
}
function renderIdle(st) {
  const box = $('idlebox'); if (!box) return;
  const show = st.running && st.idle;
  if (!show) { if (box.firstChild) clear(box); return; }
  const mins = st.idleSinceMs ? Math.max(1, Math.round((Date.now() - st.idleSinceMs) / 60000)) : null;
  const paid = !isHourly() || (me.capabilities.hourly && me.capabilities.hourly.pay_idle);
  const text = `${mins ? `No keyboard or mouse for ${mins} minute${mins === 1 ? '' : 's'}.` : 'No keyboard or mouse for a while.'} ${paid ? 'It still counts, shown as idle time' : 'This time isn’t paid'}, and ${me.capabilities.idle_shots ? `screenshots carry on until ${me.capabilities.idle_shots} minutes have passed` : 'screenshots wait until you’re back'}.`;
  if (box.firstChild) { const t = box.querySelector('.idletext'); if (t && t.textContent !== text) t.textContent = text; return; }
  box.append(enter(el('div', { class: 'note idl', role: 'alert' }, ico('moon'), el('div', { style: 'flex:1' }, el('b', {}, 'Are you still there?'), el('div', { class: 'idletext' }, text),
    el('div', { class: 'acts2' }, el('button', { class: 'btn sm pri', onclick: () => clear(box) }, 'I’m here'), isHourly() ? el('button', { class: 'btn sm sec', onclick: async () => { const r = await API.stop(); if (r && r.error) toast(r.error); } }, 'Stop for now') : el('button', { class: 'btn sm sec', onclick: (e) => { const p = $('pause'); if (p) openOverlay('reasons', p); else e.currentTarget.blur(); } }, 'Take a break'))))));
}

// ---------- every status (once a second while tracking) ----------
function update(st) {
  lastStatus = st;
  if (!$('body') || !$('hero')) return;
  if (!st.active && (overlay === 'stop' || overlay === 'reasons')) closeOverlay(false);
  if (!st.running && overlay === 'reasons') closeOverlay(false);
  if (st.active) { selectedTask = st.taskId ? String(st.taskId) : ''; selectedProject = st.projectId ? String(st.projectId) : ''; }
  // the company's switches (no stop, no breaks, hidden screenshots) arrive with every status, so a change in the console shows up here without a restart
  if (st.caps && me) { const was = ckOn(); me.capabilities = st.caps; if (ckOn() !== was) loadCheckin(); }
  const cp = (me && me.capabilities) || {};
  const key = `${st.mode}|${st.screenPermission}|${st.taskId || ''}|${selectedTask}|${st.pause ? st.pause.reason : ''}|${myTasks.map((t) => t.id + t.status).join(',')}|${me && me.account && me.account.paused ? 1 : 0}|${st.shiftOver ? 1 : 0}|${cp.no_stop ? 1 : 0}${cp.no_breaks ? 1 : 0}${cp.hide_shots ? 1 : 0}|${st.breakGrace ? 1 : 0}|${cp.hourly ? 1 : 0}${tasksLoaded ? 1 : 0}`;
  { // screenshot tile and card: shown unless the company keeps screenshots from its staff
    const hs = !!cp.hide_shots, t = $('t-shots'), pv = $('privtext'), grid = document.querySelector('.tiles');
    if (t && t.closest('.tile')) t.closest('.tile').style.display = hs ? 'none' : '';
    if (pv && pv.closest('.card')) pv.closest('.card').style.display = hs ? 'none' : '';
    // no breaks on this account: no break tile or break colour to explain
    const nb = !cp.hourly && !!cp.no_breaks && !(st.shift && st.shift.breakText), bt = $('t-break');
    if (bt && bt.closest('.tile')) bt.closest('.tile').style.display = nb ? 'none' : '';
    document.querySelectorAll('.legend i.b').forEach((i) => { if (i.parentElement) i.parentElement.style.display = nb ? 'none' : ''; });
    const shown = 3 - (hs ? 1 : 0) - (nb ? 1 : 0);
    if (grid) grid.style.gridTemplateColumns = shown < 3 ? `repeat(${shown}, minmax(0, 1fr))` : '';
  }
  if (key !== bodyKey) { bodyKey = key; buildTask(st); buildActs(st); buildMyTasks(st); }
  const mode = st.paused ? 'brk' : st.running ? (st.idle ? 'idl' : 'run') : 'off';
  $('hero').className = `card hero ${mode}`;
  $('pill').className = `pill ${mode}`;
  const why = st.paused && st.pause ? reasonLabel(st.pause.reason) : '';
  $('pilltxt').textContent = st.paused ? (st.pause && st.pause.auto ? 'Paused itself' : /break/i.test(why) ? why : `${why} break`) : st.running ? (st.idle ? 'Idle' : 'Tracking') : 'Not tracking';
  const sh = st.shift;
  const left = () => { if (!sh) return ''; const now = Date.now(); if (now < sh.startMs) return `starts in ${dur((sh.startMs - now) / 1000)}`; if (now < sh.endMs) return `${dur((sh.endMs - now) / 1000)} left in your shift`; return 'your shift is over'; };
  const hourly = isHourly();
  $('shiftline').textContent = hourly ? 'Flexible hours · paid by the hour' : sh ? `Shift ${sh.startText} – ${sh.endText}` : (me && me.title) || '';
  if (st.paused && st.pause) {
    $('digits').textContent = mmss(st.pause.secs);
    const bg = st.breakGrace;
    $('heroSub').textContent = bg
      ? (bg.sched ? `Break ended at ${bg.endText} · starts again when you’re back, or at ${bg.backText}` : `Break ended at ${bg.endText} · back to work by itself at ${bg.backText}`)
      : st.pause.reason === 'scheduled' && st.schedUntil ? `Scheduled break until ${st.schedUntil} · not counted` : `Not counted, no screenshots · ${hms(st.todayWorkedSecs)} worked today`;
    $('heroSub').classList.toggle('late', !!bg);
  } else {
    $('heroSub').classList.remove('late');
    $('digits').textContent = hms(st.todayWorkedSecs);
    $('heroSub').textContent = st.active ? `worked today · this session ${hms(st.sessionSecs)}` : st.screenPermission !== 'granted' ? 'worked today · the timer can’t start yet' : sh ? `worked today · ${left()}` : 'worked today';
    if (hourly && hoursWeek && hoursWeek.week) $('heroSub').textContent = `${st.active ? `this session ${hms(st.sessionSecs)}` : 'worked today'} · ${hm(hoursWeek.week.paid_secs)} paid this week`;
  }
  renderWeek(st);
  if (hourly) { loadHours(hoursMode !== st.mode); hoursMode = st.mode; }
  if (bar) bar.update(st, { tz });
  $('planleg').hidden = !(sh && sh.breakText);
  if (sh && sh.breakText) $('plantext').textContent = `Planned break ${sh.breakText.split(/\s*[–-]\s*/)[0]}`;
  if (hourly) {
    // paid by the hour: the break tile shows the week's paid hours, and how last week stands
    const w = hoursWeek && hoursWeek.week, last = hoursWeek && (hoursWeek.recent || [])[0];
    $('t-break-h').textContent = 'Paid this week';
    $('t-break').textContent = w ? hm(w.paid_secs) : '–';
    $('t-break-l').textContent = !last ? 'Idle not included'
      : last.status === 'approved' ? `Last week ${hm(last.paid_secs)}, approved`
        : last.status === 'sent' ? `Last week sent, waiting${hoursWeek.approvers && hoursWeek.approvers[0] ? ` for ${hoursWeek.approvers[0].split(' ')[0]}` : ''}`
          : last.status === 'back' ? 'Last week was sent back: see the website' : last.paid_secs ? `Last week ${hm(last.paid_secs)}, not sent yet` : 'Idle not included';
    const bt = $('t-break'); if (bt && bt.closest('.tile')) bt.closest('.tile').style.display = '';
  } else {
    $('t-break-h').textContent = 'Breaks';
    $('t-break').textContent = dur(st.todayBreakSecs);
    $('t-break-l').textContent = st.todayBreakCount ? `${st.todayBreakCount} break${st.todayBreakCount === 1 ? '' : 's'}` : 'None yet';
  }
  $('t-shots').textContent = String(st.todayShots || 0);
  $('t-shots-l').textContent = shotsN() === 0 ? 'Off for you' : `${shotsN()} every ${shotsW()} min`;
  $('t-act').textContent = st.running && st.activityPct != null ? st.activityPct + '%' : '–';
  // a dash needs a reason beside it: no timer yet, a break, or the timer running on another computer
  $('t-act-l').textContent = st.otherDevice ? 'Not measured' : st.pause ? 'On a break' : !st.running ? 'Timer is off' : 'Keyboard, mouse';
  $('privtext').textContent = shotsN() === 0
    ? 'Screenshots are off for you. Only your time and activity are tracked, and only while you work.'
    : `Screenshots ${everyText()} at random, only while you work. Private windows are blacked out before anything leaves this computer.`;
  const tb = $('test'); if (tb) { tb.hidden = !!cp.no_test_shot; if (tb.textContent === 'Test a screenshot') tb.disabled = st.screenPermission !== 'granted'; }
  $('queued').textContent = st.lastError && st.running ? `Last capture failed: ${st.lastError}` : st.queued ? `${st.queued} waiting to upload` : st.queuedOther ? `${st.queuedOther} saved for another account that used this computer. They upload when it signs in here again.` : '';
  renderNotices(st); renderPerm(st); renderIdle(st); renderDone(st);
}

// The timer would not start: a newer app is needed (offer Update right here), or what is captured changed.
function startFailed(r, errEl) {
  if (r.code === 'policy-changed') { boot(); return; }
  if (errEl) errEl.textContent = r.error; else toast(r.error);
  if (r.code !== 'update-required') return;
  API.checkUpdate().then((s) => renderUpdate({ ...s, forceShow: true })).catch(() => {});
  if (errEl && !errEl.querySelector('button')) {
    errEl.append(' ', el('button', { class: 'linkbtn', onclick: async () => { errEl.textContent = 'Downloading the update…'; const x = await API.installUpdate(); if (x && x.error) errEl.textContent = x.error; } }, 'Update now'));
  }
}

// Opening: show what was there last time straight away (kept on this computer), then check with the server.
// On a slow connection the window is usable at once instead of empty while it waits.
async function boot() {
  let shown = false, early = null;
  try {
    const q = await API.quickState();
    // signed in: ask for the projects and tasks at the same time as who we are, not after
    if (q && q.loggedIn && !q.cached) early = Promise.all([API.projects().catch(() => null), loadTasks().catch(() => {})]);
    if (q && q.cached && q.user && q.user.consented) {
      me = q.user; settings = q.settings || settings; tz = q.user.tz_offset_min ?? tz;
      projects = Array.isArray(q.projects) ? q.projects : []; myTasks = Array.isArray(q.tasks) ? q.tasks : [];
      mainView(q.status); shown = true;
    }
  } catch { /* no copy yet: wait for the server as before */ }
  const s = await API.state();
  if (!s.loggedIn) return loginView(s.serverUrl, '', s.fixedServer);
  if (!s.user) { if (shown) return; return loginView(s.serverUrl, 'Cannot reach the server. Check your internet connection.', s.fixedServer); }
  me = s.user; settings = s.settings || settings; tz = s.user.tz_offset_min ?? tz;
  if (!s.user.consented && me.capabilities && me.capabilities.web_consent) return webAgreeView();
  if (!s.user.consented) { const pc = s.user.policy_changes; if (pc && pc.reaccept && ((pc.news || []).length || (pc.settings || []).length)) return changesView(pc); return (me.capabilities && me.capabilities.short_intro) ? shortPolicyView() : policyView(); }
  if (shown) { bodyKey = null; if (lastStatus) update(lastStatus); refreshLists(true); return; }
  const [p] = await (early || Promise.all([API.projects(), loadTasks()]));
  projects = Array.isArray(p) ? p : [];
  mainView(s.status);
}

// ---------- updates: a card at the top of the timer, or along the bottom elsewhere ----------
const mb = (b) => (b / 1048576).toFixed(b < 10485760 ? 1 : 0);
function renderUpdate(st) {
  if (st) upd = st;
  if (st && st.forceShow) updLater = null;
  document.querySelectorAll('.foot .ver').forEach((n) => { n.textContent = upd && upd.current ? `Version ${upd.current}` : ''; });
  document.querySelectorAll('.updcard').forEach((n) => n.remove());
  const show = upd && upd.supported !== false && ['available', 'downloading', 'ready', 'installing', 'error'].includes(upd.status) && !(upd.status === 'available' && updLater === upd.latest);
  if (!show) return;
  const slot = $('updslot');
  const card = el('div', { class: `card updcard${slot ? '' : ' toast'}`, role: 'status', 'aria-live': 'polite', style: 'display:flex;align-items:center;gap:12px;padding:12px' },
    el('span', { class: 'chipi', style: 'background:var(--pris);color:var(--prit)' }, ico('down')));
  const text = (b, s) => el('div', { style: 'flex:1;min-width:0;font-size:13px' }, el('b', { style: 'display:block' }, b), s ? el('span', { style: 'color:var(--ink2)' }, s) : null);
  const install = async () => { const r = await API.installUpdate(); if (r && r.error) renderUpdate(); };
  if (upd.status === 'available') card.append(text(`Version ${upd.latest} is ready`, 'Your timer keeps running while it restarts.'),
    el('button', { class: 'btn sm ghost', onclick: () => { updLater = upd.latest; renderUpdate(); } }, 'Later'), el('button', { class: 'btn sm pri', id: 'upd-go', onclick: install }, 'Restart'));
  else if (upd.status === 'error' && upd.manual) card.append(text(`Install version ${upd.latest} yourself`, upd.error), el('button', { class: 'btn sm pri', onclick: () => API.revealUpdate() }, 'Show it'));
  else if (upd.status === 'error') card.append(text('The update did not finish', upd.error), el('button', { class: 'btn sm pri', onclick: install }, 'Try again'));
  else if (upd.status === 'downloading' || upd.status === 'ready') {
    const pct = upd.status === 'ready' ? 100 : upd.progress || 0;
    card.append(el('div', { style: 'flex:1;min-width:0;font-size:13px;display:flex;flex-direction:column;gap:6px' }, el('b', {}, `Downloading version ${upd.latest}`),
      el('div', { class: 'bar', style: 'height:6px', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, el('span', { class: 'seg', style: `left:0;width:${pct}%;background:var(--pri)` })),
      el('span', { style: 'color:var(--ink2)' }, upd.total ? `${mb(upd.got || 0)} of ${mb(upd.total)} MB. Keep working; the app restarts when it’s ready.` : 'Keep working; the app restarts when it’s ready.')));
  } else if (upd.status === 'installing') card.append(text('Installing the update', 'Staffwarden will close and open again in a moment. Your timer keeps running.'));
  if (slot) slot.append(enter(card)); else (document.querySelector('.win') || document.body).append(card);
}
API.onUpdate((s) => renderUpdate(s));
API.updateState().then((s) => { if (s && !s.error) renderUpdate(s); });

API.onStatus((s) => { if ($('hero')) update(s); else lastStatus = s; });
API.onEvent((e) => {
  if (e.type === 'idle-pause' || e.type === 'sleep-pause') toast('The timer paused itself. That time is not counted. Press Back to work when you are back.');
  if (e.type === 'reconnected') toast(e.note);
  // what is captured changed (a company rule, a setting): show what changed and ask, now, rather than only on the next Start
  if (e.type === 'agree-again' && !$('chg-accept') && !$('wz-accept') && !$('wz-next')) boot();
});
API.onConfirmStop(() => { if ($('hero') && $('stop') && lastStatus && lastStatus.active) openOverlay('stop', $('stop')); });
// New or changed projects and tasks (made on the website): reload both, and redraw only if something changed.
API.onTasksChanged(() => refreshLists());
async function refreshLists(force) {
  if (!$('body')) return;
  const before = force ? '' : JSON.stringify([projects, myTasks]);
  try { const p = await API.projects(); if (Array.isArray(p)) projects = p; } catch { /* keep the list we have */ }
  await loadTasks().catch(() => {});
  if (JSON.stringify([projects, myTasks]) === before) return;
  if (overlay === 'picker') { const q = $('pkq'); if (q) q.dispatchEvent(new Event('input')); }
  bodyKey = null; if (lastStatus) update(lastStatus);
}
boot();
