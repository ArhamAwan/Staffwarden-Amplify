// Your console at admin.<domain>: the companies on Staffwarden, what they pay and whether anything needs
// you. Signing in takes a code sent to an address listed in PLATFORM_ADMINS. It shows accounts and billing
// only: nothing inside a company (hours, screenshots, pay) is reachable from here.
import { owl } from './util.js';
import { initPickers } from './picker.js';
import * as ops from './console-ops.js';
import * as inv from './console-invoices.js';
initPickers();

const root = document.getElementById('st');
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
const $ = (s) => root.querySelector(s);
let token = null;
try { token = sessionStorage.getItem('sw-console'); } catch { /* private window */ }
const setToken = (t) => { token = t; try { if (t) sessionStorage.setItem('sw-console', t); else sessionStorage.removeItem('sw-console'); } catch { /* fine */ } };
// a new console was deployed while this one was open: load it at the next page change (never mid-typing)
let firstBuild = null, staleBuild = false;
function noteBuild(b) { if (!b) return; if (!firstBuild) firstBuild = b; else if (b !== firstBuild) staleBuild = true; }
addEventListener('hashchange', () => { if (staleBuild) location.reload(); });
async function call(method, url, body) {
  let res;
  try { res = await fetch(url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' }); }
  catch { throw new Error('Can’t reach the server.'); }
  noteBuild(res.headers.get('x-workhelm-build'));
  const d = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.endsWith('/login')) { setToken(null); signIn(); throw new Error('Sign in again'); }
  if (!res.ok) { const e = new Error(d.error || `Something went wrong (${res.status})`); e.status = res.status; throw e; }
  return d;
}
const usd = (c) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '–');
const ago = (iso) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 2) return 'just now'; if (m < 60) return `${m} min ago`; if (m < 1440) { const h = Math.round(m / 60); return h === 1 ? 'an hour ago' : `${h} hours ago`; }
  const d = Math.round(m / 1440); return d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : day(iso);
};
const left = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400000));
const COLORS = ['#1D4ED8', '#0F766E', '#B45309', '#7C3AED', '#BE185D', '#15803D', '#C2410C', '#4338CA'];
const colorOf = (s) => COLORS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const PLAN = { standard: 'Staffwarden', starter: 'Starter (old)', business: 'Business (old)', pro: 'Pro (old)' };
function statusPill(c) {
  if (c.demo) return c.status === 'trial' ? `<span class="pill violet"><i></i>Demo, ${c.demo_left === 0 ? 'ends today' : c.demo_left === 1 ? 'ends tomorrow' : `${c.demo_left} days left`}</span>` : '<span class="pill idle"><i></i>Demo ended</span>';
  if (c.comped) return '<span class="pill violet"><i></i>Free</span>';
  if (c.due_for_deletion) return '<span class="pill red"><i></i>Past its keep date</span>';
  if (c.status === 'trial') return `<span class="pill amber"><i></i>Trial, ${left(c.trial_ends_at) === 1 ? '1 day' : `${left(c.trial_ends_at)} days`} left</span>`;
  if (c.status === 'past_due') return `<span class="pill red"><i></i>Card declined${c.failed_at ? ` ${ago(c.failed_at)}` : ''}</span>`;
  if (c.status === 'paused') return '<span class="pill idle"><i></i>Paused</span>';
  if (c.status === 'closed') return '<span class="pill idle"><i></i>Closed</span>';
  if (c.closing_at) return `<span class="pill amber"><i></i>Closing ${day(c.closing_at)}</span>`;
  return `<span class="pill green"><i></i>${c.manual_billing ? 'Paying by transfer' : 'Paying'}</span>`;
}
const ICN = {
  key: 'M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7zM16 11h.01', redo: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7', copy: 'M8 8h12v12H8zM16 8V4H4v12h4', demo: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z',
  money: 'M12 3v18M16.5 7.5c0-1.9-2-3-4.5-3s-4.5 1.2-4.5 3.2 2 2.8 4.5 3.3 4.5 1.3 4.5 3.4-2 3.1-4.5 3.1-4.5-1.1-4.5-3',
  co: 'M4 21V7l8-4 8 4v14M9 21v-6h6v6M8 10h.01M12 10h.01M16 10h.01',
  clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', ppl: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-3.9 3.1-7 7-7s7 3.1 7 7M17 3.5a4 4 0 0 1 0 7.5M22 21c0-3-1.8-5.4-4.5-6.4',
  back: 'M15 6l-6 6 6 6', chev: 'M9 6l6 6-6 6', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', mail: 'M4 6h16v12H4zM4 7l8 6 8-6', plus: 'M12 5v14M5 12h14',
  gift: 'M4 11h16v10H4zM2 7h20v4H2zM12 7v14M12 7S10 3 7.5 3 5 5.5 7 7M12 7s2-4 4.5-4S19 5.5 17 7', bank: 'M3 10l9-5 9 5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18',
  out: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11', trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3', open: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  ok: 'M5 12.5l4.5 4.5L19 7.5', card: 'M3 6h18v12H3zM3 10h18', warn: 'M12 9v4M12 17h.01M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', pause: 'M8 5h3v14H8zM13 5h3v14h-3z', star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
};
const ic = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICN[k]}"/></svg>`;
let env = null;
// the shell: a side rail with every page, what needs you on each, the service's status and signing out
let waiting = null;
const rail = { companies: null, early: null, keyWarn: false, lateInvoices: 0 };
const NAV = [
  ['companies', '#/', 'Overview', 'M4 12l8-7 8 7M6 10.5V20h12v-9.5'],
  ['requests', '#/requests', 'Requests', 'M4 6h16v12H4zM4 7l8 6 8-6'],
  ['invoices', '#/invoices', 'Invoices', 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3'],
  ['releases', '#/releases', 'Releases', 'M12 3v12M7 10l5 5 5-5M5 21h14'],
  ['encryption', '#/encryption', 'Encryption', 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4'],
];
const here = () => (/^#\/requests/.test(location.hash) ? 'requests' : /^#\/invoices/.test(location.hash) ? 'invoices' : /^#\/encryption/.test(location.hash) ? 'encryption' : /^#\/releases?/.test(location.hash) ? 'releases' : 'companies');
const navCount = (k) => {
  if (k === 'companies') return rail.companies != null ? `<span class="cn-n">${rail.companies}</span>` : '';
  if (k === 'requests') return waiting ? `<span class="cn-n hot" aria-label="${waiting} waiting">${waiting}</span>` : '';
  if (k === 'invoices') return rail.lateInvoices ? `<span class="cn-n warm">${rail.lateInvoices} late</span>` : '';
  if (k === 'releases') return rail.early ? `<span class="cn-n warm">${rail.early} early</span>` : '';
  if (k === 'encryption') return rail.keyWarn ? '<span class="cn-dot" role="img" aria-label="needs attention"></span>' : '';
  return '';
};
const themeNow = () => document.documentElement.dataset.cnTheme || 'light';
const top = () => {
  const brand = `<a class="cn-brand" href="#/"><span class="ic">${owl('still')}</span><b>Staffwarden</b></a>`;
  if (!token) return `<header class="cn-bare">${brand}<span class="cn-tag">Owner console</span></header>`;
  const on = here();
  return `<aside class="cn-rail"><div class="cn-rail-h">${brand}<span class="cn-tag">Owner console</span></div>
    <nav class="cn-nav" aria-label="Console">${NAV.map(([k, href, label, d]) => `<a href="${href}"${on === k ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg><span>${label}</span>${navCount(k)}</a>`).join('')}</nav>
    <div class="cn-rail-f">${envChips()}<div class="cn-rail-btns"><button class="cn-btn ghost" type="button" id="theme" aria-label="Switch to ${themeNow() === 'dark' ? 'light' : 'dark'} mode"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${themeNow() === 'dark' ? 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z' : 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'}"/></svg></button>${signOut}</div></div></aside>`;
};
// the rail's counts change without a reload (a request decided, a release promoted)
const refreshRail = () => { const n = root.querySelector('.cn-nav'); if (!n) return; const tmp = document.createElement('div'); tmp.innerHTML = top(); const nn = tmp.querySelector('.cn-nav'); if (nn) n.replaceWith(nn); };

// ---------------- signing in ----------------
function signIn(email = '') {
  document.title = 'Owner console · Staffwarden';
  root.innerHTML = `${top()}<main class="cn-sign"><section class="cn-signcard">
    <div><h2>Owner console</h2><p class="sub">For the people who run Staffwarden. We email a code to your address.</p></div>
    <form id="f" novalidate style="display:contents"><div class="field"><label for="em">Email</label><input id="em" class="inp" type="email" autocomplete="username" value="${esc(email)}" required autofocus></div>
    <p class="err" role="alert"></p><button class="btn pri wide big" type="submit">Email me a code</button></form></section></main>`;
  $('#em').focus();
  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = $('#em').value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { $('.err').textContent = 'That doesn’t look like an email address.'; return; }
    try { await call('POST', '/api/console/code', { email: v }); code(v); } catch (ex) { $('.err').textContent = ex.message; }
  });
}
function code(email) {
  root.innerHTML = `${top()}<main class="cn-sign"><section class="cn-signcard">
    <div><h2>Enter the code</h2><p class="sub">If ${esc(email)} may open the console, a 6-digit code is on its way. It works for 10 minutes.</p></div>
    <form id="f" novalidate style="display:contents"><div class="field"><label for="cd">Code</label><input id="cd" class="inp" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required autofocus></div>
    <p class="err" role="alert"></p><button class="btn pri wide big" type="submit">Open the console</button></form>
    <button type="button" class="link" id="back" style="align-self:center">Use another email</button></section></main>`;
  $('#cd').focus();
  $('#back').addEventListener('click', () => signIn(email));
  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const r = await call('POST', '/api/console/login', { email, code: $('#cd').value }); setToken(r.token); location.hash = '#/'; route(); }
    catch (ex) { $('.err').textContent = ex.message; }
  });
}


// ---------------- a few helpers for the pages ----------------
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// numbers count up from zero once, as the page arrives
function countUp(scope) {
  for (const el of scope.querySelectorAll('[data-count]')) {
    const to = Number(el.dataset.count), fmt = el.dataset.fmt === 'usd' ? usd : (n) => Math.round(n).toLocaleString('en-US');
    if (reduced() || !to) { el.textContent = fmt(to); continue; }
    const t0 = performance.now(), dur = 900;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(el.dataset.fmt === 'usd' ? Math.round(to * e) : to * e); if (k < 1) requestAnimationFrame(step); };
    el.textContent = fmt(0); requestAnimationFrame(step);
  }
}
let introduced = false;
function enter(main) {
  if (!main) return;
  if (introduced) { main.classList.remove('cn-quick'); void main.offsetWidth; main.classList.add('cn-quick'); return; }
  introduced = true;
  main.classList.add('cn-in'); setTimeout(() => main.classList.remove('cn-in'), 1600); countUp(main);
  setTimeout(() => document.getElementById('st').classList.remove('boot'), 1200);
}
function toast(msg, bad = false) {
  document.querySelectorAll('.cn-toast').forEach((t) => t.remove());
  const t = document.createElement('div'); t.className = `cn-toast${bad ? ' bad' : ''}`; t.setAttribute('role', 'status'); t.innerHTML = `<i></i>${esc(msg)}`;
  document.body.appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 260); }, 2800);
}
function confirmDlg({ title, text, word, action, safe = false }) {
  return new Promise((resolve) => {
    const s = document.createElement('div'); s.className = 'cn-scrim';
    s.innerHTML = `<form class="cn-dlg" role="dialog" aria-modal="true" aria-labelledby="dl-h"><h2 id="dl-h">${esc(title)}</h2><p>${text}</p>
      ${word ? `<label class="faint" for="dl-w" style="font-size:13px">Type <b style="color:#fff">${esc(word)}</b> to confirm</label><input id="dl-w" autocomplete="off" autocapitalize="off" spellcheck="false">` : ''}
      <div class="row"><button type="button" class="cn-btn" data-no>Cancel</button><button type="submit" class="cn-btn ${safe ? 'pri' : 'danger'}" ${word ? 'disabled' : ''}>${esc(action)}</button></div></form>`;
    document.body.appendChild(s);
    const f = s.querySelector('form'), go = f.querySelector('[type=submit]'), w = f.querySelector('#dl-w');
    const done = (v) => { s.remove(); document.removeEventListener('keydown', esc_); window.removeEventListener('hashchange', away); resolve(v); };
    // moving to another page (Back, a tab in the rail) answers No and closes it
    const away = () => done(false);
    window.addEventListener('hashchange', away);
    const esc_ = (e) => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', esc_);
    if (w) { w.focus(); w.addEventListener('input', () => { go.disabled = w.value.trim().toLowerCase() !== String(word).toLowerCase(); }); } else go.focus();
    f.querySelector('[data-no]').addEventListener('click', () => done(false));
    s.addEventListener('mousedown', (e) => { if (e.target === s) done(false); });
    f.addEventListener('submit', (e) => { e.preventDefault(); done(true); });
  });
}
const envChips = () => (env ? `<ul class="cn-envs" aria-label="Service"><li class="cn-env${env.mail ? '' : ' off'}" title="${env.mail ? 'Sign-up codes, invites and receipts are emailed' : 'Set SMTP_HOST in /etc/workhelm.env to send email'}"><i></i>${env.mail ? 'Email sending on' : 'Email not set up'}</li>${env.payments === undefined ? '' : `<li class="cn-env${env.payments ? '' : ' off'}" title="${env.payments ? 'Card payments through Stripe' : 'Set the Stripe keys in /etc/workhelm.env'}"><i></i>${env.payments ? 'Card payments on' : 'Card payments not set up'}</li>`}</ul>` : '');
const signOut = '<button class="cn-btn ghost" type="button" id="out">' + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11"/></svg><span>Sign out</span></button>';
// signing out ends the session on the server too, not just in this tab
function wireOut() {
  if (!root.querySelector('[aria-busy="true"]')) clearTimeout(skelTimer);
  const b = $('#out'); if (b) b.addEventListener('click', () => { const t = token; setToken(null); if (t) fetch('/api/console/logout', { method: 'POST', headers: { Authorization: `Bearer ${t}` }, keepalive: true }).catch(() => {}); signIn(); });
  const th = $('#theme'); if (th) th.addEventListener('click', () => { setTheme(themeNow() === 'dark' ? 'light' : 'dark'); const n = root.querySelector('.cn-rail'); if (n) { const tmp = document.createElement('div'); tmp.innerHTML = top(); n.replaceWith(tmp.firstElementChild); wireOut(); root.querySelector('#theme').focus(); } });
}
// light or dark, remembered on this computer; the computer's own setting until you choose
function setTheme(t) { document.documentElement.dataset.cnTheme = t; try { localStorage.setItem('sw-console-theme', t); } catch { /* fine */ } const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'dark' ? '#121513' : '#EDEFEA'; }
{ let t = null; try { t = localStorage.getItem('sw-console-theme'); } catch { /* fine */ } setTheme(t || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')); }
let skelTimer = null;
function skeleton(detail) {
  clearTimeout(skelTimer);
  skelTimer = setTimeout(() => drawSkeleton(detail), 220);
}
function drawSkeleton(detail) {
  root.innerHTML = `${top()}<main class="cn-wrap" aria-busy="true"><span class="sr">Loading</span>${detail ? '<div class="sk" style="height:118px"></div>' : '<div class="sk" style="height:64px;width:min(420px,100%)"></div><div class="nd">' + '<div class="sk" style="height:150px"></div>'.repeat(3) + '</div>'}
    <div class="sk" style="height:112px"></div><div class="sk" style="height:${detail ? 160 : 380}px"></div></main>`;
  wireOut();
}
const mon = (m) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
const hello = () => { const h = new Date().getHours(); return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

// ---------------- every company ----------------
let filter = 'all', find = '', sort = { key: 'created', dir: -1 }, lastOverview = null;
const SORTS = {
  name: (c) => c.name.toLowerCase(), status: (c) => (c.due_for_deletion ? 0 : c.status === 'past_due' ? 1 : c.status === 'trial' ? 2 : c.status === 'active' ? 3 : 4),
  people: (c) => c.seats || 0, month: (c) => c.monthly_cents || c.after_trial_cents || 0, created: (c) => c.created_at || '', used: (c) => c.last_used_at || '',
};
let extras = { rel: null, enc: null, at: 0 };
function freshenExtras() {
  if (Date.now() - extras.at < 60000) return;
  extras.at = Date.now();
  Promise.all([call('GET', '/api/console/releases').catch(() => null), call('GET', '/api/console/encryption').catch(() => null)]).then(([rel, enc]) => {
    extras = { rel, enc, at: Date.now() };
    if (here() === 'companies' && !/^#\/(c|demo)\//.test(location.hash) && document.activeElement?.id !== 'find') overview(true); else refreshRail();
  });
}
async function overview(quiet = false) {
  if (!lastOverview && !quiet) skeleton(false);
  let d;
  try { d = await call('GET', '/api/console/overview'); } catch { return; }
  const { rel, enc } = extras;
  freshenExtras();
  const first = !lastOverview; lastOverview = d; env = { mail: d.mail, payments: d.payments }; waiting = d.requests_waiting || 0;
  rail.companies = d.companies.length; rail.lateInvoices = d.invoices_late || 0; transferList = d.transfer_companies || [];
  const earlyDesk = rel ? rel.releases.filter((r) => r.kind === 'desktop' && r.audience !== 'everyone' && !r.paused && r.version) : [];
  rail.early = earlyDesk.length;
  const keyBackedUp = !enc || !!(enc.backup && enc.backup.password_manager && enc.backup.offline);
  rail.keyWarn = !keyBackedUp;
  document.title = 'Owner console · Staffwarden';
  const diff = d.paid_30d_cents - d.paid_prev_30d_cents;
  const groups = { all: d.companies, paying: d.companies.filter((c) => ['active', 'past_due'].includes(c.status) && !c.comped), trial: d.companies.filter((c) => c.status === 'trial' && !c.demo), demos: d.companies.filter((c) => c.demo), attention: d.companies.filter((c) => c.status === 'past_due' || c.due_for_deletion) };
  const plans = {}; for (const c of groups.paying) plans[c.plan] = (plans[c.plan] || 0) + (c.seats || 0);
  const most = Object.entries(plans).sort((a, b) => b[1] - a[1])[0];
  const peak = Math.max(1, ...d.months.map((m) => m.paid_cents));
  const bars = `<div class="bars" aria-label="Paid each month">${d.months.map((m, i) => `<span class="${i === d.months.length - 1 ? 'now' : ''}" title="${mon(m.month)}: ${usd(m.paid_cents)}, ${m.signups} sign-up${m.signups === 1 ? '' : 's'}"><i class="${m.paid_cents ? '' : 'zero'}" style="height:${Math.max(3, Math.round((m.paid_cents / peak) * 50))}px;--i:${i}"></i>${mon(m.month)[0]}</span>`).join('')}</div>`;
  const signupsMonth = d.months[d.months.length - 1].signups;
  // what needs you, most urgent first; each card goes where you act on it
  const needs = [];
  for (const c of d.companies.filter((x) => x.status === 'past_due')) needs.push({ tone: 'bad', href: `#/c/${c.slug}`, k: 'Card declined', t: `${c.name} couldn’t be charged`, s: `${c.failed_at ? `Declined ${ago(c.failed_at)}. ` : ''}Their tracking pauses if it isn’t fixed.` });
  for (const c of d.companies.filter((x) => x.due_for_deletion)) needs.push({ tone: 'bad', href: `#/c/${c.slug}`, k: 'Past its keep date', t: `${c.name} can be removed`, s: 'Closed long enough that its data can go.' });
  if (waiting) needs.push({ tone: 'acc', href: '#/requests', k: 'Requests', t: `${waiting} ${waiting === 1 ? 'company is' : 'companies are'} waiting to get in`, s: 'Nothing is created until you approve.' });
  for (const c of d.companies.filter((x) => x.status === 'trial' && !x.demo && x.trial_ends_at && left(x.trial_ends_at) <= 7).sort((a, b) => Date.parse(a.trial_ends_at) - Date.parse(b.trial_ends_at))) {
    const n = left(c.trial_ends_at), when = n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
    needs.push({ tone: 'warn', href: `#/c/${c.slug}`, k: `Trial ends ${when}`, t: c.seats ? `${c.name}’s trial is ending` : `${c.name} has nobody tracking yet`, s: c.seats ? `${c.seats} ${c.seats === 1 ? 'person' : 'people'} on it. ${c.after_trial_cents ? `${usd(c.after_trial_cents)} a month after.` : ''}` : `No one has signed in since ${day(c.created_at)}. Worth a nudge to ${c.owner_name ? c.owner_name.split(' ')[0] : 'the owner'}.` });
  }
  for (const c of d.companies.filter((x) => x.demo && x.status === 'trial' && x.demo_left != null && x.demo_left <= 2)) needs.push({ tone: 'warn', href: `#/c/${c.slug}`, k: 'Demo ending', t: `${c.name}’s demo ${c.demo_left === 0 ? 'ends today' : c.demo_left === 1 ? 'ends tomorrow' : 'ends in 2 days'}`, s: 'Extend it, or make it a real account.' });
  if (!keyBackedUp) needs.push({ tone: 'warn', href: '#/encryption', k: 'Encryption', t: 'Back up the master key', s: 'Older screenshots are secured once both copies are confirmed.' });
  for (const r of earlyDesk.slice(0, 1)) needs.push({ tone: 'acc', href: '#/releases', k: 'Release', t: `Desktop ${r.version} is with early access`, s: 'Promote it to everyone once it has held up.' });
  const card = (n, i) => `<a class="nd-c ${i === 0 ? 'lead' : ''} ${n.tone}" href="${n.href}" style="--i:${i}"><span class="nd-k">${esc(n.k)}</span><b>${esc(n.t)}</b><span class="nd-s">${esc(n.s)}</span><svg class="nd-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>`;
  const needsHtml = needs.length ? `<section class="nd" aria-labelledby="nd-h"><h2 id="nd-h" class="sr">Needs you</h2>${needs.slice(0, 6).map(card).join('')}</section>`
    : '<section class="nd calm" aria-label="Needs you"><div class="nd-c lead ok"><span class="nd-k">All clear</span><b>Nothing needs you right now</b><span class="nd-s">No declined cards, no trials ending this week and nobody waiting.</span></div></section>';
  const people = d.companies.reduce((a, c) => a + (c.seats || 0), 0);
  root.innerHTML = `${top()}<main class="cn-wrap">
    <div class="cn-head rise" style="--i:0"><div><h1>${hello()}</h1><p>${d.companies.length === 1 ? 'One company' : `${d.companies.length} companies`}, ${people} ${people === 1 ? 'person' : 'people'} tracked. ${needs.length ? `${needs.length === 1 ? 'One thing needs' : `${needs.length} things need`} you.` : 'Nothing needs you.'}</p></div><span class="sp"></span>
      <span class="cn-fresh"><i></i>Updated <span id="ago">just now</span></span><button class="cn-btn" type="button" id="reload">Refresh</button><a class="cn-btn pri" href="#/demo/new">${ic('demo')}New demo company</a></div>
    <div class="rise" style="--i:1">${needsHtml}</div>
    <div class="kp rise" style="--i:2">
      <div><div class="kp-h">Money coming in each month</div><div class="money"><div><b class="num" data-count="${d.mrr_cents}" data-fmt="usd">${usd(d.mrr_cents)}</b>
        <div class="kp-s">${diff ? `<span class="${diff > 0 ? 'up' : 'down'}">${diff > 0 ? '+' : '−'}${usd(Math.abs(diff))}</span> vs the 30 days before` : `${usd(d.paid_30d_cents)} paid in the last 30 days`}</div></div>${bars}</div></div>
      <div><div class="kp-h">Paying companies</div><b class="num" data-count="${d.paying}">${d.paying}</b><span class="kp-s">${d.attention ? `<span class="down">${d.attention} need${d.attention === 1 ? 's' : ''} you</span>` : 'Nothing overdue'}</span></div>
      <div><div class="kp-h">On a trial</div><b class="num" data-count="${d.trials}">${d.trials}</b><span class="kp-s">${d.trials_ending_week ? `${d.trials_ending_week} end${d.trials_ending_week === 1 ? 's' : ''} this week` : 'None end this week'}</span></div>
      <div><div class="kp-h">People paid for</div><b class="num" data-count="${d.people}">${d.people}</b><span class="kp-s">${most ? `Most on ${PLAN[most[0]]}` : `${people} tracked in all`}</span></div>
    </div>
    <section class="panel rise" style="--i:3">
      <div class="pn-h"><h2>Companies</h2><div class="seg" role="group" aria-label="Show"><span class="ind" aria-hidden="true"></span>${[['all', 'All'], ['paying', 'Paying'], ['trial', 'Trial'], ['demos', 'Demos'], ['attention', 'Needs attention']].map(([k, t]) => `<button type="button" data-f="${k}" aria-pressed="${filter === k}" class="${k === 'attention' && groups[k].length ? 'hot' : ''}">${t}<i>${groups[k].length}</i></button>`).join('')}</div>
        <span class="sp"></span><label class="cn-search">${ic('search')}<span class="sr">Find a company</span><input id="find" type="search" placeholder="Find a company or owner" value="${esc(find)}" autocomplete="off"></label></div>
      <div class="tw" id="list"></div>
      <p class="cn-note">You see each company’s account and billing. Their people’s hours, screenshots and pay never open from here.</p>
    </section></main>`;
  wireOut();
  const main = $('.cn-wrap');
  const draw = (animate) => {
    const q = find.trim().toLowerCase();
    const mark = (t) => (q ? esc(t).replace(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'), '<mark>$1</mark>') : esc(t));
    const list = groups[filter].filter((c) => !q || `${c.name} ${c.slug} ${c.owner_email} ${c.owner_name}`.toLowerCase().includes(q))
      .sort((a, b) => { const x = SORTS[sort.key](a), y = SORTS[sort.key](b); return (x > y ? 1 : x < y ? -1 : 0) * sort.dir; });
    const th = (k, t, cls = '') => `<th class="${cls}"><button type="button" data-sort="${k}"${sort.key === k ? ` aria-sort="${sort.dir > 0 ? 'ascending' : 'descending'}"` : ''}>${t}${sort.key === k ? `<em>${sort.dir > 0 ? '▲' : '▼'}</em>` : ''}</button></th>`;
    $('#list').innerHTML = list.length ? `<table class="t"><thead><tr>${th('name', 'Company')}${th('status', 'Where they are')}${th('people', 'People', 'r')}${th('month', 'A month', 'r')}<th>Updates</th>${th('created', 'Signed up')}${th('used', 'Last used')}<th><span class="sr">Open</span></th></tr></thead><tbody>${list.map((c, i) => {
      const trialPct = c.status === 'trial' && c.trial_ends_at ? Math.min(100, Math.max(4, 100 - (left(c.trial_ends_at) / (c.trial_days || 7)) * 100)) : null;
      return `<tr class="go" data-slug="${esc(c.slug)}" tabindex="0" style="--i:${Math.min(i, 14)}">
      <td><div class="co"><span class="lg" style="background:${colorOf(c.slug)}">${esc((c.name.trim()[0] || '?').toUpperCase())}</span><div><b>${mark(c.name)}</b><span>${mark(c.address)}${c.owner_name ? `, ${mark(c.owner_name)}` : ''}</span></div></div></td>
      <td><span class="cn-st">${statusPill(c)}<span class="plan">${c.demo ? 'Demo' : c.comped ? 'Free' : PLAN[c.plan] || ''}${c.interval === 'month' && !c.comped && !c.demo ? ', monthly' : ''}</span>${trialPct != null ? `<span class="tbar" aria-hidden="true"><i style="width:${trialPct}%"></i></span>` : ''}</span></td>
      <td class="r num">${c.seats || 0}</td>
      <td class="r num">${c.demo ? '<span class="faint">nothing</span>' : c.manual_billing && c.invoice_price && c.invoice_price.currency !== 'usd' && c.status !== 'trial' ? esc(c.invoice_price.monthly_text) : c.monthly_cents ? usd(c.monthly_cents) : c.after_trial_cents ? `<span class="faint">${usd(c.after_trial_cents)} after trial</span>` : '<span class="faint">nothing</span>'}</td>
      <td>${c.channel === 'early' ? '<span class="chip warm">Early access</span>' : '<span class="faint">Stable</span>'}</td>
      <td>${day(c.created_at)}</td><td>${esc(ago(c.last_used_at))}</td><td class="ch">${ic('chev')}</td></tr>`; }).join('')}</tbody></table>`
      : `<div class="empty"><b>${q ? `Nothing matches “${esc(find)}”` : filter === 'attention' ? 'Nothing needs you' : filter === 'paying' ? 'No paying companies yet' : filter === 'trial' ? 'No trials right now' : filter === 'demos' ? 'No demo companies' : 'No companies yet'}</b>${q ? 'Check the spelling, or clear the search.' : filter === 'all' ? 'Companies appear here as soon as they sign up.' : filter === 'demos' ? 'Make one with New demo company, for someone you’re showing Staffwarden to.' : ''}</div>`;
    // a new filter: only the rows settle in again; the rest of the page stays still
    if (animate) { const l = $('#list'); l.classList.remove('rows-in'); void l.offsetWidth; l.classList.add('rows-in'); setTimeout(() => l.classList.remove('rows-in'), 900); }
  };
  const slide = () => { const on = root.querySelector('.seg [aria-pressed="true"]'), ind = root.querySelector('.seg .ind'); if (on && ind) { ind.style.left = `${on.offsetLeft}px`; ind.style.width = `${on.offsetWidth}px`; } };
  draw(false); slide();
  if (!quiet) enter(main);
  root.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f; root.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); slide(); draw(true); }));
  $('#find').addEventListener('input', (e) => { find = e.target.value; draw(false); });
  $('#list').addEventListener('click', (e) => {
    const s = e.target.closest('[data-sort]'); if (s) { sort = sort.key === s.dataset.sort ? { key: s.dataset.sort, dir: -sort.dir } : { key: s.dataset.sort, dir: s.dataset.sort === 'name' ? 1 : -1 }; draw(false); return; }
    const r = e.target.closest('[data-slug]'); if (r) location.hash = `#/c/${r.dataset.slug}`;
  });
  $('#list').addEventListener('keydown', (e) => { const r = e.target.closest('[data-slug]'); if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); location.hash = `#/c/${r.dataset.slug}`; } });
  $('#reload').addEventListener('click', () => overview());
  const t0 = Date.now(); clearInterval(window.cnAgo); window.cnAgo = setInterval(() => { const a = $('#ago'); if (!a) return clearInterval(window.cnAgo); const m = Math.floor((Date.now() - t0) / 60000); a.textContent = m < 1 ? 'just now' : `${m} min ago`; }, 30000);
}

// ---------------- one company ----------------
const EVENT = {
  created: ['Signed up', 'star', ''], 'checkout.started': ['Opened checkout', 'card', ''], 'card.added': ['Added a card', 'card', 'g'], active: ['Active', 'ok', 'g'], paused: ['Paused', 'pause', 'r'],
  past_due: ['Card declined', 'warn', 'r'], closed: ['Closed', 'out', 'r'], closing: ['Asked to close', 'out', 'a'], reopened: ['Kept the account', 'ok', 'g'], 'plan.chosen': ['Chose a plan', 'star', ''],
  'plan.scheduled': ['Moving plan at renewal', 'clock', 'a'], price: ['Price changed', 'money', 'g'], 'plan.changed': ['Changed plan', 'star', ''], seats: ['People paid for', 'ppl', ''], extended: ['Given more days', 'gift', 'a'],
  'invoice.made': ['Invoice made', 'money', ''], 'invoice.sent': ['Invoice emailed', 'mail', ''], 'invoice.paid': ['Payment recorded', 'ok', 'g'], 'invoice.cancelled': ['Invoice cancelled', 'out', 'r'],
  'invoice.reminder': ['Reminder emailed', 'clock', 'a'], 'invoice.billing': ['Billing changed', 'bank', ''], 'invoice.extra': ['Extra line changed', 'plus', ''], 'invoice.final_waiting': ['Final invoice waiting', 'clock', 'a'], 'invoice.test': ['Test invoice emailed', 'mail', ''],
  approved: ['Approved', 'ok', 'g'], 'demo.created': ['Demo made', 'demo', ''], 'demo.password': ['New sign-in password', 'key', ''], 'demo.emailed': ['Sign-in emailed', 'mail', ''], 'demo.refreshed': ['Samples refreshed', 'redo', ''], 'demo.made_real': ['Made a real account', 'ok', 'g'], 'demo.ended': ['Demo ended', 'pause', 'r'], flags: ['Billing changed', 'bank', ''], channel: ['Update channel changed', 'redo', ''], 'capability.changed': ['Company rules changed', 'key', ''], people_limit: ['People limit changed', 'ppl', ''], payment: ['Payment', 'money', 'g'], removed: ['Removed', 'trash', 'r'], renamed: ['Renamed', 'co', ''], 'owner.changed': ['New owner', 'ppl', ''],
};
function lifecycle(c) {
  // the account's life on one line: signed up, the trial or what's paid, and when data would go
  const pts = [{ at: c.created_at, label: 'Signed up', cls: 'past' }];
  if (c.status === 'trial' && c.trial_ends_at) pts.push({ at: c.trial_ends_at, label: c.demo ? 'Demo ends' : 'Trial ends', cls: 'warn' });
  if (c.paused_at) pts.push({ at: c.paused_at, label: 'Paused', cls: 'bad past' });
  if (c.closing_at) pts.push({ at: c.closing_at, label: 'Closes', cls: 'warn' });
  if (c.delete_after) pts.push({ at: c.delete_after, label: 'Data deleted', cls: 'bad' });
  if (pts.length < 2) return '';
  const t = pts.map((p) => Date.parse(p.at)), lo = Math.min(...t, Date.now()), hi = Math.max(...t, Date.now() + 86400000), pos = (x) => ((x - lo) / (hi - lo)) * 100;
  const nowPos = pos(Date.now());
  return `<section class="panel life rise" style="--i:2"><h2>The account so far</h2><div class="life-line" role="img" aria-label="${esc(pts.map((p) => `${p.label} ${day(p.at)}`).join(', '))}">
    <span class="life-fill" style="width:${nowPos}%"></span>
    ${pts.map((p, i) => `<span class="life-pt ${p.cls} ${Date.parse(p.at) <= Date.now() ? 'past' : ''} ${i === 0 ? 'first' : i === pts.length - 1 && pos(Date.parse(p.at)) > 88 ? 'last' : ''}" style="left:${pos(Date.parse(p.at))}%"><i></i><span><b>${p.label}</b>${day(p.at)}</span></span>`).join('')}
    ${nowPos > 4 && nowPos < 96 ? `<span class="life-now" style="left:${nowPos}%"></span>` : ''}</div></section>`;
}
async function company(slug, again = false) {
  if (!again) skeleton(true);
  let c;
  try { c = await call('GET', `/api/console/companies/${encodeURIComponent(slug)}`); } catch (e) { root.innerHTML = `${top(signOut)}<main class="cn-wrap"><a class="cn-back" href="#/">${ic('back')}All companies</a><div class="empty"><b>${esc(e.message)}</b></div></main>`; wireOut(); return; }
  document.title = `${c.name} · Owner console`;
  const paid = c.payments.filter((p) => p.status === 'paid').length, waiting = c.payments.filter((p) => p.status !== 'paid').length;
  const canExtend = c.status === 'trial' || c.status === 'past_due' || (c.status === 'paused' && !c.comped);
  const first = (c.owner_name || 'the owner').split(' ')[0];
  root.innerHTML = `${top(envChips() + signOut)}<main class="cn-wrap">
    <a class="cn-back rise" style="--i:0" href="#/">${ic('back')}All companies</a>
    <section class="hero rise${c.demo ? ' demo' : ''}" style="--i:1"><span class="lg" style="background:${colorOf(c.slug)}">${esc((c.name.trim()[0] || '?').toUpperCase())}</span>
      <div class="t"><h1>${esc(c.name)} ${statusPill(c)}</h1><p class="meta"><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.address)}</a><span>${esc(c.owner_name || '')}, ${esc(c.owner_email || '')}</span><span>${esc(c.country || '')}</span></p></div>
      <div class="acts">${c.demo ? `<button class="cn-btn pri" type="button" data-a="real">${ic('ok')}Make it a real account</button>
        <button class="cn-btn" type="button" data-a="extend">${ic('plus')}Give 7 more days</button>
        <button class="cn-btn" type="button" data-a="pw">${ic('key')}New sign-in password</button>
        <button class="cn-btn" type="button" data-a="samples">${ic('redo')}${c.demo_samples ? 'Refresh the sample data' : 'Add sample data'}</button>` : `<a class="cn-btn pri" href="mailto:${esc(c.owner_email)}">${ic('mail')}Email ${esc(first)}</a>
        ${canExtend ? `<button class="cn-btn" type="button" data-a="extend">${ic('plus')}Give 7 more days</button>` : ''}
        <button class="cn-btn" type="button" data-a="comp">${ic('gift')}${c.comped ? 'Stop it being free' : 'Make it free'}</button>
        <button class="cn-btn" type="button" data-a="man">${ic('bank')}${c.manual_billing ? 'Stop bank transfer' : 'Paid by bank transfer'}</button>
        ${c.manual_billing && c.status === 'trial' ? `<button class="cn-btn" type="button" data-a="endtrial">${ic('ok')}End the trial, bill from today</button>` : ''}`}
        ${c.removable ? `<button class="cn-btn danger" type="button" data-a="remove">${ic('trash')}Remove</button>` : ''}</div></section>
    ${c.demo ? `<p class="dm-strip rise" style="--i:1">${ic('demo')}<span>A demo for ${esc(c.owner_name || 'them')}. ${c.owner_waiting ? `They haven’t signed in yet.` : 'They’ve signed in and chosen their own password.'} ${c.demo_samples ? 'It has sample people and hours.' : 'No sample data in it.'} Free while it lasts; it pauses on ${day(c.trial_ends_at)}.</span></p>` : ''}
    <div class="kp">
      <div class="rise" style="--i:2"><div class="kp-h"><span class="cn-ic">${ic('star')}</span>Plan</div><b class="w">${c.demo ? 'Demo' : c.comped ? 'Free' : c.manual_billing ? 'By invoice' : c.custom_cents != null ? 'Custom price' : PLAN[c.plan]}</b><span class="kp-s">${c.demo ? 'Never billed' : c.comped ? 'Every feature, nothing charged' : c.manual_billing && c.invoice_price ? `${esc(c.invoice_price.text)} a person a month, bank transfer` : `${usd(c.each_cents)} a person a month${c.interval === 'year' ? ', paid yearly' : ''}`}</span></div>
      <div class="rise" style="--i:3"><div class="kp-h"><span class="cn-ic b">${ic('ppl')}</span>${c.demo ? 'People in it' : 'People paid for'}</div><b class="num" data-count="${c.inv_people || c.seats || 0}">${c.inv_people || c.seats || 0}</b><span class="kp-s">${c.demo ? (c.demo_samples ? 'Mostly samples, never billed' : 'Never billed') : c.manual_billing && !c.comped ? (c.inv_people ? `Billed as set. ${c.seats} on it now.` : `Most this month ${c.seats_peak}${c.seats_peak_last ? `, last month ${c.seats_peak_last}` : ''}. Invoice for the most.`) : c.monthly_cents ? `${usd(c.monthly_cents)} a month` : c.after_trial_cents ? `${usd(c.after_trial_cents)} a month after the trial` : 'Nothing charged now'}</span></div>
      <div class="rise" style="--i:4"><div class="kp-h"><span class="cn-ic g">${ic('money')}</span>Paid so far</div><b class="num" data-count="${c.paid_total_cents}" data-fmt="usd">${usd(c.paid_total_cents)}</b><span class="kp-s">${paid} payment${paid === 1 ? '' : 's'}${waiting ? `, ${waiting} declined` : ''}</span></div>
      <div class="rise" style="--i:5"><div class="kp-h"><span class="cn-ic a">${ic('clock')}</span>Last used</div><b class="w">${esc(ago(c.last_used_at).replace(/^./, (x) => x.toUpperCase()))}</b><span class="kp-s">${c.tracked_today ? `${c.tracked_today} tracked time in the last day` : 'Nobody tracked time in the last day'}</span></div>
    </div>
    ${lifecycle(c)}
    <section class="panel rise cap-wide" style="--i:6" id="cap-panel" hidden></section>
    <div class="cn-cols">
      <div class="cn-col">
        <section class="panel rise" style="--i:6" id="blk-panel" data-flow hidden></section>
        ${limitBox(c)}
        ${c.comped && c.manual_billing ? `<section class="panel rise" style="--i:6" data-flow><h2>Billing by invoice</h2><p class="cn-note">${esc(c.name)} is free, so it’s never invoiced, even with bank transfer on. To invoice it, press “Stop it being free” first.</p></section>` : ''}${c.demo || c.comped ? '' : c.manual_billing ? '<section class="panel rise iv-co" style="--i:6" id="inv-panel" data-flow><h2>Billing by invoice</h2><p class="cn-note">Loading…</p></section>' : priceBox(c)}
        <section class="panel rise" style="--i:6" data-flow><h2>Payments</h2>${c.payments.length ? `<div class="tw"><table class="t"><thead><tr><th>Date</th><th>What</th><th class="r">Amount</th><th>Status</th></tr></thead><tbody>${c.payments.map((p) => `<tr><td>${day(p.at)}</td><td>${esc(p.description || '')}</td><td class="r num">${usd(p.amount_cents)}</td><td>${p.status === 'paid' ? '<span class="pill green"><i></i>Paid</span>' : '<span class="pill red"><i></i>Declined</span>'}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty" style="padding:18px 8px"><b>No payments yet</b>${c.demo ? 'A demo is never billed.' : c.status === 'trial' ? `Their first bill comes when the trial ends, ${day(c.trial_ends_at)}.` : ''}</div>`}</section>
        <section class="panel rise" style="--i:7" data-flow><h2>Emails sent</h2>${c.mail.length ? `<ul class="mails">${c.mail.map((m) => `<li class="${m.ok ? '' : 'bad'}"><span class="cn-ev ${m.ok ? '' : 'r'}">${ic('mail')}</span><span class="k">${esc(m.kind.replace(/_/g, ' '))}</span><span class="to">${esc(m.to_addr)}${m.ok ? '' : `, failed: ${esc(m.error || '')}`}</span><time>${day(m.at)}</time></li>`).join('')}</ul>` : '<p class="cn-note">None yet.</p>'}</section>
      </div>
      <div class="cn-col">
        <section class="panel rise" style="--i:6" data-pin="b"><h2>What happened</h2><ol class="tl">${c.events.map((e, i) => { const [label, icon, tone] = EVENT[e.kind] || [e.kind, 'star', '']; return `<li style="--i:${Math.min(i, 12)}"><span class="cn-ev ${tone}">${ic(icon)}</span><div><b>${esc(label)}</b>${e.detail ? `<small>${esc(e.detail)}</small>` : ''}</div><time>${day(e.at)}</time></li>`; }).join('')}</ol></section>
        <section class="panel rise" style="--i:7" data-flow><h2>Their data</h2><p class="cn-note" style="font-size:14px;color:var(--ink2)">You see usage and billing only. ${esc(c.name)}’s hours, screenshots, pay and messages stay in their own database and can’t be opened from this console.</p>
          ${c.delete_after ? `<p class="cn-note">Kept until ${day(c.delete_after)}.${c.due_for_deletion ? ' Past that date: Remove moves its folder out of the service; nothing is erased here.' : ''}</p>` : ''}</section>
      </div>
    </div></main>`;
  wireOut();
  const main = $('.cn-wrap');
  if (!again) enter(main);
  const act = async (btn, path, body, done) => {
    btn.disabled = true;
    try { await call('POST', `/api/console/companies/${encodeURIComponent(slug)}/${path}`, body); toast(done); lastOverview = null; await company(slug, true); }
    catch (e) { btn.disabled = false; toast(e.message, true); }
  };
  const lf = $('#lim-f');
  if (lf) {
    const sw = lf.querySelector('#lim-sw'), step = lf.querySelector('.lim-step'), save = lf.querySelector('[type=submit]');
    const want = () => (sw.getAttribute('aria-checked') === 'true' ? Number(lf.limit.value) : null);
    const sync = () => { const w = want(); save.disabled = w === (c.people_limit ?? null) || (w !== null && !(Number.isInteger(w) && w >= 1)); };
    sw.addEventListener('click', () => { const on = sw.getAttribute('aria-checked') !== 'true'; sw.setAttribute('aria-checked', String(on)); step.hidden = !on; if (on) lf.limit.focus(); sync(); });
    lf.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => { lf.limit.value = Math.max(1, (Number(lf.limit.value) || 0) + Number(b.dataset.step)); sync(); }));
    lf.limit.addEventListener('input', sync);
    lf.addEventListener('submit', (e) => {
      e.preventDefault();
      const n = want();
      if (n !== null && !(Number.isInteger(n) && n >= 1)) { toast('Give a whole number of people, 1 or more', true); lf.limit.focus(); return; }
      act(save, 'people-limit', { limit: n }, n !== null ? `${c.name} can have up to ${n} ${n === 1 ? 'person' : 'people'}` : `${c.name} has no people limit`);
    });
  }
  const pf = $('#pr-f');
  if (pf) {
    const seg = pf.querySelectorAll('[data-pm]'), cust = pf.querySelector('.pr-cust');
    seg.forEach((x) => x.addEventListener('click', () => { seg.forEach((y) => y.setAttribute('aria-pressed', String(y === x))); cust.hidden = x.dataset.pm !== 'custom'; }));
    pf.addEventListener('submit', (e) => {
      e.preventDefault();
      const custom = pf.querySelector('[data-pm="custom"]').getAttribute('aria-pressed') === 'true';
      act(pf.querySelector('[type=submit]'), 'price', custom ? { price: pf.price.value, note: pf.note.value } : { price: null }, custom ? `${c.name}: $${Number(String(pf.price.value).replace(/[$,\s]/g, '')).toFixed(2)} a person a month` : `${c.name} is on the list price`);
    });
  }
  root.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', async () => {
    const a = b.dataset.a;
    if (a === 'extend') return act(b, 'extend', { days: 7 }, `${c.name} has 7 more days`);
    if (a === 'pw' && await confirmDlg({ title: `A new sign-in password for ${esc(first)}?`, text: `The old one stops working and anyone signed in as ${esc(first)} is signed out. ${esc(first)} chooses their own password again at the next sign-in.`, action: 'Make a new password', safe: true })) {
      b.disabled = true;
      try { demoReady = await call('POST', `/api/console/companies/${encodeURIComponent(slug)}/demo-password`); demoReady.fresh = false; location.hash = '#/demo/ready'; }
      catch (e) { b.disabled = false; toast(e.message, true); }
      return;
    }
    if (a === 'samples') {
      if (c.demo_samples && !await confirmDlg({ title: 'Refresh the sample data?', text: 'The sample people and their two weeks are made again, up to today. Anything else in the company stays as it is.', action: 'Refresh it', safe: true })) return;
      return act(b, 'demo-refresh', {}, c.demo_samples ? 'The sample data is up to date again' : 'Sample data added');
    }
    if (a === 'real' && await confirmDlg({ title: `Make ${esc(c.name)} a real account?`, text: `The sample people and their hours are taken out. What ${esc(first)} added stays. The demo banner goes, and a normal ${c.trial_days || 7}-day trial starts today.`, action: 'Make it real', safe: true })) return act(b, 'make-real', {}, `${c.name} is a real account now`);
    if (a === 'comp') return act(b, 'flags', { comped: !c.comped }, c.comped ? `${c.name} pays again from its next bill` : `${c.name} is free now`);
    if (a === 'man') {
      const text = c.manual_billing
        ? `${esc(c.name)} goes back to paying by card. The days since their last invoice are invoiced now, and no more invoices are made.`
        : `From now on ${esc(c.name)} is invoiced on the 1st of each month for the month before: the most people they had × their price, due in 7 days. ${c.status === 'trial' ? `Billing starts when the trial ends, ${day(c.trial_ends_at)}, so the first invoice covers the rest of that month. To bill from today instead, press “End the trial, bill from today” after this.` : 'Billing starts today, so the first invoice covers the rest of this month.'} Set their price and billing email on this page next.`;
      if (!await confirmDlg({ title: c.manual_billing ? `Stop invoicing ${esc(c.name)}?` : `Invoice ${esc(c.name)} by bank transfer?`, text, action: c.manual_billing ? 'Stop and send the last invoice' : 'Start invoicing', safe: !c.manual_billing })) return;
      return act(b, 'flags', { manual_billing: !c.manual_billing }, c.manual_billing ? `${c.name} pays by card again` : `${c.name} pays by bank transfer`);
    }
    if (a === 'endtrial') {
      if (!await confirmDlg({ title: `End ${esc(c.name)}’s trial today?`, text: `Their trial was to end ${day(c.trial_ends_at)}. They become a paying account now, and invoicing counts from today: their first invoice covers today to the end of the month. You can make it straight away from New invoice › Subscription.`, action: 'End the trial', safe: true })) return;
      return act(b, 'end-trial', {}, `${c.name} pays from today`);
    }
    if (a === 'remove' && await confirmDlg({ title: `Remove ${c.name}?`, text: `${c.never_paid ? `${esc(c.name)} never paid, so it can go now. ` : ''}Its address stops working and everyone there is signed out. The folder moves out of the service, to <b>removed/</b> on the server; it isn’t erased, so it can still be restored by hand.`, word: c.slug, action: 'Remove the company' })) {
      b.disabled = true;
      try { await call('POST', `/api/console/companies/${encodeURIComponent(slug)}/remove`, { confirm: c.slug }); toast(`${c.name} was removed`); lastOverview = null; location.hash = '#/'; }
      catch (e) { b.disabled = false; toast(e.message, true); }
    }
  }));
  ops.mountCapabilities(opsApi, slug, c);
  ops.mountBlackout(opsApi, slug, c);
  if (c.manual_billing && !c.demo && !c.comped) inv.mountCompany(opsApi, slug, c, () => company(slug, true));
  balanceCols(root);
}

// The company page has two columns. Every box (what happened, blacked-out apps, billing, people limit,
// payments, emails, their data) goes into whichever column gives the closest heights: all ways of splitting
// them are tried (there are only a few boxes) and the most even one wins, so neither column is left with a
// gap. Within a column the boxes keep their reading order, with what happened at the top of its column. It
// runs again when a box changes size (the rules and billing load after the page) or the window does. Moving
// a box never changes its height (both columns are the same width; the last box of each column is stretched to the bottom, and measured unstretched), so it settles at once. One column on a
// narrow screen: everything stays in reading order.
let colsObs = null, colsTimer = 0;
function balanceCols(root) {
  const cols = root.querySelectorAll('.cn-cols > .cn-col');
  if (cols.length !== 2) return;
  const [a, b] = cols;
  const pinA = [...a.querySelectorAll(':scope > .panel:not([data-flow]):not([data-pin])')];
  const boxes = [...root.querySelectorAll('.cn-cols [data-pin="b"]'), ...root.querySelectorAll('.cn-cols [data-flow]')];
  let last = '';
  const run = () => {
    if (!a.isConnected) { if (colsObs) colsObs.disconnect(); colsObs = null; return; }
    pinA.forEach((p) => a.append(p));
    const stacked = Math.abs(a.offsetTop - b.offsetTop) > 4;
    if (stacked) { boxes.filter((p) => p.dataset.pin).forEach((p) => a.prepend(p)); boxes.filter((p) => !p.dataset.pin).forEach((p) => a.append(p)); return; }
    const gap = parseFloat(getComputedStyle(a).rowGap) || 20;
    const wrap = a.parentElement; wrap.classList.add('measuring');
    const base = pinA.reduce((h, p) => h + (p.hidden ? 0 : p.offsetHeight + gap), 0);
    const hs = boxes.map((p) => (p.hidden ? 0 : p.offsetHeight + gap));
    wrap.classList.remove('measuring');
    const n = Math.min(boxes.length, 12);
    let best = 0, bestD = Infinity;
    for (let m = 0; m < (1 << n); m++) {
      let ha = base, hb = 0;
      for (let i = 0; i < n; i++) if (m & (1 << i)) hb += hs[i]; else ha += hs[i];
      // a tie goes to the split that keeps the first box (what happened) on the right, as before
      const d = Math.abs(ha - hb) + (m & 1 ? 0 : 0.5);
      if (d < bestD) { bestD = d; best = m; }
    }
    const key = `${best}`;
    if (key === last && boxes.every((p, i) => p.parentElement === ((best & (1 << i)) ? b : a))) return;
    last = key;
    boxes.forEach((p, i) => ((best & (1 << i)) ? b : a).append(p));
  };
  run();
  if (colsObs) colsObs.disconnect();
  colsObs = new ResizeObserver(() => { clearTimeout(colsTimer); colsTimer = setTimeout(run, 80); });
  [...pinA, ...boxes].forEach((p) => colsObs.observe(p));
  colsObs.observe(root.querySelector('.cn-cols'));
}

// the most people a company can have: what it bought. Empty means no limit.
function limitBox(c) {
  const lim = c.people_limit, used = c.people_counted || 0, on = lim != null;
  const over = on && used > lim, full = on && used === lim;
  const tone = over ? ' over' : full ? ' full' : '';
  // one seat per place, filled for each person; a bar once there are too many seats to read
  const seats = !on ? '' : lim <= 60
    ? `<div class="lim-seats${tone}" style="--n:${Math.min(Math.max(lim, used), 20)}" role="img" aria-label="${Math.min(used, lim)} of ${lim} places used">${Array.from({ length: Math.max(lim, used) }, (_, i) => `<i class="${i >= lim ? 'x' : i < used ? 'u' : ''}"></i>`).join('')}</div>`
    : `<div class="lim-m${tone}" role="meter" aria-valuemin="0" aria-valuemax="${lim}" aria-valuenow="${Math.min(used, lim)}" aria-label="Places used"><i style="width:${Math.min(100, Math.round((used / lim) * 100))}%"></i></div>`;
  const line = !on ? `No limit. ${used} ${used === 1 ? 'person' : 'people'} now; they can add as many as they like.`
    : over ? `${used - lim} over. Nobody was switched off; no one new can be added until there are fewer than ${lim}.`
    : full ? 'Every place is used. Adding someone is refused until one is archived or the limit goes up.'
    : `${lim - used} ${lim - used === 1 ? 'place' : 'places'} left.`;
  return `<section class="panel rise lim${on ? '' : ' off'}" style="--i:6" id="lim-panel" data-flow>
    <div class="lim-top"><div><h2>People limit</h2><p class="cn-note">How many people ${esc(c.name)} bought. The owner doesn’t count; everyone else switched on does, invited or not.</p></div>
      <div class="lim-big${tone}">${on ? `<b>${used}</b><span>of ${lim}</span>` : `<b>${used}</b><span>${used === 1 ? 'person' : 'people'}</span>`}</div></div>
    ${seats}
    <p class="lim-l${tone}">${line}</p>
    <form id="lim-f" class="lim-f">
      <div class="lim-on"><button type="button" class="cx-sw" role="switch" aria-checked="${on}" aria-labelledby="lim-on-l" id="lim-sw"><i></i></button><span id="lim-on-l">Limit people</span></div>
      <div class="lim-step"${on ? '' : ' hidden'}><button type="button" data-step="-1" aria-label="One fewer">−</button><input name="limit" type="number" min="1" max="100000" step="1" inputmode="numeric" aria-label="Most people allowed" value="${on ? lim : Math.max(used, 1)}"><button type="button" data-step="1" aria-label="One more">+</button></div>
      <button class="cn-btn pri" type="submit" disabled>${ic('ok')}Save</button>
    </form>
    <p class="cn-note lim-foot">They see what’s left on their People page. Lowering it never switches anyone off.</p></section>`;
}

// a company's price: the list price, or its own (from the next bill when it pays by card)
function priceBox(c) {
  const custom = c.custom_cents != null;
  const next = c.pending_plan ? `<p class="cn-note">Moves to Staffwarden at ${usd(c.list_cents)} a person at its renewal${c.closing_at ? '' : ''}.</p>` : '';
  return `<section class="panel rise" style="--i:6" data-flow><h2>Price</h2>
    <form id="pr-f" class="rq-act" style="border-top:0;padding-top:12px">
      <div class="seg" role="group" aria-label="Price" style="align-self:flex-start"><button type="button" data-pm="list" aria-pressed="${!custom}">${c.legacy ? `List price, ${usd(c.list_cents)}` : `Standard, ${usd(c.list_cents)}`}</button><button type="button" data-pm="custom" aria-pressed="${custom}">Custom price</button></div>
      <div class="pr-cust rq-2"${custom ? '' : ' hidden'}><label>A person a month, in dollars<input name="price" inputmode="decimal" autocomplete="off" value="${custom ? (c.custom_cents / 100).toFixed(2) : ''}" placeholder="3.25"></label>
        <label>Note, only you see it<input name="note" maxlength="200" autocomplete="off" value="${esc(c.custom_note || '')}" placeholder="Agreed on a call"></label></div>
      <p class="cn-note" style="margin:0">${c.legacy && !custom ? `On the older ${esc(c.plan_name)} plan at ${usd(c.each_cents)} a person a month. Choosing the list price moves it to the one plan${c.interval === 'year' ? ' at its renewal' : ''}.` : c.seats ? `${c.seats} ${c.seats === 1 ? 'person' : 'people'} × ${usd(c.each_cents)} = ${usd(c.seats * c.each_cents)} a month.` : 'Nobody to pay for yet.'} A new price starts from the next bill.</p>${next}
      <div class="rq-btns"><button class="cn-btn pri" type="submit">${ic('ok')}Save price</button></div>
    </form></section>`;
}

// ---------------- companies asking to get in ----------------
let rqShow = 'waiting', rqPicked = null, rqDecline = false, rqLink = null;
const RQ_STATUS = {
  waiting: ['amber', 'Waiting'], approved: ['green', 'Approved'], done: ['green', 'Set up'], declined: ['red', 'Declined'], withdrawn: ['idle', 'Withdrawn'],
};
async function requests() {
  let d;
  try { d = await call('GET', '/api/console/requests'); } catch { return; }
  env = env || { mail: d.mail };
  waiting = d.requests.filter((r) => r.status === 'waiting').length;
  document.title = `${waiting ? `(${waiting}) ` : ''}Requests · Owner console`;
  const groups = { waiting: d.requests.filter((r) => r.status === 'waiting'), approved: d.requests.filter((r) => ['approved', 'done'].includes(r.status)), closed: d.requests.filter((r) => ['declined', 'withdrawn'].includes(r.status)) };
  const list = groups[rqShow];
  if (!list.find((r) => r.id === rqPicked)) { rqPicked = list[0] ? list[0].id : null; rqDecline = false; }
  const r = list.find((x) => x.id === rqPicked);
  const pill = (x) => { const [c, t] = RQ_STATUS[x.status] || ['idle', x.status]; return `<span class="pill ${c}"><i></i>${t}</span>`; };
  const flags = r ? [r.personal_email ? `${esc(r.domain)} is a personal address, not a company’s` : '', r.thin_note ? 'They said little about what it’s for' : ''].filter(Boolean) : [];
  const detail = !r ? `<div class="empty"><b>${rqShow === 'waiting' ? 'Nobody is waiting' : 'Nothing here yet'}</b>${rqShow === 'waiting' ? 'New requests show up here once the person confirms their email.' : ''}</div>`
    : `<div class="rq-dh"><div><h2>${esc(r.company)}</h2><p>Asked ${esc(ago(r.verified_at || r.created_at))} from ${esc(r.country_name || 'an unknown country')}</p></div>${pill(r)}</div>
      <dl class="rq-dl"><div><dt>Contact</dt><dd>${esc(r.name)}</dd></div><div><dt>Work email</dt><dd>${esc(r.email)} <span class="ok-t">confirmed</span></dd></div><div><dt>Team size</dt><dd>${esc(r.size_text || 'Not given')}</dd></div><div><dt>Email domain</dt><dd>${esc(r.domain)}</dd></div></dl>
      <div class="rq-note"><span>What they want it for</span><p>${r.note ? esc(r.note) : '<i class="faint">Nothing written</i>'}</p></div>
      ${flags.length && r.status === 'waiting' ? `<p class="rq-flag">${ic('warn')}<span>${flags.join('. ')}. Check before approving.</span></p>` : ''}
      ${r.status === 'waiting' && !rqDecline ? `<form class="rq-act" id="appr">
          <div class="rq-2"><label>Free trial<select name="trial_days">${[7, 14, 30].map((n) => `<option value="${n}"${n === (d.trial_days || 7) ? ' selected' : ''}>${n} days</option>`).join('')}</select></label>
          <input type="hidden" name="plan" value="standard"></div>
          <label><span>A note in their email <span class="faint">Optional</span></span><textarea name="message" rows="2" maxlength="500" placeholder="Welcome aboard. Reply if you want help moving your timesheets over."></textarea></label>
          <div class="rq-btns"><button class="cn-btn pri big" type="submit">${ic('ok')}Approve and send the setup link</button><button class="cn-btn danger big" type="button" id="dec">Decline</button></div>
        </form>`
      : r.status === 'waiting' ? `<form class="rq-act" id="decf">
          <label><span>Why, in their email <span class="faint">Optional, they see this</span></span><textarea name="message" rows="3" maxlength="500" placeholder="We only open to registered companies for now."></textarea></label>
          <div class="rq-btns"><button class="cn-btn danger big" type="submit">Decline and tell them</button><button class="cn-btn big" type="button" id="back">Keep it waiting</button></div>
        </form>`
      : `<div class="rq-act"><p class="rq-done">${r.status === 'approved' ? `Approved ${esc(ago(r.decided_at))}${r.decided_by ? ` by ${esc(r.decided_by)}` : ''}: ${esc(String(r.trial_days || 7))}-day trial on ${esc(PLAN[r.plan] || 'Business')}. The setup link works until ${esc(day(r.setup_expires_at))}; ${esc(r.name.split(' ')[0])} hasn’t used it yet.`
          : r.status === 'done' ? `Set up as <a href="//${esc(r.slug)}.${esc(location.host.replace(/^admin\./, ''))}" target="_blank" rel="noopener">${esc(r.slug)}</a>. It’s under Companies now.`
          : r.status === 'declined' ? `Declined ${esc(ago(r.decided_at))}${r.decided_by ? ` by ${esc(r.decided_by)}` : ''}.${r.message ? ` They were told: “${esc(r.message)}”` : ''} They can ask again after 30 days.`
          : 'They withdrew the request themselves.'}</p>
        ${rqLink && rqLink.id === r.id ? `<div class="rq-link"><span>Email isn’t set up, so send this link yourself. It works once.</span><code>${esc(rqLink.link)}</code><button class="cn-btn" type="button" id="cp">Copy the link</button></div>` : ''}
        <div class="rq-btns">${r.status === 'approved' ? `<button class="cn-btn" type="button" id="resend">${ic('mail')}Send a new setup link</button><button class="cn-btn danger" type="button" id="undo">Stop the setup link</button>` : r.status === 'declined' ? '<button class="cn-btn" type="button" id="undo">Move back to waiting</button>' : ''}</div></div>`}`;
  root.innerHTML = `${top(envChips() + signOut)}<main class="cn-wrap">
    <div class="cn-head"><div><h1>Requests</h1><p>Companies waiting to get in. Nothing is created until you approve.</p></div><span class="sp"></span>
      <div class="seg" role="group" aria-label="Show"><span class="ind" aria-hidden="true"></span>${[['waiting', 'Waiting'], ['approved', 'Approved'], ['closed', 'Declined']].map(([k, t]) => `<button type="button" data-rq="${k}" aria-pressed="${rqShow === k}">${t}${groups[k].length ? `<i>${groups[k].length}</i>` : ''}</button>`).join('')}</div></div>
    <div class="rq">${list.length ? `
      <section class="panel rq-list" aria-label="Requests">${list.length ? `<ul>${list.map((x) => `<li><button type="button" data-id="${x.id}" aria-pressed="${x.id === rqPicked}"><span class="lg" style="background:${colorOf(x.company)}">${esc((x.company.trim()[0] || '?').toUpperCase())}</span><span class="t"><b>${esc(x.company)}</b><span>${esc(x.name)}${x.size_text ? `, ${esc(x.size_text)}` : ''}</span></span><span class="w"><span>${esc(ago(x.verified_at || x.created_at))}</span>${pill(x)}</span></button></li>`).join('')}</ul>` : '<div class="empty"><b>None</b></div>'}</section>
      <section class="panel rq-d" aria-label="Request details" aria-live="polite">${detail}</section>` : `<section class="panel rq-empty" aria-live="polite">${detail}</section>`}
    </div></main>`;
  wireOut();
  const slide = () => { const on = root.querySelector('.seg [aria-pressed="true"]'), ind = root.querySelector('.seg .ind'); if (on && ind) { ind.style.left = `${on.offsetLeft}px`; ind.style.width = `${on.offsetWidth}px`; } };
  slide();
  root.querySelectorAll('[data-rq]').forEach((b) => b.addEventListener('click', () => { rqShow = b.dataset.rq; rqPicked = null; rqDecline = false; requests(); }));
  root.querySelectorAll('.rq-list [data-id]').forEach((b) => b.addEventListener('click', () => { rqPicked = Number(b.dataset.id); rqDecline = false; requests(); }));
  const act = async (btn, url, body, done) => {
    btn.disabled = true;
    try { const out = await call('POST', url, body); rqLink = out.link ? { id: out.id, link: out.link } : null; if (done) toast(done(out)); requests(); }
    catch (e) { btn.disabled = false; toast(e.message, true); }
  };
  const appr = $('#appr');
  if (appr) {
    appr.addEventListener('submit', (e) => { e.preventDefault(); const f = new FormData(appr); act(appr.querySelector('[type=submit]'), `/api/console/requests/${r.id}/approve`, { trial_days: Number(f.get('trial_days')), plan: f.get('plan'), message: f.get('message') }, (o) => (o.mailed ? `Approved. The setup link went to ${r.email}` : 'Approved. Send the setup link yourself')); });
    $('#dec').addEventListener('click', () => { rqDecline = true; requests(); });
  }
  const decf = $('#decf');
  if (decf) {
    decf.addEventListener('submit', (e) => { e.preventDefault(); act(decf.querySelector('[type=submit]'), `/api/console/requests/${r.id}/decline`, { message: new FormData(decf).get('message') }, () => `Declined. ${r.name.split(' ')[0]} was told`); });
    $('#back').addEventListener('click', () => { rqDecline = false; requests(); });
  }
  const undo = $('#undo');
  if (undo) undo.addEventListener('click', async () => {
    const ok = await confirmDlg(r.status === 'approved' ? { title: 'Stop the setup link?', text: `The link in ${esc(r.name.split(' ')[0])}’s email stops working and ${esc(r.company)} goes back to waiting.`, action: 'Stop the link' } : { title: 'Move back to waiting?', text: `You can then approve ${esc(r.company)}. They were already told no, so email them yourself.`, action: 'Move back', safe: true });
    if (ok) act(undo, `/api/console/requests/${r.id}/reopen`, {}, () => 'Moved back to waiting');
  });
  const resend = $('#resend');
  if (resend) resend.addEventListener('click', () => act(resend, `/api/console/requests/${r.id}/resend`, {}, (o) => (o.mailed ? `A new setup link went to ${r.email}` : 'A new link is ready to send yourself')));
  const cp = $('#cp');
  if (cp) cp.addEventListener('click', async () => { try { await navigator.clipboard.writeText(rqLink.link); toast('Link copied'); } catch { toast('Select the link and copy it', true); } });
}


// ---- demo companies
let demoReady = null, cfg = null;
const longDay = (iso) => new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const shortDay = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
async function demoNew() {
  document.title = 'New demo company · Owner console';
  if (!cfg) { try { cfg = await call('GET', '/api/console/demos/config'); env = env || { mail: cfg.mail }; } catch (e) { root.innerHTML = `${top(signOut)}<main class="cn-wrap"><a class="cn-back" href="#/">${ic('back')}All companies</a><div class="empty"><b>${esc(e.message)}</b></div></main>`; wireOut(); return; } }
  const plans = cfg.plans.length ? cfg.plans : [{ id: 'standard', name: 'Staffwarden' }];
  root.innerHTML = `${top(envChips() + signOut)}<main class="cn-wrap dm-wrap">
    <a class="cn-back rise" style="--i:0" href="#/">${ic('back')}All companies</a>
    <div class="dm-cols">
    <form class="panel dm-form rise" style="--i:1" id="dm" novalidate>
      <div class="dm-h"><h1>New demo company</h1><p>For someone you’re showing Staffwarden to. It’s ready the moment you create it: no request, no setup link. They sign in as the owner.</p></div>
      <fieldset><legend>Who it’s for</legend>
        <div class="rq-2"><label>Their name<input name="name" autocomplete="off" maxlength="100" required placeholder="Richard Hale"></label>
        <label>Their email<input name="email" type="email" autocomplete="off" maxlength="200" required placeholder="richard@halefreight.com"></label></div>
        <p class="dm-hint">They sign in with it. Nothing is sent unless you choose to.</p>
        <div class="rq-2"><label>Company<input name="company" autocomplete="off" maxlength="80" required placeholder="Hale Freight"></label>
        <label>Country<select name="country">${cfg.countries.map((c) => `<option value="${esc(c.code)}"${c.code === 'US' ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label></div>
        <label>Address<span class="dm-addr"><input name="slug" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="40" placeholder="halefreight"><span>.${esc(cfg.base_domain || 'staffwarden.com')}</span></span></label>
        <p class="dm-hint" id="dm-slug">Filled in from the company name. You can change it.</p>
      </fieldset>
      <fieldset><legend>What’s in it</legend>
        <label class="dm-check"><input type="checkbox" name="sample" checked><span><b>Fill it with sample data</b><span>8 made-up people in two teams, with the last two weeks of hours, breaks, attendance, check-ins, tasks and a few time-off requests. Screenshots are plain placeholders, never anyone’s real screen.</span></span></label>
        <div class="rq-2"><label>How long the demo lasts<select name="days">${[7, 14, 30].map((n) => `<option value="${n}"${n === 14 ? ' selected' : ''}>${n} days</option>`).join('')}</select></label>
        <input type="hidden" name="plan" value="standard"></div>
      </fieldset>
      <p class="rq-flag" id="dm-err" hidden></p>
      <div class="rq-btns"><button class="cn-btn pri big" type="submit">${ic('demo')}Create demo company</button><span class="dm-free">Free while it’s a demo. Never billed.</span></div>
    </form>
    <aside class="dm-side rise" style="--i:2"><h2>What they get</h2><ul>
      <li><b>The owner’s view.</b> The same pages your CEO uses: dashboard, people, payroll, settings.</li>
      <li><b>A one-time password.</b> They choose their own the first time they sign in.</li>
      <li><b>A company that looks busy.</b> Charts, timesheets and a payroll month to open, so there’s something to see on day one.</li>
      <li><b>An end date.</b> It pauses on its own when the demo ends. You can extend it, or make it a real account.</li></ul>
      <p>Nothing about your own company is shared. The demo is a separate company with its own data.</p></aside>
    </div></main>`;
  wireOut();
  const f = $('#dm'), slug = f.slug, hint = $('#dm-slug'), err = $('#dm-err');
  let typed = false, timer = null, seq = 0;
  slug.addEventListener('input', () => { typed = !!slug.value; slug.value = slug.value.toLowerCase().replace(/[^a-z0-9-]/g, ''); check(slug.value); });
  const check = (v, fromName) => {
    clearTimeout(timer);
    const n = ++seq;
    timer = setTimeout(async () => {
      if (!v && !fromName) { hint.textContent = 'Filled in from the company name. You can change it.'; hint.classList.remove('bad'); return; }
      try {
        const r = await call('GET', `/api/console/demos/suggest?${fromName ? 'company' : 'slug'}=${encodeURIComponent(v)}`);
        if (n !== seq) return;
        if (fromName && !typed) slug.value = r.slug;
        const bad = r.problem;
        hint.textContent = bad || 'Free'; hint.classList.toggle('bad', !!bad); hint.classList.toggle('good', !bad);
      } catch { /* the create call checks again */ }
    }, 250);
  };
  f.company.addEventListener('input', () => { if (!typed) check(f.company.value.trim(), true); });
  f.name.focus();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = f.querySelector('[type=submit]');
    const body = { name: f.name.value.trim(), email: f.email.value.trim(), company: f.company.value.trim(), slug: slug.value.trim(), country: f.country.value, days: +f.days.value, plan: f.plan.value, sample: f.sample.checked };
    const miss = !body.name ? ['name', 'Type their name'] : !body.email ? ['email', 'Type their email'] : !body.company ? ['company', 'Type the company name'] : null;
    if (miss) { err.hidden = false; err.innerHTML = `${ic('warn')}<span>${esc(miss[1])}</span>`; f[miss[0]].focus(); return; }
    b.disabled = true; err.hidden = true; b.lastChild.textContent = body.sample ? 'Making it and filling it in…' : 'Making it…';
    try { demoReady = await call('POST', '/api/console/demos', body); demoReady.fresh = true; lastOverview = null; location.hash = '#/demo/ready'; }
    catch (x) { b.disabled = false; b.lastChild.textContent = 'Create demo company'; err.hidden = false; err.innerHTML = `${ic('warn')}<span>${esc(x.message)}</span>`; }
  });
}
function demoText(d) {
  const first = (d.owner_name || '').split(' ')[0] || 'there';
  return `Hi ${first}, here’s your Staffwarden demo.\n\nSign in at: ${d.url}\nEmail: ${d.email}\nOne-time password: ${d.password}\n\nYou’ll choose your own password when you sign in.${d.sample_people || d.demo_samples ? ' The people and hours in it are samples, so click around freely.' : ''} It’s yours until ${shortDay(d.ends_at)}.`;
}
function demoDone() {
  const d = demoReady, first = (d.owner_name || 'them').split(' ')[0];
  document.title = `${d.name} is ready · Owner console`;
  const sub = d.fresh ? `${d.sample_people ? `Sample data filled in: ${d.sample_people} people, the last two weeks.` : 'No sample data, so it starts empty.'} The demo ends on ${longDay(d.ends_at)}.` : `A new one-time password for ${esc(first)}. The old one no longer works.`;
  root.innerHTML = `${top(envChips() + signOut)}<main class="cn-wrap dm-wrap"><div class="dm-cols">
    <section class="panel dm-ready rise" style="--i:0" aria-labelledby="dm-t">
      <div class="dm-rh"><span class="dm-okic">${ic('ok')}</span><div><h1 id="dm-t">${d.fresh ? `${esc(d.name)} is ready` : 'New password made'}</h1><p>${sub}</p></div></div>
      <p class="rq-flag">${ic('warn')}<span>The password is shown only now. Copy it or email it before you leave this page. Lost it? Make a new one from the company’s page.</span></p>
      <dl class="dm-dl"><div><dt>Sign in at</dt><dd><b>${esc(d.address)}</b></dd></div><div><dt>Email</dt><dd>${esc(d.email)}</dd></div><div><dt>One-time password</dt><dd><code>${esc(d.password)}</code></dd></div></dl>
      <p class="dm-hint">${esc(first)} chooses their own password the first time they sign in. This one works until ${shortDay(d.ends_at)}.</p>
      <div class="rq-btns"><button class="cn-btn pri big" type="button" id="dm-copy">${ic('copy')}<span>Copy all</span></button>
        <button class="cn-btn big" type="button" id="dm-mail" ${env && env.mail === false ? 'disabled title="Email isn’t set up"' : ''}>${ic('mail')}<span>Email it to ${esc(first)}</span></button>
        <span class="sp"></span><a class="cn-btn big dm-open" href="#/c/${encodeURIComponent(d.slug)}">Open the company page</a></div>
      <p class="dm-sent" id="dm-sent" hidden></p>
    </section>
    <aside class="dm-side rise" style="--i:1"><h2>What “Copy all” puts on your clipboard</h2><pre>${esc(demoText(d))}</pre><p>Ready to paste into WhatsApp or an email of your own.</p></aside>
  </div></main>`;
  wireOut();
  $('#dm-copy').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    try { await navigator.clipboard.writeText(demoText(d)); } catch {
      const t = document.createElement('textarea'); t.value = demoText(d); document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
    }
    b.querySelector('span').textContent = 'Copied'; toast('Copied. Paste it into WhatsApp or an email.');
    setTimeout(() => { if (b.isConnected) b.querySelector('span').textContent = 'Copy all'; }, 2500);
  });
  $('#dm-mail').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true; b.querySelector('span').textContent = 'Sending…';
    try {
      await call('POST', `/api/console/companies/${encodeURIComponent(d.slug)}/demo-email`, { password: d.password });
      b.querySelector('span').textContent = 'Emailed';
      const s = $('#dm-sent'); s.hidden = false; s.textContent = `Sent to ${d.email}, with the address, their email and the one-time password.`;
    } catch (x) { b.disabled = false; b.querySelector('span').textContent = `Email it to ${first}`; toast(x.message, true); }
  });
  history.replaceState(null, '', '#/demo/ready');
}

// a file from the console's API (an invoice PDF): fetched with the sign-in, then saved
async function download(url, filename) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) { let m = 'It couldn’t be downloaded'; try { m = (await r.json()).error || m; } catch { /* not json */ } throw new Error(m); }
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
let transferList = null;
const opsApi = { call, top, get root() { return root; }, esc, toast, wireOut, get signOut() { return signOut; }, enter, skeleton, confirmDlg, rail, refreshRail, ago, download, get transferList() { return transferList; }, set transferList(v) { transferList = v; } };
function route() {
  if (!token) return signIn();
  const on = here(); root.querySelectorAll('.cn-nav a').forEach((a, i) => { if (NAV[i] && NAV[i][0] === on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const m = /^#\/c\/([a-z0-9-]+)/.exec(location.hash);
  window.scrollTo(0, 0);
  if (/^#\/requests/.test(location.hash)) return requests();
  if (location.hash === '#/invoices/details') return inv.detailsPage(opsApi);
  if (/^#\/invoices/.test(location.hash)) return inv.invoicesPage(opsApi);
  if (location.hash === '#/encryption') return ops.encryptionPage(opsApi);
  if (location.hash === '#/releases') return ops.releasesPage(opsApi);
  { const rm = /^#\/release\/([\w.-]+)/.exec(location.hash); if (rm) return ops.releaseDetail(opsApi, rm[1]); }
  if (location.hash === '#/demo/new') return demoNew();
  if (location.hash === '#/demo/ready') return demoReady ? demoDone() : (location.hash = '#/');
  return m ? company(m[1]) : overview();
}
window.addEventListener('hashchange', route);
document.getElementById('st').classList.add('cn', 'boot');
route();
