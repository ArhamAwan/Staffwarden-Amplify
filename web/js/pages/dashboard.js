import { rel, relRange, nowMs, html, raw, dur, hoursText, pctText, dayLong, dayShort, plural, tod, minOfDayIn, todayIn, relTime, reasonLabel, fmtMin, tzShort, initials, avColor, icon } from '../util.js';
import { shotsWords } from '../shots.js';
import { get, qs } from '../api.js';
import { S, actions, ribbon, windowFor, empty, setShots, shotTile, findPeople, findBox, noMatch, qAttr, LIST_PAGE, hydrateImages, tickClocks } from '../ui.js';
import { morph } from '../morph.js';
import { hrPanel } from './hr.js';
import { companyToday, dayNav, teamSelect, zoneBadge } from '../parts.js';
import { dueChip, taskRow } from './tasks.js';
import { teamNow } from './explain.js';
import { godBand, godPanels, nudgeBoard } from './fun.js';
import { funWatch, godIntro } from '../v4.js';
import { layoutOf, openCustomize } from '../dashcustom.js';

// ================= the shared clock =================
// Both dashboards draw everything on one time axis: the shift, from its start to its end. A chart,
// a person's day and the "now" line all sit on the same left-to-right scale, so they line up.
const clockOf = (ds) => (m) => fmtMin((((m + ds) % 1440) + 1440) % 1440);
const short = (s) => s.replace(':00', '');
const first = (name) => String(name || '').split(' ')[0];
const pct = (lo, span) => (m) => `${((100 * (Math.max(lo, Math.min(lo + span, m)) - lo)) / span).toFixed(3)}%`;
// the axis: the planned shift, stretched to take in any work outside it, on clock half hours
function axisWin(segsList, shift, ds) {
  if (!shift) return windowFor(segsList);
  let lo = shift[0], hi = shift[1];
  for (const segs of segsList) for (const [s, e] of segs) { lo = Math.min(lo, s); hi = Math.max(hi, e); }
  lo = Math.floor((lo + ds) / 30) * 30 - ds; hi = Math.ceil((hi + ds) / 30) * 30 - ds;
  return [lo, Math.max(hi, lo + 240)];
}
// hour labels under an axis: the two ends always, whole hours between, none crowding the ends or the now tag
function axisTicks([lo, hi], ds, nowRel) {
  const span = hi - lo, P = pct(lo, span), clock = clockOf(ds), step = span > 420 ? 120 : 60, out = [];
  const far = (m) => (nowRel == null || Math.abs(m - nowRel) / span > 0.07);
  out.push({ l: '0%', tx: 'none', label: short(clock(lo)), show: far(lo) });
  for (let t = Math.ceil((lo + ds) / step) * step - ds; t < hi; t += step) {
    if ((t - lo) / span < 0.16 || (hi - t) / span < 0.18) continue;
    out.push({ l: P(t), tx: 'translateX(-50%)', label: short(clock(t)), show: far(t), cls: `mid${out.length % 2 ? '' : ' odd'}` });
  }
  out.push({ l: '100%', tx: 'translateX(-100%)', label: short(clock(hi)), show: far(hi) });
  return out.filter((t) => t.show).map((t) => html`<span class="${t.cls || ''}" style="left:${t.l};transform:${t.tx}">${t.label}</span>`);
}
// a pause's name: "Lunch break", or just "Break" when the reason is a plain break
const brkName = (r) => { const l = reasonLabel(r); return /break/i.test(l) ? l : `${l} break`; };
const nowTag = (left) => html`<span class="sh-nowtag" style="left:${left}">Now</span>`;

// ================= manager / owner =================
// how each person stands, in the order the list shows them
const ORDER = ['not_started', 'no_signal', 'idle', 'break', 'working', 'upcoming', 'done', 'absent', 'leave', 'off'];
const LABEL = { working: 'Working', break: 'On a break', idle: 'Idle', no_signal: 'No signal', not_started: 'Not started', upcoming: 'Starts later', done: 'Signed off', absent: 'Absent', leave: 'On leave', off: 'Day off', away: 'Not tracking' };
const RING = { working: 'var(--work)', break: 'var(--brk)', idle: 'var(--idle)', no_signal: 'var(--bad)', not_started: 'var(--late)', absent: 'var(--late)', away: 'var(--faint)', upcoming: 'var(--line)', done: 'var(--line)', leave: 'var(--leave)', off: 'var(--line)' };
const FILTERS = [['all', 'Everyone'], ['working', 'Working'], ['break', 'On a break'], ['idle', 'Idle'], ['not_started', 'Not started']];
const inFilter = (f, g) => f === 'all' || g === f || (f === 'idle' && (g === 'no_signal' || g === 'away')) || (f === 'not_started' && g === 'absent');
function groupOf(m, isToday) {
  if (isToday && ['working', 'break', 'idle', 'no_signal'].includes(m.state)) return m.state;
  const a = m.attendance;
  if (a === 'present' || a === 'late') return 'done';
  if (a === 'not_started') return isToday ? 'not_started' : 'absent';
  if (a === 'upcoming') return isToday ? 'upcoming' : 'off';
  if (a === 'absent') return 'absent';
  if (a === 'leave' || a === 'holiday') return 'leave';
  return m.worked_secs > 0 ? 'done' : 'off';
}
const avatarOf = (m, ring) => html`<span class="avatar sh-av" style="background:${avColor(m.user_id)};--ring:${ring}">${initials(m.name)}</span>`;
const segAt = (segs, x) => { for (const [s, e, t] of segs) if (x >= s && x < e) return t; return null; };

// what stays between refreshes: the moment picked on the chart, the filter, the open person, hidden cards
// the list opens on who's working; a filter someone picks stays until they change it
const ui = { key: '', at: null, filter: 'working', picked: false, sel: null, hidden: new Set(), needOpen: null, needN: 8, evMode: null, evKind: null, evWin: null, evAll: false, evN: 10, evFind: '', evTeams: new Set() };
let here = null;   // { root, data, q } of the manager page on screen, so a click can redraw it at once
function redraw(focus) {
  if (!here || !here.root.isConnected) return;
  morph(here.root, teamPage.render(here.data, here.q).toString());
  hydrateImages(here.root); tickClocks(here.root);
  if (focus) { const el = here.root.querySelector(focus); if (el) el.focus({ preventScroll: true }); }
}

function model(d) {
  const k = d.kpis, isToday = d.day === companyToday();
  const ds = S.settings.day_start_min || 0, clock = clockOf(ds);
  // each person's minutes are counted from the start of their own work day; on the company's axis that is
  // shifted by the difference, and by a whole day for a night shift still on yesterday's work day
  const off = (m) => (m.day_start_min || 0) - ds - (m.day && m.day < d.day ? 1440 : 0);
  const P = d.members.map((m) => {
    const o = off(m), segs = o ? m.segs.map(([s, e, t]) => [s + o, e + o, t]) : m.segs;
    const r = ['leave', 'holiday', 'off'].includes(m.attendance) || (!isToday && m.attendance === 'upcoming') ? null : relRange(m.shift_start, m.shift_end, m.day_start_min || 0);
    return { m, segs, plan: r ? [r[0] + o, r[1] + o] : null, g: groupOf(m, isToday) };
  });
  const shiftWin = relRange(S.settings.shift_start, S.settings.shift_end, ds);
  const win = axisWin(P.map((p) => p.segs), shiftWin, ds);
  const [lo, hi] = win, span = hi - lo, X = pct(lo, span);
  const nowRel = isToday ? rel(minOfDayIn(S.settings.tz_offset_min || 0), ds) : null;
  const nowIn = nowRel != null && nowRel >= lo && nowRel <= hi;
  const end = !isToday ? hi : nowRel < lo ? lo : Math.min(hi, nowRel);   // the part of the axis that has happened
  // ten minutes a step: how many people were working, on a break, idle, and planned to be in
  const slots = [];
  for (let a = lo; a < hi; a += 10) {
    const mid = Math.min(a + 5, hi - 0.01), s = { a, w: 0, b: 0, id: 0, pl: 0, miss: 0, past: a < end };
    for (const p of P) {
      const t = segAt(p.segs, mid), planned = p.plan && mid >= p.plan[0] && mid < p.plan[1];
      if (t === 'w') s.w++; else if (t === 'b') s.b++; else if (t === 'i' || t === 'o') s.id++;
      if (planned) { s.pl++; if (!t) s.miss++; }
    }
    slots.push(s);
  }
  const longBreak = (() => { const sb = relRange(S.settings.break_start, S.settings.break_end); return Math.max(45, sb ? sb[1] - sb[0] + 15 : 0); })();
  return { k, isToday, ds, clock, P, win, lo, hi, span, X, nowRel, nowIn, end, slots, longBreak };
}

// the chart: planned people as a pale area, with breaks and work drawn over it; a gap shows who is missing
function staffChart(M) {
  const { slots, X, end, hi } = M;
  const past = slots.filter((s) => s.past), anyPlan = slots.some((s) => s.pl);
  const top = Math.max(1, ...slots.map((s) => Math.max(s.pl, s.past ? s.w + s.b + s.id : 0)));
  const ymax = top + Math.max(1, Math.round(top * 0.12)), Y = (v) => `${(100 - (100 * v) / ymax).toFixed(2)}%`;
  const clip = (list, val, upto) => {
    if (!list.length) return 'none';
    const pts = [`${X(list[0].a)} 100%`];
    for (const s of list) { const y = Y(val(s)); pts.push(`${X(s.a)} ${y}`, `${X(Math.min(s.a + 10, upto))} ${y}`); }
    pts.push(`${X(upto)} 100%`);
    return `polygon(${pts.join(', ')})`;
  };
  const grid = [...new Set([top, Math.round((top * 2) / 3), Math.round(top / 3)])].filter((v) => v > 0);
  const atS = ui.at != null ? slots[ui.at] : null;
  const leftWords = M.isToday && M.nowRel != null && M.nowRel < hi ? (M.nowRel < M.lo ? `Starts in ${dur((M.lo - M.nowRel) * 60)}` : `${dur((hi - M.nowRel) * 60)} to go`) : '';
  return html`<div class="sh-plot" data-k="plot">
    ${grid.map((v, i) => html`<span class="sh-gl" style="top:${Y(v)}" aria-hidden="true"><em>${i ? v : `${v} ${v === 1 ? 'person' : 'people'}`}</em></span>`)}
    ${anyPlan ? html`<i class="sh-a plan" style="clip-path:${clip(slots, (s) => s.pl, hi)}" aria-hidden="true"></i>` : ''}
    ${past.length ? html`<i class="sh-a idle" style="clip-path:${clip(past, (s) => s.w + s.b + s.id, end)}" aria-hidden="true"></i><i class="sh-a brk" style="clip-path:${clip(past, (s) => s.w + s.b, end)}" aria-hidden="true"></i><i class="sh-a work" style="clip-path:${clip(past, (s) => s.w, end)}" aria-hidden="true"></i>` : ''}
    ${leftWords ? html`<span class="sh-togo" style="left:${X(Math.max(M.lo, M.nowRel ?? M.lo))}">${leftWords}</span>` : ''}
    <div class="sh-slots">${slots.map((s, i) => html`<button type="button" class="sh-slot${ui.at === i ? ' on' : ''}" data-act="sh-at" data-i="${i}" ${s.past ? '' : 'disabled'} aria-label="${M.clock(s.a)}: ${s.past ? `${s.w} working, ${s.b} on a break${s.id ? `, ${s.id} idle` : ''}` : ''}${s.pl ? `${s.past ? ', ' : ''}${s.pl} planned` : ''}" aria-pressed="${ui.at === i}"></button>`)}</div>
    ${M.nowIn ? html`<b class="sh-now" style="left:${X(M.nowRel)}" aria-hidden="true"></b>` : ''}
    ${atS ? html`<b class="sh-scrub" style="left:${X(atS.a + 5)}" aria-hidden="true"></b>` : ''}
  </div>`;
}

// what went differently tonight, as numbered markers along the axis and a list underneath.
// Every moment is kept (kind, how long, who); the chart and the list decide how to show many of them.
function eventsOf(M) {
  const ev = [];
  for (const p of M.P) {
    const m = p.m, f = first(m.name);
    const base = { who: m.user_id, name: m.name, f, team: m.team || '', team_id: m.team_id || 0 };
    if (M.isToday && m.attendance === 'not_started' && p.plan && M.nowRel >= p.plan[0]) ev.push({ ...base, at: p.plan[0], c: 'late', kind: 'miss', len: 0, pill: 'Not started', short: `${f} hasn’t started`, label: `${m.name} was due at ${M.clock(p.plan[0])} and hasn’t started` });
    if (m.attendance === 'absent' && p.plan) ev.push({ ...base, at: p.plan[0], c: 'late', kind: 'miss', len: 0, pill: 'Absent', short: `${f} was absent`, label: `${m.name} was due at ${M.clock(p.plan[0])} and didn’t work` });
    if (m.late_by_min > 0 && p.segs.length) ev.push({ ...base, at: p.segs[0][0], c: 'late', kind: 'late', len: m.late_by_min, pill: `Late ${dur(m.late_by_min * 60)}`, bad: m.late_by_min >= 30, short: `${f} started ${dur(m.late_by_min * 60)} late`, label: `${m.name} started at ${M.clock(p.segs[0][0])}, ${dur(m.late_by_min * 60)} late` });
    for (const [s, e, t] of p.segs) {
      const len = Math.round(e - s);
      if (t === 'i' && len >= 15) ev.push({ ...base, at: s, c: 'idle', kind: 'idle', len, pill: `Idle ${dur(len * 60)}`, bad: len >= 30, short: `${f} idle for ${dur(len * 60)}`, label: `${m.name} was idle from ${M.clock(s)} for ${dur(len * 60)}` });
      if (t === 'b' && len >= M.longBreak) ev.push({ ...base, at: s, c: 'brk', kind: 'brk', len, pill: `Break ${dur(len * 60)}`, bad: len >= 2 * M.longBreak, short: `${f}’s break ran ${dur(len * 60)}`, label: `${m.name}’s break from ${M.clock(s)} lasted ${dur(len * 60)}` });
    }
  }
  const list = ev.filter((e) => e.at >= M.lo && e.at <= M.hi).sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
  list.forEach((e, i) => { e.n = i + 1; });
  // the same person more than once says so on their first row
  const per = new Map();
  for (const e of list) per.set(e.who, [...(per.get(e.who) || []), e]);
  for (const arr of per.values()) if (arr.length > 1) { const idle = arr.filter((e) => e.kind === 'idle'); arr[0].again = `${times(arr.length)} ${M.isToday ? 'tonight' : 'that day'}${idle.length === arr.length ? `, ${dur(arr.reduce((n, e) => n + e.len, 0) * 60)} in all` : ''}`; }
  return list;
}
const times = (n) => (n === 2 ? 'Twice' : `${n} times`);
const KINDS = [['idle', 'idle', 'idle'], ['brk', 'long break', 'long breaks'], ['late', 'late start', 'late starts'], ['miss', 'missing', 'missing']];

// markers on the chart: one each when there is room; ones that would sit on each other become one "+5"
function markersOf(M, list) {
  // a few: every one numbered, each nudged at least a marker's width right of the one before
  if (list.length <= 8) return list.map((e, i, a) => ({ one: true, e, items: [e], at: e.at, c: e.c }));
  const gap = M.span * (typeof innerWidth === 'number' && innerWidth < 700 ? 0.085 : 0.034), out = [];
  for (const e of list) {
    const last = out[out.length - 1];
    if (last && e.at - last.items[last.items.length - 1].at < gap) last.items.push(e); else out.push({ items: [e] });
  }
  return out.map((g) => {
    const one = g.items.length === 1, e = g.items[0], at = one ? e.at : (g.items[0].at + g.items[g.items.length - 1].at) / 2;
    return { one, e, items: g.items, at, from: g.items[0].at, to: g.items[g.items.length - 1].at, c: one ? e.c : g.items.some((x) => x.c === 'late') ? 'late' : g.items.some((x) => x.c === 'brk') ? 'brk' : 'idle' };
  });
}
// where each marker sits: on its time, but never on top of the one before (and never past the ends)
function placeMarkers(M, gs) {
  let prev = null;
  for (const g of gs) {
    const w = g.one ? 26 : 42, at = `max(${w / 2}px, ${M.X(g.at)})`;
    g.left = prev ? `min(calc(100% - ${w / 2}px), max(calc(${prev.left} + ${(prev.w + w) / 2}px), ${M.X(g.at)}))` : `min(calc(100% - ${w / 2}px), ${at})`;
    g.w = w; prev = g;
  }
  return gs;
}

// the list under the chart: every moment when there are a few; one row a person (worst first) when there are many,
// in teams when the company is big, with a search box
function standout(M, list) {
  if (!list.length) return html`<span class="sh-calm">${icon('check')}Nothing unusual ${M.isToday ? 'so far' : 'that day'}.</span>`;
  const many = list.length > 8;
  const mode = ui.evMode || (many ? 'person' : 'time');
  let shown = list;
  if (ui.evKind) shown = shown.filter((e) => e.kind === ui.evKind);
  if (ui.evWin) shown = shown.filter((e) => e.at >= ui.evWin[0] && e.at <= ui.evWin[1]);
  const people = new Set(list.map((e) => e.who)).size;
  const findOn = people > 12;
  const needle = findOn ? (ui.evFind || '').trim().toLowerCase() : '';
  if (needle) shown = shown.filter((e) => e.name.toLowerCase().includes(needle));
  const counts = KINDS.map(([k, one, more]) => [k, list.filter((e) => e.kind === k).length, one, more]).filter(([, n]) => n);
  const chips = html`<div class="sh-sum" role="group" aria-label="Show">
    ${many ? html`<button type="button" class="sh-evc" data-act="sh-evmode" data-v="person" aria-pressed="${String(mode === 'person')}">By person</button><button type="button" class="sh-evc" data-act="sh-evmode" data-v="time" aria-pressed="${String(mode === 'time')}">In time order</button>` : html`<button type="button" class="sh-evc" data-act="sh-evkind" data-v="" aria-pressed="${String(!ui.evKind)}">All ${list.length}</button>`}
    ${counts.length > 1 || many ? counts.map(([k, n, one, more]) => html`<button type="button" class="sh-evc" data-act="sh-evkind" data-v="${ui.evKind === k ? '' : k}" aria-pressed="${String(ui.evKind === k)}"><i class="c-${k === 'miss' ? 'late' : k}"></i>${n} ${n === 1 ? one : more}</button>`) : ''}</div>`;
  const showChips = many || counts.length > 1;
  const head = html`<div class="sh-sohd"><h3>What stood out${many ? html` <span>· ${plural(list.length, 'moment')}, ${plural(people, 'person', 'people')}</span>` : ''}</h3>${showChips ? chips : ''}</div>`;
  const tools = html`${findOn ? html`<label class="sh-evfind">${icon('search')}<input type="search" placeholder="Find a person" value="${ui.evFind || ''}" aria-label="Find a person in this list" data-sh-find></label>` : ''}
    ${ui.evWin ? html`<span class="sh-evwin">${M.clock(ui.evWin[0])} to ${M.clock(ui.evWin[1])}<button type="button" class="linkbtn" data-act="sh-evwin" data-v="">Show the whole ${M.isToday ? 'shift' : 'day'}</button></span>` : ''}`;
  const face = (e) => html`<span class="avatar sm" style="background:${avColor(e.who)}">${initials(e.name)}</span>`;
  const pill = (e) => html`<span class="sh-evp k-${e.kind}${e.bad ? ' bad' : ''}">${e.pill}</span>`;
  let body;
  if (!shown.length) body = html`<p class="sh-evnone">Nothing matches. <button type="button" class="linkbtn" data-act="sh-evclear">Show everything</button></p>`;
  else if (mode === 'time') {
    const cap = many ? (ui.evN || 10) : shown.length;
    body = html`<div class="sh-evg">${shown.slice(0, cap).map((e) => html`<button type="button" class="sh-evr" data-ev="${e.n}" data-act="sh-person" data-id="${e.who}" title="${e.label}"><i class="sh-n c-${e.c}">${e.n}</i><span class="sh-t num">${M.clock(e.at)}</span>${face(e)}<span class="sh-evwho"><b>${e.f}</b>${e.again ? html`<small>${e.again}</small>` : ''}</span>${pill(e)}</button>`)}</div>
      ${shown.length > cap ? html`<p class="sh-evmore"><span>${cap} of ${shown.length}</span><button type="button" class="linkbtn" data-act="sh-evn">Show ${Math.min(10, shown.length - cap)} more</button></p>` : ''}`;
  } else {
    const by = new Map();
    for (const e of shown) { const r = by.get(e.who) || { who: e.who, name: e.name, f: e.f, team: e.team, items: [], lost: 0 }; r.items.push(e); r.lost += e.len; by.set(e.who, r); }
    const rows = [...by.values()].sort((a, b) => b.lost - a.lost || b.items.length - a.items.length || a.name.localeCompare(b.name));
    const top = Math.max(1, ...rows.map((r) => r.lost));
    const say = (r) => {
      const g = (k) => r.items.filter((e) => e.kind === k), parts = [];
      const idle = g('idle'), brk = g('brk'), late = g('late'), miss = g('miss');
      if (brk.length) parts.push(brk.length === 1 ? `Break ${dur(brk[0].len * 60)}` : `${brk.length} long breaks`);
      if (idle.length) parts.push(idle.length === 1 ? `idle ${dur(idle[0].len * 60)}` : `idle ${times(idle.length).toLowerCase()}, ${dur(idle.reduce((n, e) => n + e.len, 0) * 60)}`);
      if (late.length) parts.push(`started ${dur(late[0].len * 60)} late`);
      if (miss.length) parts.push(miss[0].pill.toLowerCase());
      const t = parts.join(' · ');
      return t.charAt(0).toUpperCase() + t.slice(1);
    };
    const row = (r) => html`<button type="button" class="sh-evr pr" data-act="sh-person" data-id="${r.who}" data-evs="${r.items.map((e) => e.n).join(',')}">${face(r)}<span class="sh-evwho"><b>${r.name}</b><small>${say(r)}</small></span>
      <span class="sh-bars" aria-hidden="true">${['brk', 'late', 'idle'].map((k) => { const v = r.items.filter((e) => e.kind === k).reduce((n, e) => n + e.len, 0); return v ? html`<i class="k-${k}" style="width:${((100 * v) / top).toFixed(1)}%"></i>` : ''; })}</span>
      <span class="sh-evp${r.items.some((e) => e.bad) ? ' bad' : r.items.some((e) => e.kind === 'brk') ? ' k-brk' : ''}">${r.lost ? dur(r.lost * 60) : r.items[0].pill}</span></button>`;
    const teams = new Set(rows.map((r) => r.team));
    if (people > 12 && teams.size > 1 && !needle) {
      const groups = [...teams].map((t) => ({ t, rows: rows.filter((r) => r.team === t) })).map((g) => ({ ...g, lost: g.rows.reduce((n, r) => n + r.lost, 0) })).sort((a, b) => b.lost - a.lost);
      body = html`<div class="sh-teams">${groups.map((g, i) => html`<details class="sh-tm" data-k="tm${g.t}" ${i === 0 ? raw('open') : ''}><summary><b>${g.t || 'No team'}</b><span>${plural(g.rows.length, 'person', 'people')}${g.lost ? ` · ${dur(g.lost * 60)} lost` : ''}</span></summary><div class="sh-evg">${g.rows.slice(0, ui.evTeams.has(g.t) ? g.rows.length : 6).map(row)}</div>${g.rows.length > 6 && !ui.evTeams.has(g.t) ? html`<p class="sh-evmore"><span>6 of ${g.rows.length}</span><button type="button" class="linkbtn" data-act="sh-evteam" data-v="${g.t}">Show all ${g.rows.length} in ${g.t || 'no team'}</button></p>` : ''}</details>`)}</div>`;
    } else {
      const cap = ui.evAll || needle ? rows.length : 6;
      body = html`<div class="sh-evg">${rows.slice(0, cap).map(row)}</div>
        ${rows.length > cap ? html`<p class="sh-evmore"><span>${cap} of ${plural(rows.length, 'person', 'people')}. Select a person to see their shift.</span><button type="button" class="linkbtn" data-act="sh-evall">Show all ${rows.length} people</button></p>` : ''}`;
    }
  }
  return html`<div class="sh-so" data-k="so">${head}${tools}${body}
    <p class="sh-sofoot">Idle means the timer ran with no keyboard or mouse for 15 minutes or more. Click the chart to see any moment.</p></div>`;
}

// the box beside the chart: the moment being looked at, in numbers
function readout(M) {
  const s = ui.at != null ? M.slots[ui.at] : null;
  if (s) {
    return html`<div class="sh-read at" aria-live="polite"><span class="sh-rw">At ${M.clock(s.a)}</span><b>${s.w} working</b>
      <ul><li><i class="sw s-break"></i>On a break<b>${s.b}</b></li><li><i class="sw s-idle"></i>Idle<b>${s.id}</b></li>${s.pl ? html`<li><i class="sw s-late"></i>Planned, not there<b>${s.miss}</b></li>` : ''}</ul>
      <button type="button" class="btn sm" data-act="sh-at" data-i="${ui.at}">${M.isToday ? 'Back to now' : 'Clear'}</button></div>`;
  }
  const { k } = M, g = (x) => M.P.filter((p) => p.g === x).length;
  if (M.isToday) {
    return html`<div class="sh-read" aria-live="polite"><span class="sh-rw live"><i></i>Right now, ${M.clock(M.nowRel)}</span><b>${k.working} working</b>
      <ul><li><i class="sw s-break"></i>On a break<b>${k.on_break}</b></li><li><i class="sw s-idle"></i>Idle or no signal<b>${k.idle + k.no_signal}</b></li><li><i class="sw s-late"></i>${g('absent') ? 'Absent or not started' : 'Not started'}<b>${g('not_started') + g('absent')}</b></li></ul></div>`;
  }
  const peak = M.slots.reduce((b, s) => (s.w > (b ? b.w : -1) ? s : b), null);
  return html`<div class="sh-read" aria-live="polite"><span class="sh-rw">${peak && peak.w ? `Busiest moment, ${M.clock(peak.a)}` : 'That day'}</span><b>${peak && peak.w ? `${peak.w} working` : 'Nobody worked'}</b>
    <ul><li><i class="sw s-working"></i>Worked<b>${g('done')}</b></li><li><i class="sw s-late"></i>Absent<b>${g('absent')}</b></li><li><i class="sw s-leave"></i>On leave<b>${g('leave')}</b></li></ul></div>`;
}

// everything that wants a decision from the manager, oldest first, each with the action right on it
function needsOf(M, d) {
  const out = [], { k } = M;
  // someone already on "Needs a nudge" isn't repeated here
  const nudged = new Set(((d.idle && d.idle.flags) || []).map((f) => f.user.id));
  if (M.isToday) {
    for (const p of M.P) {
      const m = p.m, mins = (iso) => Math.round((nowMs() - Date.parse(iso)) / 60000);
      const base = { id: m.user_id, who: m.name, msg: m.user_id !== S.me.id };
      if (m.state === 'no_signal') out.push({ ...base, key: `ns${m.user_id}`, tone: 'bad', kind: 'No signal', when: m.last_seen_at ? relTime(m.last_seen_at) : '', text: 'has a running timer, but the app hasn’t been heard from. It may be closed or offline.', t: m.last_seen_at || m.since });
      else if (m.attendance === 'not_started' && p.plan && M.nowRel >= p.plan[0]) out.push({ ...base, key: `nst${m.user_id}`, tone: 'late', kind: 'Hasn’t started', when: `due ${M.clock(p.plan[0])}`, text: `was due ${dur((M.nowRel - p.plan[0]) * 60)} ago and hasn’t started the timer.`, t: p.plan[0] });
      else if (m.state === 'idle' && !nudged.has(m.user_id)) out.push({ ...base, key: `id${m.user_id}`, tone: 'idle', kind: 'Idle', when: `${mins(m.since)} min`, text: `has been idle since ${tod(m.since, m.tz_offset_min ?? 0)} with the timer running.`, t: m.since });
      else if (m.state === 'break' && mins(m.since) > M.longBreak) out.push({ ...base, key: `lb${m.user_id}`, tone: 'brk', kind: 'Long break', when: `${mins(m.since)} min`, text: `is on a ${brkName(m.reason).toLowerCase()}, over ${M.longBreak} minutes now.`, t: m.since });
    }
  }
  const seen = new Set(out.map((n) => n.id));
  const attn = (Array.isArray(d.attention) ? d.attention : []).filter((a) => !seen.has(a.id));
  // the same reason for three or more people is one card
  const byLabel = new Map();
  // the reason without its numbers: "Late by 45m" and "Late by 5h 36m" are both "Late"
  const reasonOf = (label) => label.split(':')[0].replace(/\s*(by\s+)?\d+h(\s*\d+m)?|\s*(by\s+)?\d+m\b/g, '').replace(/\s+/g, ' ').trim();
  for (const a of attn) { const l = reasonOf(a.label); byLabel.set(l, [...(byLabel.get(l) || []), a]); }
  for (const [l, list] of byLabel) {
    if (list.length >= 3) out.push({ key: `atg${l}`, tone: list.some((a) => a.level === 'red') ? 'bad' : 'brk', kind: l, people: list, when: '', who: plural(list.length, 'person', 'people'), text: `${l.toLowerCase()}: ${list.slice(0, 4).map((a) => first(a.name)).join(', ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''}.`, href: `#/attendance`, go: 'See attendance' });
    else for (const a of list) out.push({ key: `at${a.id}`, group: l, tone: a.level === 'red' ? 'bad' : 'brk', kind: 'Worth a look', when: '', who: a.name, text: a.label + (a.more ? ` and ${a.more} more` : ''), href: `#/timeline?user=${a.id}&day=${d.day}`, go: 'Open their day', id: a.id });
  }
  if (k.pending_timeoff) out.push({ key: 'timeoff', tone: 'info', kind: 'Time off', when: '', who: plural(k.pending_timeoff, 'request'), text: 'waiting for your decision.', href: '#/timeoff', go: 'Review' });
  if (k.pending_requests) out.push({ key: 'requests', tone: 'info', kind: 'Missing time', when: '', who: plural(k.pending_requests, 'request'), text: 'to add time waiting for your decision.', href: '#/requests', go: 'Review' });
  return out.filter((n) => !ui.hidden.has(`${d.day}:${n.key}`));
}
// Past six things, one line per reason: how many, whose faces, the first names with how long, and the people
// inside when the line is opened (8 at a time). Ten people late is one line, not ten cards.
function needGroups(needs, day) {
  // a reason already folded into one card (three or more people) opens to its people here
  needs = needs.flatMap((n) => (n.people ? n.people.map((a) => ({ key: `at${a.id}`, id: a.id, group: n.kind, tone: a.level === 'red' ? 'bad' : 'brk', kind: 'Worth a look', when: '', who: a.name, text: a.label, href: `#/timeline?user=${a.id}&day=${day}`, go: 'Open their day' })) : [n]));
  const groups = new Map();
  for (const n of needs) { const k = n.id ? (n.group || n.kind) : `one:${n.key}`; groups.set(k, [...(groups.get(k) || []), n]); }
  const ord = ['No signal', 'Hasn’t started', 'Idle', 'Long break', 'Worth a look'];
  const keys = [...groups.keys()].sort((a, b) => (ord.indexOf(a) + 1 || 99) - (ord.indexOf(b) + 1 || 99));
  const face = (n) => html`<span class="avatar xs" style="background:${avColor(n.id)}">${initials(n.who)}</span>`;
  return html`<div class="sh-ng">${keys.map((k) => {
    const list = groups.get(k), n0 = list[0];
    if (!n0.id) return html`<div class="sh-ngr one t-${n0.tone}"><span class="sh-ngk"><i></i>${n0.kind}<b>${n0.who}</b></span>${n0.href ? html`<a class="btn sm" href="${n0.href}">${n0.go}</a>` : ''}<span class="sh-ngt wrap">${n0.people ? n0.text.replace(/^[^:]*:\s*/, '') : n0.text}</span></div>`;
    const open = ui.needOpen === k;
    const num = (n) => n.when ? n.when.replace(/^due /, '') : ((n.text || '').match(/\d+h(\s*\d+m)?|\d+m\b/) || [''])[0];
    // the same time after every name (everyone's shift started at 6 PM) says nothing: leave it out
    const same = list.length > 1 && list.every((n) => num(n) === num(list[0]));
    const names = list.slice(0, 3).map((n) => `${first(n.who)}${num(n) && !same ? ` ${num(n)}` : ''}`).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');
    return html`<div class="sh-ngg${open ? ' open' : ''}" data-k="ng${k}">
      <button type="button" class="sh-ngr t-${n0.tone}" data-act="sh-needopen" data-k="${k}" aria-expanded="${open ? 'true' : 'false'}"><span class="sh-ngm"><span class="sh-ngk"><i></i><span class="sh-ngl">${k}</span></span><span class="sh-ngt"><b>${plural(list.length, 'person', 'people')}</b> · ${names}</span></span><span class="stack">${list.slice(0, 3).map(face)}</span><span class="sh-ngc">${icon('right')}</span></button>
      ${open ? html`<div class="sh-nlist">${list.slice(0, ui.needN).map((x) => needCard(x, day))}</div>${list.length > ui.needN ? html`<button type="button" class="btn sm sh-ngmore" data-act="sh-needmore">Show ${Math.min(12, list.length - ui.needN)} more</button>` : ''}` : ''}</div>`;
  })}</div>`;
}
actions['sh-needopen'] = (el) => { ui.needOpen = ui.needOpen === el.dataset.k ? null : el.dataset.k; ui.needN = 8; redraw(); };
actions['sh-needmore'] = () => { ui.needN += 12; redraw(); };
const needCard = (n, day) => html`<article class="sh-need t-${n.tone}" data-k="n${n.key}">
  <header><span><i></i>${n.kind}</span>${n.when ? html`<small>${n.when}</small>` : ''}<button type="button" class="sh-hide" data-act="sh-hide" data-k="${day}:${n.key}" aria-label="Hide this" title="Hide this">${icon('x')}</button></header>
  <p><b>${n.who}</b> ${n.text}</p>
  <div class="sh-need-a">${n.href ? html`<a class="btn sm primary" href="${n.href}">${n.go}</a>` : n.msg ? html`<button type="button" class="btn sm primary" data-act="ci-reply" data-id="${n.id}">Message ${first(n.who)}</button>` : ''}
    ${n.id && !n.href ? html`<button type="button" class="btn sm" data-act="sh-person" data-id="${n.id}">See their shift</button>` : ''}</div></article>`;

// one person's shift, opened from their row, a marker or a card
// the person's own day, fetched when their panel opens: what they worked on, every pause, their screenshots
const detail = new Map();   // `${userId}|${day}` -> the /api/users/:id/day answer, or 'loading' / 'failed'
async function loadDetail(id, day) {
  const key = `${id}|${day}`;
  if (detail.has(key) && detail.get(key) !== 'failed') return;
  detail.set(key, 'loading');
  try { detail.set(key, await get(`/api/users/${id}/day${qs({ day })}`)); } catch { detail.set(key, 'failed'); }
  if (ui.sel === id) redraw();
}
const PAUSE = { idle: 'Idle', away: 'Computer asleep or off' };
function drawer(M, d) {
  const p = M.P.find((x) => x.m.user_id === ui.sel);
  if (!p) return '';
  const m = p.m, f = first(m.name), tz = m.tz_offset_min ?? 0;
  const pday = m.day || d.day;   // their own work day (a night shift after midnight is still yesterday's)
  const brk = p.segs.filter((s) => s[2] === 'b').reduce((a, [x, y]) => a + y - x, 0);
  const idle = p.segs.filter((s) => s[2] === 'i').reduce((a, [x, y]) => a + y - x, 0);
  const startAt = m.first_start ? tod(m.first_start, tz) : null;
  let story;
  if (p.g === 'leave') story = `${f} is on leave ${M.isToday ? 'today' : 'that day'}.`;
  else if (p.g === 'off') story = `${f} wasn’t planned to work ${M.isToday ? 'today' : 'that day'}.`;
  else if (!p.segs.length) story = p.plan ? `${f} was due at ${M.clock(p.plan[0])} and ${M.isToday ? 'hasn’t started yet' : 'didn’t work'}. Nothing tracked, no screenshots.` : `Nothing tracked ${M.isToday ? 'yet' : ''}.`;
  else {
    const now = M.isToday ? { working: `Working${m.task || m.project ? ` on ${m.task || m.project}` : ''} right now.`, break: `On a ${brkName(m.reason).toLowerCase()} right now, for ${dur(Math.max(60, (nowMs() - Date.parse(m.since)) / 1000))}.`, idle: 'Idle right now, with the timer still running.', no_signal: 'The app hasn’t been heard from for a while.' }[m.state] || 'Signed off for now.' : '';
    story = `${f} started at ${startAt}${m.late_by_min > 0 ? `, ${dur(m.late_by_min * 60)} late` : p.plan ? ', on time' : ''}. ${now}`;
  }
  // the person's own axis: their planned shift, stretched to take in their work
  const win = axisWin([p.segs], p.plan, M.ds), nowIn = M.isToday && M.nowRel >= win[0] && M.nowRel <= win[1];
  const wk = m.week_target_secs ? Math.round((100 * m.week_secs) / m.week_target_secs) : null;
  const det = detail.get(`${m.user_id}|${pday}`);
  const ok = det && typeof det === 'object';
  // what the time went on, biggest first
  const on = new Map();
  if (ok) for (const e of det.entries || []) { const l = e.task || e.project || 'No project chosen'; const x = on.get(l) || { l, sub: e.task ? e.project : '', secs: 0 }; x.secs += e.worked_secs || 0; on.set(l, x); }
  const work = [...on.values()].filter((x) => x.secs >= 60).sort((a, b) => b.secs - a.secs), wmax = Math.max(1, ...work.map((x) => x.secs));
  const pauses = ok ? (det.breaks || []).filter((b) => b.secs >= 60).slice(-6).reverse() : [];
  const shots = ok ? (det.shots_list || []).slice(-4).reverse() : [];
  const loading = html`<div class="sh-load" aria-hidden="true"><i></i><i></i><i></i></div>`;
  const tracked = p.segs.length > 0;
  return html`<div class="sh-dwrap" data-k="dwrap"><div class="sh-scrim" data-act="sh-close"></div>
  <aside class="sh-drawer" role="dialog" aria-modal="true" aria-labelledby="sh-dn" tabindex="-1" data-k="drawer">
    <header>${avatarOf(m, RING[p.g])}<span class="sh-dh"><b id="sh-dn">${m.name}</b><small>${[m.title, m.team].filter(Boolean).join(' · ') || 'No team'}</small></span>
      <button type="button" class="sh-x" data-act="sh-close" aria-label="Close">${icon('x')}</button></header>
    <p class="sh-st"><span class="sh-pill g-${p.g}"><i></i>${LABEL[p.g]}</span>${p.plan ? html`<span class="sh-plan">Shift ${short(M.clock(p.plan[0]))} to ${short(M.clock(p.plan[1]))}</span>` : ''}</p>
    <p class="sh-story">${story}</p>
    <div class="sh-drib">${ribbon(p.segs, win, { large: true, nowMin: nowIn ? M.nowRel : null, shift: p.plan, ds: M.ds })}<div class="sh-ticks">${axisTicks(win, M.ds, nowIn ? M.nowRel : null)}${nowIn ? nowTag(pct(win[0], win[1] - win[0])(M.nowRel)) : ''}</div></div>
    <dl class="sh-facts">
      <div><dt>Worked</dt><dd>${dur(m.worked_secs)}</dd></div>
      <div><dt>Started</dt><dd>${startAt || '–'}</dd>${m.late_by_min > 0 ? html`<small class="bad">${dur(m.late_by_min * 60)} late</small>` : ''}</div>
      <div><dt>Breaks</dt><dd>${brk ? dur(brk * 60) : 'None'}</dd>${m.break_count ? html`<small>${plural(m.break_count, 'break')}</small>` : ''}</div>
      <div><dt>Activity</dt><dd>${m.activity_pct == null ? html`<span class="sh-na">Not measured</span>` : `${m.activity_pct}%`}</dd>${idle ? html`<small>${dur(idle * 60)} idle</small>` : ''}</div>
      <div class="wide"><dt>This week</dt><dd>${dur(m.week_secs)} <small>of ${hoursText(m.week_target_secs)}</small></dd>${wk != null ? html`<span class="sh-wk"><i style="width:${Math.min(100, wk)}%"></i></span>` : ''}</div>
    </dl>
    ${tracked ? html`<section class="sh-ds" aria-labelledby="sh-don"><h3 id="sh-don">Worked on</h3>${!det || det === 'loading' ? loading : work.length ? html`<ul class="sh-on">${work.slice(0, 5).map((x) => html`<li><span><b>${x.l}</b>${x.sub ? html`<small>${x.sub}</small>` : ''}</span><em>${dur(x.secs)}</em><i style="width:${Math.round((100 * x.secs) / wmax)}%"></i></li>`)}</ul>` : html`<p class="sh-dnone">No project or task chosen.</p>`}</section>` : ''}
    ${tracked ? html`<section class="sh-ds" aria-labelledby="sh-dbr"><h3 id="sh-dbr">Breaks and pauses</h3>${!det || det === 'loading' ? loading : pauses.length ? html`<ul class="sh-pz">${pauses.map((b) => html`<li class="t-${b.type}"><i></i><span>${b.type === 'break' ? brkName(b.reason) : PAUSE[b.type] || 'Pause'}</span><small>${tod(b.started_at, tz)}${b.open ? ', still going' : ` to ${tod(b.ended_at, tz)}`}</small><em>${dur(b.secs)}</em></li>`)}</ul>` : html`<p class="sh-dnone">No breaks taken.</p>`}</section>` : ''}
    ${tracked ? html`<section class="sh-ds" aria-labelledby="sh-dsh"><h3 id="sh-dsh">Screenshots<a href="#/screenshots?user=${m.user_id}&day=${pday}">${ok && det.shots_list.length ? `See all ${det.shots_list.length}` : 'Open'}</a></h3>${!det || det === 'loading' ? loading : shots.length ? html`<div class="sh-dshots">${shots.map((s) => html`<a href="#/screenshots?user=${m.user_id}&day=${pday}" title="${tod(s.taken_at, tz)}">${s.privacy === 'full' ? html`<span class="sh-priv">${icon('lock')}</span>` : html`<img data-shot="${s.id}" alt="Screenshot by ${m.name} at ${tod(s.taken_at, tz)}" decoding="async">`}<span>${tod(s.taken_at, tz)}</span></a>`)}</div>` : html`<p class="sh-dnone">None ${M.isToday ? 'yet' : 'that day'}.</p>`}</section>` : ''}
    ${det === 'failed' ? html`<p class="sh-dnone">Couldn’t load the details. <button type="button" class="btn sm" data-act="sh-person" data-id="${m.user_id}">Try again</button></p>` : ''}
    <footer>${M.isToday && m.user_id !== S.me.id ? html`<button type="button" class="btn primary" data-act="ci-reply" data-id="${m.user_id}">Message ${f}</button>` : ''}<a class="btn" href="#/timeline?user=${m.user_id}&day=${pday}">Their full day</a></footer>
  </aside></div>`;
}

export const teamPage = {
  title: 'Team activity',
  async load(q) {
    const [d, teams, idle, boost] = await Promise.all([get(`/api/dashboard/team${qs({ day: q.get('day'), team_id: q.get('team') })}`), get('/api/teams'), S.me.role === 'owner' || (S.me.role === 'manager' && S.settings.idle_tell_lead) ? get('/api/idle/board').catch(() => null) : null,
      S.me.role === 'owner' && !q.get('day') ? get('/api/boost').catch(() => null) : null]);
    S.teams = teams;
    return { ...d, idle, boost };
  },
  after(root, data, q) { here = { root, data, q }; },
  render(d, q) {
    const key = `${d.day}|${q.get('team') || ''}`;
    if (ui.key !== key) { ui.key = key; ui.at = null; ui.sel = null; ui.evMode = null; ui.evKind = null; ui.evWin = null; ui.evAll = false; ui.evN = 10; ui.evFind = ''; ui.evTeams = new Set(); }
    const M = model(d), { k, isToday, P, X } = M;
    if (ui.at != null && !(M.slots[ui.at] && M.slots[ui.at].past)) ui.at = null;
    const n = P.length, g = (x) => P.filter((p) => p.g === x).length;
    // the headline, and the sentence under it
    const inShift = P.filter((p) => p.plan && (!isToday || M.nowRel >= p.plan[0])).length || n;
    const plannedSoFar = P.reduce((a, p) => a + (p.plan ? Math.max(0, Math.min(p.plan[1], M.end) - p.plan[0]) : 0), 0);
    const ofPlan = plannedSoFar ? Math.round((100 * k.worked_secs) / 60 / plannedSoFar) : null;
    let big, say;
    if (!isToday) { big = `${g('done')} of ${n} worked`; say = `${dur(k.worked_secs)} worked${planWord(k.worked_secs, plannedSoFar, 'planned')}.`; }
    else if (!n) { big = 'Nobody here yet'; say = 'Add people on the People page and their day shows here.'; }
    else if (M.nowRel < M.lo) { big = `Starts at ${short(M.clock(M.lo))}`; say = `In ${dur((M.lo - M.nowRel) * 60)}. ${k.working ? `${plural(k.working, 'person is', 'people are')} already working.` : ''}`; }
    else if (M.nowRel >= M.hi) { big = k.working ? `${k.working} still working` : `${g('done')} of ${n} worked`; say = `The shift ended at ${short(M.clock(M.hi))}. ${dur(k.worked_secs)} worked${planWord(k.worked_secs, plannedSoFar, 'planned')}.`; }
    else { big = `${k.working} of ${inShift} working`; say = `${dur((M.hi - M.nowRel) * 60)} left. ${dur(k.worked_secs)} worked so far${planWord(k.worked_secs, plannedSoFar, 'planned by now')}.`; }
    const started = P.filter((p) => p.m.first_start), late = P.filter((p) => p.m.late_by_min > 0), missing = P.filter((p) => p.g === 'not_started' || p.g === 'absent');
    const lateWords = [...late.map((p) => `${first(p.m.name)} late`), ...missing.map((p) => `${first(p.m.name)} ${isToday ? 'missing' : 'absent'}`)];
    const tiles = [
      { l: isToday ? 'Worked so far' : 'Worked', v: dur(k.worked_secs), f: ofPlan != null ? (Math.abs(k.worked_secs / 60 - plannedSoFar) < 15 ? `On plan: ${dur(plannedSoFar * 60)} by now` : `${dur(Math.abs(k.worked_secs - plannedSoFar * 60))} ${k.worked_secs / 60 > plannedSoFar ? 'ahead of' : 'behind'} plan`) : `${plural(started.length, 'person', 'people')}`, t: ofPlan == null ? '' : ofPlan >= 90 ? 'good' : ofPlan >= 70 ? 'warn' : 'bad' },
      { l: 'Started on time', v: `${started.length - late.length} of ${started.length + missing.length}`, f: lateWords.length ? (lateWords.length > 2 ? `${lateWords.slice(0, 2).join(', ')} +${lateWords.length - 2}` : lateWords.join(', ')) : started.length ? 'Everyone on time' : 'Nobody started yet', t: lateWords.length ? 'bad' : started.length ? 'good' : '' },
      { l: 'Activity', v: pctText(k.activity_pct), f: 'Keyboard and mouse', t: k.activity_pct == null ? '' : k.activity_pct < 35 ? 'bad' : k.activity_pct < 50 ? 'warn' : '' },
    ];
    const ev = eventsOf(M);
    // the people, sorted by who needs a look first; at a picked moment, by what they were doing then
    const atS = ui.at != null ? M.slots[ui.at] : null;
    const stAt = (p) => {
      if (!atS) return p.g;
      const t = segAt(p.segs, atS.a + 5);
      if (t === 'w') return 'working'; if (t === 'b') return 'break'; if (t === 'i' || t === 'o') return 'idle';
      if (p.plan && atS.a + 5 >= p.plan[0] && atS.a + 5 < p.plan[1]) return p.segs.some((s) => s[0] < atS.a) ? 'away' : 'not_started';
      return p.g === 'leave' || p.g === 'off' ? p.g : p.plan && atS.a + 5 < p.plan[0] ? 'upcoming' : 'away';
    };
    const rowsAll = P.map((p) => ({ p, st: stAt(p) }));
    const tracked = rowsAll.filter((r) => !['leave', 'off'].includes(r.p.g) || r.p.segs.length);
    const rest = rowsAll.filter((r) => !tracked.includes(r));
    const counts = Object.fromEntries(FILTERS.map(([f]) => [f, tracked.filter((r) => inFilter(f, r.st)).length]));
    if (!ui.picked) ui.filter = counts.working ? 'working' : 'all';
    else if (ui.filter !== 'all' && !counts[ui.filter]) ui.filter = 'all';
    const shown = findPeople(tracked.filter((r) => inFilter(ui.filter, r.st)).sort((a, b) => ORDER.indexOf(a.st === 'away' ? 'done' : a.st) - ORDER.indexOf(b.st === 'away' ? 'done' : b.st) || a.p.m.name.localeCompare(b.p.m.name)), q, (r) => r.p.m.name);
    const cap = Math.max(LIST_PAGE, Number(q.get('n')) || LIST_PAGE);
    const line = (r) => {
      const m = r.p.m;
      if (atS) return `${LABEL[r.st]} at ${M.clock(atS.a)}`;
      const on = [m.project, m.task].filter(Boolean).join(' › ');
      if (r.st === 'working') return html`<span class="num" data-since="${m.since}"></span> · ${on || 'No project chosen'}`;
      if (r.st === 'break') return html`${brkName(m.reason)} · <span class="num" data-since="${m.since}"></span>`;
      if (r.st === 'idle') return html`Idle · <span class="num" data-since="${m.since}"></span>`;
      if (r.st === 'no_signal') return `Not heard from since ${tod(m.last_seen_at || m.since, m.tz_offset_min ?? 0)}`;
      if (r.st === 'not_started') return r.p.plan ? `Due ${M.clock(r.p.plan[0])}, not started` : 'Not started';
      if (r.st === 'upcoming') return r.p.plan ? `Starts at ${M.clock(r.p.plan[0])}` : 'Starts later';
      if (r.st === 'absent') return 'Absent';
      return m.first_start ? `Started ${tod(m.first_start, m.tz_offset_min ?? 0)}${m.late_by_min > 0 ? `, ${dur(m.late_by_min * 60)} late` : ''}` : LABEL[r.st];
    };
    const needs = needsOf(M, d); const needN = needs.reduce((a, n) => a + (n.people ? n.people.length : 1), 0);   // people, not cards
    const week = d.trend || [], wmax = Math.max(1, ...week.map((t) => t.worked_secs));
    const title = isToday ? (M.lo >= 14 * 60 - (S.settings.day_start_min || 0) && M.hi > 1440 - (S.settings.day_start_min || 0) ? 'Tonight’s shift' : 'Today’s shift') : `The shift on ${dayShort(d.day)}`;
    const SEC = {
      hero: html`<section class="panel sh-hero" data-k="hero" aria-label="The shift so far">
            <div class="sh-top"><div class="sh-say"><b class="sh-big">${big}</b><span>${say}</span></div>
              <div class="sh-tiles">${tiles.map((t) => html`<div class="sh-tile ${t.t}"><span>${t.l}</span><b class="num">${t.v}</b><small>${t.f}</small></div>`)}</div></div>
            ${n ? html`<div class="sh-chartrow">
              ${readout(M)}
              <div class="sh-chart"><div class="sh-ch"><h2>People working through the shift</h2>
                <span class="sh-key"><span><i class="k-work"></i>Working</span><span><i class="k-brk"></i>On a break</span><span><i class="k-idle"></i>Idle</span>${M.slots.some((s) => s.pl) ? html`<span><i class="k-plan"></i>Planned, not there</span>` : ''}</span></div>
                ${staffChart(M)}
                <div class="sh-lane" data-k="lane">${placeMarkers(M, markersOf(M, ev)).map((g) => g.one
                  ? html`<button type="button" class="sh-pin c-${g.c}" data-ev="${g.e.n}" style="left:${g.left}" data-act="sh-person" data-id="${g.e.who}" aria-label="${g.e.n}. ${g.e.label}" title="${g.e.label}">${g.e.n}</button>`
                  : html`<button type="button" class="sh-pin sh-cl c-${g.c}" data-evs="${g.items.map((e) => e.n).join(',')}" style="left:${g.left}" data-act="sh-evwin" data-v="${g.from},${g.to}" aria-label="${g.items.length} moments: ${g.items.map((e) => e.short).join('; ')}. Show only these" title="${g.items.map((e) => `${M.clock(e.at)} ${e.short}`).join('\n')}">+${g.items.length}</button>`)}</div>
                <div class="sh-ticks">${axisTicks(M.win, M.ds, M.nowIn ? M.nowRel : null)}${M.nowIn ? nowTag(X(M.nowRel)) : ''}</div>
              </div></div>
            ${standout(M, ev)}` : ''}
          </section>`,
      nudges: isToday && d.idle ? nudgeBoard(d.idle) : '',
      people: html`<section class="panel sh-people" data-k="people" aria-labelledby="sh-ph">
            <header class="sh-ph"><h2 id="sh-ph">${atS ? `Everyone at ${M.clock(atS.a)}` : isToday ? 'Everyone, right now' : 'Everyone'}</h2>
              <div class="sh-fl" role="group" aria-label="Show">${FILTERS.filter(([f]) => f === 'all' || f === 'working' || counts[f]).map(([f, l]) => html`<button type="button" class="sh-chip${ui.filter === f ? ' on' : ''}" data-act="sh-f" data-f="${f}" aria-pressed="${ui.filter === f}">${l}<span>${counts[f]}</span></button>`)}</div>
              ${tracked.length > 8 ? findBox(q) : ''}</header>
            ${!n ? empty('Nobody to show yet', html`Add people on the <a href="#/people">People</a> page.`) : !shown.length ? (q.get('find') ? noMatch(q) : html`<p class="sh-none">Nobody ${ui.filter === 'all' ? 'tracked' : LABEL[ui.filter].toLowerCase()} ${atS ? 'then' : isToday ? 'right now' : 'that day'}.</p>`) : html`
            <div class="sh-axrow" aria-hidden="true"><span></span><span class="sh-ticks">${axisTicks(M.win, M.ds, M.nowIn ? M.nowRel : null)}${M.nowIn ? nowTag(X(M.nowRel)) : ''}</span><span></span></div>
            <div class="sh-rows" role="list">${shown.slice(0, cap).map((r) => { const m = r.p.m; return html`<div class="sh-row" role="listitem" data-k="m${m.user_id}">
              <button type="button" class="sh-rowb" data-act="sh-person" data-id="${m.user_id}" aria-label="${m.name}, ${LABEL[r.st]}. Open their shift"></button>
              <span class="sh-who">${avatarOf(m, RING[r.st])}<span class="sh-nm"><b>${m.name}${zoneBadge(m)}</b><small class="st-${r.st}">${line(r)}</small></span></span>
              <span class="sh-rb">${ribbon(r.p.segs, M.win, { nowMin: M.nowIn ? M.nowRel : null, shift: r.p.plan, ds: M.ds })}${atS ? html`<b class="sh-scrub" style="left:${X(atS.a + 5)}"></b>` : ''}</span>
              <span class="sh-num"><b class="num">${dur(m.worked_secs)}</b><small class="${m.activity_pct != null && m.activity_pct < 35 ? 'bad' : ''}">${m.activity_pct == null ? 'No activity' : `${m.activity_pct}% activity`}</small></span></div>`; })}</div>
            ${shown.length > cap ? html`<p class="sh-more"><span class="muted small">Showing ${cap} of ${shown.length}</span><button class="btn sm" type="button" data-act="q" ${raw(qAttr('n', String(cap + LIST_PAGE)))}>Show more</button></p>` : ''}`}
            ${rest.length ? html`<p class="sh-rest"><span>${isToday ? 'Not working today' : 'Not working that day'}:</span>${rest.map((r) => html`<button type="button" class="sh-tag" data-act="sh-person" data-id="${r.p.m.user_id}">${r.p.m.name}<small>${LABEL[r.p.g].toLowerCase()}</small></button>`)}</p>` : ''}
          </section>`,
      needs: html`<section class="panel sh-needs" data-k="needs" aria-labelledby="sh-nh"><header><h2 id="sh-nh">${needN ? (needN === 1 ? '1 thing needs you' : `${needN} things need you`) : 'Needs you'}</h2>${needN > 6 ? html`<small>Grouped by reason</small>` : needs.length > 1 ? html`<small>Oldest first</small>` : ''}</header>
            ${needs.length ? (needN > 6 ? needGroups(needs, d.day) : html`<div class="sh-nlist">${needs.map((x) => needCard(x, d.day))}</div>`) : html`<p class="sh-calm">${icon('check')}Nothing needs you ${isToday ? 'right now' : 'for that day'}.</p>`}</section>`,
      shots: html`<section class="panel sh-shots" data-k="shots" aria-labelledby="sh-sh"><header><h2 id="sh-sh">Latest screenshots</h2><a href="#/screenshots${isToday ? '' : `?day=${d.day}`}">See all ${k.shots}</a></header>
            ${(d.recent_shots || []).length ? html`<div class="sh-sgrid">${d.recent_shots.map((s) => html`<a data-k="rs${s.id}" href="#/screenshots?user=${s.user_id}${isToday ? '' : `&day=${d.day}`}" title="${s.user_name}, ${relTime(s.taken_at)}">${s.privacy === 'full' ? html`<span class="sh-priv">${icon('lock')}</span>` : html`<img data-shot="${s.id}" alt="Screenshot by ${s.user_name}" decoding="async">`}<span>${first(s.user_name)} · ${relTime(s.taken_at)}</span></a>`)}</div>`
              : html`<p class="sh-calm muted">${S.settings.shots_per_10 === 0 ? 'Screenshots are off.' : 'They show here once someone is working.'}</p>`}</section>`,
      week: html`<section class="panel sh-week" data-k="week" aria-labelledby="sh-wh"><header><h2 id="sh-wh">Last 7 days</h2><small>${hoursText(week.reduce((a, t) => a + t.worked_secs, 0))} worked</small></header>
            <div class="sh-wbars" role="img" aria-label="Hours worked each day: ${week.map((t) => `${dayShort(t.day)} ${hoursText(t.worked_secs)}`).join(', ')}">${week.map((t, i) => html`<span class="${t.day === d.day ? 'on' : ''}"><i style="height:${Math.max(4, Math.round((100 * t.worked_secs) / wmax))}%;animation-delay:${0.2 + i * 0.05}s"></i><small>${t.day === d.day ? (isToday ? 'Today' : dayShort(t.day).split(',')[0]) : dayShort(t.day).split(',')[0]}</small></span>`)}</div></section>`,
    };
    const L = layoutOf('team', TEAM_SECS);
    return html`
      <div class="page-h sh-page-h"><div><h1>${title}</h1><p class="sub">${isToday ? html`<i class="sh-live" aria-hidden="true"></i>Live · ` : ''}${dayLong(d.day)} · ${plural(n, 'person', 'people')}</p></div>
        <div class="tools">${S.me.fun_mode && isToday ? html`<a class="btn gm-go" href="#/">Back to god mode</a>` : ''}${teamSelect(q.get('team'))}${dayNav(d.day, companyToday())}${custBtn()}${boostTop(d, isToday)}</div></div>
      <div class="sh-grid" data-k="shgrid">
        <div class="sh-main">${L.shown('main').map((k) => SEC[k] || '')}</div>
        <aside class="sh-rail" aria-label="Needs you and more">${L.shown('side').map((k) => SEC[k] || '')}</aside>
      </div>
      ${ui.sel != null ? drawer(M, d) : ''}`;
  },
};

// the sections of Today's shift; each person can hide or move the ones that aren't locked
const TEAM_SECS = [
  { k: 'hero', t: 'The shift so far', s: 'Headline, numbers and the shift chart', col: 'main' },
  { k: 'nudges', t: 'Idle nudges', s: 'People idle while their timer runs', col: 'main' },
  { k: 'people', t: 'Everyone, right now', s: 'Each person’s status and day', col: 'main', lock: true },
  { k: 'needs', t: 'Things need you', s: 'What is waiting on you', col: 'side', lock: true },
  { k: 'shots', t: 'Latest screenshots', s: 'The newest few', col: 'side' },
  { k: 'week', t: 'Last 7 days', s: 'Hours worked each day', col: 'side' },
];
const custBtn = (pg = 'team') => html`<button type="button" class="btn icon dz-open" data-act="dz-open" data-pg="${pg}" aria-haspopup="dialog" aria-label="Customize this page" title="Customize this page">${icon('sliders')}${layoutOf(pg, pg === 'team' ? TEAM_SECS : meSecs()).changed ? html`<i class="dz-dot" aria-label="(changed)"></i>` : ''}</button>`;
actions['dz-open'] = (el) => {
  const pg = el.dataset.pg;
  if (pg === 'team') openCustomize('team', TEAM_SECS, () => redraw(), el);
  else openCustomize('me', meSecs(), () => meRedraw(), el);
};

// "of 72h planned, 10h 20m behind": hours against the plan in hours, never a bare percentage
function planWord(workedSecs, plannedMin, what) {
  if (!plannedMin) return '';
  const d = workedSecs / 60 - plannedMin;
  return `, of ${dur(plannedMin * 60)} ${what}${Math.abs(d) < 15 ? '' : ` (${dur(Math.abs(d) * 60)} ${d > 0 ? 'ahead' : 'behind'})`}`;
}

// the owner's boost, at the top of the page: the button and whether one went out this shift
function boostTop(d, isToday) {
  if (S.me.role !== 'owner' || !isToday || !d.boost) return '';
  const b = d.boost.last, sent = b && nowMs() - Date.parse(b.created_at) < 14 * 3600000;
  return html`<span class="boost-top"><button type="button" class="bt-go" data-act="boost-open">${icon('rocket')}Boost the team</button><span class="bt-st${sent ? ' sent' : ''}">${sent ? `Sent ${relTime(b.created_at)}` : 'Not sent this shift'}</span></span>`;
}

// ---------- what a click on the manager page does
let opener = null;
actions['sh-at'] = (el) => { const i = Number(el.dataset.i); ui.at = ui.at === i ? null : i; redraw(); };
actions['sh-evmode'] = (el) => { ui.evMode = el.dataset.v; ui.evN = 10; redraw(); };
actions['sh-evkind'] = (el) => { ui.evKind = el.dataset.v || null; redraw(); };
actions['sh-evwin'] = (el) => { ui.evWin = el.dataset.v ? el.dataset.v.split(',').map(Number) : null; if (ui.evWin) ui.evMode = 'time'; redraw(); };
actions['sh-evteam'] = (el) => { ui.evTeams.add(el.dataset.v); redraw(); };
actions['sh-evall'] = () => { ui.evAll = true; redraw(); };
actions['sh-evn'] = () => { ui.evN += 10; redraw(); };
actions['sh-evclear'] = () => { ui.evKind = null; ui.evWin = null; ui.evFind = ''; redraw(); };
actions['sh-f'] = (el) => { ui.filter = el.dataset.f; ui.picked = true; redraw(); };
actions['sh-person'] = (el) => { if (closing) { clearTimeout(closing); closing = null; const w = here && here.root.querySelector('.sh-dwrap'); if (w) w.classList.remove('closing'); } if (!el.closest('.sh-drawer')) opener = el; ui.sel = Number(el.dataset.id); redraw('.sh-drawer'); if (here) { const mm = (here.data.members || []).find((x) => x.user_id === ui.sel); loadDetail(ui.sel, (mm && mm.day) || here.data.day); } };
// the drawer leaves the way it came in: slides back out to the right while the page behind fades back
let closing = null;
actions['sh-close'] = () => {
  const wrap = here && here.root.isConnected ? here.root.querySelector('.sh-dwrap') : null;
  const done = () => { closing = null; ui.sel = null; redraw(); if (opener && opener.isConnected) opener.focus({ preventScroll: true }); };
  if (closing) return;
  let still = false; try { still = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch {}
  if (!wrap || still) return done();
  wrap.classList.add('closing');
  closing = setTimeout(done, 220);
};
actions['sh-hide'] = (el) => {
  const key = el.dataset.k, card = el.closest('.sh-need');
  const done = () => { ui.hidden.add(key); redraw(); undoToast('Hidden for now', () => { ui.hidden.delete(key); redraw(); }); };
  if (card && !matchMedia('(prefers-reduced-motion: reduce)').matches) { card.classList.add('leaving'); setTimeout(done, 280); } else done();
};
function undoToast(text, undo) {
  const box = document.getElementById('toasts'); if (!box) return;
  const el = document.createElement('div'); el.className = 'toast sh-undo'; el.setAttribute('role', 'status');
  el.innerHTML = `<span></span><button type="button">Undo</button>`; el.firstChild.textContent = text;
  el.querySelector('button').addEventListener('click', () => { el.remove(); undo(); });
  box.appendChild(el); setTimeout(() => el.remove(), 5000);
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.sel != null && here && here.root.isConnected && here.root.querySelector('.sh-drawer')) { e.preventDefault(); actions['sh-close'](); }
  if (e.key === 'Tab' && ui.sel != null && here && here.root.isConnected) {
    const dr = here.root.querySelector('.sh-drawer'); if (!dr) return;
    const f = [...dr.querySelectorAll('a[href], button:not([disabled])')]; if (!f.length) return;
    if (e.shiftKey && (document.activeElement === f[0] || document.activeElement === dr)) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});
// row click / Enter navigates (other pages use this too)
actions.go = (el) => { location.hash = el.dataset.href; };
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr[data-act="go"], .ptile[data-act="go"]')) { e.preventDefault(); location.hash = e.target.dataset.href; }
});

function myTasks(sum) {
  if (!sum.next.length) return empty('Nothing assigned to you', html`<a href="#/tasks">Add a task</a> to keep track of your own work.`);
  return html`<ul class="blist">${sum.next.slice(0, 6).map((t) => html`<li data-k="t${t.id}" class="clickable" data-act="open-task" data-id="${t.id}" tabindex="0"><i class="dotbox" style="background:${t.overdue ? 'var(--bad)' : t.due_today ? 'var(--brk)' : 'var(--line)'}"></i>
    <span class="what">${t.title}</span><span class="len">${dueChip(t)}</span><span class="when">${t.project || 'No project'}${t.status === 'in_progress' ? ' · in progress' : ''}${t.review_rounds && t.status === 'in_progress' ? ' · changes requested' : ''}</span></li>`)}</ul>`;
}

// ================= employee =================
// the sections of Your shift: the timer and the day stay at the top; the rest can be hidden or moved
const ME_SECS_ALL = [
  { k: 'mine', t: 'Your shift so far', s: 'Timer, hours and your day', lock: true },
  { k: 'hr', t: 'People and pay', s: 'What waits on HR', hr: true },
  { k: 'up', t: 'Up next', s: 'Your next tasks' },
  { k: 'mweek', t: 'Last 7 days', s: 'Hours worked each day' },
  { k: 'rec', t: 'Your record', s: 'On time, approvals, attendance, time off' },
  { k: 'team', t: 'Everyone, right now', s: 'Who else is working' },
  { k: 'myshots', t: 'Your screenshots', s: 'The latest from today' },
];
const meSecs = () => ME_SECS_ALL.filter((d) => (!d.hr || (S.me && S.me.hr)) && !(d.k === 'myshots' && S.me && S.me.capabilities && S.me.capabilities.hide_shots && S.me.role !== 'owner' && S.me.role !== 'manager'));
let meHere = null;
function meRedraw() {
  if (!meHere || !meHere.root.isConnected) return;
  morph(meHere.root, mePage.render(meHere.data).toString());
  hydrateImages(meHere.root); tickClocks(meHere.root);
}
// draw the sections in the person's order; Up next keeps Last 7 days and the record beside it when they follow it
function meBlocks(B) {
  const keys = layoutOf('me', meSecs()).shown().filter((k) => k !== 'mine' && B[k]);
  const out = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === 'up') {
      const side = [];
      while (['mweek', 'rec'].includes(keys[i + 1])) side.push(B[keys[++i]]);
      out.push(side.length ? html`<div class="sh-mrow">${B.up}<div class="sh-side">${side}</div></div>` : html`<div class="sh-mrow one">${B.up}</div>`);
    } else if (k === 'mweek' || k === 'rec') {
      const run = [B[k]];
      while (['mweek', 'rec'].includes(keys[i + 1])) run.push(B[keys[++i]]);
      out.push(html`<div class="sh-mrow two">${run}</div>`);
    } else out.push(B[k]);
  }
  return out;
}
const TASK_C = ['var(--work-ink)', 'var(--brass-light)', 'var(--blue-dark)', 'var(--late-ink)'];
export const mePage = {
  title: 'Your shift',
  async load(q) {
    const day = q.get('day') || undefined;
    const d = await get(`/api/dashboard/me${qs({ day })}`);
    const [shots, tasks, team, hr, fun] = await Promise.all([get(`/api/screenshots${qs({ day: d.day, user_id: 'me' })}`), get('/api/tasks/summary'), get('/api/team/now').catch(() => null), S.me.hr ? get('/api/hr/overview').catch(() => null) : null, null /* god mode has its own home page now; this is the normal view */]);
    return { d, shots, tasks, team, hr, fun };
  },
  after(root, data) {
    meHere = { root, data };
    if (!data.fun) return;
    funWatch(data.fun);
    if (data.fun.intro) godIntro(data.fun);
  },
  render({ d, shots, tasks, team, hr, fun }) {
    const k = d.kpis, tz = d.user.tz_offset_min, ds = d.user.day_start_min || 0, today = todayIn(tz - ds), isToday = d.day === today;
    const clock = clockOf(ds);
    const shift = relRange(d.user.shift_start || S.me.shift_start, d.user.shift_end || S.me.shift_end, ds), brk = relRange(d.user.break_start, d.user.break_end, ds);
    const lv = d.live || { state: 'offline' }, att = d.attendance, segs = d.today.segs;
    const win = axisWin([segs], shift, ds), [lo, hi] = win, span = hi - lo, X = pct(lo, span);
    const nowRel = isToday ? rel(minOfDayIn(tz), ds) : null, nowIn = nowRel != null && nowRel >= lo && nowRel <= hi;
    setShots(shots);
    const god = fun && isToday;
    // someone who doesn't track time (often the owner) isn't expected to work hours: no shift, no target
    if (!S.me.tracks_time && !god && !d.today.worked_secs && !(d.trend || []).some((t) => t.worked_secs)) {
      return html`
      <div class="page-h"><div><h1>Your day</h1><p class="sub">${dayLong(d.day)} · ${tzShort(d.user.tz_name, tz)}</p></div></div>
      <section class="panel"><div class="body"><p><b style="font-size:17px">You don’t track time</b></p><p class="muted">Nobody expects hours from you, and nothing about you shows as late or absent. If you want to track your own time, open the Staffwarden desktop app and press <b>Start</b>; it turns on from then.</p>${S.me.role !== 'employee' ? html`<p class="mt"><a class="btn sm" href="#/">See your team’s day</a></p>` : ''}</div></section>
      ${hr ? hrPanel(hr) : ''}
      ${isToday ? teamNow(team) : ''}
      <section class="panel flush"><header><h2>My tasks</h2><a href="#/tasks">All tasks</a></header><div class="body">${myTasks(tasks)}</div></section>`;
    }
    // the line at the top: what the timer is doing right now
    const shotsN = S.me.shots_per_10 ?? S.settings.shots_per_10;
    const on = lv.task || lv.project;
    let status;
    if (!isToday) status = html`<span class="sh-status">${att.first_in ? `Started ${tod(att.first_in, tz)}${att.last_out ? `, stopped ${tod(att.last_out, tz)}` : ''}` : 'No time tracked that day'}</span>`;
    else if (lv.state === 'working') status = html`<span class="sh-status st-working"><i></i>Timer running${on ? html` on <b>${on}</b>` : ''} · <span class="num" data-since="${lv.since}"></span></span>`;
    else if (lv.state === 'break') status = html`<span class="sh-status st-break"><i></i>On a ${brkName(lv.reason).toLowerCase()} · <span class="num" data-since="${lv.since}"></span>. Not counted as work, no screenshots.</span>`;
    else if (lv.state === 'idle') status = html`<span class="sh-status st-idle"><i></i>${lv.counted ? 'You seem to be away. The timer is still running; no screenshots until you’re back' : 'Paused: no keyboard or mouse'} · <span class="num" data-since="${lv.since}"></span></span>`;
    else if (lv.state === 'no_signal') status = html`<span class="sh-status st-no_signal"><i></i>We can’t reach your timer. Last heard ${tod(lv.last_seen_at, tz)}; open the desktop app and check your connection.</span>`;
    else status = html`<span class="sh-status st-off"><i></i>Your timer is off. Open the Staffwarden desktop app and press <b>Start</b>.</span>`;
    // the sentence: pace against the plan, how the day started, the break still to come
    const expected = shift && isToday ? Math.max(0, Math.min(shift[1], nowRel) - shift[0]) : 0;
    const bits = [];
    // two figures, never one blended: done against the day's target, then ahead or behind where they'd be by now
    if (isToday && expected > 30) { const due = expected * (k.daily_target_secs / 60 / Math.max(1, shift[1] - shift[0])), diff = k.worked_secs / 60 - due; bits.push(`${dur(k.worked_secs)} of your ${dur(k.daily_target_secs)} today.`, Math.abs(diff) < 15 ? `On pace: ${dur(due * 60)} was due by now.` : diff > 0 ? `${dur(diff * 60)} ahead of where you’d be by now.` : `${dur(-diff * 60)} behind where you’d be by now.`); }
    if (att.first_in) bits.push(att.late_by_min ? `You started at ${tod(att.first_in, tz)}, ${dur(att.late_by_min * 60)} late.` : `You started on time at ${tod(att.first_in, tz)}.`);
    if (isToday && brk && nowRel < brk[0]) bits.push(`Your planned break is at ${clock(brk[0])}.`);
    if (!bits.length) bits.push(shift ? `Your shift ${isToday ? 'is' : 'was'} ${clock(shift[0])} to ${clock(shift[1])}.` : `Your target is ${dur(k.daily_target_secs)}.`);
    const tiles = [
      // breaks are off for this person (a company rule): no tile to explain, unless the day has some anyway
      ...(S.me && S.me.capabilities && S.me.capabilities.no_breaks && !k.break_secs ? [] : [{ l: 'Breaks', v: dur(k.break_secs), f: k.break_count ? plural(k.break_count, 'break') : isToday ? 'None yet' : 'None' }]),
      { l: 'Activity', v: pctText(k.activity_pct), f: 'Keyboard and mouse' },
      isToday && shift && nowRel < shift[1] ? { l: 'Left in shift', v: dur((shift[1] - Math.max(nowRel, shift[0])) * 60), f: `Ends ${clock(shift[1])}` } : { l: 'This week', v: dur(k.week_secs), f: `of ${hoursText(k.week_target_secs)}` },
    ];
    // where the time went: each task's stretches of real work (breaks and idle cut out), biggest first
    const work = segs.filter((s) => s[2] === 'w');
    const byTask = new Map();
    for (const [s0, e0, label] of d.today.spans || []) for (const [a, b] of work) { const s = Math.max(s0, a), e = Math.min(e0, b); if (e > s) { const t = byTask.get(label) || { label, mins: 0, parts: [] }; t.mins += e - s; t.parts.push([s, e]); byTask.set(label, t); } }
    let rows = [...byTask.values()].sort((a, b) => b.mins - a.mins);
    if (rows.length > 4) { const other = { label: `${rows.length - 3} more`, mins: 0, parts: [] }; for (const r of rows.slice(3)) { other.mins += r.mins; other.parts.push(...r.parts); } rows = [...rows.slice(0, 3), other]; }
    const week = d.trend || [], wmax = Math.max(1, ...week.map((t) => Math.max(t.worked_secs, t.expected_secs || 0)));
    const target = week.find((t) => t.expected_secs)?.expected_secs || 0;
    const recent = shots.slice(-4), base = shots.length - recent.length;
    const next = tasks.next.slice(0, 5);
    return html`
      ${god ? godBand(fun, d) : ''}${god ? godPanels(fun, d) : ''}
      ${god ? '' : html`<div class="page-h sh-page-h"><div><h1>${isToday ? 'Your shift' : `Your shift on ${dayShort(d.day)}`}</h1><p class="sub">${dayLong(d.day)} · ${shift ? `${short(clock(shift[0]))} to ${short(clock(shift[1]))} · ` : ''}${tzShort(d.user.tz_name, tz)}</p></div>
        <div class="tools">${dayNav(d.day, today)}${custBtn('me')}</div></div>`}
      ${S.me.policy_changes && S.me.policy_changes.reaccept ? html`<div class="banner warn"><span><b>What Staffwarden captures has changed.</b> Read what changed and agree before your next start.</span><a class="btn sm" href="#/profile">See what changed</a></div>` : ''}
      <section class="panel sh-hero sh-mine" data-k="mine" aria-label="Your shift so far">
        <div class="sh-top"><div class="sh-say">${status}<b class="sh-big">${dur(k.worked_secs)} worked</b><span>${bits.join(' ')}</span></div>
          <div class="sh-tiles">${tiles.map((t) => html`<div class="sh-tile"><span>${t.l}</span><b class="num">${t.v}</b><small>${t.f}</small></div>`)}</div></div>
        <div class="sh-mgrid">
          <span class="sh-ml"><b>Your shift</b></span>
          <span class="sh-mbar">${shift ? html`<i class="plan" style="left:${X(shift[0])};width:calc(${X(shift[1])} - ${X(shift[0])})" title="Planned ${clock(shift[0])} to ${clock(shift[1])}"></i>` : ''}${brk ? html`<i class="sbrk" style="left:${X(brk[0])};width:calc(${X(brk[1])} - ${X(brk[0])})" title="Planned break ${clock(brk[0])} to ${clock(brk[1])}"></i>` : ''}
            <span class="sh-segs">${segs.map(([s, e, t]) => (e > lo && s < hi ? html`<i class="g-${t}" style="left:${X(s)};width:calc(${X(e)} - ${X(s)})" title="${{ w: 'Working', b: 'Break', i: 'Idle', o: 'Away' }[t] || t} ${clock(s)} to ${clock(e)}"></i>` : ''))}</span>
            ${nowIn ? html`<b class="sh-now" style="left:${X(nowRel)}"></b>` : ''}</span>
          ${rows.map((r, i) => html`<span class="sh-ml" title="${r.label}">${r.label}<small>${dur(r.mins * 60)}</small></span>
            <span class="sh-tbar">${r.parts.map(([s, e]) => html`<i style="left:${X(s)};width:calc(${X(e)} - ${X(s)});background:${TASK_C[i]}"></i>`)}${nowIn ? html`<b class="sh-now thin" style="left:${X(nowRel)}"></b>` : ''}</span>`)}
          <span></span><span class="sh-ticks">${axisTicks(win, ds, nowIn ? nowRel : null)}${nowIn ? nowTag(X(nowRel)) : ''}</span>
        </div>
        <p class="sh-foot">${rows.length ? 'The rows under your shift show when you worked on each task. ' : ''}${shotsN === 0 ? 'Screenshots are off for you.' : `Screenshots: ${shotsWords(shotsN, S.me.shots_window ?? S.settings.shots_window)} while the timer runs, never on a break.`} ${shots.length ? html`<a href="#/screenshots?day=${d.day}">See your ${shots.length} from ${isToday ? 'today' : 'that day'}</a>` : ''}</p>
      </section>
      ${meBlocks({ hr: hr ? hrPanel(hr) : '', up: html`<section class="panel sh-up" data-k="up" aria-labelledby="sh-uh"><header><h2 id="sh-uh">Up next</h2><a href="#/tasks">All your tasks</a></header>
          ${next.length ? html`<ul class="v5-tlist">${next.map((t) => taskRow(t))}</ul>` : empty('Nothing assigned to you', html`<a href="#/tasks">Add a task</a> to keep track of your own work.`)}</section>`, mweek: html`<section class="panel sh-week" data-k="mweek" aria-labelledby="sh-mw"><header><h2 id="sh-mw">Last 7 days</h2><small>${dur(k.week_secs)} this week of ${hoursText(k.week_target_secs)}</small></header>
            <div class="sh-wbars${target ? ' has-t' : ''}" role="img" aria-label="Hours worked each day: ${week.map((t) => `${dayShort(t.day)} ${hoursText(t.worked_secs)}`).join(', ')}" style="--t:${target ? Math.round((100 * target) / wmax) : 0}%">${week.map((t, i) => html`<span class="${t.day === d.day ? 'on' : ''}"><i style="height:${Math.max(4, Math.round((100 * t.worked_secs) / wmax))}%;animation-delay:${0.2 + i * 0.05}s"></i><small>${t.day === d.day && isToday ? 'Today' : dayShort(t.day).split(',')[0]}</small></span>`)}</div></section>`, rec: html`<section class="panel sh-rec" data-k="rec" aria-label="Your record"><dl>
            <div><dt>On time</dt><dd>${plural(k.on_time_streak, 'day')} in a row</dd></div>
            <div><dt>Approved first time</dt><dd>${pctText(k.tasks.accuracy_pct)} <small>last 30 days</small></dd></div>
            <div><dt>Attendance</dt><dd>${pctText(k.attendance_30)} <small>last 30 days</small></dd></div>
            <div><dt>Paid time off left</dt><dd>${plural(k.leave_left, 'day')} <small>this month</small></dd></div></dl></section>`, team: isToday ? teamNow(team) : '', myshots: html`<section class="panel sh-myshots" data-k="myshots"><header><h2>Your screenshots</h2><a href="#/screenshots?day=${d.day}">See all ${shots.length}</a></header><div class="body">
        ${recent.length ? html`<div class="shots" style="margin-bottom:0">${recent.map((s, i) => shotTile(s, base + i))}</div><p class="small muted mt">Only you and your managers can see these. You can open any of them and delete it.</p>` : empty('No screenshots yet', 'They appear here a minute after they are taken, only while your timer is running.')}</div></section>` })}`;
  },
};

// the list and the chart point at each other: a row lights its marker, a marker its row
const evLight = (on, el) => {
  const ns = el ? (el.dataset.ev ? [el.dataset.ev] : (el.dataset.evs || '').split(',')) : [];
  for (const x of document.querySelectorAll('.sh-hl')) x.classList.remove('sh-hl');
  if (!on) return;
  for (const n of ns) for (const x of document.querySelectorAll(`.sh-lane [data-ev="${n}"], .sh-so [data-ev="${n}"]`)) x.classList.add('sh-hl');
  for (const x of document.querySelectorAll('.sh-lane .sh-cl')) if (ns.some((n) => x.dataset.evs.split(',').includes(n))) x.classList.add('sh-hl');
  if (el && el.classList.contains('sh-cl')) for (const n of el.dataset.evs.split(',')) for (const x of document.querySelectorAll(`.sh-so [data-ev="${n}"]`)) x.classList.add('sh-hl');
};
document.addEventListener('mouseover', (e) => { const el = e.target.closest && e.target.closest('.sh-lane .sh-pin, .sh-so .sh-evr'); if (el) evLight(true, el); });
document.addEventListener('mouseout', (e) => { const el = e.target.closest && e.target.closest('.sh-lane .sh-pin, .sh-so .sh-evr'); if (el && !el.contains(e.relatedTarget)) evLight(false); });
document.addEventListener('input', (e) => { if (e.target.matches && e.target.matches('[data-sh-find]')) { ui.evFind = e.target.value; ui.evAll = false; redraw('[data-sh-find]'); } });
