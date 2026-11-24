import { rel, relRange, nowMs, html, raw, dur, hoursText, pctText, dayLong, dayShort, plural, tod, minOfDayIn, todayIn, relTime, addDays, mondayOf, tzLabel, tzShort, reasonLabel, fmtMin, hhmmText, ATT } from '../util.js';
import { get, qs } from '../api.js';
import { S, actions, ring, kpis, tag, attTag, liveTag, stateTags, person, ribbon, ribbonAxis, ribbonLegend, windowFor, bars, meter, toneFor, empty, setShots, shotTile, dial, findPeople, findBox, noMatch, qAttr, LIST_PAGE } from '../ui.js';
import { initials, avColor, icon } from '../util.js';
import { hrPanel } from './hr.js';
import { isMgr, companyToday, dayNav, teamSelect, breaksPanel, dayRibbonBlock, zoneBadge } from '../parts.js';
import { dueChip, openTask } from './tasks.js';
import { teamNow } from './explain.js';
import { godBand, godPanels, nudgeRules } from './fun.js';
import { funWatch, godIntro } from '../v4.js';

// ================= manager / owner =================
// Everyone sorts into one of these groups. Today they follow the live timer first, then attendance;
// on other days only attendance counts. `full` groups get a timeline row, the rest a compact name chip.
const GROUPS_TODAY = [
  ['working', 'Working now', true], ['break', 'On a break', true], ['idle', 'Idle', true], ['no_signal', 'No signal', true],
  ['not_started', 'Not started', false], ['upcoming', 'Shift starts later', false], ['done', 'Signed off', true],
  ['absent', 'Absent', false], ['leave', 'On leave', false], ['off', 'Not working today', false],
];
const GROUPS_PAST = [['done', 'Worked', true], ['absent', 'Absent', false], ['leave', 'On leave', false], ['off', 'Not working that day', false]];
const DOT = { working: 'working', break: 'break', idle: 'idle', no_signal: 'no_signal', not_started: 'late', upcoming: 'offline', done: 'offline', absent: 'late', leave: 'leave', off: 'offline' };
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
const avatarOf = (m, cls = '') => html`<span class="avatar ${cls}" style="background:${avColor(m.user_id)}">${initials(m.name)}</span>`;
// what the person is doing, in words
function nowLine(m, g, isToday) {
  const on = [m.project, m.task].filter(Boolean).join(' › ');
  if (g === 'working') return html`<span class="num" data-since="${m.since}"></span>${on ? html` · <span class="on">${on}</span>` : ' · no project chosen'}`;
  if (g === 'break') return html`${reasonLabel(m.reason)} · <span class="num" data-since="${m.since}"></span>`;
  if (g === 'idle') return html`No keyboard or mouse for <span class="num" data-since="${m.since}"></span>`;
  if (g === 'no_signal') return html`Nothing heard since ${tod(m.since, m.tz_offset_min ?? 0)}`;
  if (g === 'done') return m.first_start ? html`Started ${tod(m.first_start, m.tz_offset_min ?? 0)}${m.late_by_min > 0 ? html` · <span class="late-t">${m.late_by_min} min late</span>` : ''}` : 'Worked';
  return '';
}
function shiftBar(win, nowRel, brk, ds) {
  const [lo, hi] = win, span = Math.max(1, hi - lo), pos = (x) => Math.max(0, Math.min(100, ((x - lo) / span) * 100));
  const step = span > 600 ? 120 : 60, ticks = [];
  for (let t = Math.ceil((lo + ds) / step) * step - ds, i = 0; t <= hi; t += step, i++) { const x = pos(t); ticks.push(html`<span class="${x < 3 ? 'first' : x > 97 ? 'last' : ''}${i % 2 ? ' odd' : ''}" style="left:${x}%">${fmtMin((t + ds) % 1440).replace(':00', '')}</span>`); }
  const inShift = nowRel != null && nowRel >= lo && nowRel <= hi;
  return html`<div class="shl" role="img" aria-label="The shift, ${fmtMin((lo + ds) % 1440)} to ${fmtMin((hi + ds) % 1440)}">
    <div class="shl-t">${nowRel != null ? html`<i class="shl-done" style="width:${nowRel >= hi ? 100 : pos(nowRel)}%"></i>` : ''}${brk ? html`<i class="shl-brk" style="left:${pos(brk[0])}%;width:${pos(brk[1]) - pos(brk[0])}%" title="Scheduled break"></i>` : ''}${inShift ? html`<b class="shl-now" style="left:${pos(nowRel)}%"></b>` : ''}</div>
    <div class="shl-x">${ticks}</div></div>`;
}

export const teamPage = {
  title: 'Team activity',
  after(root) { arrive(root); },
  async load(q) {
    const own = S.me.role === 'owner';
    const [d, teams, idle, boost, inbox] = await Promise.all([get(`/api/dashboard/team${qs({ day: q.get('day'), team_id: q.get('team') })}`), get('/api/teams'), own || (S.me.role === 'manager' && S.settings.idle_tell_lead) ? get('/api/idle/board').catch(() => null) : null,
      own && !q.get('day') ? get('/api/boost').catch(() => null) : null, q.get('day') ? null : get('/api/client-inbox').catch(() => null)]);
    S.teams = teams;
    return { ...d, idle, boost, inbox };
  },
  render(d, q) {
    const k = d.kpis, today = companyToday(), isToday = d.day === today, own = S.me.role === 'owner';
    // one time axis for everyone, from the company's work day; each person's segments are moved onto it
    const ds = S.settings.day_start_min || 0;
    const onAxis = (m) => { const off = (m.day_start_min || 0) - ds; return off ? m.segs.map(([s, e, t]) => [s + off, e + off, t]) : m.segs; };
    const win = windowFor(d.members.map(onAxis), relRange(S.settings.shift_start, S.settings.shift_end, ds) || undefined);
    const shiftWin = relRange(S.settings.shift_start, S.settings.shift_end, ds) || win;
    const sb = relRange(S.settings.break_start, S.settings.break_end);
    const longBreak = Math.max(45, sb ? sb[1] - sb[0] + 15 : 0);
    const groups = (isToday ? GROUPS_TODAY : GROUPS_PAST).map(([g, label, full]) => [g, label, full, d.members.filter((m) => groupOf(m, isToday) === g)]);
    const count = (g) => (groups.find((x) => x[0] === g) || [0, 0, 0, []])[3].length;
    const n = d.members.length, sbr = relRange(S.settings.break_start, S.settings.break_end, ds);
    const nowRel = rel(minOfDayIn(S.settings.tz_offset_min || 0), ds);
    const sh = (m) => fmtMin((m + ds) % 1440), inMin = (x) => dur(Math.max(0, x) * 60);
    let headline, subline;
    if (!isToday) { headline = `${count('done')} of ${n} worked`; subline = `${dur(k.worked_secs)} tracked by the team.`; }
    else {
      headline = n ? `${count('working')} of ${n} working now` : 'Nobody here yet';
      if (shiftWin && shiftWin !== win && nowRel < shiftWin[0]) subline = `The shift starts at ${sh(shiftWin[0])}, in ${inMin(shiftWin[0] - nowRel)}.`;
      else if (shiftWin && shiftWin !== win && nowRel <= shiftWin[1]) subline = `The shift ends at ${sh(shiftWin[1])}, in ${inMin(shiftWin[1] - nowRel)}. ${dur(k.worked_secs)} tracked so far.`;
      else if (shiftWin && shiftWin !== win) subline = `The shift ended at ${sh(shiftWin[1])}. ${dur(k.worked_secs)} tracked.`;
      else subline = `${dur(k.worked_secs)} tracked today.`;
    }
    const tAtt = toneFor(k.attendance_rate, 70, 90), started = d.members.filter((x) => x.first_start).length;
    const [lo, hi] = shiftWin || [0, 1440], hours = Math.max(1, Math.min(24, Math.round((hi - lo) / 60)));
    const segsList = d.members.map(onAxis);
    const worked = Array.from({ length: hours }, (_, i) => { const a = lo + i * 60, z = a + 60; let x = 0; for (const segs of segsList) for (const [s0, e0, t] of segs) if (t === 'w') x += Math.max(0, Math.min(z, e0) - Math.max(a, s0)); return x; });
    const wmax = Math.max(1, ...worked), later = (i) => isToday && nowRel != null && lo + i * 60 > nowRel;
    const heat = worked.map((x, i) => ({ h: x ? Math.max(14, Math.round((100 * x) / wmax)) : 8, o: later(i) ? 0.35 : x ? (0.45 + 0.55 * x / wmax).toFixed(2) : 0.3, later: later(i), t: `${fmtMin((lo + i * 60 + ds) % 1440)}: ${dur(x * 60)} worked` }));
    const teamName = q.get('team') && (S.teams || []).find((t) => String(t.id) === q.get('team'));
    const since = isToday ? sinceLastLook(d.members, (m) => groupOf(m, true), `${q.get('team') || ''}`) : '';
    // ---- what needs you: one list, each with the thing to do about it ----
    const need = [];
    const msg = (id) => html`<button type="button" class="btn sm" data-act="ci-reply" data-id="${id}">Message</button>`;
    const day = (id) => html`<a class="btn sm quiet" href="#/timeline?user=${id}&day=${d.day}">See their day</a>`;
    if (isToday) for (const m of d.members) {
      const mins = m.last_seen_at ? Math.round((nowMs() - Date.parse(m.last_seen_at)) / 60000) : null;
      if (m.state === 'no_signal') need.push({ k: `n${m.user_id}`, tone: 'bad', text: html`<b>${m.name}</b>’s timer is running, but nothing has been heard for ${mins == null ? 'a while' : mins + ' min'}. The app may be closed or offline.`, act: msg(m.user_id) });
      else if (m.attendance === 'not_started') need.push({ k: `n${m.user_id}`, tone: 'bad', text: html`<b>${m.name}</b> hasn’t started the timer yet.`, act: msg(m.user_id) });
      else if (m.state === 'idle') need.push({ k: `n${m.user_id}`, tone: 'warn', text: html`<b>${m.name}</b> has been idle since ${tod(m.since, m.tz_offset_min)} with the timer running.`, act: msg(m.user_id) });
      else if (m.state === 'break' && nowMs() - Date.parse(m.since) > longBreak * 60000) need.push({ k: `n${m.user_id}`, tone: 'warn', text: html`<b>${m.name}</b> has been on a ${reasonLabel(m.reason).toLowerCase()} break for ${Math.round((nowMs() - Date.parse(m.since)) / 60000)} min.`, act: msg(m.user_id) });
      else if (m.late_by_min > 0 && m.attendance === 'late') need.push({ k: `n${m.user_id}`, tone: 'warn', text: html`<b>${m.name}</b> started ${m.late_by_min} min late.`, act: day(m.user_id) });
    }
    if (isToday && d.idle) for (const f of d.idle.flags || []) if (!need.some((x) => x.k === `n${f.user.id}`)) need.push({ k: `f${f.id}`, tone: !f.answer && f.alerted ? 'bad' : 'warn', text: html`<b>${f.user.name}</b> ${f.kind === 'idle' ? `has been idle ${f.idle_min ?? '?'} min` : `has had ${f.activity ?? f.detail?.pct ?? 0}% activity in the last hour`}. ${f.answer ? 'They answered the nudge.' : 'No answer to the nudge yet.'}`, act: msg(f.user.id) });
    if (own && Array.isArray(d.attention)) for (const a of d.attention) if (!need.some((x) => x.k === `n${a.id}`)) need.push({ k: `a${a.id}`, why: `${a.name.split(' ')[0]}: ${a.label.charAt(0).toLowerCase() + a.label.slice(1)}`, tone: a.level === 'red' ? 'bad' : 'warn', text: html`<b>${a.name}</b>: ${a.label.charAt(0).toLowerCase() + a.label.slice(1)}${a.more ? ` and ${a.more} more` : ''}.`, act: day(a.id) });
    const asks = [];
    if (k.pending_timeoff) asks.push({ k: 'to', tone: 'info', text: html`<b>${plural(k.pending_timeoff, 'time-off request')}</b> waiting for a decision.`, act: html`<a class="btn sm primary" href="#/timeoff">Review</a>` });
    if (k.pending_requests) asks.push({ k: 'rq', tone: 'info', text: html`<b>${plural(k.pending_requests, 'request')}</b> to add missing time.`, act: html`<a class="btn sm primary" href="#/requests">Review</a>` });
    if (k.tasks && k.tasks.in_review) asks.push({ k: 'rv', tone: 'info', text: html`<b>${plural(k.tasks.in_review, 'task')}</b> waiting for review.`, act: html`<a class="btn sm primary" href="#/review">Review</a>` });
    const ib = d.inbox && d.inbox.summary;
    if (ib && ib.waiting) asks.push({ k: 'ib', tone: ib.late ? 'bad' : 'warn', text: html`<b>${plural(ib.clients, 'client')}</b> ${ib.clients === 1 ? 'is' : 'are'} waiting for a reply${ib.late ? `, ${ib.late} for a long time` : ''}.`, act: html`<a class="btn sm primary" href="#/clients">Reply</a>` });
    const all = [...asks, ...need], shown = all.slice(0, 7);
    const needHtml = html`<section class="v5-sec" aria-labelledby="nd-h"><div class="v5-sh"><h2 id="nd-h">${all.length ? (all.length === 1 ? '1 thing needs you' : `${all.length} things need you`) : 'Needs you'}</h2>${isToday ? nudgeRules(d.idle) : ''}</div>
      ${all.length ? html`<div class="v5-list">${shown.map((x) => html`<div class="v5-need t-${x.tone}" data-k="${x.k}"><i aria-hidden="true"></i><span class="v5-need-t">${x.text}</span><span class="v5-need-a">${x.act}</span></div>`)}
        ${all.length > shown.length ? html`<div class="v5-more"><a href="#/shift-report?day=${d.day}">${plural(all.length - shown.length, 'more thing')} in the shift report</a></div>` : ''}</div>`
      : html`<p class="v5-ok">${isToday ? 'Nothing needs you right now. Late starts, long breaks, idle timers and requests show up here.' : 'Nothing needed attention that day.'}</p>`}</section>`;
    // ---- the owner's teams, one row each ----
    const teamsList = (S.teams || []);
    const byTeam = own && !q.get('team') && teamsList.length > 1;
    let teamsHtml = '';
    if (byTeam) {
      const rows = [...teamsList, { id: null, name: 'Not in a team', managers: [] }].map((t) => {
        const ms = d.members.filter((m) => (m.team_id ?? null) === t.id);
        if (!ms.length) return '';
        const gs = ms.map((m) => groupOf(m, isToday));
        const c = (g) => gs.filter((x) => x === g).length;
        const parts = [[c('working'), 'working'], [c('break'), 'on a break'], [c('idle'), 'idle'], [c('not_started') + c('no_signal'), 'not started'], [c('done'), 'signed off'], [c('leave'), 'on leave'], [c('absent'), 'absent']].filter(([x]) => x).map(([x, l]) => `${x} ${l}`);
        const acts = ms.filter((m) => m.activity_pct != null), act = acts.length ? Math.round(acts.reduce((a, m) => a + m.activity_pct, 0) / acts.length) : null;
        const worked = ms.reduce((a, m) => a + (m.worked_secs || 0), 0);
        const flagged = need.find((x) => ms.some((m) => x.k === `n${m.user_id}` || x.k === `a${m.user_id}`));
        const late = ms.filter((m) => groupOf(m, isToday) === 'not_started');
        const flag = late.length ? [late.length === 1 ? `${late[0].name.split(' ')[0]} hasn’t started` : `${late.length} haven’t started`, 'bad'] : flagged ? [flagged.why || 'Worth a look', 'warn'] : act != null && act < 45 ? [`Low activity, ${act}%`, 'warn'] : ['All good', 'ok'];
        return html`<tr class="link" data-k="tm${t.id}" data-act="go" data-href="#/?team=${t.id ?? ''}${q.get('day') ? '&day=' + d.day : ''}" tabindex="0">
          <td><b>${t.name}</b><span class="v5-sub">${t.managers && t.managers.length ? `Led by ${t.managers.map((x) => x.name).join(', ')}` : plural(ms.length, 'person', 'people')}</span></td>
          <td><span class="v5-sq" aria-hidden="true">${gs.slice(0, 14).map((g) => html`<i class="s-${DOT[g]}"></i>`)}${gs.length > 14 ? html`<em>+${gs.length - 14}</em>` : ''}</span><span class="v5-sub">${parts.join(', ')}</span></td>
          <td><span class="v5-flag f-${flag[1]}">${flag[0]}</span></td>
          <td class="r num"><b>${dur(worked)}</b></td>
          <td class="r num">${act == null ? html`<span class="faint">–</span>` : html`<b class="${act < 45 ? 'warn-ink' : ''}">${act}%</b>`}</td></tr>`;
      });
      teamsHtml = html`<section class="v5-sec" aria-labelledby="tm-h"><div class="v5-sh"><h2 id="tm-h">Teams</h2><a href="#/?all=1${q.get('day') ? '&day=' + d.day : ''}">Everyone in one list</a></div>
        <div class="panel flush"><div class="tbl-wrap"><table class="t v5-teams"><thead><tr><th>Team</th><th>${isToday ? 'Right now' : 'That day'}</th><th>Worth a look</th><th class="r">Worked</th><th class="r">Activity</th></tr></thead><tbody>${rows}</tbody></table></div></div></section>`;
    }
    // ---- the numbers: four that matter, the rest a click away ----
    const shots = d.recent_shots || [];
    const more = q.get('more') === '1';
    // usual for this weekday: the last few same weekdays, worked by the same time of the shift
    const hist = d.history || [], wd = dayLong(d.day).split(',')[0];
    const byNow = (h) => { if (!isToday) return h.worked_secs / 60; const x = Math.max(0, Math.min(96, (nowRel || 0) / 15)), i = Math.floor(x); return h.worked_by[i] + (i < 96 ? (h.worked_by[i + 1] - h.worked_by[i]) * (x - i) : 0); };
    const cmp = (today, past, { unit = '%', pts = false, same = 5 } = {}) => {
      const vals = past.filter((v) => v != null);
      if (today == null || !vals.length) return { badge: null, bars: [] };
      const avg = vals.reduce((a, v) => a + v, 0) / vals.length, max = Math.max(today, ...vals, 1);
      const diff = pts ? Math.round(today - avg) : avg ? Math.round((100 * (today - avg)) / avg) : 0;
      const badge = Math.abs(diff) < same ? ['Usual', ''] : [`${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)}${pts ? ' pts' : unit}`, diff > 0 ? 'up' : 'down'];
      const series = [...[...vals].reverse(), today].map((v, i, arr) => ({ h: Math.max(8, Math.round((100 * v) / max)), now: i === arr.length - 1 }));
      return { badge, bars: [...Array.from({ length: Math.max(0, 7 - series.length) }, () => ({ h: 8, none: true })), ...series], avg };
    };
    const wk_t = cmp(k.worked_secs / 60, hist.map(byNow));
    const at_t = cmp(k.attendance_rate, hist.map((h) => h.attendance_rate), { pts: true });
    const ac_t = cmp(k.activity_pct, hist.map((h) => h.activity_pct), { pts: true });
    const wp_t = { badge: k.week_pace_pct == null ? null : k.week_pace_pct >= 95 ? ['On pace', 'up'] : k.week_pace_pct >= 80 ? ['A little behind', ''] : ['Behind', 'down'], bars: (d.trend || []).map((t, i, arr) => ({ h: Math.max(8, Math.round((100 * t.worked_secs) / Math.max(1, ...arr.map((x) => x.worked_secs)))), now: t.day === d.day })) };
    const usualNote = hist.length ? `Compared with the last ${plural(hist.length, wd)}${isToday ? ' at this time' : ''}` : `Comparisons start after a few ${wd}s`;
    const trendTile = (label, value, t, extra, foot, footCls = '', valCls = '') => html`<div class="v5-num v5-tr"><span class="v5-trh"><span class="l">${label}</span>${t.badge ? html`<span class="v5-badge ${t.badge[1]}" title="${usualNote}">${t.badge[0]}</span>` : ''}</span>
      <b class="${valCls}" data-count>${value}</b>${extra || (t.bars.length ? html`<span class="v5-spark" aria-hidden="true">${t.bars.map((x, i) => html`<i class="${x.now ? 'now' : x.none ? 'none' : ''}" style="height:${x.h}%;animation-delay:${0.25 + i * 0.04}s"></i>`)}</span>` : '')}<span class="f ${footCls}">${foot}</span></div>`;
    const numsHtml = html`<section class="v5-sec" aria-labelledby="nm-h"><div class="v5-sh"><h2 id="nm-h">${isToday ? 'Today in numbers' : 'That day in numbers'}</h2><span class="v5-links"><span class="v5-usual">${usualNote}</span><a href="#/shift-report?day=${d.day}">Shift report</a><button type="button" class="linkbtn" data-act="q" ${raw(qAttr('more', more ? '' : '1'))} aria-expanded="${String(more)}">${more ? 'Fewer numbers' : 'More numbers'}</button></span></div>
      <div class="v5-numrow${shots.length ? '' : ' no-shots'}"><div class="v5-nums">
        ${trendTile('Worked', dur(k.worked_secs), wk_t, html`<div class="bt-bars" aria-hidden="true">${worked.map((x, i) => html`<i class="${later(i) ? 'later' : x ? '' : 'zero'}" style="height:${x ? Math.max(10, Math.round((100 * x) / wmax)) : 8}%"></i>`)}</div>`, isToday ? `${plural(k.working, 'person', 'people')} working now` : `${plural(k.members, 'person', 'people')} tracked`)}
        ${trendTile('Attendance', `${started} of ${k.members} in`, at_t, '', k.late_count ? `${plural(k.late_count, 'person', 'people')} started late` : !started ? 'Nobody has started yet' : 'Nobody late', k.late_count ? 'warn-ink' : '')}
        ${trendTile('Activity', pctText(k.activity_pct), ac_t, '', 'Keyboard and mouse')}
        ${trendTile('Week pace', pctText(k.week_pace_pct), wp_t, '', `${dur(k.week_secs)} of ${dur(k.week_expected_secs)} by now`, '', `${toneFor(k.week_pace_pct, 60, 85)}-ink`)}
      </div>
      ${shots.length ? html`<div class="v5-num v5-shots"><div class="v5-sh"><span class="l">${isToday ? 'Latest screenshots' : 'Screenshots'}</span><a href="#/screenshots${isToday ? '' : `?day=${d.day}`}">See all ${k.shots}</a></div>
        <div class="v5-shotg">${shots.map((s) => html`<a class="bt-shot" href="#/screenshots?user=${s.user_id}${isToday ? '' : `&day=${d.day}`}" title="${s.user_name}, ${relTime(s.taken_at)}">${s.privacy === 'full' ? html`<span class="bt-priv">${icon('lock')}</span>` : html`<img data-shot="${s.id}" alt="Screenshot by ${s.user_name}" decoding="async">`}<span class="bt-who">${s.user_name.split(' ')[0]}</span></a>`)}</div></div>` : ''}</div>
      ${more ? html`<div class="v5-extra">
        <div class="v5-num"><span class="l">On time</span><b>${pctText(k.punctuality_rate)}</b><span class="f">Of those who started</span></div>
        <div class="v5-num"><span class="l">Average break</span><b>${dur(k.avg_break_secs)}</b><span class="f">Per person who worked</span></div>
        <div class="v5-num"><span class="l">Idle time</span><b>${dur(k.idle_secs)}</b><span class="f">Still counted as work</span></div>
        <div class="v5-num"><span class="l">Tasks</span><b>${k.tasks.open} open</b><span class="f">${k.tasks.overdue} overdue, ${k.tasks.in_review} in review</span></div>
        <div class="v5-num"><span class="l">Approved first time</span><b>${pctText(k.tasks.accuracy_pct)}</b><span class="f">Tasks in the last 30 days</span></div>
        <div class="v5-num v5-wide"><span class="l">Last 7 days</span>${bars(d.trend.map((t) => ({ label: t.day === d.day ? 'Today' : dayShort(t.day).split(',')[0], sub: t.attendance_rate == null ? '' : t.attendance_rate + '% in', value: t.worked_secs, today: t.day === d.day, title: dayLong(t.day) })), { fmt: hoursText })}</div>
      </div>` : ''}</section>`;
    // ---- everyone, grouped by what they're doing ----
    const lanes = groups.map(([g, label, full, list]) => [g, label, full, findPeople(list, q)]);
    const cap = Math.max(LIST_PAGE, Number(q.get('n')) || LIST_PAGE);
    const laneMore = (list, max) => (list.length > max ? html`<tr class="lane-more"><td colspan="6"><span class="muted small">Showing ${max} of ${list.length}</span><button class="btn sm" type="button" data-act="q" ${raw(qAttr('n', String(cap + LIST_PAGE)))}>Show more</button></td></tr>` : '');
    const anyFull = groups.some(([, , full, list]) => full && list.length);
    const showRoster = !byTeam || q.get('all') === '1';
    const roster = showRoster ? html`<section class="v5-sec" aria-labelledby="ro-h"><div class="v5-sh"><h2 id="ro-h">${teamName ? teamName.name : 'Everyone'}</h2><span class="v5-links">${d.members.length > 8 ? findBox(q) : ''}<span class="v5-key"><span><i class="sw s-working"></i>Working</span><span><i class="sw s-break"></i>Break</span><span><i class="sw s-idle"></i>Idle</span></span></span></div>
      <div class="panel flush roster v5-roster">${d.members.length && !lanes.some(([, , , l]) => l.length) ? noMatch(q) : d.members.length ? html`<div class="tbl-wrap"><table class="t">${anyFull ? html`<thead><tr><th>Person</th><th class="th-rib" style="min-width:230px"><span class="sr">${isToday ? 'Today' : 'That day'}, by hour</span>${ribbonAxis(win, { maxLabels: 5, ds })}</th><th>Started</th><th class="r">Worked</th><th class="r">Activity</th><th>This week</th></tr></thead>` : ''}
          ${lanes.filter(([, , , list]) => list.length).map(([g, label, full, list]) => html`<tbody class="lane" id="lane-${g}" data-k="l${g}">
            <tr class="lane-h"><th colspan="6"><i class="sw s-${DOT[g]}"></i>${label}<span class="lane-c num">${list.length}</span></th></tr>
            ${full ? list.slice(0, cap).map((m) => {
              const wk = m.week_target_secs ? Math.round((100 * m.week_secs) / m.week_target_secs) : 0;
              const nm = m.attendance && isToday ? rel(minOfDayIn(m.tz_offset_min), ds) : null;
              return html`<tr class="link" data-k="m${m.user_id}" data-act="go" data-href="#/timeline?user=${m.user_id}&day=${d.day}" tabindex="0">
                <td class="nm"><span class="who-cell">${avatarOf(m, 'st-' + DOT[g] + (g === 'working' && isToday ? ' v5-live' : ''))}<span class="pc"><b>${m.name}${zoneBadge(m)}</b><span class="small muted">${nowLine(m, g, isToday)}</span></span></span>${peek(m, g, isToday)}</td>
                <td>${ribbon(onAxis(m), win, { nowMin: nm, ds })}</td>
                <td class="nowrap">${m.first_start ? html`<b class="num">${tod(m.first_start, m.tz_offset_min)}</b><br><span class="small ${m.late_by_min ? 'late-t' : 'muted'}">${m.late_by_min ? `${dur(m.late_by_min * 60)} late` : 'On time'}</span>` : html`<span class="faint">–</span>`}</td>
                <td class="r num"><b>${dur(m.worked_secs)}</b>${m.break_count ? html`<br><span class="small muted">${plural(m.break_count, 'break')}</span>` : ''}</td>
                <td class="r">${m.activity_pct == null ? html`<span class="faint">–</span>` : html`<span class="v5-ring t-${toneFor(m.activity_pct, 35, 50)}" style="--p:${m.activity_pct}" role="img" aria-label="${m.activity_pct}% activity"><b>${m.activity_pct}%</b></span>`}</td>
                <td style="min-width:150px"><span class="num small">${dur(m.week_secs)} <span class="muted">of ${hoursText(m.week_target_secs)}</span></span>${meter(wk)}</td></tr>`;
            }) : html`<tr class="lane-chips"><td colspan="6"><div class="pgrid2">${sortLane(list, g).slice(0, cap).map((m) => personTile(m, g, d.day, isToday))}</div></td></tr>`}
            ${laneMore(list, cap)}
          </tbody>`)}</table></div>` : empty('Nobody to show yet', html`Add people on the <a href="#/people">People</a> page.`)}</div></section>` : '';
    return html`
      <div class="page-h"><div><h1>Team activity</h1><p class="sub">${teamName ? teamName.name : 'Everyone'}, ${plural(n, 'person', 'people')}. ${dayLong(d.day)}${isToday ? ', live' : ''}.${since ? html` <span class="v5-since">${since}</span>` : ''}</p></div>
        <div class="tools">${S.me.fun_mode && isToday ? html`<a class="btn gm-go" href="#/">Back to god mode</a>` : ''}${teamSelect(q.get('team'))}${dayNav(d.day, today)}${boostTop(d, isToday)}</div>
        <div class="hero hero-team">
          <div class="ht-top">
            <div class="ht-say"><b data-count>${headline}</b><span>${subline}</span></div>
            ${isToday && shiftWin && shiftWin !== win ? html`<div class="v5-shiftw"><div class="v5-heat" role="img" aria-label="How busy each hour of the shift has been">${heat.map((x, i) => html`<i class="${x.later ? 'later' : ''}" style="height:${x.h}%;opacity:${x.o};animation-delay:${0.15 + i * 0.03}s" title="${x.t}"></i>`)}</div>${shiftBar(shiftWin, nowRel, sbr, ds)}</div>` : ''}
          </div>
          <div class="ht-groups">${groups.filter(([g, , , list]) => list.length || g === (isToday ? 'working' : 'done')).map(([g, label, , list]) => html`
            <button type="button" class="ht-g g-${g}" data-k="g${g}" data-act="lane" data-id="${g}" ${list.length && showRoster ? '' : 'disabled'}>
              <span class="ht-n"><i class="sw s-${DOT[g]}"></i><b class="num">${list.length}</b></span><span class="ht-l">${label}</span>
              <span class="stack" aria-hidden="true">${list.slice(0, list.length > 4 ? 3 : 4).map((m) => avatarOf(m))}${list.length > 4 ? html`<span class="avatar more">+${list.length - 3}</span>` : ''}</span></button>`)}</div>
        </div></div>
      ${needHtml}${teamsHtml}${numsHtml}${roster}`;
  },
};


// ---------- the small things that make the page feel alive ----------
// what changed since you last had this page open: kept in this browser only
const SEEN = 'sw-ta-seen';
let seenBase = null, seenScope = null, lastShown = 0, savedAt = 0;
function sinceLastLook(members, groupOf2, scope) {
  let store = {};
  try { store = JSON.parse(localStorage.getItem(SEEN) || '{}') || {}; } catch { store = {}; }
  const now = Date.now();
  // a new visit (away for more than a minute and a half, or another team): compare with how it was then
  if (seenScope !== scope || now - lastShown > 90000) { seenBase = store[scope] || null; seenScope = scope; }
  lastShown = now;
  const cur = Object.fromEntries(members.map((m) => [m.user_id, groupOf2(m)]));
  if (now - savedAt > 20000) { savedAt = now; store[scope] = { at: now, g: cur }; try { localStorage.setItem(SEEN, JSON.stringify(store)); } catch { /* private window */ } }
  const base = seenBase;
  if (!base || now - base.at < 60000 || now - base.at > 16 * 3600000) return '';
  const first = (m) => m.name.split(' ')[0];
  const said = [];
  for (const m of members) {
    const was = base.g[m.user_id], is = cur[m.user_id];
    if (!was || was === is) continue;
    if (is === 'working' && ['not_started', 'upcoming', 'absent', 'off'].includes(was)) said.push(`${first(m)} started`);
    else if (is === 'working' && was === 'break') said.push(`${first(m)} is back from a break`);
    else if (is === 'break') said.push(`${first(m)} went on a break`);
    else if (is === 'idle') said.push(`${first(m)} went idle`);
    else if (is === 'done' && was === 'working') said.push(`${first(m)} signed off`);
    else if (is === 'no_signal') said.push(`${first(m)}’s app went quiet`);
  }
  const at = tod(new Date(base.at).toISOString(), S.settings.tz_offset_min || 0);
  if (!said.length) return `Nothing has changed since you looked at ${at}.`;
  return `Since you looked at ${at}: ${said.slice(0, 3).join(', ')}${said.length > 3 ? `, and ${said.length - 3} more` : ''}.`;
}
// hovering a person: what they are on and their latest screenshot, without leaving the page
function peek(m, g, isToday) {
  const on = [m.project, m.task].filter(Boolean).join(' › ');
  const what = g === 'working' ? (on || 'Working, no project chosen') : g === 'break' ? `${reasonLabel(m.reason)} break` : g === 'idle' ? 'Idle with the timer running' : g === 'done' ? 'Signed off' : g === 'not_started' ? 'Hasn’t started yet' : '';
  const pic = m.last_shot_id && m.last_shot_privacy !== 'full' ? html`<img data-shot="${m.last_shot_id}" alt="" decoding="async">` : html`<span class="v5-peek-none">${icon(m.last_shot_privacy === 'full' ? 'lock' : 'camera')}</span>`;
  return html`<span class="v5-peek" aria-hidden="true">${pic}<span><b>${what || m.name}</b><small>${m.last_shot_at ? `Last screenshot ${relTime(m.last_shot_at)}` : isToday ? 'No screenshots yet today' : 'No screenshots that day'}${m.activity_pct != null ? `, ${m.activity_pct}% activity` : ''}</small></span></span>`;
}
// on arriving: numbers count up from zero, once a visit
let arrivedAt = 0;
function arrive(root) {
  const now = Date.now(), fresh = now - arrivedAt > 90000;
  arrivedAt = now;
  if (!fresh || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.classList.add('v5-arrive');
  setTimeout(() => root.classList.remove('v5-arrive'), 1400);
  for (const el of root.querySelectorAll('[data-count]')) {
    const final = el.textContent, nums = final.match(/\d+/g);
    if (!nums) continue;
    const t0 = performance.now(), D = 800;
    const step = (t) => {
      if (el.textContent !== final && !el.dataset.counting) return;   // the page changed it meanwhile
      el.dataset.counting = '1';
      const p = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - p, 3);
      let i = 0;
      el.textContent = final.replace(/\d+/g, () => String(Math.round(Number(nums[i++]) * e)).padStart(nums[i - 1].length > 1 && nums[i - 1][0] === '0' ? nums[i - 1].length : 1, '0'));
      if (p < 1) requestAnimationFrame(step); else { el.textContent = final; delete el.dataset.counting; }
    };
    requestAnimationFrame(step);
  }
}
// dealing with something: it slides out of the list while the next page opens
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('.v5-need-a a, .v5-need-a button');
  if (b) { const row = b.closest('.v5-need'); if (row && !matchMedia('(prefers-reduced-motion: reduce)').matches) row.classList.add('out'); }
}, true);

// the owner's boost, at the top of the page: the button and whether one went out this shift
function boostTop(d, isToday) {
  if (S.me.role !== 'owner' || !isToday || !d.boost) return '';
  const b = d.boost.last, sent = b && nowMs() - Date.parse(b.created_at) < 14 * 3600000;
  return html`<span class="boost-top"><button type="button" class="bt-go" data-act="boost-open">${icon('rocket')}Boost the team</button><span class="bt-st${sent ? ' sent' : ''}">${sent ? `Sent ${relTime(b.created_at)}` : 'Not sent this shift'}</span></span>`;
}
const NA_DOT = { red: 'r', amber: 'a' };

// people who aren't on a timeline row: one even tile each, saying the one thing that matters about them
const hhmm = (t) => { const [h, mm] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (mm || 0) : null; };
const until = (m) => { const sh = hhmm(m.shift_start); if (sh == null) return null; const ds = m.day_start_min || 0; return rel(sh, ds) - rel(minOfDayIn(m.tz_offset_min ?? 0), ds); };
function sortLane(list, g) {
  if (g === 'upcoming' || g === 'not_started') return [...list].sort((a, b) => (until(a) ?? 9e9) - (until(b) ?? 9e9) || a.name.localeCompare(b.name));
  return [...list].sort((a, b) => a.name.localeCompare(b.name));
}
function personTile(m, g, day, isToday) {
  const u = until(m), start = hhmm(m.shift_start);
  const at = start == null ? '' : fmtMin(start);
  let tag = '', tone = '';
  if (g === 'upcoming') { tag = u != null && u > 0 ? `in ${dur(u * 60)}` : 'soon'; tone = u != null && u <= 60 ? 'soon' : ''; }
  else if (g === 'not_started') { tag = u != null && u < 0 ? `${dur(-u * 60)} late` : 'not started'; tone = 'late'; }
  else if (g === 'absent') { tag = 'absent'; tone = 'bad'; }
  else if (g === 'leave') { tag = m.attendance === 'holiday' ? 'holiday' : 'on leave'; tone = 'leave'; }
  else tag = 'day off';
  const sub = g === 'upcoming' || g === 'not_started' ? (at ? `${g === 'upcoming' ? 'Starts' : 'Due'} ${at}` : 'No shift set') : (m.title || '');
  return html`<div class="ptile t-${tone || 'plain'}" data-k="p${m.user_id}" data-act="go" data-href="#/timeline?user=${m.user_id}&day=${day}" role="link" tabindex="0" title="${m.name}${m.title ? ', ' + m.title : ''}">
    ${avatarOf(m)}<span class="pt-m"><span class="pt-r1"><b>${m.name}</b><span class="pt-tag">${tag}</span></span><small>${g === 'upcoming' || g === 'not_started' ? html`${sub}${m.title ? html` · <span class="pt-role">${m.title}</span>` : ''}` : sub}</small></span>${g === 'not_started' && isToday ? html`<button type="button" class="pt-nudge" data-act="ci-reply" data-id="${m.user_id}" aria-label="Message ${m.name}" title="Message ${m.name}">${icon('chat')}</button>` : ''}</div>`;
}

function myTasks(sum) {
  if (!sum.next.length) return empty('Nothing assigned to you', html`<a href="#/tasks">Add a task</a> to keep track of your own work.`);
  return html`<ul class="v5-tl">${sum.next.slice(0, 6).map((t) => html`<li data-k="t${t.id}"><button type="button" class="v5-tick" data-act="task-tick" data-id="${t.id}" aria-label="Finish ${t.title}"><span></span></button>
    <span class="v5-tt" data-act="open-task" data-id="${t.id}" tabindex="0" role="button"><b>${t.title}</b><small>${t.project || 'No project'}${t.status === 'in_progress' ? ', in progress' : ''}${t.review_rounds && t.status === 'in_progress' ? ', changes asked for' : ''}</small></span><span class="v5-due">${dueChip(t)}</span></li>`)}</ul>`;
}

// row click / Enter navigates
actions.go = (el) => { location.hash = el.dataset.href; };
// a status card in the band jumps to that group in the list
actions.lane = (el) => { const t = document.getElementById('lane-' + el.dataset.id); if (t) t.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); };
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr[data-act="go"], .ptile[data-act="go"]')) { e.preventDefault(); location.hash = e.target.dataset.href; }
});

// ================= employee =================
export const mePage = {
  title: 'Your day',
  async load(q) {
    const day = q.get('day') || undefined;
    const d = await get(`/api/dashboard/me${qs({ day })}`);
    const [shots, tasks, team, hr, fun] = await Promise.all([get(`/api/screenshots${qs({ day: d.day, user_id: 'me' })}`), get('/api/tasks/summary'), get('/api/team/now').catch(() => null), S.me.hr ? get('/api/hr/overview').catch(() => null) : null, null /* god mode has its own home page now; this is the normal view */]);
    return { d, shots, tasks, team, hr, fun };
  },
  after(root, data) {
    arrive(root);
    if (!data.fun) return;
    funWatch(data.fun);
    if (data.fun.intro) godIntro(data.fun);
  },
  render({ d, shots, tasks, team, hr, fun }, q) {
    const k = d.kpis, tz = d.user.tz_offset_min, ds = d.user.day_start_min || 0, today = todayIn(tz - ds), isToday = d.day === today;
    const shift = relRange(d.user.shift_start || S.me.shift_start, d.user.shift_end || S.me.shift_end, ds), brk = relRange(d.user.break_start, d.user.break_end, ds);
    const lv = d.live || { state: 'offline' };
    const att = d.attendance;
    const win = windowFor([d.today.segs], shift || undefined);
    const recent = shots.slice(-6);
    const base = shots.length - recent.length;
    setShots(shots);
    const god = fun && isToday;
    // someone who doesn't track time (often the owner) isn't expected to work hours: no dial, no target
    if (!S.me.tracks_time && !god && !d.today.worked_secs && !(d.trend || []).some((t) => t.worked_secs)) {
      return html`
      <div class="page-h"><div><h1>Your day</h1><p class="sub">${dayLong(d.day)} · ${tzShort(d.user.tz_name, tz)}</p></div></div>
      <section class="panel"><div class="body"><p><b style="font-size:17px">You don’t track time</b></p><p class="muted">Nobody expects hours from you, and nothing about you shows as late or absent. If you want to track your own time, open the Staffwarden desktop app and press <b>Start</b>; it turns on from then.</p>${S.me.role !== 'employee' ? html`<p class="mt"><a class="btn sm" href="#/">See your team’s day</a></p>` : ''}</div></section>
      ${hr ? hrPanel(hr) : ''}
      ${isToday ? teamNow(team) : ''}
      <section class="panel flush"><header><h2>My tasks</h2><a href="#/tasks">All tasks</a></header><div class="body">${myTasks(tasks)}</div></section>`;
    }
    const nShots = shots.length;
    const statusTitle = !isToday ? html`${attTag(att.status)}` : lv.state === 'working' ? 'Your timer is running' : lv.state === 'idle' && lv.counted ? 'You seem to be away' : lv.state === 'idle' ? 'Paused: no activity' : lv.state === 'break' ? `You’re on ${reasonLabel(lv.reason).toLowerCase()}` : lv.state === 'no_signal' ? 'We can’t reach your timer' : 'Your timer is off';
    const tone = !isToday ? '' : lv.state === 'working' ? 'working' : lv.state === 'break' ? 'break' : lv.state === 'idle' ? 'idle' : lv.state === 'no_signal' ? 'no_signal' : 'offline';
    const startLine = att.first_in ? `You started at ${tod(att.first_in, tz)}${att.late_by_min ? `, ${att.late_by_min} min late` : ', on time'}.` : '';
    const pace = k.week_pace_pct == null ? '' : k.week_pace_pct >= 95 ? 'You’re on pace this week.' : `You’re at ${pctText(k.week_pace_pct)} of this week’s pace.`;
    let statusText;
    if (!isToday) statusText = att.first_in ? `Started ${tod(att.first_in, tz)}${att.last_out ? ', stopped ' + tod(att.last_out, tz) : ''}.` : 'No time tracked that day.';
    else if (lv.state === 'working') statusText = html`${lv.project ? html`On ${lv.project} for ` : 'Running for '}<span class="num" data-since="${lv.since}"></span>. ${startLine} ${pace}`;
    else if (lv.state === 'idle' && lv.counted) statusText = html`No keyboard or mouse for <span class="num" data-since="${lv.since}"></span>. Your timer is still running, and no screenshots are taken until you’re back.`;
    else if (lv.state === 'break' || lv.state === 'idle') statusText = html`For <span class="num" data-since="${lv.since}"></span>. This isn’t counted as work and no screenshots are taken. Press Resume in the desktop app when you’re back.`;
    else if (lv.state === 'no_signal') statusText = `Last heard from the desktop app at ${tod(lv.last_seen_at, tz)}. Open the app and check your connection.`;
    else statusText = html`Open the Staffwarden desktop app and press <b>Start</b>. ${startLine}`;
    const spt = S.me.shots_per_10 ?? S.settings.shots_per_10;
    const shotLine = spt === 0 ? 'Screenshots are off for you.' : `A screenshot is taken ${spt === 1 ? 'once' : `${spt} times`} every 10 minutes while your timer runs, never on a break. Private windows are hidden.`;
    const record = [
      ['On time', k.on_time_streak ? `${plural(k.on_time_streak, 'day')} in a row` : pctText(k.punctuality_30), `${pctText(k.punctuality_30)} in 30 days`],
      ['Attendance', pctText(k.attendance_30), 'Last 30 days'],
      ['Approved first time', pctText(k.tasks.accuracy_pct), `${plural(k.tasks.done_30, 'task')} done in 30 days`],
      ['Paid time off', `${plural(k.leave_left, 'day')} left`, `${k.leave_taken} of ${k.leave_allowance} used this month`],
    ];
    return html`
      ${god ? godBand(fun, d) : ''}${god ? godPanels(fun, d) : ''}
      ${god ? '' : html`<div class="page-h"><div><h1>${isToday ? 'Your day' : 'Your day, ' + dayShort(d.day)}</h1><p class="sub">${dayLong(d.day)}${shift ? `. Your shift is ${fmtMin((shift[0] + ds) % 1440)} to ${fmtMin((shift[1] + ds) % 1440)}` : ''}. ${tzShort(d.user.tz_name, tz)}</p></div>
        <div class="tools">${dayNav(d.day, today)}</div>
        <div class="hero hero-day v5-dayhero">${dial(d.today.segs, shift || win, { size: 232, stroke: 14, ticks: true, now: isToday ? rel(minOfDayIn(tz), ds) : null, brk, ping: lv.state === 'working', key: 'me', center: html`<span class="cap">Worked</span><b class="big num" data-count>${dur(k.worked_secs)}</b><span class="cap">of ${dur(k.daily_target_secs)}</span>` })}
          <div class="hero-side">
            <div class="v5-state" aria-label="Timer status"><b class="v5-st t-${tone}">${tone ? html`<i aria-hidden="true"></i>` : ''}${statusTitle}</b><p>${statusText}</p></div>
            <div class="hero-stats"><div><span>Breaks</span><b class="num" data-count>${dur(k.break_secs)}</b><small>${k.break_count ? plural(k.break_count, 'break') : 'None yet'}</small></div><div><span>Activity</span><b class="num" data-count>${pctText(k.activity_pct)}</b><small>Keyboard and mouse</small></div><div><span>This week</span><b class="num" data-count>${dur(k.week_secs)}</b><small>${pctText(k.week_pace_pct)} of pace, ${hoursText(k.week_target_secs)}</small></div></div>
            <div class="hero-legend"><span><i class="sw s-working"></i>Working</span><span><i class="sw s-break"></i>Break</span><span><i class="sw s-idle"></i>Idle</span>${brk ? html`<span><i class="sw sched"></i>Planned break</span>` : ''}</div>
            <p class="v5-shotline">${shotLine} ${nShots ? html`<a href="#/screenshots?day=${d.day}">See your ${plural(nShots, 'screenshot')}${isToday ? ' from today' : ''}</a>` : ''}</p>
          </div></div></div>`}
      ${S.me.policy_changes && S.me.policy_changes.reaccept ? html`<div class="banner warn"><span><b>What Staffwarden captures has changed.</b> Read what changed and agree before your next start.</span><a class="btn sm" href="#/profile">See what changed</a></div>` : ''}
      ${hr ? hrPanel(hr) : ''}
      <div class="v5-two">
        <section class="panel flush v5-tasks" aria-labelledby="mt-h"><header><h2 id="mt-h">Your tasks</h2><a href="#/tasks">See all</a></header><div class="body">${myTasks(tasks)}</div></section>
        <section class="panel flush" aria-labelledby="bk-h"><header><h2 id="bk-h">Breaks and idle time</h2></header><div class="body">${breaksPanel(d.today.breaks, tz, d.day)}</div></section>
      </div>
      <div class="v5-two">
        <section class="panel" aria-labelledby="l7-h"><header><h2 id="l7-h">Last 7 days</h2><span class="muted small">Hours worked</span></header><div class="body">
          ${bars(d.trend.map((t) => ({ label: t.day === d.day ? 'Today' : dayShort(t.day).split(',')[0], sub: t.expected_secs ? 'of ' + hoursText(t.expected_secs) : '', value: t.worked_secs, today: t.day === d.day, title: dayLong(t.day) })), { fmt: hoursText })}</div></section>
        <section class="panel flush" aria-labelledby="rc-h"><header><h2 id="rc-h">Your record</h2><a href="#/performance">More</a></header><div class="body"><ul class="v5-rec">${record.map(([l, v, f]) => html`<li><span>${l}<small>${f}</small></span><b>${v}</b></li>`)}</ul></div></section>
      </div>
      ${isToday ? teamNow(team) : ''}`;
  },
};
