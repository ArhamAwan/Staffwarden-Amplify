import { html, raw, icon, dur, hoursText, pctText, dayShort, dayNum, dowShort, dow, mondayOf, addDays, eachDay, tod, plural, dayMD, ATT, todayIn, tzLabel } from '../util.js';
import { get, qs, download } from '../api.js';
import { S, actions, ring, kpis, tag, attTag, person, meter, toneFor, empty, toast, errMsg, qAttr, dateNav, avatar, findPeople, findBox, longList, noMatch } from '../ui.js';
import { isMgr, loadPeople, select, teamSelect, companyToday, myToday, withZone } from '../parts.js';
import { approvalOn, loadApprovals, approvalsView, approvalsAfter, loadMine, yourWeek } from './tsapproval.js';

// ---------- the week grid: one row a person, one cell a day ----------
const SORTS = [['name', 'Name'], ['most', 'Most hours'], ['least', 'Fewest hours'], ['behind', 'Furthest behind'], ['activity', 'Activity']];
const dueOf = (t) => t.expected_done_secs ?? t.expected_secs;
const sorters = {
  name: (a, b) => a.name.localeCompare(b.name),
  name_d: (a, b) => b.name.localeCompare(a.name),
  activity_low: (a, b) => (a.totals.activity_pct ?? 101) - (b.totals.activity_pct ?? 101),
  most: (a, b) => b.totals.worked_secs - a.totals.worked_secs,
  least: (a, b) => a.totals.worked_secs - b.totals.worked_secs,
  behind: (a, b) => (a.totals.worked_secs - dueOf(a.totals)) - (b.totals.worked_secs - dueOf(b.totals)),
  activity: (a, b) => (b.totals.activity_pct ?? -1) - (a.totals.activity_pct ?? -1),
};
const pace = (worked, due) => {
  if (!due) return worked ? html`<span class="tsg-pace">No hours due</span>` : html`<span class="tsg-pace faint">Nothing due yet</span>`;
  const d = worked - due;
  if (Math.abs(d) < 900) return html`<span class="tsg-pace ok">On pace</span>`;
  return d > 0 ? html`<span class="tsg-pace ok">${dur(d)} ahead</span>` : html`<span class="tsg-pace ${worked < due * 0.85 ? 'bad' : 'warn'}">${dur(-d)} behind</span>`;
};
const fill = (worked, of) => (of ? Math.min(100, Math.round((100 * worked) / of)) : 0);
// a column a click sorts by: the first click sorts the way that column usually wants, the next reverses it
const sortOf = (q) => { const v = q.get('sort') || 'name'; return sorters[v] || /^d[+-]\d{4}-\d\d-\d\d$/.test(v) ? v : 'name'; };
const sorterFor = (key) => { if (sorters[key]) return sorters[key]; const dir = key[1] === '+' ? 1 : -1, d = key.slice(2); return (a, b) => dir * ((a.cells[d] ? a.cells[d].worked_secs : 0) - (b.cells[d] ? b.cells[d].worked_secs : 0)); };
const PAIRS = { name: ['name', 'name_d'], week: ['most', 'least'], act: ['activity', 'activity_low'] };
function sortTh(col, cur, label, cls = '', { day } = {}) {
  const [a, b] = day ? [`d-${day}`, `d+${day}`] : PAIRS[col];
  const on = cur === a || cur === b, next = cur === a ? b : a;
  const dir = !on ? 'none' : (cur === a) === (col === 'name') ? 'ascending' : 'descending';
  return html`<th class="${cls}" aria-sort="${dir}"><button type="button" class="tsg-sb" data-act="q" ${raw(qAttr('sort', next))} title="Sort by ${typeof label === 'string' ? label.toLowerCase() : 'this day'}">${label}<svg class="ic tsg-ar${on ? ' on' : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="${!on ? 'M8 9l4-4 4 4M8 15l4 4 4-4' : dir === 'ascending' ? 'M12 19V5M6 11l6-6 6 6' : 'M12 5v14M6 13l6 6 6-6'}"/></svg></button></th>`;
}

function dayCell(r, d, c, today) {
  const isToday = d === today;
  const cls = `tsg-d${dow(d) % 6 === 0 ? ' we' : ''}${isToday ? ' today' : ''}`;
  if (c.worked_secs > 0 || c.running) {
    const tip = [dayShort(d), `${dur(c.worked_secs)} worked${c.expected_secs ? ` of ${dur(c.expected_secs)}` : ''}`,
      c.late_by_min ? `started ${dur(c.late_by_min * 60)} late` : '', c.running ? 'timer running now' : '', c.extra ? 'on a day off' : ''].filter(Boolean).join('. ');
    const f = c.expected_secs ? fill(c.worked_secs, c.expected_secs) : 100;
    return html`<td class="${cls}"><a class="tsg-c${c.late_by_min ? ' late' : ''}${c.running ? ' live' : ''}${c.extra ? ' extra' : ''}" href="#/timeline?user=${r.user_id}&day=${d}" title="${tip}" aria-label="${tip}">
      <span class="tsg-h num">${dur(c.worked_secs)}</span><span class="tsg-bar"><i class="${f >= 100 ? 'full' : ''}" style="width:${f}%"></i></span></a></td>`;
  }
  const word = { absent: 'Absent', leave: 'Leave', holiday: 'Holiday', not_started: 'Not started' }[c.status];
  const tip = c.status === 'holiday' && c.holiday ? c.holiday : c.status === 'leave' && c.leave_kind ? `On leave (${c.leave_kind})` : ATT[c.status] || '';
  return html`<td class="${cls}">${word ? html`<span class="tsg-x ${c.status}" title="${tip}">${word}</span>` : html`<span class="tsg-x none" title="${tip}">–</span>`}</td>`;
}

// two figures, never one blended number: done against the whole week (the bar, with a tick where they'd be
// by now), and ahead or behind that tick
function weekCell(worked, whole, byNow) {
  return html`<span class="tsg-tot"><b class="num">${dur(worked)}</b>${whole ? html`<span class="num">of ${dur(whole)}</span>` : ''}</span>
    <span class="tsg-bar tsg-bar2"><i class="${whole && worked >= whole ? 'full' : ''}" style="width:${fill(worked, whole)}%"></i>${whole && byNow && byNow < whole ? html`<s style="left:${fill(byNow, whole)}%" title="Where they’d be by now: ${dur(byNow)}"></s>` : ''}</span>${pace(worked, byNow)}`;
}

function grid(g, days, today, q) {
  const sort = sortOf(q);
  const found = findPeople([...g.rows].sort(sorterFor(sort)), q), pg = longList(found, q), rows = pg.items;
  const dayTot = (d) => g.rows.reduce((n, r) => n + r.cells[d].worked_secs, 0);
  const dayDue = (d) => g.rows.reduce((n, r) => n + (r.cells[d].expected_secs || 0), 0);
  const worked = g.rows.reduce((n, r) => n + r.totals.worked_secs, 0), due = g.rows.reduce((n, r) => n + dueOf(r.totals), 0);
  const actW = g.rows.reduce((n, r) => n + (r.totals.activity_pct == null ? 0 : r.totals.activity_pct * r.totals.worked_secs), 0);
  const act = worked ? Math.round(actW / worked) : null;
  const week = q.get('week') ? `&week=${q.get('week')}` : '';
  return html`<header class="tsg-head"><h2>Hours by day</h2>
      <div class="tsg-tools"><span class="tsg-key" aria-hidden="true"><span><i class="k-live"></i>Timer running</span><span><i class="k-late"></i>Started late</span><span><i class="k-bar"></i>Share of the day’s hours</span></span>
      ${findBox(q)}</div></header>
    ${found.length ? '' : html`<div class="body">${noMatch(q)}</div>`}
    <div class="tbl-wrap tsg-wrap"><table class="t grid tsg"><thead><tr>${sortTh('name', sort, 'Person', 'nm')}
      ${days.map((d) => sortTh('day', sort, html`<span>${dowShort(d)}</span><b>${dayNum(d)}</b>${d === today ? html`<em>Today</em>` : ''}`, `tsg-dh${dow(d) % 6 === 0 ? ' we' : ''}${d === today ? ' today' : ''}`, { day: d }))}
      ${sortTh('week', sort, 'Week', 'tsg-wk')}${sortTh('act', sort, 'Activity', 'tsg-act')}</tr></thead><tbody>
      ${rows.map((r) => { const t = r.totals, rd = dueOf(t); return html`<tr data-k="u${r.user_id}"><td class="nm"><a class="tsg-p" href="#/timesheets?user=${r.user_id}${week}" title="Open ${r.name}’s week">${person(r, withZone(r.title, r))}</a></td>
        ${days.map((d) => dayCell(r, d, r.cells[d], today))}
        <td class="tsg-wk">${weekCell(t.worked_secs, t.expected_secs, rd)}</td>
        <td class="tsg-act">${t.activity_pct == null ? html`<span class="faint">–</span>` : html`<span class="pct">${meter(t.activity_pct, toneFor(t.activity_pct, 35, 50))}<span class="num">${t.activity_pct}%</span></span>`}</td></tr>`; })}
      </tbody><tfoot><tr><td class="nm"><b>Everyone</b><span class="muted small">${plural(g.rows.length, 'person', 'people')}</span></td>
        ${days.map((d) => { const w = dayTot(d), e = dayDue(d); return html`<td class="tsg-d${dow(d) % 6 === 0 ? ' we' : ''}${d === today ? ' today' : ''}">${w ? html`<span class="tsg-h num">${dur(w)}</span><span class="tsg-bar"><i style="width:${fill(w, e) || (w ? 100 : 0)}%"></i></span>` : html`<span class="tsg-x none">–</span>`}</td>`; })}
        <td class="tsg-wk">${weekCell(worked, g.rows.reduce((n, r) => n + (r.totals.expected_secs || 0), 0), due)}</td>
        <td class="tsg-act">${act == null ? html`<span class="faint">–</span>` : html`<span class="pct">${meter(act, toneFor(act, 35, 50))}<span class="num">${act}%</span></span>`}</td></tr></tfoot></table></div>${pg.more}`;
}


export default {
  title: 'Timesheets',
  async load(q) {
    // Timesheets › Approvals
    if (isMgr() && approvalOn() && q.get('view') === 'approve') return { ap: await loadApprovals(q) };
    const own = !isMgr() || q.get('mine') === '1';
    if (own && isMgr()) {
      const mine = await loadMine(q);
      const anchor = q.get('week') || (mine && mine.on ? mine.period.start : myToday());
      const from = mondayOf(anchor), to = addDays(from, 6);
      const g = await get(`/api/timesheets${qs({ from, to, user_id: S.me.id })}`);
      return { g, who: String(S.me.id), from, to, tz: S.me.tz_offset_min, mine, own };
    }
    const tz = isMgr() ? S.settings.tz_offset_min : S.me.tz_offset_min;
    const anchor = q.get('week') || (isMgr() ? companyToday() : myToday());
    const from = mondayOf(anchor), to = addDays(from, 6);
    let who = 'me';
    if (isMgr()) { await loadPeople(); who = q.get('user') || 'all'; }
    const [g, teams] = await Promise.all([
      get(`/api/timesheets${qs({ from, to, user_id: who === 'all' ? undefined : who, team_id: who === 'all' ? q.get('team') : undefined })}`),
      isMgr() ? get('/api/teams') : Promise.resolve([]),
    ]);
    S.teams = teams;
    const mine = isMgr() ? null : await loadMine(q);
    return { g, who, from, to, tz, mine, own: !isMgr() };
  },
  after(view, d, q) { if (d && d.ap) approvalsAfter(view, d, q); },
  render(data, q) {
    if (data.ap) return html`<div class="page-h"><div><h1>Timesheets</h1><p class="sub">Approvals: each ${{ week: 'week', two: 'two weeks', month: 'month' }[data.ap.mode] || 'week'} is checked once, then locked. Payroll uses approved hours.</p></div>
        <div class="tools">${tsTabs(q, data.ap.counts.ready)}${teamSelect(q.get('team'))}</div></div>${approvalsView(data.ap, q)}`;
    const { g, who, from, to, tz, mine, own } = data;
    const today = isMgr() ? companyToday() : myToday();
    const thisWeek = mondayOf(today);
    const nav = dateNav({ label: `${dayMD(from)} to ${dayMD(to)}`, prevQ: qAttr('week', addDays(from, -7)), nextQ: qAttr('week', addDays(from, 7)), nextDisabled: from >= thisWeek, todayQ: qAttr('week', ''), todayShown: from !== thisWeek });
    const single = g.rows.length === 1;
    const sum = (f) => g.rows.reduce((n, r) => n + f(r.totals), 0);
    const worked = sum((t) => t.worked_secs), expected = sum((t) => t.expected_done_secs ?? t.expected_secs);
    const actW = g.rows.reduce((n, r) => n + (r.totals.activity_pct == null ? 0 : r.totals.activity_pct * r.totals.worked_secs), 0);
    const days = g.days;
    let table;
    if (!g.rows.length) table = empty('Nobody to show', 'Pick another team or person.');
    else if (single) {
      const r = g.rows[0];
      table = html`<div class="tbl-wrap"><table class="t stack"><thead><tr><th>Day</th><th>Status</th><th>First start</th><th>Last stop</th><th class="r">Worked</th><th class="r">Breaks</th><th class="r">Idle</th><th class="r">Activity</th><th class="r">Expected</th><th class="r">Shots</th></tr></thead><tbody>
        ${days.map((d) => { const c = r.cells[d]; const link = `#/timeline?user=${r.user_id === S.me.id && !isMgr() ? 'me' : r.user_id}&day=${d}`; return html`<tr class="link" data-k="d${d}" data-act="go" data-href="${link}" tabindex="0">
          <td><b>${dayShort(d)}</b></td><td>${attTag(c.status)}${c.late_by_min ? html` <span class="small muted">${dur(c.late_by_min * 60)}</span>` : ''}${c.holiday ? html` <span class="small muted">${c.holiday}</span>` : ''}</td>
          <td class="num">${c.first_in ? tod(c.first_in, r.tz_offset_min) : html`<span class="faint">–</span>`}</td><td class="num">${c.running ? tag('working', 'Running') : c.last_out ? tod(c.last_out, r.tz_offset_min) : html`<span class="faint">–</span>`}</td>
          <td class="r num"><b>${c.worked_secs ? dur(c.worked_secs) : '–'}</b></td><td class="r num">${c.break_secs ? dur(c.break_secs) : '–'}</td><td class="r num">${c.idle_secs ? dur(c.idle_secs) : '–'}</td>
          <td class="r num">${pctText(c.activity_pct)}</td><td class="r num muted">${c.expected_secs ? dur(c.expected_secs) : '–'}</td><td class="r num">${c.shots || '–'}</td></tr>`; })}
        <tr class="note-row"><td><b>Week total</b></td><td></td><td></td><td></td><td class="r num"><b>${dur(r.totals.worked_secs)}</b></td><td class="r num">${dur(r.totals.break_secs)}</td><td class="r num">${dur(r.totals.idle_secs)}</td><td class="r num">${pctText(r.totals.activity_pct)}</td><td class="r num">${dur(r.totals.expected_secs)}</td><td class="r num">${r.totals.shots}</td></tr>
        </tbody></table></div>`;
    } else {
      table = grid(g, days, today, q);
    }
    const exportQ = `from=${from}&to=${to}${who !== 'all' ? '&user_id=' + who : ''}${who === 'all' && q.get('team') ? '&team_id=' + q.get('team') : ''}`;
    return html`
      <div class="page-h"><div><h1>${isMgr() && !own ? 'Timesheets' : 'Your timesheet'}</h1><p class="sub">${dayMD(from)} to ${dayMD(to)} · ${single ? g.rows[0].name : plural(g.rows.length, 'person', 'people')}</p></div>
        <div class="tools">${isMgr() && approvalOn() ? tsTabs(q, S.settings.ts_waiting || 0) : ''}${isMgr() && !own ? html`${select({ q: 'user', value: who, label: 'Person', options: [['all', 'Everyone'], ...S.people.map((p) => [p.id, p.name])] })}${who === 'all' ? teamSelect(q.get('team')) : ''}` : ''}${nav}
          ${exportMenu(exportQ, `timesheets-${from}-to-${to}`)}</div></div>
      ${mine ? yourWeek(mine) : ''}
      ${sheetBento(g, { worked, expected, act: worked ? Math.round(actW / worked) : null, sum }, today)}
      ${single || !g.rows.length ? html`<section class="panel flush"><div class="body" style="padding-top:0">${table}</div></section>` : html`<section class="panel flush tsg-panel">${table}</section>`}`;
  },
};

// Week grid, Approvals and the manager's own timesheet, when approval is on
function tsTabs(q, waiting) {
  const cur = q.get('view') === 'approve' ? 'ap' : q.get('mine') === '1' ? 'me' : 'grid';
  const t = (k, href, label) => html`<a class="${cur === k ? 'on' : ''}" href="${href}" ${cur === k ? raw('aria-current="page"') : ''}>${label}</a>`;
  return html`<nav class="ts-tabs" aria-label="Timesheets">${t('grid', '#/timesheets', 'Week grid')}${t('ap', '#/timesheets?view=approve', html`Approvals${waiting ? html`<span class="ap-badge num">${waiting}</span>` : ''}`)}${S.me.tracks_time && S.me.role !== 'owner' ? t('me', '#/timesheets?mine=1', 'Yours') : ''}</nav>`;
}

// the week as a bento: hours worked against what was due (a ring and a bar a day), and six numbers
function sheetBento(g, { worked, expected, act, sum }, today) {
  const whole = sum((t) => t.expected_secs || 0);
  const pct = whole ? Math.round((100 * worked) / whole) : null, tone = expected ? toneFor(Math.round((100 * worked) / expected), 70, 90) : '';
  const per = g.days.map((d) => g.rows.reduce((n, r) => n + (r.cells[d] ? r.cells[d].worked_secs : 0), 0)), max = Math.max(1, ...per);
  const gap = worked - expected, late = sum((t) => t.days_late), absent = sum((t) => t.days_absent);
  const t = (cls, label, ic, val, foot, tone2 = '') => html`<div class="kpi ${cls} ${tone2}"><div class="l">${icon(ic)}${label}</div><div class="v">${val}</div><div class="f">${foot}</div></div>`;
  return html`<section class="kpis bento ts-bento" aria-label="The week at a glance">
    <div class="kpi bt-wk"><div class="l">${icon('clock')}Worked this week<span class="bt-r">${whole ? `of ${dur(whole)} this week` : 'Nothing due this week'}</span></div>
      <div class="ts-wk"><div class="bt-ringw">${ring(pct, tone)}<span class="bt-rv ${tone}"><b class="num">${pct == null ? '–' : pct + '%'}</b><small>${dur(worked)}</small></span></div>
        <div class="ts-days">${g.days.map((d, i) => html`<a class="ts-day${d === today ? ' today' : ''}${d > today ? ' later' : ''}" href="#/attendance?day=${d}" title="${dayShort(d)}: ${dur(per[i])}"><span class="num">${per[i] ? hoursText(per[i]) : ''}</span><i style="height:${per[i] ? Math.max(6, Math.round((100 * per[i]) / max)) : 4}%"></i><b>${dowShort(d).slice(0, 1)}</b></a>`)}</div></div></div>
    ${t('bt-a', !expected || Math.abs(gap) < 900 ? 'Compared with now' : gap > 0 ? 'Ahead of now' : 'Behind now', 'chart', !expected ? '–' : Math.abs(gap) < 900 ? 'On pace' : dur(Math.abs(gap)), expected ? `${dur(expected)} was due by now` : 'Nothing due yet', expected && worked < expected * 0.85 ? 'warn' : gap >= 0 && expected ? 'good' : '')}
    ${t('bt-b', 'Breaks', 'pause', dur(sum((x) => x.break_secs)), 'Not counted as work')}
    ${t('bt-c', 'Activity', 'pulse', pctText(act), 'Weighted by hours', toneFor(act, 35, 50))}
    ${t('bt-d', 'Idle', 'sun', dur(sum((x) => x.idle_secs)), 'No input, still counted')}
    ${t('bt-e', 'Days late', 'cal', String(late), `${plural(sum((x) => x.days_present), 'day')} present`, late ? 'warn' : '')}
    ${t('bt-f', 'Days absent', 'alert', String(absent), `${sum((x) => x.days_leave)} on leave`, absent ? 'bad' : '')}
  </section>`;
}

// one Export button: a spreadsheet for anything, or an Excel workbook with a sheet by person and one for every day
export const exportMenu = (query, name) => html`<details class="hr-more ts-x"><summary class="btn">${icon('down')}Export${icon('dn')}</summary>
  <div class="hr-menu" role="menu"><button type="button" role="menuitem" data-act="csv" data-query="${query}" data-name="${name}.csv">${icon('file')}<span><b>CSV</b><small>One row a person a day, for any spreadsheet</small></span></button>
    <button type="button" role="menuitem" data-act="xlsx" data-query="${query}" data-name="${name}.xlsx">${icon('file')}<span><b>Excel</b><small>A sheet by person with totals, and one for every day</small></span></button>
    <button type="button" role="menuitem" data-act="tspdf" data-query="${query}" data-name="${name}.pdf">${icon('file')}<span><b>PDF, one page per person</b><small>A timesheet to sign, send to a client or file</small></span></button></div></details>`;
actions.tspdf = async (el) => {
  const m = el.closest('details'); if (m) m.open = false;
  try { await download(`/api/reports/export.pdf?${el.dataset.query}`, el.dataset.name); toast('PDF downloaded'); }
  catch (e) { toast(errMsg(e), true); }
};
actions.xlsx = async (el) => {
  const m = el.closest('details'); if (m) m.open = false;
  try { await download(`/api/reports/export.xlsx?${el.dataset.query}`, el.dataset.name); toast('Excel file downloaded'); }
  catch (e) { toast(errMsg(e), true); }
};
actions.csv = async (el) => {
  const m = el.closest('details'); if (m) m.open = false;
  try { await download(`/api/reports/export.csv?${el.dataset.query}`, el.dataset.name); toast('CSV downloaded'); }
  catch (e) { toast(errMsg(e), true); }
};
