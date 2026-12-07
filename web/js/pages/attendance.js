import { html, raw, icon, initials, avColor, dur, pctText, dayNum, dow, addDays, monthKey, monthStart, monthEnd, addMonths, monthLabel, todayIn, tod, hhmmText, plural, LEAVE_KIND, eachDay, dayLong, weekDays } from '../util.js';
import { get, post, qs } from '../api.js';
import { S, actions, openModal, toast, errMsg, ring, kpis, person, empty, qAttr, dateNav, toneFor, tag, meter, findPeople, findBox, longList, noMatch } from '../ui.js';
import { isMgr, loadPeople, select, teamSelect, dayNav, companyToday, myToday, withZone } from '../parts.js';

// One word or phrase per status, the same everywhere on this page.
function statusTag(c) {
  switch (c.status) {
    case 'present': return c.running ? tag('working', 'On time, working') : tag('present', 'On time');
    case 'late': return tag('late', c.late_by_min ? `Late by ${lateText(c.late_by_min)}` : 'Late');
    case 'absent': return tag('absent', 'Absent');
    case 'not_started': return tag('not_started', c.by_check_in ? 'Not checked in' : 'Not started');
    case 'leave': return tag('leave', c.leave_kind ? LEAVE_KIND[c.leave_kind] || 'Time off' : 'Time off');
    case 'holiday': return tag('holiday', c.holiday || 'Holiday');
    case 'upcoming': return tag('off', 'Shift not started');
    case 'before': return tag('off', 'Not joined yet');
    default: return tag('off', c.extra ? 'Extra day' : 'Day off');
  }
}
const lateText = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`);
// Problems first, so a manager sees who needs attention without scrolling.
const ORDER = { absent: 0, not_started: 1, late: 2, present: 3, leave: 4, holiday: 5, upcoming: 6, off: 7, before: 8 };
const shiftOf = (id) => { const p = (S.people || []).find((x) => x.id === id); const e = p && p.effective; return e ? `${hhmmText(e.shift_start)} to ${hhmmText(e.shift_end)}` : ''; };

export default {
  title: 'Attendance',
  async load(q) {
    const mgr = isMgr();
    const tz = mgr ? S.settings.tz_offset_min : S.me.tz_offset_min;
    const today = mgr ? companyToday() : myToday();
    const view = mgr ? (q.get('view') === 'month' ? 'month' : 'day') : 'month';
    let who = 'me';
    if (mgr) { await loadPeople(); who = q.get('user') || 'all'; }
    const day = view === 'day' ? (q.get('day') && q.get('day') <= today ? q.get('day') : today) : null;
    const month = view === 'month' ? (q.get('month') || monthKey(today)) : null;
    const from = day || monthStart(month), to = day || monthEnd(month);
    const scope = { user_id: who === 'all' ? undefined : who, team_id: who === 'all' ? q.get('team') : undefined };
    const [g, teams, mg] = await Promise.all([
      get(`/api/attendance${qs({ from, to, ...scope })}`),
      mgr ? get('/api/teams') : Promise.resolve([]),
      // the day view also shows its month so far, as a small calendar and a summary
      view === 'day' && who === 'all' ? get(`/api/attendance${qs({ from: monthStart(monthKey(day)), to: day, ...scope })}`).catch(() => null) : null,
    ]);
    S.teams = teams;
    return { g, mg, view, day, month, who, today };
  },

  render(d, q) {
    const mgr = isMgr();
    const tools = html`
      ${mgr ? html`<div class="seg" role="group" aria-label="View">${[['day', 'Day'], ['month', 'Month']].map(([v, t]) => html`<button type="button" data-act="q" ${raw(qAttr('view', v === 'day' ? '' : v))} aria-pressed="${String(d.view === v)}">${t}</button>`)}</div>
        ${select({ q: 'user', value: d.who, label: 'Person', options: [['all', 'Everyone'], ...S.people.map((p) => [p.id, p.name])] })}
        ${d.who === 'all' ? teamSelect(q.get('team')) : ''}` : ''}
      ${d.view === 'day' ? dayNav(d.day, d.today) : monthNav(d.month, d.today)}`;
    const sub = d.view === 'day' ? dayLong(d.day) : mgr && d.who === 'all' ? `${monthLabel(d.month)}, ${plural(d.g.rows.length, 'person', 'people')}` : monthLabel(d.month);
    const body = d.view === 'day' ? dayView(d, q) : d.who === 'all' ? monthTable(d, q) : monthCalendar(d);
    return html`
      <div class="page-h"><div><h1>Attendance</h1><p class="sub">${sub}</p></div><div class="tools">${tools}</div></div>
      ${body}
      ${(d.g && d.g.rows || []).some((r) => Object.values(r.cells || {}).some((c) => c && c.by_check_in))
        ? html`<p class="small muted foot-note">Attendance comes from check-ins in the desktop app. On time means checking in within ${S.settings.grace_min} minutes of the shift start. Absent means a working day with no check-in and no approved time off, even if the timer ran. Worked is still the timer’s.</p>`
        : html`<p class="small muted foot-note">On time means the first start of the day was within ${S.settings.grace_min} minutes of the shift start. Absent means a working day with no tracked time and no approved time off.</p>`}`;
  },
};

function monthNav(month, today) {
  const now = monthKey(today);
  return dateNav({ label: monthLabel(month), prevQ: qAttr('month', addMonths(month, -1)), nextQ: qAttr('month', addMonths(month, 1)), nextDisabled: month >= now, todayQ: qAttr('month', ''), todayShown: month !== now });
}

// the check-in and check-out cells: where it was made, made by itself, added by a manager; and for a manager, a way
// to add a missed one or fix one (it opens a small dialog; the row itself still opens the person's day)
const hm24 = (iso, tz) => { const m = ((Math.floor(Date.parse(iso) / 60000) + (tz || 0)) % 1440 + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const canFixCk = () => isMgr() || !!(S.me && S.me.hr);
function ckCells(r, c, day, today) {
  const k = c.check_in;
  const fix = canFixCk() && r.user_id !== S.me.id && ['absent', 'not_started', 'present', 'late'].includes(c.status)
    ? html`<button type="button" class="linkbtn at-ckfix" data-act="ck-set" data-u="${r.user_id}" data-n="${r.name}" data-d="${day}" data-in="${k ? hm24(k.in_at, r.tz_offset_min) : ''}" data-out="${k && k.out_at && !k.out_auto ? hm24(k.out_at, r.tz_offset_min) : ''}">${k ? 'Change' : 'Add'}</button>` : '';
  const inTxt = k ? html`${tod(k.in_at, r.tz_offset_min)}${k.via === 'remote' ? html`<span class="muted"> · remote</span>` : ''}${k.added_by ? html`<span class="muted" title="Added by ${k.added_by}"> · added</span>` : ''}` : (fix ? '' : html`<span class="faint">–</span>`);
  const outTxt = k && k.out_at ? html`${tod(k.out_at, r.tz_offset_min)}${k.out_auto ? html`<span class="muted"> · by itself</span>` : ''}` : k && day === today ? html`<span class="muted">Checked in</span>` : html`<span class="faint">–</span>`;
  return html`<td class="num">${inTxt} ${fix}</td><td class="num">${outTxt}</td>`;
}

// ---------- one day, everyone: who came in, when, and who didn't ----------
function dayView({ g, mg, day, today }, q) {
  const rows = g.rows.map((r) => ({ r, c: r.cells[day] })).sort((a, b) => (ORDER[a.c.status] ?? 9) - (ORDER[b.c.status] ?? 9) || a.r.name.localeCompare(b.r.name));
  const n = (s) => rows.filter((x) => s.includes(x.c.status)).length;
  const came = n(['present', 'late']), absent = n(['absent']), waiting = n(['not_started']);
  // the company's attendance comes from check-ins (a company rule): the words and the columns say so
  const ck = rows.some((x) => x.c.by_check_in);
  const planned = came + absent + waiting;
  const rate = planned ? Math.round((100 * came) / planned) : null;
  const cells = [
    { label: 'Present', value: `${came}`, unit: planned ? `of ${planned}` : '', tone: toneFor(rate, 70, 90), meter: rate, foot: planned ? `${pctText(rate)} of people due to work` : 'Nobody was due to work' },
    { label: 'Late', value: String(n(['late'])), tone: n(['late']) ? 'warn' : '', foot: ck ? 'Checked in after the grace period' : 'Started after the grace period' },
    { label: 'Absent', value: String(absent), tone: absent ? 'bad' : '', foot: ck ? 'Never checked in, no time off' : 'No time tracked, no time off' },
    { label: ck ? 'Not checked in yet' : 'Not started yet', value: String(waiting), tone: waiting ? 'warn' : '', foot: ck ? 'Shift has begun, no check-in' : 'Shift has begun, timer not started' },
    { label: 'On time off', value: String(n(['leave', 'holiday'])), foot: 'Approved leave or a holiday' },
  ];
  if (!rows.length) return html`${kpis(cells)}<section class="panel">${empty('Nobody to show', 'Pick another team or person.')}</section>`;
  const found = findPeople(rows, q, (x) => x.r.name), pg = longList(found, q);
  return html`${dayBento(rows, { came, absent, waiting, planned, rate, ck }, day === today)}
    <section class="panel flush"><header><h2>Everyone</h2><span class="muted small">Problems first</span>${findBox(q)}</header>${found.length ? html`<div class="tbl-wrap"><table class="t att-day stack"><thead><tr>
      <th>Person</th><th>Status</th><th>Shift</th><th>${ck ? 'Checked in' : 'Started'}</th><th>${ck ? 'Checked out' : 'Stopped'}</th><th class="r">Worked</th></tr></thead><tbody>
      ${pg.items.map(({ r, c }) => html`<tr class="link" data-k="u${r.user_id}" data-act="go" data-href="#/timeline?user=${r.user_id}&day=${day}" tabindex="0">
        <td class="nm">${person(r, withZone(r.title || '', r))}</td>
        <td>${statusTag(c)}</td>
        <td class="num muted">${shiftOf(r.user_id) || '–'}</td>
        ${c.by_check_in ? ckCells(r, c, day, today) : html`<td class="num">${c.first_in ? tod(c.first_in, r.tz_offset_min) : html`<span class="faint">–</span>`}</td>
        <td class="num">${c.running ? html`<span class="muted">Still working</span>` : c.last_out ? tod(c.last_out, r.tz_offset_min) : html`<span class="faint">–</span>`}</td>`}
        <td class="num r"><b>${c.worked_secs ? dur(c.worked_secs) : html`<span class="faint">–</span>`}</b></td></tr>`)}
    </tbody></table></div>${pg.more}` : html`<div class="body">${noMatch(q)}</div>`}</section>
    ${mg ? monthGlance(mg, day) : ''}`;
}

// the day as a bento: who is in (a ring), who was late, who is missing
const first = (n) => String(n).split(' ')[0];
const face = (r) => html`<span class="avatar sm" style="background:${avColor(r.user_id)}" title="${r.name}">${initials(r.name)}</span>`;
// "Shift began 9:00 AM, 2h 39m ago", from the person's shift and how much of it has gone by
function began(x) {
  const p = (S.people || []).find((u) => u.id === x.r.user_id), e = p && p.effective;
  if (!e || !e.shift_start) return '';
  const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
  const len = e.shift_end ? ((toMin(e.shift_end) - toMin(e.shift_start) + 1440) % 1440) || 1440 : 0;
  const gone = len && x.c.expected_secs ? Math.round((len * (x.c.expected_done_secs || 0)) / x.c.expected_secs) : 0;
  return `Began ${hhmmText(e.shift_start)}${gone > 0 ? ` · ${gone >= 60 ? `${Math.floor(gone / 60)}h ${String(gone % 60).padStart(2, '0')}m` : `${gone} min`} ago` : ''}`;
}

function dayBento(rows, { came, absent, waiting, planned, rate, ck }, isToday) {
  const by = (st) => rows.filter((x) => st.includes(x.c.status));
  const inn = by(['present', 'late']), late = by(['late']), wait = by(['not_started']), off = by(['leave', 'holiday']), abs = by(['absent']);
  const working = inn.filter((x) => x.c.running).length;
  const tone = toneFor(rate, 70, 90);
  const lateSorted = [...late].sort((a, b) => (b.c.late_by_min || 0) - (a.c.late_by_min || 0));
  const faces = (list) => html`<span class="stack at-faces">${list.slice(0, 4).map((x) => face(x.r))}</span>`;
  const chk = html`<span class="at-chk">${icon('check')}</span>`;
  const names = (list) => (list.length <= 2 ? list.map((x) => first(x.r.name)).join(' and ') : `${list.slice(0, 3).map((x) => first(x.r.name)).join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`);
  return html`<section class="kpis bento at-bento" aria-label="The day at a glance">
    <div class="kpi bt-pr ${tone}"><div class="l">${icon('users')}Present</div>
      <div class="at-pr"><div class="bt-ringw">${ring(rate, tone)}<span class="bt-rv"><b class="num">${came} of ${planned}</b><small>present</small></span></div>
        <ul class="at-leg">${[[working, isToday ? 'working now' : 'worked', 'ok'], [inn.length - working, isToday ? 'stopped or on a break' : '', 'brk'], [wait.length, ck ? 'not checked in' : 'not started', 'late'], [off.length, 'on time off', 'leave']].filter(([n, t]) => n && t).map(([n, t, c]) => html`<li><i class="d-${c}"></i><b class="num">${n}</b> ${t}</li>`)}${!inn.length && !wait.length && !off.length ? html`<li class="muted">Nobody was due to work</li>` : ''}</ul></div>
      ${inn.length ? html`<div class="at-in"><span class="stack">${inn.slice(0, 5).map((x) => face(x.r))}</span><span class="muted small">${names(inn)} ${inn.length === 1 ? 'is' : 'are'} in</span></div>` : ''}</div>
    <div class="kpi bt-la ${late.length ? 'warn' : ''}"><div class="l">${icon('clock')}Late</div>
      <div class="at-top"><div class="v">${late.length}</div><span class="at-sub">${ck ? 'checked in ' : ''}after the ${S.settings.grace_min}-minute grace</span></div>
      ${late.length ? html`<ul class="at-rows">${lateSorted.slice(0, 4).map((x) => html`<li>${face(x.r)}<span class="at-nm"><b>${first(x.r.name)}</b></span><span class="at-pill ${(x.c.late_by_min || 0) >= 30 ? 'red' : ''}">${lateText(x.c.late_by_min || 0)} late</span></li>`)}</ul>
        ${late.length > 4 ? html`<button type="button" class="linkbtn at-more" data-act="at-late">and ${late.length - 4} more · Show all late</button>` : ''}` : html`<p class="at-none">${chk}${ck ? 'Everyone who checked in was on time' : 'Everyone who started was on time'}</p>`}</div>
    <div class="kpi bt-ab ${absent ? 'bad' : ''}"><div class="l">${icon('alert')}Absent</div><div class="at-top"><div class="v">${absent}</div>${abs.length ? faces(abs) : ''}</div><div class="f">${abs.length ? names(abs) : ck ? 'Nobody missed a check-in' : 'No time tracked and no time off'}</div></div>
    <div class="kpi bt-of"><div class="l">${icon('sun')}On time off</div><div class="at-top"><div class="v">${off.length}</div>${off.length ? faces(off) : ''}</div><div class="f">${off.length ? `${names(off)}, approved leave or a holiday` : 'Approved leave or a holiday'}</div></div>
    <div class="kpi bt-ns ${waiting ? 'warn' : ''}"><div class="l">${icon('bell')}${ck ? 'Not checked in yet' : 'Not started yet'}</div>
      <div class="at-top"><div class="v">${waiting}</div><span class="at-sub">${ck ? 'shift began, no check-in' : 'shift began, timer not on'}</span></div>
      ${wait.length ? html`<ul class="at-rows">${wait.slice(0, 4).map((x) => html`<li>${face(x.r)}<span class="at-nm"><b>${x.r.name}</b>${began(x) ? html`<small>${began(x)}</small>` : ''}</span><button type="button" class="ib at-msg" data-act="ci-reply" data-id="${x.r.user_id}" title="Message ${first(x.r.name)}" aria-label="Message ${first(x.r.name)}">${icon('chat')}</button></li>`)}</ul>${wait.length > 4 ? html`<p class="at-more">and ${wait.length - 4} more in the list below</p>` : ''}${wait.length > 1 ? html`<button type="button" class="btn sm at-all" data-act="at-msg-all" data-ck="${ck ? '1' : ''}" data-ids="${wait.map((x) => x.r.user_id).join(',')}">${icon('chat')}Message all ${wait.length}</button>` : ''}`
        : html`<p class="at-none">${chk}${isToday ? (ck ? 'Everyone due has checked in' : 'Everyone due has started') : 'Nobody was left waiting'}</p>`}</div>
  </section>`;
}

// the month so far, for everyone: a calendar of who came in, and the totals beside it
function monthGlance(mg, day) {
  const m = monthKey(day), days = eachDay(monthStart(m), monthEnd(m)), lead = weekDays().indexOf(dow(days[0])), trail = (7 - ((lead + days.length) % 7)) % 7;
  const per = (d) => { let came = 0, due = 0; for (const r of mg.rows) { const c = r.cells[d]; if (!c) continue; if (['present', 'late'].includes(c.status)) { came++; due++; } else if (['absent', 'not_started'].includes(c.status)) due++; } return due ? Math.round((100 * came) / due) : null; };
  const sum = (k) => mg.rows.reduce((n, r) => n + (r.totals[k] || 0), 0);
  const present = sum('days_present'), late = sum('days_late'), absent = sum('days_absent'), leave = sum('days_leave');
  const workDays = days.filter((d) => d <= day && per(d) != null).length;
  const lateBy = mg.rows.filter((r) => r.totals.days_late).sort((a, b) => b.totals.days_late - a.totals.days_late);
  const leaveBy = mg.rows.filter((r) => r.totals.days_leave);
  return html`<div class="cols at-month">
    <section class="panel"><header><h2>${monthLabel(m)} at a glance</h2><span class="muted small">Share of people who were in</span></header><div class="body">
      <div class="at-cal" role="grid" aria-label="${monthLabel(m)}">${weekDays().map((i) => 'SMTWTFS'[i]).map((w) => html`<span class="h">${w}</span>`)}
        ${Array.from({ length: lead }, () => html`<span class="d blank"></span>`)}
        ${days.map((d) => { const v = d <= day ? per(d) : null; return html`<a class="d${d === day ? ' on' : ''}${v == null ? ' quiet' : v >= 90 ? ' good' : v >= 70 ? ' warn' : ' bad'}" href="#/attendance?day=${d}" aria-label="${dayLong(d)}${v != null ? `, ${v}% in` : ''}"><b>${dayNum(d)}</b>${v != null ? html`<small>${v}%</small>` : ''}</a>`; })}
        ${Array.from({ length: trail }, () => html`<span class="d blank"></span>`)}</div></div></section>
    <section class="panel"><header><h2>${monthLabel(m).split(' ')[0]} so far</h2></header><div class="body">
      <dl class="at-sum">
        <div><dt>Working days so far</dt><dd class="num">${workDays}</dd></div>
        <div><dt>People on time</dt><dd class="num">${present ? `${Math.round((100 * (present - late)) / present)}%` : '–'}</dd></div>
        <div><dt>Late starts</dt><dd>${late ? `${late}${lateBy[0] ? `, most ${first(lateBy[0].name)}` : ''}` : 'None'}</dd></div>
        <div><dt>Absences</dt><dd>${absent || 'None'}</dd></div>
        <div><dt>Time off taken</dt><dd>${leave ? `${plural(leave, 'day')}${leaveBy.length ? `, ${names2(leaveBy)}` : ''}` : 'None'}</dd></div>
        <div><dt>Hours worked</dt><dd class="num">${dur(sum('worked_secs'))}</dd></div>
      </dl></div></section></div>`;
}
const names2 = (rs) => rs.slice(0, 2).map((r) => first(r.name)).join(', ') + (rs.length > 2 ? ` and ${rs.length - 2} more` : '');

// ---------- one month, everyone: a plain summary, one row each ----------
function monthKpis(g) {
  const sum = (k) => g.rows.reduce((n, r) => n + r.totals[k], 0);
  const present = sum('days_present'), late = sum('days_late'), absent = sum('days_absent');
  const attended = present + absent ? Math.round((100 * present) / (present + absent)) : null;
  const punctual = present ? Math.round((100 * (present - late)) / present) : null;
  const worked = sum('worked_secs'), expected = sum('expected_secs');
  return kpis([
    { label: 'Attendance', value: pctText(attended), tone: toneFor(attended, 70, 90), meter: attended, foot: `${plural(present, 'day')} present of ${present + absent} due` },
    { label: 'On time', value: pctText(punctual), tone: toneFor(punctual, 70, 90), meter: punctual, foot: plural(late, 'late start') },
    { label: 'Absent', value: String(absent), tone: absent ? 'bad' : 'good', foot: absent ? 'Days with no work and no time off' : 'No missed days' },
    { label: 'Time off', value: String(sum('days_leave')), foot: 'Approved days' },
    { label: 'Worked', value: dur(worked), foot: expected ? `of ${dur(expected)} expected so far` : 'Nothing expected yet' },
  ]);
}

function monthTable({ g, month }, q) {
  if (!g.rows.length) return html`${monthKpis(g)}<section class="panel">${empty('Nobody to show', 'Pick another team or person.')}</section>`;
  const found = findPeople(g.rows, q), pg = longList(found, q);
  return html`${monthKpis(g)}
    <section class="panel flush"><header><h2>Everyone</h2>${findBox(q)}</header>${found.length ? html`<div class="tbl-wrap"><table class="t"><thead><tr>
      <th>Person</th><th class="r">Present</th><th>On time</th><th class="r">Late</th><th class="r">Absent</th><th class="r">Time off</th><th>Worked</th></tr></thead><tbody>
      ${pg.items.map((r) => {
        const t = r.totals, ont = t.days_present ? Math.round((100 * (t.days_present - t.days_late)) / t.days_present) : null;
        const prog = t.expected_secs ? Math.round((100 * t.worked_secs) / t.expected_secs) : null;
        return html`<tr class="link" data-k="u${r.user_id}" data-act="go" data-href="#/attendance?view=month&user=${r.user_id}&month=${month}" tabindex="0">
          <td class="nm">${person(r, r.title || '')}</td>
          <td class="num r"><b>${t.days_present}</b></td>
          <td style="min-width:140px"><span class="inline-meter">${meter(ont ?? 0, toneFor(ont, 70, 90))}<span class="num">${pctText(ont)}</span></span></td>
          <td class="num r">${t.days_late || html`<span class="faint">0</span>`}</td>
          <td class="num r">${t.days_absent ? html`<b class="bad-ink">${t.days_absent}</b>` : html`<span class="faint">0</span>`}</td>
          <td class="num r">${t.days_leave || html`<span class="faint">0</span>`}</td>
          <td style="min-width:170px"><span class="inline-meter">${meter(prog ?? 0, toneFor(prog, 70, 90))}<span class="num">${dur(t.worked_secs)}</span></span></td></tr>`;
      })}
    </tbody></table></div>${pg.more}` : html`<div class="body">${noMatch(q)}</div>`}<p class="small muted" style="padding:10px 18px 14px;border-top:1px solid var(--line-2)">Select a person to see their month as a calendar.</p></section>`;
}

// ---------- one month, one person: a calendar ----------
function monthCalendar({ g, month, today }) {
  const r = g.rows[0];
  if (!r) return html`${monthKpis(g)}<section class="panel">${empty('Nobody to show', 'Pick another person.')}</section>`;
  const days = eachDay(monthStart(month), monthEnd(month));
  const lead = weekDays().indexOf(dow(days[0])); // the company's first day of the week first
  const trail = (7 - ((lead + days.length) % 7)) % 7;
  const href = (day) => `#/timeline?user=${isMgr() ? r.user_id : 'me'}&day=${day}`;
  return html`${monthKpis(g)}
    <section class="panel flush">
      ${isMgr() ? html`<header><h2>${person(r, shiftOf(r.user_id))}</h2><a class="btn sm" href="#/attendance?view=month&month=${month}">Back to everyone</a></header>` : ''}
      <div class="cal" role="grid" aria-label="${monthLabel(month)}">
        ${weekDays().map((i) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]).map((w) => html`<div class="h" role="columnheader">${w}</div>`)}
        ${Array.from({ length: lead }, (_, i) => html`<div class="d blank" data-k="l${i}"></div>`)}
        ${days.map((day) => {
          const c = r.cells[day] || { status: 'off' };
          const future = day > today;
          const quiet = future || ['off', 'before', 'upcoming'].includes(c.status);
          const inner = html`<span class="n">${dayNum(day)}</span>
            ${quiet && !c.worked_secs && !['leave', 'holiday'].includes(c.status) ? '' : statusTag(c)}
            ${c.worked_secs ? html`<span class="w num">${dur(c.worked_secs)}${c.first_in ? html`<span class="muted"> from ${tod(c.first_in, r.tz_offset_min)}</span>` : ''}</span>` : ''}`;
          const cls = `d st-${c.status}${day === today ? ' today' : ''}${quiet ? ' quiet' : ''}`;
          return future ? html`<div class="${cls}" data-k="${day}">${inner}</div>` : html`<a class="${cls}" data-k="${day}" href="${href(day)}" aria-label="${dayLong(day)}">${inner}</a>`;
        })}
        ${Array.from({ length: trail }, (_, i) => html`<div class="d blank" data-k="t${i}"></div>`)}
      </div>
    </section>`;
}

// "Show all late": the list below puts late people right after the missing ones; bring the first into view
actions['at-late'] = () => {
  const row = [...document.querySelectorAll('table.att-day tbody tr')].find((tr) => tr.querySelector('.tag.late, .tag.c-late, [data-st="late"]')) || document.querySelector('table.att-day');
  if (!row) return;
  row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  row.classList.add('at-flash'); setTimeout(() => row.classList.remove('at-flash'), 1600);
};

// one message to everyone whose shift has begun without their timer, each in their own chat
actions['at-msg-all'] = (el) => {
  const ids = el.dataset.ids.split(',').map(Number).filter(Boolean);
  openModal({
    title: `Message ${ids.length} people`, submit: 'Send', sub: 'Each person gets it in their own chat with you.',
    body: `<label class="f" for="at-mm">Message</label><textarea id="at-mm" name="body" rows="3" required maxlength="4000">${el.dataset.ck ? 'Your shift has started. Please check in in the Staffwarden app.' : 'Your shift has started. Please start your timer when you’re ready.'}</textarea>`,
    onSubmit: async (fd) => {
      const body = String(fd.get('body') || '').trim();
      if (!body) throw new Error('Write a message first');
      for (const id of ids) { const t = await post('/api/team/dm', { user_id: id }); await post(`/api/chat/threads/${t.id}/messages`, { body }); }
      toast(`Sent to ${ids.length} people`);
    },
  });
};

// a manager adds a missed check-in, or fixes one: clock times in the person's own time zone
actions['ck-set'] = (el) => {
  const { u, n, d } = el.dataset;
  const had = !!el.dataset.in;
  openModal({
    title: had ? `Change ${n}’s check-in` : `Add a check-in for ${n}`, submit: 'Save', sub: `${dayLong(d)}. It’s marked as added by you.`,
    body: `<div class="grid2"><div><label class="f" for="ck-in">Checked in</label><input id="ck-in" name="in" type="time" required value="${el.dataset.in || ''}"></div><div><label class="f" for="ck-out">Checked out <span class="muted">(optional)</span></label><input id="ck-out" name="out" type="time" value="${el.dataset.out || ''}"></div></div>${had ? '<p class="small muted" style="margin:12px 0 0">To take it away, clear both times and save.</p>' : ''}`,
    onSubmit: async (fd) => {
      const tin = String(fd.get('in') || ''), tout = String(fd.get('out') || '');
      if (!tin && had && !tout) { await (await import('../api.js')).del(`/api/checkin/set?user_id=${u}&day=${d}`); toast('Check-in removed'); S.refresh(); return; }
      if (!tin) throw new Error('Give the time they checked in');
      await post('/api/checkin/set', { user_id: Number(u), day: d, in: tin, out: tout || null });
      toast(had ? 'Check-in changed' : 'Check-in added'); S.refresh();
    },
  });
};
