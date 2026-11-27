import { html, raw, icon, dur, pctText, dayShort, dayMD, addDays, mondayOf, monthKey, monthStart, monthEnd, addMonths, plural, hoursText } from '../util.js';
import { get, qs } from '../api.js';
import { S, actions, kpis, empty, meter, qAttr, findPeople, findBox, longList, noMatch } from '../ui.js';
import { teamSelect, companyToday } from '../parts.js';
import { exportMenu } from './timesheets.js';
import { periodPicker, stepRange } from '../period.js';

function presets(today) {
  const mon = mondayOf(today), m = monthKey(today);
  return [
    ['Today', today, today], ['Yesterday', addDays(today, -1), addDays(today, -1)],
    ['This week', mon, addDays(mon, 6)], ['Last week', addDays(mon, -7), addDays(mon, -1)],
    ['This month', monthStart(m), monthEnd(m)], ['Last month', monthStart(addMonths(m, -1)), monthEnd(addMonths(m, -1))],
    ['Last 30 days', addDays(today, -29), today], ['This year', `${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`],
  ];
}

// the period button for any page that keeps its range in ?from=&to=
export function rangePicker(from, to, today, extra = {}) {
  const list = presets(today), on = list.find((p) => p[1] === from && p[2] === to);
  const [pf, pt] = stepRange(from, to, -1), [nf, nt] = stepRange(from, to, 1);
  return periodPicker({
    name: on ? on[0] : 'Custom', from, to,
    items: list.map(([label, f, t]) => ({ label, set: { ...extra, from: f, to: t }, on: on && on[0] === label })),
    prev: { ...extra, from: pf, to: pt }, next: nf > today ? null : { ...extra, from: nf, to: nt },
    cal: { from, to, max: today, extra },
  });
}

export default {
  title: 'Reports',
  async load(q) {
    const today = companyToday();
    const from = q.get('from') || mondayOf(today), to = q.get('to') || addDays(mondayOf(today), 6);
    const group = q.get('group') || 'member';
    const [r, teams, byDay, sheet] = await Promise.all([get(`/api/reports${qs({ from, to, group, team_id: q.get('team') })}`), get('/api/teams'),
      group === 'day' ? null : get(`/api/reports${qs({ from, to, group: 'day', team_id: q.get('team') })}`).catch(() => null),
      // what the schedule expected each day, for the line on the chart
      get(`/api/timesheets${qs({ from, to, team_id: q.get('team') })}`).catch(() => null)]);
    S.teams = teams;
    const expected = {};
    if (sheet) for (const row of sheet.rows) for (const [d, c] of Object.entries(row.cells)) expected[d] = (expected[d] || 0) + (c.expected_secs || 0);
    return { r, from, to, group, today, expected, days: group === 'day' ? r.rows : byDay ? byDay.rows : [] };
  },
  render({ r, from, to, group, today, days, expected }, q) {
    const rows = sortRows(r.rows, q.get('rsort'));
    // many people or projects: find one by name, 25 at a time (by day stays whole)
    const shown = group === 'day' ? rows : findPeople(rows, q, (x) => x.label), pg = group === 'day' ? { items: rows, more: '' } : longList(shown, q);
    const worked = rows.reduce((n, x) => n + x.worked_secs, 0);
    const maxW = Math.max(1, ...rows.map((x) => x.worked_secs));
    const actW = rows.reduce((n, x) => n + (x.activity_pct == null ? 0 : x.activity_pct * x.worked_secs), 0);
    const sum = (k) => rows.reduce((n, x) => n + x[k], 0);
    const full = group !== 'project';
    const label = { member: 'Person', project: 'Project', day: 'Day' }[group];
    const exportQ = `from=${from}&to=${to}${q.get('team') ? '&team_id=' + q.get('team') : ''}`;
    return html`
      <div class="page-h"><div><h1>Reports</h1><p class="sub">Hours, breaks, activity and attendance for any period</p></div>
        <div class="tools rp-tools"><div class="seg" role="group" aria-label="Group by">${[['member', 'By person'], ['project', 'By project'], ['day', 'By day']].map(([v, t]) => html`<button type="button" data-act="q" ${raw(qAttr('group', v))} aria-pressed="${String(group === v)}">${t}</button>`)}</div>
          ${teamSelect(q.get('team'))}${rangePicker(from, to, today)}${exportMenu(exportQ, `timesheets-${from}-to-${to}`)}</div></div>
      ${reportBento({ rows, days, from, to, group, full, worked, act: worked ? Math.round(actW / worked) : null, sum, expected, today })}
      <section class="panel flush">${group !== 'day' && rows.length > 8 ? html`<header><h2>${group === 'member' ? 'People' : 'Projects'}</h2>${findBox(q, group === 'member' ? 'Find a person' : 'Find a project')}</header>` : ''}<div class="body">${rows.length && !shown.length ? empty(`Nothing called “${q.get('find')}”`, 'Check the spelling, or clear the search.') : rows.length ? html`<div class="tbl-wrap"><table class="t rp-t"><thead><tr>${sth(q, 'label', label)}${sth(q, 'worked_secs', 'Worked', 'rp-w')}${full ? html`${sth(q, 'break_secs', 'Breaks', 'r')}${sth(q, 'idle_secs', 'Idle', 'r')}${sth(q, 'activity_pct', 'Activity', 'r')}` : ''}${sth(q, 'days_worked', 'Days worked', 'r')}${full ? html`${sth(q, 'late_days', 'Late', 'r')}${sth(q, 'absent_days', 'Absent', 'r')}${sth(q, 'shots', 'Screenshots', 'r')}` : ''}</tr></thead><tbody>
        ${pg.items.map((x) => html`<tr data-k="${x.key}"><td><b>${group === 'day' ? dayShort(x.label) : x.label}</b></td>
          <td><span class="pct"><b class="num" style="min-width:64px">${dur(x.worked_secs)}</b>${meter((100 * x.worked_secs) / maxW)}</span></td>
          ${full ? html`<td class="r num">${dur(x.break_secs)}</td><td class="r num">${dur(x.idle_secs)}</td><td class="r num">${pctText(x.activity_pct)}</td>` : ''}
          <td class="r num">${x.days_worked}</td>${full ? html`<td class="r num">${x.late_days || '–'}</td><td class="r num">${x.absent_days || '–'}</td><td class="r num">${x.shots}</td>` : ''}</tr>`)}</tbody></table></div>${pg.more}` : empty('No data for this period', 'Try a longer period or another team.')}</div></section>`;
  },
};

// the period as a bento: the total, the team's hours each day, the other numbers, and who did the most
function reportBento({ rows, days, from, to, group, full, worked, act, sum, expected, today }) {
  const ds = [...days].sort((a, b) => (a.label < b.label ? -1 : 1)), dmax = Math.max(1, ...ds.map((x) => x.worked_secs));
  const workedDays = ds.filter((x) => x.worked_secs > 0).length;
  const step = Math.max(1, Math.ceil(ds.length / 6));
  const top = [...rows].sort((a, b) => b.worked_secs - a.worked_secs).filter((x) => x.worked_secs).slice(0, 3);
  const t = (cls, label, ic, val, foot, tone = '') => html`<div class="kpi ${cls} ${tone}"><div class="l">${icon(ic)}${label}</div><div class="v">${val}</div><div class="f">${foot}</div></div>`;
  return html`<section class="kpis bento rp-bento${full ? '' : ' short'}" aria-label="The period at a glance">
    <div class="kpi bt-tw"><div class="l">${icon('clock')}Total worked</div><div class="v rp-big">${dur(worked)}</div><div class="f">${dayMD(from)} to ${dayMD(to)}${full && rows.length ? `, ${plural(rows.length, group === 'day' ? 'day' : 'person', group === 'day' ? 'days' : 'people')}` : ''}</div></div>
    <div class="kpi bt-ch"><div class="l">${icon('chart')}Team hours per day${workedDays ? html`<span class="bt-r">Average ${hoursText(worked / workedDays)} on working days</span>` : ''}</div>
      ${ds.length ? dayChart(ds, expected, today) : html`<div class="bt-noshot">${icon('chart')}<span>No hours in this period.</span></div>`}</div>
    ${full ? html`${t('bt-ac', 'Activity', 'pulse', pctText(act), 'Weighted by hours')}
      ${t('bt-br', 'Breaks', 'pause', dur(sum('break_secs')), 'Not counted as work')}
      ${t('bt-id', 'Idle', 'sun', dur(sum('idle_secs')), 'Still counted as work')}
      ${t('bt-ld', 'Late days', 'cal', String(sum('late_days')), 'After the grace period', sum('late_days') ? 'warn' : '')}
      ${t('bt-ab', 'Absent days', 'alert', String(sum('absent_days')), 'No work, no leave', sum('absent_days') ? 'bad' : '')}
      <div class="kpi bt-mh"><div class="l">${icon('trophy')}Most hours</div>${top.length ? html`<ol class="rp-top">${top.map((x, i) => html`<li><span class="num">${i + 1}</span><b>${group === 'day' ? dayShort(x.label) : x.label}</b><span class="num">${dur(x.worked_secs)}</span></li>`)}</ol>` : html`<div class="f">Nobody has tracked time yet</div>`}</div>`
    : t('bt-ac', 'Projects', 'folder', String(rows.length), 'With time tracked')}
  </section>`;
}


// the team's hours each day, on a real scale: hours up the side, the hours on every bar (when there is room),
// a tick where the schedule expected the team to be that day, and today drawn as so far
function dayChart(ds, expected, today) {
  const H = 3600, max = Math.max(1, ...ds.map((x) => Math.max(x.worked_secs, expected[x.label] || 0))) / H;
  const step = [1, 2, 4, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => max / s <= 4) || 1000, top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
  const pc = (secs) => `${Math.min(100, (100 * secs) / (top * H)).toFixed(2)}%`;
  const roomy = ds.length <= 16, every = Math.max(1, Math.ceil(ds.length / 8)), anyExp = ds.some((x) => expected[x.label]);
  return html`<div class="rpc" role="img" aria-label="Hours worked each day: ${ds.map((x) => `${dayShort(x.label)} ${hoursText(x.worked_secs)}${expected[x.label] ? ` of ${hoursText(expected[x.label])} expected` : ''}`).join(', ')}">
    <div class="rpc-y" aria-hidden="true">${ticks.map((v) => html`<span style="bottom:${(100 * v) / top}%">${v}h</span>`)}</div>
    <div class="rpc-plot" aria-hidden="true">${ticks.map((v) => html`<i class="rpc-g" style="bottom:${(100 * v) / top}%"></i>`)}
      <div class="rpc-bars">${ds.map((x) => {
        const e = expected[x.label] || 0, now = x.label === today, w = x.worked_secs, future = x.label > today;
        const inside = w / (top * H) >= 0.14, rest = !w && !e;
        // the hours sit inside the top of the bar; a short bar has them just above, clear of the expected tick
        const lbl = roomy && w ? (inside ? html`<b class="num in" style="bottom:calc(${pc(w)} - 24px)">${hoursText(w)}</b>` : html`<b class="num" style="bottom:calc(${e > w ? pc(e) : pc(w)} + 6px)">${hoursText(w)}</b>`) : '';
        return html`<span class="rpc-b${now ? ' now' : ''}${w ? '' : ' zero'}${rest ? ' rest' : ''}" title="${dayShort(x.label)}: ${dur(w)}${e ? ` of ${dur(e)} expected` : ''}${now ? ', so far' : ''}">
        ${lbl}${w ? html`<i style="height:${pc(w)}"></i>` : rest ? (roomy ? html`<em>${future ? 'Nothing due' : 'No work due'}</em>` : '') : html`<i class="none" style="height:2px"></i>`}${e ? html`<s style="bottom:${pc(e)}"></s>` : ''}</span>`; })}</div></div>
    <div class="rpc-x" aria-hidden="true">${ds.map((x, i) => html`<small class="${x.label === today ? 'today' : ''}">${x.label === today && roomy ? 'Today' : i % every === 0 ? dayMD(x.label) : ''}</small>`)}</div>
    <div class="rpc-key" aria-hidden="true"><span><i></i>Worked</span>${anyExp ? html`<span><i class="e"></i>Expected that day</span>` : ''}${ds.some((x) => x.label === today) ? html`<span><i class="n"></i>Today, so far</span>` : ''}</div></div>`;
}

// the table sorts by any column: click once for the biggest first (A to Z for names), again to reverse
const sortRows = (rows, key) => {
  if (!key) return rows;
  const desc = !key.startsWith('-'), k = key.replace(/^-/, '');
  const val = (x) => (k === 'label' ? String(x.label) : x[k] ?? -1);
  const out = [...rows].sort((a, b) => { const x = val(a), y = val(b); return typeof x === 'string' ? x.localeCompare(y) : y - x; });
  return k === 'label' ? (desc ? out : out.reverse()) : (desc ? out : out.reverse());
};
function sth(q, k, label, cls = '', style = '') {
  const cur = q.get('rsort') || '', on = cur.replace(/^-/, '') === k, first = k === 'label' ? k : k;
  const next = on && !cur.startsWith('-') ? `-${k}` : first;
  const dir = !on ? 'none' : (k === 'label') === !cur.startsWith('-') ? 'ascending' : 'descending';
  return html`<th class="${cls}" style="${style}" aria-sort="${dir}"><button type="button" class="tsg-sb" data-act="q" ${raw(qAttr('rsort', next))}>${label}<svg class="ic tsg-ar${on ? ' on' : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="${!on ? 'M8 9l4-4 4 4M8 15l4 4 4-4' : dir === 'ascending' ? 'M12 19V5M6 11l6-6 6 6' : 'M12 5v14M6 13l6 6 6-6'}"/></svg></button></th>`;
}
