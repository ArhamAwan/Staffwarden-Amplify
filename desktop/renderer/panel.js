'use strict';
// The menu bar / tray panel: today at a glance and the timer controls, in the main window's look.
// Uses the same safe bridge as the main window (window.tracker), so it can do nothing the main window cannot.
document.documentElement.classList.add(/Mac/.test(navigator.platform) ? 'mac' : 'solid');
const API = window.tracker;
const $ = (id) => document.getElementById(id);
const REASONS = [{ id: 'break', label: 'Short break' }, { id: 'lunch', label: 'Lunch' }, { id: 'dinner', label: 'Dinner' }, { id: 'prayer', label: 'Prayer' }, { id: 'personal', label: 'Personal' }, { id: 'other', label: 'Other' }];
let st = null, info = null, tasks = [], projects = [], view = 'main', err = '', key = '', chosen = '';
try { chosen = localStorage.getItem('wh_panel_task') || ''; } catch { /* fine */ }

// light or dark: the same choice as the main window (they share this computer's settings)
function applyTheme() {
  let p = 'auto'; try { p = localStorage.getItem('sw-theme') || 'auto'; } catch { /* fine */ }
  let light = p === 'light';
  if (p === 'auto') { try { light = matchMedia('(prefers-color-scheme: light)').matches; } catch { light = false; } }
  document.documentElement.classList.toggle('light', light);
}
applyTheme();
try { matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme); } catch { /* older engines */ }
window.addEventListener('storage', (e) => { if (e.key === 'sw-theme') applyTheme(); });

const pad = (n) => String(n).padStart(2, '0');
const hms = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`; };
const mmss = (s) => { s = Math.max(0, Math.floor(s || 0)); return s >= 3600 ? hms(s) : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
const dur = (s) => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${pad(m)}m` : `${m}m`; };
const reasons = () => (info && info.reasons) || REASONS;
const reasonLabel = (id) => (reasons().find((r) => r.id === id) || { label: id === 'away' ? 'Computer asleep' : 'Break' }).label;
const ICON = {
  cup: '<path d="M5 8h11v6a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z"/><path d="M16 10h2a2 2 0 0 1 0 4h-2"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z" fill="currentColor" stroke="none"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  win: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
  power: '<path d="M12 3v9M6.3 7.3a8 8 0 1 0 11.4 0"/>',
  down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
};
const ico = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ic'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = ICON[name]; return s; };
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false && c !== '') n.append(c.nodeType ? c : String(c));
  return n;
}
const COLORS = ['#4B6BB5', '#2F7D6D', '#B4612A', '#7C5BD6', '#B8467A', '#2E8A4E', '#C2410C', '#4F5BC4'];
const projColor = (pid) => (pid ? COLORS[Math.abs(Number(pid) || 0) % COLORS.length] : null);
const bar = window.WhBar.create($('barhost'), { ticks: false });
const link = (id, icon, text, small) => { const b = $(id); b.replaceChildren(ico(icon), text, small ? el('small', {}, small) : ''); };
link('open', 'win', 'Open Staffwarden'); link('dash', 'ext', 'Open the website'); link('chk', 'refresh', 'Check for updates'); link('quit', 'power', 'Quit Staffwarden');

function taskName(id) {
  const t = tasks.find((x) => String(x.id) === String(id));
  if (t) return { title: t.title || t.name, project: (projects.find((p) => p.id === t.project_id) || {}).name || t.project || '', pid: t.project_id };
  for (const p of projects) { const pt = (p.tasks || []).find((x) => String(x.id) === String(id)); if (pt) return { title: pt.name, project: p.name, pid: p.id }; }
  return id ? { title: 'Current task', project: '' } : null;
}
async function loadAll() {
  info = await API.panelInfo();
  $('quit').hidden = !!(info && info.quitLockedUntil);   // the no_quit rule: no Quit during the shift
  $('dash').hidden = !!(info && info.capabilities && info.capabilities.no_open_web);   // the no_open_web rule: no "Open the website" link
  if (info && info.loggedIn && info.consented) {
    const [t, p] = await Promise.all([API.myTasks(), API.projects()]);
    tasks = Array.isArray(t) ? t : []; projects = Array.isArray(p) ? p : [];
  }
  key = ''; render();
}
const mode = () => (!st ? 'off' : st.paused ? 'brk' : st.running ? (st.idle ? 'idl' : 'run') : 'off');
function header() {
  const m = mode();
  $('barhost').hidden = !!(info && !info.loggedIn);
  $('today').parentNode.hidden = !!(info && !info.loggedIn);
  $('hd').className = `hd ${m}`;
  $('pill').className = `pill ${m}`;
  const why = st && st.paused && st.pause ? reasonLabel(st.pause.reason) : '';
  $('pilltxt').textContent = m === 'brk' ? (st.pause && st.pause.auto ? 'Paused itself' : /break/i.test(why) ? why : `${why} break`) : m === 'run' ? 'Tracking' : m === 'idl' ? 'Idle' : info && !info.loggedIn ? 'Signed out' : 'Not tracking';
  const sh = st && st.shift;
  $('shiftline').textContent = sh ? `Shift ${sh.startText.replace(':00', '')} – ${sh.endText.replace(':00', '')}` : '';
  if (m === 'brk' && st.pause) { $('today').textContent = mmss(st.pause.secs); $('todaysub').textContent = 'on a break, not counted'; }
  else { $('today').textContent = hms((st && st.todayWorkedSecs) || 0); $('todaysub').textContent = m === 'off' ? 'worked today, stopped' : 'worked today'; }
  bar.update(st || {}, { tz: (info && info.tz) || 0 });
}
const btn = (label, cls, icon, onclick, id) => el('button', { class: `btn ${cls}`, id, onclick }, icon ? ico(icon) : null, label);
function controls() {
  const box = el('div', { class: 'stack', style: 'gap:8px' });
  if (err) box.append(el('div', { class: 'note bad', role: 'alert' }, err));
  if (view === 'reasons') {
    box.append(el('div', { class: 's' }, 'What is the break for? Not counted, no screenshots.'),
      el('div', { class: 'rs' }, reasons().map((r) => btn(r.label, 'sec', null, async () => { view = 'main'; const x = await API.pause(r.id); err = x && x.error ? x.error : ''; key = ''; render(); }))),
      btn('Keep working', 'ghost', null, () => { view = 'main'; key = ''; render(); }));
    return box;
  }
  if (view === 'stop') {
    box.append(el('div', {}, el('b', {}, 'Stop for today?'), el('div', { class: 's' }, 'Your time so far is saved. Screenshots and activity stop.')),
      el('div', { class: 'ctl' }, btn('Keep working', 'sec', null, () => { view = 'main'; key = ''; render(); }, 'p-keep'),
        btn('Stop timer', 'danger', null, async () => { view = 'main'; const x = await API.stop(); err = x && x.error ? x.error : ''; key = ''; render(); }, 'p-stop2')));
    return box;
  }
  if (st && st.active) {
    const cap = (info && info.capabilities) || {};
    const left = st.paused
      ? btn('Back to work', 'go', 'play', async () => { const x = await API.resume(); err = x && x.error ? x.error : ''; key = ''; render(); }, 'p-resume')
      : cap.no_breaks ? null : btn('Take a break', 'sec', 'cup', () => { view = 'reasons'; key = ''; render(); }, 'p-break');
    const right = cap.no_stop ? el('span', { class: 's' }, 'Ends with your shift') : btn('Stop', 'stop', 'stop', () => { view = 'stop'; key = ''; render(); }, 'p-stop');
    box.append(el('div', { class: 'ctl' }, left, right));
    return box;
  }
  const open = tasks.filter((t) => t.status !== 'in_review' && t.status !== 'done');
  if (chosen && !open.some((t) => String(t.id) === chosen)) chosen = '';
  if (open.length) {
    box.append(el('select', { 'aria-label': 'Task', onchange: (e) => { chosen = e.target.value; try { localStorage.setItem('wh_panel_task', chosen); } catch { /* fine */ } } },
      el('option', { value: '' }, 'No task'), open.map((t) => el('option', { value: t.id, selected: String(t.id) === chosen }, t.title || t.name))));
  }
  box.append(btn('Start working', 'go wide', 'play', start, 'p-start'));
  return box;
}
async function start() {
  err = '';
  const t = tasks.find((x) => String(x.id) === chosen);
  const r = await API.start(t ? t.project_id || null : null, t ? Number(t.id) : null);
  if (r && r.error) { if (r.code === 'screen-permission') { API.openMain(); return; } err = r.error; }
  key = ''; render();
}
function render() {
  if (!info) return;
  header();
  const body = $('body');
  if (!info.loggedIn || !info.consented) {
    body.replaceChildren(el('div', { class: 's' }, info.loggedIn ? 'Read and agree to how Staffwarden works to start tracking.' : 'Sign in to Staffwarden to start tracking your time.'),
      btn(info.loggedIn ? 'Open Staffwarden' : 'Sign in', 'pri wide', null, () => API.openMain()));
    return size();
  }
  if (!st) return;
  const k = `${st.mode}|${st.idle ? 1 : 0}|${st.pause ? st.pause.reason : ''}|${st.taskId || ''}|${view}|${err}|${st.shiftOver ? 1 : 0}|${info.update || ''}|${tasks.length}|${st.otherDevice ? 1 : 0}`;
  if (k !== key) {
    key = k;
    const task = st.active ? taskName(st.taskId) : null;
    // a company that keeps screenshots from its staff (capabilities.hide_shots): the tray, like the main window, doesn't show or mention them
    const hideShots = !!(info.capabilities && info.capabilities.hide_shots);
    let note = null;
    if (st.running && st.idle) note = el('div', { class: 'note idl' }, hideShots ? 'No keyboard or mouse for a while. It still counts, shown as idle.' : 'No keyboard or mouse for a while. It still counts, shown as idle; no screenshots until you’re back.');
    else if (st.active && st.shiftOver) note = el('div', { class: 'note warn' }, (info && info.capabilities && info.capabilities.no_stop) ? `Your shift ended at ${st.shiftEnd}. It ends on its own; there's nothing you need to do.` : `Your shift ended at ${st.shiftEnd}. Finished for the day? Stop your timer.`);
    else if (st.running && st.otherDevice) note = el('div', { class: 'note' }, 'Working on another device: this computer stays awake while the timer is on.');
    else if (!st.active && info.shotsPer10 === 0) note = el('div', { class: 'note' }, 'Screenshots are off for you. Only your time is tracked.');
    body.replaceChildren(...[
      task ? el('button', { class: 'task', title: 'Change the task in the Staffwarden window', onclick: () => API.openMain() },
        el('span', { class: 'tsq', style: projColor(task.pid) ? `background:${projColor(task.pid)}` : null }, ico('folder')),
        el('span', { class: 'tt' }, el('b', {}, task.title), el('small', {}, task.project || 'No project'))) : null,
      note, controls(),
      view !== 'main' ? null : el('div', { class: 'nums', style: hideShots ? 'grid-template-columns: repeat(2, minmax(0, 1fr))' : null },
        el('div', {}, el('b', { class: 'num', id: 'brk' }, dur(st.todayBreakSecs || 0)), el('span', {}, st.todayBreakCount ? `Breaks (${st.todayBreakCount})` : 'Breaks')),
        hideShots ? null : el('div', {}, el('b', { class: 'num', id: 'shots' }, String(st.todayShots || 0)), el('span', {}, 'Screenshots')),
        el('div', {}, el('b', { class: 'num', id: 'act' }, st.running && st.activityPct != null ? `${st.activityPct}%` : '–'), el('span', {}, 'Activity'))),
      info.update ? el('div', { class: 'note', style: 'align-items:center' }, ico('down'), el('span', { style: 'flex:1' }, `Version ${info.update} is ready`), btn('Update', 'pri sm', null, () => API.openMain())) : null].filter(Boolean));
    const f = body.querySelector('.rs button, #p-keep'); if (f) f.focus();
    return size();
  }
  // every second: only the numbers change
  if (!$('brk')) return;
  $('brk').textContent = dur(st.todayBreakSecs || 0);
  const sh = $('shots'); if (sh) sh.textContent = String(st.todayShots || 0);
  $('act').textContent = st.running && st.activityPct != null ? `${st.activityPct}%` : '–';
}
// the window fits its content
function size() { requestAnimationFrame(() => API.panelSize(Math.ceil($('card').getBoundingClientRect().height))); }

$('open').addEventListener('click', () => API.openMain());
$('dash').addEventListener('click', () => API.openDashboard());
$('quit').addEventListener('click', () => API.quitApp());
$('chk').addEventListener('click', async () => {
  const b = $('chk'); b.disabled = true; link('chk', 'refresh', 'Checking…');
  const r = await API.checkUpdate();
  b.disabled = false;
  link('chk', 'refresh', !r || r.answer === 'offline' ? 'Could not check' : r.answer === 'available' ? `Version ${r.latest} is ready` : r.answer === 'unsupported' ? 'Installed app only' : 'You have the latest version');
  if (r && r.answer === 'available') { info = await API.panelInfo(); key = ''; render(); }
  setTimeout(() => link('chk', 'refresh', 'Check for updates'), 4000);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (view !== 'main') { view = 'main'; key = ''; render(); } else window.close(); } });
API.onStatus((s) => { st = s; render(); });
API.onPanelOpened(() => { view = 'main'; err = ''; applyTheme(); loadAll(); });
API.onTasksChanged(() => loadAll());
API.state().then((s) => { if (s && s.status) st = s.status; loadAll(); });
