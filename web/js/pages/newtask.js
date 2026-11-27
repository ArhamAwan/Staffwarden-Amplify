// New task: one window to write a task and settle everything about it without leaving the keyboard.
// The project sits at the top (with the number the task will get), then the name, details and the steps
// to tick off ("What to do"), then a row of chips: status, who does it, due date, priority, estimate and
// repeats. Each chip opens its own small list right under it.
//   - People show whether they're working right now, their hours today and how many tasks they have open.
//   - The due date list has quick choices, a calendar with the chosen person's busy days marked, and a box
//     that understands "fri", "next mon" or "in 3 days". Repeats are set there too.
//   - Typing "!high", "@emma" or "tomorrow" in the name sets those for you (and they leave the name).
// Everything here maps to fields the server already has (POST /api/tasks): steps are saved in the
// description as a numbered list, which the task page shows as steps.
import { esc, dayShort, todayIn, addDays, initials, avColor, dur } from '../util.js';
import { get, post, patch } from '../api.js';
import { S, toast, errMsg, trap } from '../ui.js';
import { isMgr, loadPeople } from '../parts.js';

const PRI = {
  urgent: { label: 'Urgent', sub: 'Drop other work for this', key: '1' },
  high: { label: 'High', sub: 'Before normal work', key: '2' },
  normal: { label: 'Medium', sub: 'The usual', key: '3' },
  low: { label: 'Low', sub: 'When there is time', key: '4' },
};
const STAT = { todo: 'To do', in_progress: 'In progress' };
const REP = [['none', 'Never'], ['daily', 'Daily'], ['weekdays', 'Weekdays'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
const EST = [[15, '15 min'], [30, '30 min'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [480, '1 day']];
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const I = {
  chev: '<path d="m6 9 6 6 6-6"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
  clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M10 2h4"/>',
  repeat: '<path d="M17 2l3 3-3 3M3 11V9a4 4 0 0 1 4-4h13M7 22l-3-3 3-3M21 13v2a4 4 0 0 1-4 4H4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  warn: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16h.01"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  open: '<path d="M15 3h6v6M21 3l-9 9M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>',
  prev: '<path d="m15 18-6-6 6-6"/>', next: '<path d="m9 18 6-6-6-6"/>',
  tick: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
};
const svg = (name, size = 14, extra = '') => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${I[name]}</svg>`;
const flag = (p, size = 14) => `<svg class="ntk-flag f-${p}" width="${size}" height="${size}" viewBox="0 0 24 24" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4h11l-2 4 2 4H5"/></svg>`;
const statusIcon = (s, size = 14) => s === 'in_progress'
  ? `<svg class="ntk-st s-prog" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 6a6 6 0 0 1 0 12z" stroke="none"/></svg>`
  : `<svg class="ntk-st s-todo" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8" stroke-dasharray="3 3"/></svg>`;
const wd = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
const hm = (secs) => (secs >= 60 ? dur(secs) : '');

let live = null; // the open window, if any

// What the window needs (projects, who is working, everyone's open tasks) is fetched ahead of time and
// kept, so New task opens at once; each opening then refreshes it quietly and the lists update in place.
const cache = { at: 0, data: null, pending: null };
function fetchData() {
  if (cache.pending) return cache.pending;
  cache.pending = Promise.all([
    get('/api/projects'),
    get('/api/team/now').catch(() => null),
    get('/api/tasks?status=todo,in_progress,in_review').catch(() => []),
    isMgr() ? loadPeople() : null,
  ]).then(([projects, team, open]) => {
    const now = new Map(((team && team.members) || []).map((m) => [m.user_id, m]));
    // how many tasks each person has open, and on which days they're due (everyone on a shared task)
    const load = new Map();
    for (const t of open || []) {
      const ids = (t.assignees && t.assignees.length ? t.assignees.map((a) => a.id) : [t.assignee_id]).filter((x) => x != null);
      for (const id of ids) {
        const l = load.get(id) || { open: 0, due: {} };
        l.open++;
        if (t.due_day) l.due[t.due_day] = (l.due[t.due_day] || 0) + 1;
        load.set(id, l);
      }
    }
    cache.data = { projects: projects.filter((p) => !p.archived), now, load };
    cache.at = Date.now();
    return cache.data;
  }).finally(() => { cache.pending = null; });
  return cache.pending;
}
// called once the app has loaded, and after a task is made, so the next opening is instant
export function warmNewTask() { if (!cache.data || Date.now() - cache.at > 60000) fetchData().catch(() => {}); }

export async function openNewTask({ projectId = null } = {}) {
  if (live) { live.root.querySelector('.ntk-title').focus(); return; }
  const d = cache.data || await fetchData();
  const today = todayIn((S.me.tz_offset_min ?? S.settings.tz_offset_min) - (S.me.day_start_min || 0));
  const usable = d.projects;
  const st = {
    projects: usable, today, now: d.now, load: d.load,
    pid: projectId != null && usable.some((p) => p.id === Number(projectId)) ? Number(projectId) : null,
    who: S.me.id, more: [], whoTouched: false, due: null, start: null, rep: 'none', pri: 'normal', status: 'todo', est: null, client: null,
    steps: [], keep: false, parsed: {}, open: null, month: today.slice(0, 7), dateText: null, query: '', menu: false, busy: false,
  };
  build(st);
  // fresh numbers for the lists, without holding the window up
  // (an open list is left as it is; the new numbers show the next time it opens)
  if (Date.now() - cache.at > 60000) fetchData().then((fresh) => {
    if (!live || live.st !== st) return;
    st.projects = fresh.projects; st.now = fresh.now; st.load = fresh.load;
    if (!st.open) { renderTop(); renderChips(); renderClient(); }
  }).catch(() => {});
}

// ---------------- people ----------------
function project(st) { return st.projects.find((p) => p.id === st.pid) || null; }
function personOf(id) {
  if (id === S.me.id) return { id, name: S.me.name };
  return (S.staff || []).find((u) => u.id === id) || (project(live.st) || { members: [] }).members.find((m) => m.id === id) || null;
}
// who can be picked, in the same rules the server checks: a manager gives work to anyone they see, a
// project manager to people in their project, everyone else only to themselves
function people(st) {
  const p = project(st);
  const me = { id: S.me.id, name: S.me.name };
  let others = [];
  if (isMgr()) others = (S.staff || []).filter((u) => u.id !== S.me.id).map((u) => ({ id: u.id, name: u.name }));
  else if (p && (p.my_role === 'lead' || p.my_role === 'deputy' || p.can_plan)) others = p.members.filter((m) => m.id !== S.me.id).map((m) => ({ id: m.id, name: m.name }));
  const inP = (u) => !p || p.access === 'everyone' || p.members.some((m) => m.id === u.id) || (p.lead && p.lead.id === u.id);
  return { main: [me, ...others.filter(inP)], outside: p ? others.filter((u) => !inP(u)) : [], canLeaveOpen: !!p || isMgr() };
}
function presence(st, id) {
  const m = st.now.get(id);
  if (!m) return { dot: 'off', sub: '' };
  const worked = hm(m.worked_secs || 0);
  if (m.state === 'working') return { dot: 'on', sub: `Working${worked ? `, ${worked} today` : ''}` };
  if (m.state === 'break') return { dot: 'brk', sub: 'On a break' };
  if (m.state === 'idle') return { dot: 'brk', sub: 'Idle right now' };
  if (m.state === 'no_signal') return { dot: 'off', sub: 'App not responding' };
  if (m.attendance === 'leave' || m.attendance === 'holiday') return { dot: 'off', sub: 'Off today' };
  return { dot: 'off', sub: worked ? `Done for now, ${worked} today` : 'Not started yet' };
}
const firstName = (n) => String(n || '').split(/\s+/)[0];

// ---------------- dates ----------------
function nextDow(from, d, skipToday = true) { let n = (d - wd(from) + 7) % 7; if (n === 0 && skipToday) n = 7; return addDays(from, n); }
function parseDate(st, s) {
  const x = String(s || '').toLowerCase().trim();
  if (!x) return null;
  if (/^tod/.test(x)) return st.today;
  if (/^tom/.test(x)) return addDays(st.today, 1);
  let m = /^in (\d{1,3}) ?(d|day|days|w|wk|week|weeks)$/.exec(x);
  if (m) return addDays(st.today, Number(m[1]) * (m[2][0] === 'w' ? 7 : 1));
  m = /^(next )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/.exec(x);
  if (m) { const d = nextDow(st.today, DOW.indexOf(m[2])); return m[1] ? addDays(d, 7) : d; }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(x);
  if (m) return x;
  return null;
}
function presets(st) {
  const fri = nextDow(st.today, 5);
  return [
    ['Today', st.today], ['Tomorrow', addDays(st.today, 1)], [wd(st.today) === 5 ? 'Next Friday' : 'This Friday', fri],
    ['Next Monday', nextDow(st.today, 1)], [wd(st.today) === 5 ? 'Friday after' : 'Next Friday', addDays(fri, 7)], ['In 2 weeks', addDays(st.today, 14)],
  ];
}
const dueWord = (st, d) => (d === st.today ? 'today' : d === addDays(st.today, 1) ? 'tomorrow' : dayShort(d));

// ---------------- "!high @emma tomorrow" in the name ----------------
const TOKEN = /(^|\s)(!(?:urgent|high|low)|@[\w.-]+|today|tomorrow|tmrw|(?:next\s+)?(?:mon|tue|wed|thu|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?|in\s+\d{1,3}\s+(?:days?|weeks?))(?=\s|$)/gi;
function parseTitle(st, title) {
  const r = {}, used = [];
  if (st.keep) return { r, clean: title.trim() };
  let m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(title))) {
    const tok = m[2], low = tok.toLowerCase();
    if (low[0] === '!') { r.pri = low.slice(1); used.push(tok); continue; }
    if (low[0] === '@') {
      const q = low.slice(1);
      const pool = [...people(st).main, ...people(st).outside];
      const hit = q === 'me' ? { id: S.me.id } : pool.find((u) => u.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)));
      if (hit) { r.who = hit.id; used.push(tok); }
      continue;
    }
    const d = parseDate(st, low === 'tmrw' ? 'tomorrow' : low.replace(/\s+/g, ' '));
    if (d && !r.due) { r.due = d; used.push(tok); }
  }
  let clean = title;
  for (const u of used) clean = clean.replace(new RegExp(`(^|\\s)${u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'i'), '$1');
  return { r, clean: clean.replace(/\s{2,}/g, ' ').trim() };
}
// what's in effect: a choice made in a list wins over one typed in the name
const eff = (st) => ({
  who: st.whoTouched ? st.who : st.parsed.who ?? st.who,
  due: st.dueTouched ? st.due : st.parsed.due ?? st.due,
  pri: st.priTouched ? st.pri : st.parsed.pri ?? st.pri,
});

// ---------------- the window ----------------
function build(st) {
  const scrim = document.createElement('div');
  scrim.className = 'ntk-scrim';
  scrim.innerHTML = `<div class="ntk" role="dialog" aria-modal="true" aria-labelledby="ntk-h">
    <h2 id="ntk-h" class="ntk-sr">New task</h2>
    <header class="ntk-top">
      <button type="button" class="ntk-chip ntk-proj" data-k="project" aria-haspopup="listbox" aria-expanded="false"></button>
      <span class="ntk-key"></span>
      <span class="ntk-sp"></span>
      <button type="button" class="ntk-ib" data-close aria-label="Close">${svg('x', 16)}</button>
    </header>
    <div class="ntk-body">
      <label class="ntk-sr" for="ntk-title">Task name</label>
      <textarea id="ntk-title" class="ntk-title" rows="1" maxlength="200" placeholder="Task name" autocomplete="off" spellcheck="true"></textarea>
      <div class="ntk-parse" hidden></div>
      <label class="ntk-sr" for="ntk-desc">Details</label>
      <textarea id="ntk-desc" class="ntk-desc" rows="2" maxlength="9000" placeholder="Add details or links"></textarea>
      <section class="ntk-steps" aria-labelledby="ntk-sh">
        <div class="ntk-sh"><b id="ntk-sh">What to do</b><span>The steps to tick off</span></div>
        <ol class="ntk-ol"></ol>
        <div class="ntk-add">${svg('plus')}<label class="ntk-sr" for="ntk-step">Add a step</label><input id="ntk-step" maxlength="300" placeholder="Add a step, press Enter" autocomplete="off"></div>
      </section>
      <div class="ntk-chips" role="group" aria-label="Task details"></div>
      <div class="ntk-client" hidden></div>
    </div>
    <footer class="ntk-foot">
      <p class="ntk-err" role="alert"></p>
      <label class="ntk-more"><input type="checkbox" class="ntk-again"> Create another</label>
      <div class="ntk-go">
        <button type="button" class="ntk-create" data-create>Create task <kbd>${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} Enter</kbd></button>
        <button type="button" class="ntk-menu-b" data-k="menu" aria-label="More ways to create" aria-haspopup="menu" aria-expanded="false">${svg('chev', 14, 'class="ntk-chev"')}</button>
      </div>
    </footer>
  </div>`;
  document.getElementById('overlay').appendChild(scrim);
  const root = scrim.querySelector('.ntk');
  const opener = document.activeElement;
  live = { st, scrim, root, opener, pop: null };
  const title = root.querySelector('.ntk-title');
  // the name wraps onto more lines as it grows (a line break typed or pasted becomes a space)
  const grow = () => { title.style.height = 'auto'; title.style.height = `${title.scrollHeight}px`; };
  title.addEventListener('input', () => { if (/\n/.test(title.value)) title.value = title.value.replace(/\s*\n\s*/g, ' '); grow(); if (!title.value.trim()) st.keep = false; reparse(); });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); root.querySelector('.ntk-desc').focus(); } });
  root.querySelector('#ntk-step').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    const v = e.target.value.trim();
    if (!v) return;
    st.steps.push(v); st.added = st.steps.length - 1; e.target.value = '';
    renderSteps();
  });
  root.addEventListener('click', onClick);
  // a click on the dim background closes the window, unless a list was open: then it only closes the list
  scrim.addEventListener('mousedown', (e) => { st.downOnScrim = e.target === scrim && !st.open && !st.eatScrim; st.eatScrim = false; });
  scrim.addEventListener('click', (e) => { if (e.target === scrim && st.downOnScrim) close(); st.downOnScrim = false; });
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('mousedown', onOutside, true);
  addEventListener('resize', placePop);
  renderAll();
  // the window slides in once it has been laid out, so the first frame never eats the animation
  requestAnimationFrame(() => { scrim.classList.add('in'); title.focus(); });
}

function reparse() {
  const { st, root } = live;
  const v = root.querySelector('.ntk-title').value;
  const { r, clean } = parseTitle(st, v);
  st.parsed = r; st.clean = clean;
  renderParse(); renderChips();
}

function renderAll() { renderTop(); renderParse(); renderSteps(); renderChips(); renderClient(); }

function renderTop() {
  const { st, root } = live;
  const p = project(st);
  const b = root.querySelector('.ntk-proj');
  b.innerHTML = p ? `<i class="ntk-dot" style="background:${esc(p.color || '#6B52E0')}"></i><b>${esc(p.key)}</b><span>${esc(p.name)}</span>${svg('chev', 14, 'class="ntk-chev"')}`
    : `<i class="ntk-dot none"></i><span>No project</span>${svg('chev', 14, 'class="ntk-chev"')}`;
  b.setAttribute('aria-label', `Project: ${p ? p.name : 'none'}`);
  root.querySelector('.ntk-key').textContent = p ? 'Gets the next number in this project' : 'A task of your own';
}

function renderParse() {
  const { st, root } = live;
  const el = root.querySelector('.ntk-parse');
  const r = st.parsed || {};
  const bits = [];
  // a choice made in a list since then wins, so it's no longer "set from what you typed"
  if (r.due && !st.dueTouched) bits.push(`Due ${dueWord(st, r.due)}`);
  if (r.pri && !st.priTouched) bits.push(`${PRI[r.pri].label} priority`);
  if (r.who && !st.whoTouched) bits.push(r.who === S.me.id ? 'For you' : `For ${(personOf(r.who) || {}).name || 'them'}`);
  if (!bits.length && !(r.due || r.pri || r.who)) { el.hidden = true; el.innerHTML = ''; return; }
  const was = !el.hidden;
  el.hidden = false;
  el.innerHTML = `<div class="ntk-p1">${svg('spark')}${bits.length ? `<span>Set from what you typed:</span>${bits.map((b) => `<em>${esc(b)}</em>`).join('')}` : '<span>Shortcuts in the name are left out of it.</span>'}<button type="button" data-keep>Keep as typed</button></div>
    <div class="ntk-p2">Saved as “${esc(st.clean || '')}”</div>`;
  if (!was) el.classList.add('ntk-in');
}

function renderSteps() {
  const { st, root } = live;
  root.querySelector('.ntk-ol').innerHTML = st.steps.map((s, i) => `<li class="${st.added === i ? 'ntk-in' : ''}"><span class="ntk-n">${i + 1}</span><span class="ntk-stx">${esc(s)}</span><button type="button" class="ntk-ib sm" data-rm="${i}" aria-label="Remove step ${i + 1}">${svg('x')}</button></li>`).join('');
  st.added = null;
}

function chip(k, inner, { set = false, label = '' } = {}) {
  const open = live.st.open === k;
  return `<button type="button" class="ntk-chip${set ? ' set' : ''}${open ? ' open' : ''}" data-k="${k}" aria-haspopup="true" aria-expanded="${open}"${label ? ` aria-label="${esc(label)}"` : ''}>${inner}</button>`;
}

function renderChips() {
  const { st, root } = live;
  const e = eff(st);
  const who = e.who != null ? personOf(e.who) : null;
  const extra = e.who != null ? st.more.filter((x) => x !== e.who) : [];
  const nameFor = (id) => (id === S.me.id ? 'Me' : (personOf(id) || {}).name || 'Someone');
  const whoLabel = e.who == null ? (project(st) ? 'Open to the project' : 'Unassigned') : `${extra.length ? nameFor(e.who).split(' ')[0] : nameFor(e.who)}${extra.length ? ` +${extra.length}` : ''}`;
  const avOf = (id) => `<i class="ntk-av" style="background:${avColor(id)}">${esc(initials(id === S.me.id ? S.me.name : (personOf(id) || {}).name || '?'))}</i>`;
  const av = e.who == null ? '<i class="ntk-av empty"></i>' : extra.length ? `<span class="ntk-avs">${[e.who, ...extra].slice(0, 3).map(avOf).join('')}</span>` : avOf(e.who);
  void who;
  const dueTxt = e.due ? `Due ${dueWord(st, e.due)}` : 'Due date';
  const repTxt = st.rep !== 'none' ? `Repeats ${REP.find((r) => r[0] === st.rep)[1].toLowerCase()}` : '';
  patchChips(root.querySelector('.ntk-chips'), [
    chip('status', `${statusIcon(st.status)}${STAT[st.status]}`, { set: true, label: `Status: ${STAT[st.status]}` }),
    chip('who', `${av}${esc(whoLabel)}`, { set: e.who != null, label: `Who does it: ${[e.who, ...extra].filter((x) => x != null).map(nameFor).join(', ') || whoLabel}` }),
    chip('due', `${svg('cal')}${esc(dueTxt)}`, { set: !!e.due, label: e.due ? `Due ${dayShort(e.due)}` : 'Due date' }).replace('class="ntk-chip', `class="ntk-chip${e.due && e.due <= st.today ? ' soon' : ''}`),
    chip('pri', `${flag(e.pri)}${PRI[e.pri].label}`, { set: e.pri !== 'normal', label: `Priority: ${PRI[e.pri].label}` }),
    chip('est', `${svg('clock')}${st.est == null ? 'Estimate' : EST.find((x) => x[0] === st.est)[1]}`, { set: st.est != null, label: st.est == null ? 'Estimate' : `Estimate: ${EST.find((x) => x[0] === st.est)[1]}` }),
    repTxt ? chip('due2', `${svg('repeat')}${repTxt}`, { set: true }) : '',
  ].join(''));
  if (st.open && st.open !== 'project' && st.open !== 'menu') placePop();
}

// Chips are updated in place, not rebuilt: the one you pressed keeps its focus and hover, and a chip
// whose value just changed gives a small pulse so you see what took.
function patchChips(box, htmlStr) {
  const t = document.createElement('template');
  t.innerHTML = htmlStr;
  const next = [...t.content.children];
  const old = new Map([...box.children].map((b) => [b.dataset.k, b]));
  let prev = null;
  for (const n of next) {
    const k = n.dataset.k, cur = old.get(k);
    if (cur) {
      old.delete(k);
      const changed = cur.innerHTML !== n.innerHTML;
      if (changed) cur.innerHTML = n.innerHTML;
      for (const a of n.attributes) if (a.name !== 'class' && cur.getAttribute(a.name) !== a.value) cur.setAttribute(a.name, a.value);
      const keep = cur.classList.contains('ntk-chg') && !changed;
      cur.className = n.className + (keep ? ' ntk-chg' : '');
      if (changed && box.dataset.ready) { cur.classList.remove('ntk-chg'); void cur.offsetWidth; cur.classList.add('ntk-chg'); }
      if ((prev ? prev.nextElementSibling : box.firstElementChild) !== cur) box.insertBefore(cur, prev ? prev.nextElementSibling : box.firstElementChild);
      prev = cur;
    } else {
      if (box.dataset.ready) n.classList.add('ntk-new');
      box.insertBefore(n, prev ? prev.nextElementSibling : box.firstElementChild);
      prev = n;
    }
  }
  for (const b of old.values()) b.remove();
  box.dataset.ready = '1';
}

function renderClient() {
  const { st, root } = live;
  const p = project(st);
  const el = root.querySelector('.ntk-client');
  if (!p || !p.client) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const opts = [[null, 'Their setting'], [1, 'Shared'], [0, 'Team only']];
  el.innerHTML = `${svg('eye', 16)}<span class="ntk-cl">Does ${esc(p.client)} see this task?</span>
    <div class="ntk-seg" role="radiogroup" aria-label="Does ${esc(p.client)} see this task?">${opts.map(([v, l]) => `<button type="button" role="radio" aria-checked="${st.client === v}" data-client="${v}">${l}</button>`).join('')}</div>`;
}

// ---------------- the lists under the chips ----------------
function popHtml(k) {
  const { st } = live;
  const e = eff(st);
  if (k === 'project') {
    // a search box at the top: by name, key or client
    const q = st.query.trim().toLowerCase();
    const hits = st.projects.filter((p) => !q || [p.name, p.key, p.client].some((x) => x && String(x).toLowerCase().includes(q)));
    return `<div class="ntk-find">${svg('search', 15)}<input class="ntk-q" placeholder="Find a project" aria-label="Find a project" value="${esc(st.query)}" autocomplete="off"></div>
      <div class="ntk-scroll">${hits.length ? `<div class="ntk-ph">${q ? `${hits.length} of ${st.projects.length} projects` : 'Projects you can add to'}</div>` : '<div class="ntk-pn">No project matches</div>'}
      ${hits.map((p) => `<button type="button" class="ntk-row${p.id === st.pid ? ' sel' : ''}" data-proj="${p.id}"><i class="ntk-dot" style="background:${esc(p.color || '#6B52E0')}"></i><b class="ntk-pk">${esc(p.key)}</b><span class="ntk-grow">${esc(p.name)}</span><small>${esc(p.client || '')}</small></button>`).join('')}</div>
      <button type="button" class="ntk-row ntk-openrow${st.pid == null ? ' sel' : ''}" data-proj=""><i class="ntk-dot none"></i><span class="ntk-grow">No project, just a task</span></button>`;
  }
  if (k === 'status') {
    return Object.entries(STAT).map(([v, l]) => `<button type="button" class="ntk-row${st.status === v ? ' sel' : ''}" data-status="${v}">${statusIcon(v, 16)}<span class="ntk-grow">${l}</span></button>`).join('')
      + '<div class="ntk-pn">Review and Done come later, from the task.</div>';
  }
  if (k === 'pri') {
    return Object.entries(PRI).map(([v, x]) => `<button type="button" class="ntk-row${e.pri === v ? ' sel' : ''}" data-pri="${v}">${flag(v, 16)}<span class="ntk-grow ntk-two"><span>${x.label}</span><small>${x.sub}</small></span><kbd>${x.key}</kbd></button>`).join('');
  }
  if (k === 'est') {
    return `<div class="ntk-ph">How long it should take</div><div class="ntk-grid">${EST.map(([m, l]) => `<button type="button" class="ntk-pill${st.est === m ? ' sel' : ''}" data-est="${m}" aria-pressed="${st.est === m}">${l}</button>`).join('')}</div>
      ${st.est != null ? '<button type="button" class="ntk-row" data-est="">No estimate</button>' : ''}`;
  }
  if (k === 'who') {
    const { main, outside, canLeaveOpen } = people(st);
    const p = project(st);
    const q = st.query.trim().toLowerCase();
    const hit = (u) => !q || u.name.toLowerCase().includes(q) || (u.id === S.me.id && 'me'.startsWith(q));
    const row = (u) => {
      const pr = presence(st, u.id), l = st.load.get(u.id);
      const on = e.who === u.id || st.more.includes(u.id);
      return `<button type="button" class="ntk-row ntk-person${on ? ' sel' : ''}" data-who="${u.id}" aria-pressed="${on}"><i class="ntk-tick" aria-hidden="true">${on ? svg('check', 13) : ''}</i>
        <span class="ntk-avw"><i class="ntk-av lg" style="background:${avColor(u.id)}">${esc(initials(u.id === S.me.id ? S.me.name : u.name))}</i><i class="ntk-pres ${pr.dot}"></i></span>
        <span class="ntk-grow ntk-two"><span>${u.id === S.me.id ? 'Me' : esc(u.name)}</span>${pr.sub ? `<small class="pr-${pr.dot}">${esc(pr.sub)}</small>` : ''}</span>
        <small>${l ? `${l.open} open` : 'Nothing open'}</small></button>`;
    };
    const a = main.filter(hit), b = outside.filter(hit);
    const many = main.length + outside.length > 7;
    return `${many ? `<div class="ntk-find">${svg('search', 15)}<input class="ntk-q" placeholder="Find a person" aria-label="Find a person" value="${esc(st.query)}" autocomplete="off"></div>` : ''}
      <div class="ntk-scroll">${a.length ? `<div class="ntk-ph">${p ? `In ${esc(p.name)}` : 'People'}<span class="ntk-phr">Pick one or more</span></div>${a.map(row).join('')}` : ''}
      ${b.length ? `<div class="ntk-ph">Others (they join the project)</div>${b.map(row).join('')}` : ''}
      ${!a.length && !b.length ? '<div class="ntk-pn">Nobody by that name</div>' : ''}
      ${main.length + outside.length === 1 && !isMgr() ? '<div class="ntk-pn">Only managers and project managers give tasks to other people.</div>' : ''}</div>
      ${canLeaveOpen ? `<button type="button" class="ntk-row ntk-person ntk-openrow${e.who == null ? ' sel' : ''}" data-who=""><i class="ntk-av lg empty"></i><span class="ntk-grow ntk-two"><span>${p ? 'Leave it open' : 'Unassigned'}</span><small>${p ? 'Anyone in the project can pick it up' : 'Give it to someone later'}</small></span></button>` : ''}`;
  }
  if (k === 'due' || k === 'due2') {
    const [y, m] = st.month.split('-').map(Number);
    const first = `${st.month}-01`;
    const startDay = addDays(first, -wd(first));
    const l = e.who != null ? st.load.get(e.who) : null;
    const cells = [];
    const inMonth = Number(addDays(`${y + (m === 12 ? 1 : 0)}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1).slice(8));
    const weeks = Math.ceil((wd(first) + inMonth) / 7);
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(startDay, i);
      const past = d < st.today, other = Number(d.slice(5, 7)) !== m, sel = d === e.due, isToday = d === st.today;
      const busy = l && l.due[d];
      cells.push(`<button type="button" class="ntk-day${sel ? ' sel' : ''}${isToday ? ' today' : ''}${other ? ' other' : ''}" data-day="${d}"${past ? ' disabled' : ''} aria-label="${esc(dayShort(d))}${busy ? `, ${busy} other due` : ''}${isToday ? ', today' : ''}"${sel ? ' aria-pressed="true"' : ''}>${Number(d.slice(8))}${busy ? '<i></i>' : ''}</button>`);
    }
    const clashN = l && e.due ? l.due[e.due] || 0 : 0;
    const whoName = e.who === S.me.id ? 'You have' : `${firstName((personOf(e.who) || {}).name)} has`;
    const typed = st.dateText != null ? st.dateText : e.due ? dayShort(e.due) : '';
    return `<div class="ntk-dtop"><span class="ntk-dico">${svg('cal', 15)}</span><input class="ntk-dq" aria-label="Due date" placeholder="Type fri, next mon or in 3 days" value="${esc(typed)}" autocomplete="off"></div>
      <div class="ntk-dmain">
        <div class="ntk-pre">${presets(st).map(([lab, d]) => `<button type="button" class="ntk-row${d === e.due ? ' sel' : ''}" data-day="${d}"><span class="ntk-grow">${lab}</span><small>${esc(dayShort(d).replace(',', ''))}</small></button>`).join('')}
          <button type="button" class="ntk-row${!e.due ? ' sel' : ''}" data-day=""><span class="ntk-grow">No date</span></button></div>
        <div class="ntk-cal">
          <div class="ntk-mh"><b>${MON[m - 1]} ${y}</b><button type="button" class="ntk-ib sm" data-month="-1" aria-label="Previous month"${st.month <= st.today.slice(0, 7) ? ' disabled' : ''}>${svg('prev')}</button><button type="button" class="ntk-ib sm" data-month="1" aria-label="Next month">${svg('next')}</button></div>
          <div class="ntk-wk" aria-hidden="true"><span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span></div>
          <div class="ntk-days">${cells.join('')}</div>
        </div>
      </div>
      ${clashN ? `<div class="ntk-clash ntk-in">${svg('warn')}${esc(whoName)} ${clashN} other task${clashN > 1 ? 's' : ''} due ${esc(dueWord(st, e.due))}. Amber dots mark busy days.</div>` : ''}
      <div class="ntk-rep"><span>Repeats</span><div class="ntk-seg" role="radiogroup" aria-label="Repeats">${REP.map(([v, lab]) => `<button type="button" role="radio" aria-checked="${st.rep === v}" data-rep="${v}">${lab}</button>`).join('')}</div>
        <small>${st.rep === 'none' ? 'Once' : e.due ? 'The next one is made when this is done' : 'Pick a due date to repeat from'}</small></div>`;
  }
  if (k === 'menu') {
    return `<button type="button" class="ntk-row" data-create="open">${svg('open', 15)}<span class="ntk-grow ntk-two"><span>Create and open it</span><small>Add files and comments next</small></span></button>`;
  }
  return '';
}

function openPop(k) {
  const { st, root, scrim } = live;
  closePop(true);
  st.open = k;
  if (k === 'due' || k === 'due2') { const e = eff(st); st.month = (e.due || st.today).slice(0, 7); st.dateText = null; }
  if (k === 'who' || k === 'project') st.query = '';
  const pop = document.createElement('div');
  pop.className = `ntk-pop k-${k}`;
  pop.setAttribute('role', k === 'menu' ? 'menu' : 'dialog');
  pop.innerHTML = popHtml(k);
  document.body.appendChild(pop);
  live.pop = pop;
  root.querySelectorAll('[data-k]').forEach((b) => b.setAttribute('aria-expanded', String(b.dataset.k === k)));
  root.querySelectorAll('.ntk-chip').forEach((b) => b.classList.toggle('open', b.dataset.k === k));
  if (k === 'project' || k === 'menu') root.querySelector(`[data-k="${k}"]`).classList.add('open');
  pop.addEventListener('click', onClick);
  pop.addEventListener('input', onPopInput);
  pop.addEventListener('keydown', onPopKey);
  placePop();
  const focus = pop.querySelector('.ntk-q, .ntk-dq') || pop.querySelector('.sel') || pop.querySelector('button:not([disabled])');
  if (focus) focus.focus({ preventScroll: true });
}

function refreshPop() {
  const { st } = live;
  if (!live.pop || !st.open) return;
  const active = document.activeElement;
  const keepQ = active && active.classList && (active.classList.contains('ntk-q') || active.classList.contains('ntk-dq')) ? active.className : null;
  const pos = keepQ ? active.selectionStart : null;
  const scroll = live.pop.querySelector('.ntk-scroll');
  const top = scroll ? scroll.scrollTop : 0;
  live.pop.classList.add('ntk-quiet');   // rows don't replay their entrance on a redraw
  live.pop.innerHTML = popHtml(st.open);
  const sc = live.pop.querySelector('.ntk-scroll'); if (sc) sc.scrollTop = top;
  if (keepQ) { const el = live.pop.querySelector(`.${keepQ.split(' ')[0]}`); if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(pos, pos); } catch { /* fine */ } } }
  placePop();
}

function placePop() {
  if (!live || !live.pop || !live.st.open) return;
  const { st, root, pop } = live;
  const k = st.open === 'due2' ? 'due2' : st.open;
  const anchor = root.querySelector(`[data-k="${k}"]`) || root.querySelector('[data-k="due"]');
  if (!anchor) return;
  const r = anchor.getBoundingClientRect();
  const vw = innerWidth, vh = innerHeight, edge = 8;
  const w = Math.min(pop.offsetWidth, vw - edge * 2);
  let left = k === 'menu' ? r.right - w : r.left;
  left = Math.min(Math.max(edge, left), vw - w - edge);
  pop.style.maxHeight = '';
  const h = pop.offsetHeight;
  const below = vh - r.bottom - 6 - edge, above = r.top - 6 - edge;
  const up = k === 'menu' || (h > below && above > below);
  const room = up ? above : below;
  if (h > room) pop.style.maxHeight = `${Math.max(160, room)}px`;
  pop.style.left = `${left}px`;
  pop.style.top = `${up ? r.top - 6 - Math.min(h, room) : r.bottom + 6}px`;
  pop.classList.toggle('up', up);
}

function closePop(instant = false) {
  if (!live) return;
  const { st, root } = live;
  const pop = live.pop;
  live.pop = null;
  const was = st.open;
  st.open = null;
  root.querySelectorAll('[data-k]').forEach((b) => { b.setAttribute('aria-expanded', 'false'); b.classList.remove('open'); });
  if (!pop) return was;
  if (instant) pop.remove();
  else { pop.classList.add('out'); setTimeout(() => pop.remove(), 120); }
  return was;
}

function shut(refocus = true) {
  const k = closePop();
  renderChips();
  if (refocus && k) { const b = live.root.querySelector(`[data-k="${k === 'due2' ? 'due' : k}"]`); if (b) b.focus({ preventScroll: true }); }
}

// ---------------- clicks and keys ----------------
// a press anywhere outside the open list (and outside the chip that opened it) closes the list
function onOutside(e) {
  if (!live || !live.st.open || !live.pop) return;
  if (live.pop.contains(e.target)) return;
  const k = live.st.open === 'due2' ? 'due2' : live.st.open;
  const own = e.target.closest && e.target.closest(`[data-k="${k}"]`);
  if (own) return; // its own chip toggles it
  if (e.target.closest && e.target.closest('[data-k]')) { closePop(true); return; } // another chip opens its list next
  if (e.target === live.scrim) live.st.eatScrim = true; // that press only closes the list
  shut(false);
}

function onClick(e) {
  const { st, root } = live;
  const t = e.target.closest('button, [data-close]');
  if (!t) return;
  if (t.hasAttribute('data-close')) { close(); return; }
  if (t.dataset.k) { if (st.open === t.dataset.k) shut(); else openPop(t.dataset.k); return; }
  if (t.hasAttribute('data-keep')) { st.keep = true; reparse(); return; }
  if (t.dataset.rm != null) { st.steps.splice(Number(t.dataset.rm), 1); renderSteps(); root.querySelector('#ntk-step').focus(); return; }
  if (t.hasAttribute('data-create')) { create(t.dataset.create === 'open'); return; }
  if (t.dataset.client !== undefined && t.closest('.ntk-client')) { st.client = t.dataset.client === 'null' ? null : Number(t.dataset.client); renderClient(); return; }
  if (t.dataset.proj !== undefined) {
    st.pid = t.dataset.proj === '' ? null : Number(t.dataset.proj);
    // someone who can't be given this project's work goes back to me
    const e2 = eff(st);
    if (e2.who != null && e2.who !== S.me.id) { const { main, outside } = people(st); if (![...main, ...outside].some((u) => u.id === e2.who)) { st.who = S.me.id; st.whoTouched = true; } }
    { const { main, outside } = people(st); const ok = new Set([...main, ...outside].map((u) => u.id)); st.more = st.more.filter((x) => ok.has(x)); }
    if (st.pid == null && !isMgr() && eff(st).who == null) { st.who = S.me.id; st.whoTouched = true; }
    if (st.client != null && !(project(st) || {}).client) st.client = null;
    renderTop(); renderClient(); reparse(); shut(); return;
  }
  if (t.dataset.status) { st.status = t.dataset.status; shut(); return; }
  if (t.dataset.pri) { st.pri = t.dataset.pri; st.priTouched = true; renderParse(); shut(); return; }
  if (t.dataset.est !== undefined) { st.est = t.dataset.est === '' ? null : Number(t.dataset.est); shut(); return; }
  if (t.dataset.who !== undefined) {
    // "Leave it open" clears everyone; a person toggles on or off, and the list stays open for more
    if (t.dataset.who === '') { st.who = null; st.more = []; st.whoTouched = true; renderParse(); shut(); return; }
    const id = Number(t.dataset.who), e0 = eff(st);
    let list = [e0.who, ...st.more].filter((x, i, a) => x != null && a.indexOf(x) === i);
    list = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    if (!list.length && st.pid == null && !isMgr()) list = [S.me.id];
    st.who = list[0] ?? null; st.more = list.slice(1); st.whoTouched = true;
    renderParse(); renderChips();
    // tick the rows in place, so the list doesn't redraw under the pointer
    if (live.pop) for (const row of live.pop.querySelectorAll('.ntk-person[data-who]')) {
      if (row.dataset.who === '') { row.classList.toggle('sel', !list.length); continue; }
      const on = list.includes(Number(row.dataset.who));
      if (row.classList.contains('sel') === on) continue;
      row.classList.toggle('sel', on); row.setAttribute('aria-pressed', String(on));
      const tk = row.querySelector('.ntk-tick'); if (tk) tk.innerHTML = on ? svg('check', 13) : '';
    }
    return;
  }
  if (t.dataset.month) { const [y, m] = st.month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + Number(t.dataset.month), 1)); st.month = d.toISOString().slice(0, 7); refreshPop(); return; }
  if (t.dataset.day !== undefined) {
    st.due = t.dataset.day || null; st.dueTouched = true; st.dateText = null;
    if (!st.due && st.rep !== 'none') st.rep = 'none';
    renderParse(); renderChips();
    // a day from the quick list closes it; a day in the calendar keeps it open for Repeats
    if (t.closest('.ntk-pre')) shut(); else { if (st.due) st.month = st.due.slice(0, 7); refreshPop(); }
    return;
  }
  if (t.dataset.rep) { st.rep = t.dataset.rep; if (st.rep !== 'none' && !eff(st).due) { st.due = st.today; st.dueTouched = true; } renderChips(); refreshPop(); }
}

function onPopInput(e) {
  const { st } = live;
  if (e.target.classList.contains('ntk-q')) { st.query = e.target.value; refreshPop(); return; }
  if (e.target.classList.contains('ntk-dq')) {
    st.dateText = e.target.value;
    const d = parseDate(st, e.target.value);
    if (d && d >= st.today) { st.due = d; st.dueTouched = true; st.month = d.slice(0, 7); renderChips(); }
    refreshPop();
  }
}

function onPopKey(e) {
  const { st, pop } = live;
  if (!pop) return;
  const rows = [...pop.querySelectorAll('.ntk-row:not([disabled]), .ntk-pill, .ntk-day:not([disabled])')];
  const i = rows.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (document.activeElement.classList.contains('ntk-day')) {
      // the calendar moves by week up and down, by day left and right
      e.preventDefault();
      const days = [...pop.querySelectorAll('.ntk-day:not([disabled])')], j = days.indexOf(document.activeElement);
      const n = days[j + (e.key === 'ArrowDown' ? 7 : -7)]; if (n) n.focus();
      return;
    }
    e.preventDefault();
    const n = rows[i < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (n) n.focus();
    return;
  }
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && document.activeElement.classList.contains('ntk-day')) {
    e.preventDefault();
    const days = [...pop.querySelectorAll('.ntk-day:not([disabled])')], j = days.indexOf(document.activeElement);
    const n = days[j + (e.key === 'ArrowRight' ? 1 : -1)]; if (n) n.focus();
    return;
  }
  if (e.key === 'Enter' && document.activeElement.classList.contains('ntk-dq')) { e.preventDefault(); if (eff(st).due) shut(); return; }
  if (e.key === 'Enter' && document.activeElement.classList.contains('ntk-q')) { e.preventDefault(); const first = pop.querySelector('.ntk-scroll [data-proj], .ntk-scroll [data-who]'); if (first) first.click(); return; }
  if (st.open === 'pri' && /^[1-4]$/.test(e.key)) { e.preventDefault(); st.pri = Object.keys(PRI)[Number(e.key) - 1]; st.priTouched = true; renderParse(); shut(); }
}

function onKey(e) {
  if (!live) return;
  const ov = document.getElementById('overlay');
  if (ov && ov.lastElementChild !== live.scrim) return; // something opened on top
  if (e.key === 'Escape') {
    e.stopPropagation(); e.preventDefault();
    if (live.st.open) shut(); else close();
    return;
  }
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); create(false); return; }
  if (e.key === 'Tab') {
    if (live.pop && live.pop.contains(document.activeElement)) { e.preventDefault(); shut(); return; }
    trap(live.root, e);
  }
}

// ---------------- create ----------------
function description(st) {
  const d = live.root.querySelector('.ntk-desc').value.trim();
  const steps = st.steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
  return [d, steps].filter(Boolean).join('\n\n') || null;
}

async function create(openAfter) {
  const { st, root } = live;
  if (st.busy) return;
  closePop(true);
  const titleEl = root.querySelector('.ntk-title');
  const err = root.querySelector('.ntk-err');
  const pending = root.querySelector('#ntk-step').value.trim();
  if (pending) { st.steps.push(pending); root.querySelector('#ntk-step').value = ''; renderSteps(); }
  const { clean } = parseTitle(st, titleEl.value);
  if (!clean) { err.textContent = 'Give the task a name.'; titleEl.focus(); titleEl.classList.add('bad'); setTimeout(() => titleEl.classList.remove('bad'), 600); return; }
  const e = eff(st);
  const body = {
    title: clean, description: description(st), project_id: st.pid, ...(e.who != null && st.more.some((x) => x !== e.who) ? { assignee_ids: [e.who, ...st.more.filter((x) => x !== e.who)] } : { assignee_id: e.who }), due_day: e.due,
    priority: e.pri, estimate_min: st.est, recurrence: e.due ? st.rep : 'none',
  };
  if (project(st) && project(st).client && st.client != null) body.client_visible = st.client;
  st.busy = true; err.textContent = '';
  const btn = root.querySelector('.ntk-create'); btn.disabled = true; btn.classList.add('busy');
  try {
    const t = await post('/api/tasks', body);
    if (st.status !== 'todo') { try { await patch(`/api/tasks/${t.id}`, { status: st.status }); } catch (x) { toast(`Created, but it stayed in To do: ${errMsg(x)}`, true); } }
    toast(`${t.key ? `${t.key} created` : 'Task created'}${(t.assignees || []).length > 1 ? ` and given to ${t.assignees.map((a) => (a.id === S.me.id ? 'you' : a.name.split(' ')[0])).join(', ')}` : t.assignee_id && t.assignee_id !== S.me.id ? ` and given to ${t.assignee}` : ''}`);
    if (S.refresh) S.refresh();
    cache.at = 0; warmNewTask();
    if (openAfter) { close(true); const m = await import('./tasks.js'); m.openTask(t.id).catch(() => { location.hash = `#/tasks?task=${t.id}`; }); return; }
    if (root.querySelector('.ntk-again').checked) {
      // ready for the next one: same project and person, everything else fresh
      titleEl.value = ''; root.querySelector('.ntk-desc').value = ''; st.steps = []; st.keep = false; st.parsed = {}; st.clean = '';
      st.due = null; st.dueTouched = false; st.pri = 'normal'; st.priTouched = false; st.est = null; st.rep = 'none'; st.status = 'todo';
      titleEl.style.height = 'auto'; renderAll(); titleEl.focus();
    } else close(true);
  } catch (x) {
    err.textContent = errMsg(x);
  } finally {
    st.busy = false; btn.disabled = false; btn.classList.remove('busy');
  }
}

function close(done = false) {
  if (!live) return;
  const { scrim, opener } = live;
  closePop(true);
  document.removeEventListener('keydown', onKey, true);
  document.removeEventListener('mousedown', onOutside, true);
  removeEventListener('resize', placePop);
  live = null;
  scrim.classList.add('out');
  setTimeout(() => { scrim.remove(); if (S.resumeLive) S.resumeLive(); }, 160);
  if (!done && opener && opener.focus && document.contains(opener)) opener.focus();
}
