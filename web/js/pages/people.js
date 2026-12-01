import { html, raw, esc, icon, initials, avColor, copyText, tzLabel, hhmmText, hoursText, relTime, plural, dur, tzPlace, zoneName, zoneShort, zoneOffset, fmtMin, tod, nowMs } from '../util.js';
import { shotsShort, SHOT_WINDOWS } from '../shots.js';
import { get, post, patch, del, qs } from '../api.js';
import { S, actions, tag, person, empty, openModal, confirmBox, toast, errMsg, liveTag, timeInput, qAttr } from '../ui.js';
import { pickBox, pickBar, syncPick } from './bulk.js';
import { isMgr, zoneOptions, readZone } from '../parts.js';
import { loginsEditor, loginsResult } from '../logins.js';
import { PRIVATE_KINDS } from './settings.js';

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
let cache = { users: [], teams: [] };

export default {
  title: 'People',
  async load() {
    const [users, teams, downloads] = await Promise.all([get('/api/users?all=1'), get('/api/teams'), get('/api/downloads').catch(() => [])]);
    S.teamsCache = teams;   // for the Team settings dialog
    S.teams = teams; cache = { users, teams };
    return { users, teams, downloads };
  },
  after(view) { syncPick(view); },
  render({ users, teams, downloads = [] }, q) {
    const owner = S.me.role === 'owner';
    const teamF = q.get('team') || '', show = q.get('show') || 'all';
    const st = S.settings;
    const active = users.filter((u) => u.active);
    const working = (u) => ['working', 'break', 'idle'].includes(u.state);
    const needs = (u) => !!setupOf(u, downloads);
    const inTeam = active.filter((u) => !teamF || String(u.team_id) === teamF);
    const counts = { all: inTeam.length, working: inTeam.filter(working).length, offline: inTeam.filter((u) => u.tracks_time && !working(u)).length, attention: inTeam.filter(needs).length };
    // name what needs doing, so the filter says why: no desktop app yet, an update, or the policy not accepted
    const kinds = new Set(inTeam.flatMap((u) => problems(u, downloads).map((x) => (x.kind === 'app' && /^Update/.test(x.text) ? 'update' : x.kind))));
    const attnLabel = kinds.size === 1 ? { app: 'No desktop app yet', update: 'App update waiting', policy: 'Policy not accepted' }[[...kinds][0]] : 'Needs setup';
    const list = inTeam.filter((u) => show === 'working' ? working(u) : show === 'offline' ? u.tracks_time && !working(u) : show === 'attention' ? needs(u) : true)
      .sort((a, b) => (working(b) - working(a)) || a.name.localeCompare(b.name));
    const gone = users.filter((u) => !u.active);
    const setup = show === 'attention';
    const seg = (v, label, n) => html`<button type="button" data-act="q" ${raw(qAttr('show', v === 'all' ? '' : v))} aria-pressed="${String(show === v)}" class="${v === 'attention' && n ? 'pp-warnf' : ''}" data-k="f${v}">${label} <span class="faint num">${n}</span></button>`;
    // the most people the company's plan is for (set by Staffwarden); the owner isn't counted
    const lim = S.me.people_limit;
    const used = lim ? (S.me.role === 'owner' ? users.filter((u) => u.active && u.role !== 'owner').length : lim.used) : 0;
    const full = !!lim && used >= lim.max;
    const limText = !lim ? '' : used > lim.max ? `${used - lim.max} over your ${lim.max}-person plan` : full ? `all ${lim.max} places on your plan used` : `${lim.max - used} of ${lim.max} places left`;
    const addItem = (act, ic, label, text) => html`<button type="button" role="menuitem" data-act="${act}" ${act === 'edit-user' ? raw('data-id=""') : ''} ${full ? raw('disabled') : ''}>${icon(ic)}<span><b>${label}</b><small>${text}</small></span></button>`;
    return html`
      <div class="page-h"><div><h1>People</h1><p class="sub">${plural(active.length, 'person', 'people')}${counts.working ? `, ${counts.working} working now` : ''}${lim ? html`, <span class="pp-lim${full ? ' full' : ''}" title="Your plan is for ${lim.max} people. You, the owner, aren’t counted.">${limText}</span>` : ''}</p></div>
        <div class="tools">${owner ? html`<a class="btn" href="#/shotrates" title="Set screenshot rates per person">Screenshot rates</a>` : ''}${owner ? html`<button class="btn" data-act="new-team">New team</button>` : ''}
          <details class="hr-more pp-add" data-k="pp-add"><summary class="btn primary">${raw('+')} Add people ${icon('dn')}</summary>
            <div class="hr-menu" role="menu" aria-label="Add people">${full ? html`<p class="pp-limnote">${icon('users')}<span><b>No places left</b><small>Your plan is for ${lim.max} people. Archive someone who has left, or ask Staffwarden for more places.</small></span></p>` : ''}${addItem('invite-many', 'mail', 'Invite by email', 'They get a link and set their own password.')}${addItem('pp-import', 'file', 'From a spreadsheet', 'Names, teams, hours and pay from Excel or CSV.')}${addItem('create-logins', 'lock', 'Create logins', 'For people without a work email: a username and a one-time password.')}${addItem('edit-user', 'user', 'Add one person yourself', 'Fill in their details, then invite them later.')}</div></details></div></div>

      <section class="p3-facts pp-sched" aria-label="Company schedule">
        <div class="p3-fact pp-sched-h"><span class="fv">Company schedule</span>${owner ? html`<a class="fs-link" href="#/settings">Change</a>` : html`<span class="fs">Everyone, unless their row says otherwise</span>`}</div>
        <div class="p3-fact"><span class="fl">Shift</span><span class="fv num">${shiftWords(st.shift_start, st.shift_end)}</span></div>
        <div class="p3-fact"><span class="fl">Break</span><span class="fv num">${st.break_start ? `${hhmmText(st.break_start)} – ${hhmmText(st.break_end)}` : 'None set'}</span></div>
        <div class="p3-fact"><span class="fl">Days</span><span class="fv">${daysText(st.work_days)}</span></div>
        <div class="p3-fact"><span class="fl">Weekly target</span><span class="fv num">${hoursText(st.weekly_target_min * 60)}</span></div>
        <div class="p3-fact"><span class="fl">Screenshots</span><span class="fv">${st.shots_per_10 === 0 ? 'Off' : shotsText(st.shots_per_10, st.shots_window)}</span></div>
        <div class="p3-fact"><span class="fl">Time zone</span><span class="fv">${tzPlace(st.tz_name, st.tz_offset_min)}</span></div>
      </section>

      <div class="p3-bar pp-bar">
        <div class="seg" role="group" aria-label="Show">${seg('all', 'Everyone', counts.all)}${seg('working', 'Working now', counts.working)}${seg('offline', 'Not working', counts.offline)}${seg('attention', 'Needs setup', counts.attention)}</div>
        <label class="psearch pp-find"><span class="sr">Find a person</span>${icon('search')}<input type="search" id="pfind" placeholder="Find by name, email or job" autocomplete="off" data-find></label>
        ${teams.length ? html`<label class="sr" for="tf">Team</label><select id="tf" class="fsel${teamF ? ' set' : ''}" data-q="team"><option value="">All teams</option>${teams.map((t) => html`<option value="${t.id}" ${String(t.id) === teamF ? raw('selected') : ''}>${t.name}</option>`)}</select>` : ''}
        ${show !== 'all' || teamF ? html`<span class="p3-count" role="status">Showing ${list.length} of ${plural(active.length, 'person', 'people')}</span>` : ''}
      </div>

      <section class="panel flush pp-panel">${pickBar(list)}${list.length ? html`<ul class="pp-list"><li class="pp-row pp-head" aria-hidden="true"><span>Person</span><span class="pp-tm">Team</span><span>Right now</span><span>${setup ? 'What needs doing' : 'Schedule'}</span><span></span></li>${list.map((u, i) => personRow(u, teams, downloads, st, { setup, extra: i >= ppShown }))}</ul>${list.length > ppShown ? html`<div class="lst-more pp-more"><span class="muted small">Showing ${ppShown} of ${list.length}</span><button class="btn sm" type="button" data-act="pp-more">Show ${Math.min(25, list.length - ppShown)} more</button></div>` : ''}`
        : empty(show === 'all' ? 'No one here yet' : show === 'attention' ? 'Everyone is set up' : 'No one matches', show === 'all' ? 'Add your first team member with Add people.' : show === 'attention' ? 'Nobody is waiting on an invite, a desktop app or an update.' : 'Try another filter.', { icon: show === 'attention' ? 'check' : 'users' })}</section>

      ${gone.length ? html`<details class="panel pgone" data-k="gone"><summary>Deactivated <span class="muted">${gone.length}</span></summary><ul class="pp-list">${gone.map((u) => personRow(u, teams, downloads, st, {}))}</ul></details>` : ''}

      <div class="pp-sec"><h2>Teams</h2><span class="muted small">Managers only see the teams they run.</span></div>
      ${teams.length ? html`<div class="pp-teams">${teams.map((t) => {
        const mem = active.filter((u) => u.team_id === t.id), d = teamDiffs(t);
        return html`<section class="pp-team" data-k="t${t.id}" aria-label="${t.name}">
          <h3>${t.name} <span>${plural(t.members, 'person', 'people')}</span></h3>
          <div class="pp-tline">${mem.length ? html`<span class="p3-stack">${mem.slice(0, 5).map((u) => html`<span class="avatar" style="background:${avColor(u.id)}" title="${u.name}">${initials(u.name)}</span>`)}${mem.length > 5 ? html`<span class="avatar more">+${mem.length - 5}</span>` : ''}</span>` : ''}<span>${t.managers.length ? `Run by ${t.managers.map((m) => m.name).join(', ')}` : 'No manager yet'}</span></div>
          <div class="pp-tline">${d.length ? html`<span class="pp-chip" title="${d.map(([k, v]) => `${k}: ${v}`).join(', ')}">${d[0][0]}: ${d[0][1]}</span>${d.length > 1 ? html`<span class="pp-chip more" title="${d.slice(1).map(([k, v]) => `${k}: ${v}`).join(', ')}">+${d.length - 1}</span>` : ''}` : html`<span class="faint">Follows the company settings</span>`}</div>
          ${owner ? html`<div class="pp-tact"><button class="btn sm" data-act="team-settings" data-id="${t.id}">Team settings</button><button class="linkbtn" data-act="rename-team" data-id="${t.id}" data-name="${t.name}">Rename</button><button class="linkbtn danger" data-act="del-team" data-id="${t.id}" data-name="${t.name}">Delete</button></div>` : ''}
        </section>`;
      })}</div>` : html`<section class="panel">${empty('No teams yet', owner ? 'Teams give each manager their own group of people. Create one with New team.' : 'No teams yet.', { icon: 'users' })}</section>`}`;
  },
};

// 25 people at a time; Show more adds 25 (kept while the page refreshes itself)
let ppShown = 25;
actions['pp-more'] = () => { ppShown += 25; S.refresh(); };
// Finding a person filters the list as you type, without reloading (and survives live refreshes).
let findStyle = null;
document.addEventListener('input', (e) => {
  if (!e.target || !e.target.matches || !e.target.matches('input[data-find]')) return;
  if (!findStyle) { findStyle = document.createElement('style'); document.head.appendChild(findStyle); }
  const v = e.target.value.trim().toLowerCase().replace(/["\\]/g, '');
  // while finding, every row is searched (not only the first 25 on show)
  findStyle.textContent = v ? `.pp-x { display: grid !important; } .pp-more { display: none !important; } .prow[data-find]:not([data-find*="${v}"]), .pp-row[data-find]:not([data-find*="${v}"]) { display: none !important; }` : '';
});

// ---------- one person ----------
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function daysText(wd) {
  const d = String(wd || '').split(',').filter(Boolean).map(Number).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (!d.length) return 'None';
  const idx = d.map((x) => (x + 6) % 7);           // Monday = 0
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  return run && d.length > 2 ? `${DAY_SHORT[d[0]]} – ${DAY_SHORT[d[d.length - 1]]}` : d.map((x) => DAY_SHORT[x]).join(', ');
}
function shiftWords(a, b) {
  if (!a || !b) return '–';
  return `${hhmmText(a)} – ${hhmmText(b)}`;
}
// ---------- different hours on some days (a half day on Saturday) ----------
const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const hm = (v) => { if (!v) return null; const [h, m] = v.split(':').map(Number); return h * 60 + m; };
// minutes of work in a shift: its length less its break
const lenOf = (s, e, bs, be) => {
  if (hm(s) == null || hm(e) == null || s === e) return null;
  const len = ((hm(e) - hm(s)) + 1440) % 1440 || 1440;
  const b = hm(bs) != null && hm(be) != null && bs !== be ? ((hm(be) - hm(bs)) + 1440) % 1440 : 0;
  return Math.max(0, len - b);
};
function dhRow(day, h = {}) {
  return html`<div class="dh-row">
    <label class="dh-f"><span>Day</span><select name="dh_day">${DAYS.map(([v, n]) => html`<option value="${v}" ${v === day ? raw('selected') : ''}>${DAY_LONG[v]}</option>`)}</select></label>
    <label class="dh-f"><span>Starts</span>${timeInput({ name: 'dh_s', value: h.shift_start || '', placeholder: 'Starts' })}</label>
    <label class="dh-f"><span>Ends</span>${timeInput({ name: 'dh_e', value: h.shift_end || '', placeholder: 'Ends' })}</label>
    <button type="button" class="btn icon dh-del" data-act="dh-del" aria-label="Remove this day" title="Remove this day">${icon('trash')}</button>
    <div class="dh-brk"><span>Break (optional)</span>${timeInput({ name: 'dh_bs', value: h.break_start || '', label: 'Break starts', placeholder: 'From' })}<span aria-hidden="true">to</span>${timeInput({ name: 'dh_be', value: h.break_end || '', label: 'Break ends', placeholder: 'To' })}</div>
  </div>`;
}
function dhSection(u) {
  const rows = Object.entries((u && u.day_hours) || {}).sort(([a], [b]) => ((Number(a) + 6) % 7) - ((Number(b) + 6) % 7));
  return html`<div class="dh">
    <div class="dh-head"><div><h3>Different hours on some days</h3><p class="hint">For a half day on Saturday, say. That day expects its own hours, the other working days share the rest of the weekly target, and the desktop app follows these hours on that day.</p></div>
      <button type="button" class="btn sm" data-act="dh-add">${icon('plus')} Add a day</button></div>
    <div class="dh-list${rows.length ? '' : ' empty'}">${rows.map(([d, h]) => dhRow(Number(d), h))}</div>
    <p class="dh-sum small" aria-live="polite"></p></div>`;
}
// The line under the list: what each day now expects.
function dhUpdate(form) {
  const list = form.querySelector('.dh-list'), sum = form.querySelector('.dh-sum');
  if (!list || !sum) return;
  const rows = [...list.querySelectorAll('.dh-row')];
  list.classList.toggle('empty', !rows.length);
  if (!rows.length) { sum.textContent = ''; return; }
  const weekly = form.weekly_h.value === '' ? S.settings.weekly_target_min : Math.round(Number(form.weekly_h.value) * 60);
  const days = new Set([...form.querySelectorAll('input[name="wd"]:checked')].map((i) => Number(i.value)));
  const special = new Map();
  for (const r of rows) {
    const d = Number(r.querySelector('[name="dh_day"]').value);
    special.set(d, lenOf(r.querySelector('[name="dh_s"]').value, r.querySelector('[name="dh_e"]').value, r.querySelector('[name="dh_bs"]').value, r.querySelector('[name="dh_be"]').value));
    days.add(d);
  }
  const parts = [...special].map(([d, m]) => `${DAY_LONG[d]}: ${m == null ? 'add a start and an end' : dur(m * 60)}`);
  const known = [...special.values()].filter((m) => m != null).reduce((a, b) => a + b, 0);
  const others = [...days].filter((d) => !special.has(d)).length;
  if (others) parts.push(`other working days: ${dur(Math.round(Math.max(0, weekly - known) / others) * 60)} each`);
  sum.textContent = `Expected ${parts.join(' · ')} (${hoursText(weekly * 60)} a week)`;
}
const tickDay = (form, d) => { const box = form.querySelector(`input[name="wd"][value="${d}"]`); if (box) box.checked = true; };
actions['dh-add'] = (el) => {
  const form = el.closest('form'), list = form.querySelector('.dh-list');
  const used = new Set([...list.querySelectorAll('[name="dh_day"]')].map((s) => Number(s.value)));
  const day = [6, 0, 5, 1, 2, 3, 4].find((d) => !used.has(d));
  if (day == null) return;
  list.insertAdjacentHTML('beforeend', dhRow(day, { shift_start: form.shift_start.value || S.settings.shift_start }).toString());
  const row = list.lastElementChild;
  row.classList.add('dh-new');
  tickDay(form, day);
  row.querySelector('[name="dh_e"]').focus();
  dhUpdate(form);
};
actions['dh-del'] = (el) => {
  const form = el.closest('form'), row = el.closest('.dh-row');
  row.classList.add('dh-out');
  setTimeout(() => { row.remove(); dhUpdate(form); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180);
};
document.addEventListener('input', (e) => { const f = e.target.closest && e.target.closest('form.modal'); if (!f || !f.querySelector('.dh-list')) return; if (e.target.closest('.dh-row')) { const er = f.querySelector('.err'); if (er) er.textContent = ''; } dhUpdate(f); });
document.addEventListener('change', (e) => { const f = e.target.closest && e.target.closest('form.modal'); if (!f || !f.querySelector('.dh-list')) return; if (e.target.name === 'dh_day') tickDay(f, Number(e.target.value)); dhUpdate(f); });
// Read the rows back; throws a message the dialog shows when something is missing.
function readDayHours(form) {
  const out = {};
  for (const r of form.querySelectorAll('.dh-row')) {
    const v = (n) => r.querySelector(`[name="${n}"]`).value || null;
    const d = Number(v('dh_day'));
    if (out[d]) throw new Error(`${DAY_LONG[d]} is listed twice`);
    if (!v('dh_s') || !v('dh_e')) throw new Error(`Give ${DAY_LONG[d]} a start and an end time`);
    if (v('dh_s') === v('dh_e')) throw new Error(`${DAY_LONG[d]} starts and ends at the same time`);
    if (!v('dh_bs') !== !v('dh_be')) throw new Error(`Give the ${DAY_LONG[d]} break both a start and an end, or leave both blank`);
    out[d] = { shift_start: v('dh_s'), shift_end: v('dh_e'), break_start: v('dh_bs'), break_end: v('dh_be') };
  }
  return out;
}

const ROLE = { owner: 'Owner', manager: 'Manager', employee: 'Employee' };

// The newest version on the server for this person's computer, if theirs is older.
function latestFor(u, downloads) {
  const kind = KIND_OF(u.app_platform);
  const latest = downloads.filter((d) => d.kind === kind && d.version).map((d) => d.version).sort((x, y) => cmpV(y, x))[0];
  return latest && u.app_version && cmpV(latest, u.app_version) > 0 ? latest : null;
}

// Things the owner may want to act on for this person.
function problems(u, downloads) {
  if (!u.active || !u.tracks_time) return [];
  const out = [];
  if (!u.consented) out.push({ kind: 'policy', text: 'Has not accepted the policy' });
  if (!u.app_version) out.push({ kind: 'app', text: 'No desktop app yet' });
  else if (latestFor(u, downloads)) out.push({ kind: 'app', text: `Update to ${latestFor(u, downloads)}` });
  return out;
}

// What is different for this person from the company schedule.
function differences(u, teams, st) {
  const e = u.effective, out = [];
  if (u.team) out.push(`Team: ${u.team}`);
  if (u.role === 'manager') out.push(u.manages.length ? 'Manages ' + u.manages.map((id) => (teams.find((t) => t.id === id) || {}).name).filter(Boolean).join(', ') : 'Sees everyone');
  if (!u.tracks_time) return out;
  if (e.shift_start !== st.shift_start || e.shift_end !== st.shift_end) out.push(`Shift ${shiftWords(e.shift_start, e.shift_end)}`);
  if ((e.break_start || null) !== (st.break_start || null) || (e.break_end || null) !== (st.break_end || null)) out.push(e.break_start ? `Break ${hhmmText(e.break_start)} – ${hhmmText(e.break_end)}` : 'No break');
  if (u.work_days && u.work_days !== st.work_days) out.push(daysText(u.work_days));
  for (const [d, h] of Object.entries(u.day_hours || {}).sort(([a], [b]) => ((Number(a) + 6) % 7) - ((Number(b) + 6) % 7))) out.push(`${DAY_SHORT[d]} ${shiftWords(h.shift_start, h.shift_end)}`);
  if (e.weekly_target_min !== st.weekly_target_min) out.push(`${hoursText(e.weekly_target_min * 60)} a week`);
  if (e.shots_source !== 'company') out.push(`Screenshots ${e.shots_per_10 === 0 ? 'off' : shotsText(e.shots_per_10, e.shots_window)}${e.shots_source === 'team' ? ' (team)' : ''}`);
  if ((e.tz_name || null) !== (st.tz_name || null) || e.tz_offset_min !== st.tz_offset_min) out.push(`${e.tz_name ? zoneShort(e.tz_name) + ' time' : tzLabel(e.tz_offset_min)}, ${tod(new Date(nowMs()).toISOString(), e.tz_offset_min)} there now`);
  if (u.other_device) out.push('Works on another device');
  return out;
}

// What someone still needs before their time is tracked properly, and what to do about it.
function setupOf(u, downloads) {
  if (!u.active) return null;
  if (u.invited && u.invite_pending) return { text: 'Not invited yet', act: 'invite-again', label: 'Send invite' };
  if (u.invited) return { text: 'Has not joined yet', act: 'invite-again', label: 'Invite again' };
  if (u.login_waiting) {
    const out = u.login_expires_at && Date.parse(u.login_expires_at) < nowMs();
    return { text: out ? 'Their one-time password ran out' : 'Has not signed in with their login yet', act: out ? 'otp-new' : null, label: 'New password' };
  }
  const p = problems(u, downloads);
  if (!p.length) return null;
  const app = p.find((x) => x.kind === 'app');
  if (app && !u.app_version) return { text: 'No desktop app yet, so nothing is tracked' };
  if (p.some((x) => x.kind === 'policy')) return { text: 'Has not accepted the tracking policy in the desktop app' };
  return { text: `App ${u.app_version}: updates itself to ${latestFor(u, downloads)} next time it opens`, update: true };
}

const viewerTz = () => S.me.tz_offset_min ?? S.settings.tz_offset_min;
function statusOf(u, downloads, { setup = false } = {}) {
  if (!u.active) return html`${tag('off', 'Deactivated')}`;
  if (u.invited && u.invite_pending) return html`${tag('idle', 'Not invited yet')}<small>Added ${relTime(u.invited_at)}, no email sent</small>`;
  if (u.invited) return html`${tag('late', 'Invited')}<small>Sent ${relTime(u.invited_at)}, not joined yet</small>`;
  if (u.login_waiting) {
    const out = u.login_expires_at && Date.parse(u.login_expires_at) < nowMs();
    return html`${tag('late', out ? 'Password ran out' : 'Login not used yet')}<small>${out ? 'Make a new one' : `Works until ${new Date(u.login_expires_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`}</small>`;
  }
  if (!u.tracks_time) return html`${tag('off', 'No timer')}<small>Does not track time</small>`;
  const label = { working: ['working', 'Working'], break: ['break', 'On a break'], idle: ['idle', 'Idle'], no_signal: ['no_signal', 'No signal'] }[u.state];
  const tz = viewerTz();
  const hrs = u.today_secs >= 60 ? `${dur(u.today_secs)} today` : null;
  let line;
  if (u.state === 'working') line = [hrs, u.first_start ? `since ${tod(u.first_start, tz)}` : null].filter(Boolean).join(', ') || 'Just started';
  else if (u.state === 'break') line = [hrs, u.state_since ? `on a break since ${tod(u.state_since, tz)}` : null].filter(Boolean).join(', ');
  else if (u.state === 'idle') line = [hrs, u.state_since ? `idle since ${tod(u.state_since, tz)}` : null].filter(Boolean).join(', ');
  else if (u.state === 'no_signal') line = [hrs, u.state_since ? `no signal since ${tod(u.state_since, tz)}` : null].filter(Boolean).join(', ');
  else line = hrs ? `${hrs}, seen ${relTime(u.last_seen_at)}` : u.last_seen_at ? `Last active ${relTime(u.last_seen_at)}` : 'No work tracked yet';
  const upd = !setup && latestFor(u, downloads);
  return html`${label ? tag(label[0], label[1]) : tag('offline', 'Not working')}<small class="${upd ? 'warn-t' : ''}">${line}${upd ? ', update waiting' : ''}</small>`;
}

const canEditUser = (u) => !((u.role === 'owner' && (S.me.dev_owner || S.me.role !== 'owner')) || (u.is_dev && S.me.role !== 'owner' && u.id !== S.me.id));
const canNewPassword = (u) => (u.username || u.login_waiting) && u.active && u.role !== 'owner' && u.id !== S.me.id && (S.me.role === 'owner' || u.role === 'employee') && ((!u.hr && !u.is_dev) || (S.me.role === 'owner' && !S.me.dev_owner));

function personRow(u, teams, downloads, st, { setup = false, extra = false } = {}) {
  const diffs = differences(u, teams, st).filter((d) => !/^Team: |^Manages |^Sees everyone/.test(d));
  const fix = setup ? setupOf(u, downloads) : null;
  const tags = [u.role !== 'employee' ? html`<span class="pp-role ${u.role}">${ROLE[u.role]}</span>` : '', u.hr ? html`<span class="pp-role hr">HR</span>` : '', u.is_dev ? html`<span class="pp-role dev">Developer</span>` : ''].filter(Boolean);
  const manages = u.role === 'manager' ? (u.manages.length ? `Manages ${u.manages.map((id) => (teams.find((t) => t.id === id) || {}).name).filter(Boolean).join(', ')}` : 'Sees everyone') : null;
  const owner = S.me.role === 'owner';
  const item = (attrs, ic, label, sub = '', cls = '') => html`<button type="button" role="menuitem" class="${cls}" ${raw(attrs)}>${icon(ic)}<span><b>${label}</b>${sub ? html`<small>${sub}</small>` : ''}</span></button>`;
  const da = (act) => `data-act="${act}" data-id="${u.id}" data-name="${esc(u.name)}"`;
  const items = [
    canEditUser(u) ? item(da('edit-user'), 'user', 'Edit details', 'Name, job, team, role, schedule and tracking') : '',
    owner && u.active && u.role !== 'owner' ? item(da('fun-edit'), 'bolt', u.fun_mode ? 'God mode is on' : 'Fun modes', u.fun_mode ? 'Change or turn it off' : 'Tasks as quests, with XP') : '',
    canNewPassword(u) ? item(da('otp-new'), 'lock', 'Make a new password', 'A one-time password for them to sign in with') : '',
    u.invited && u.active ? item(da('invite-again'), 'mail', u.invite_pending ? 'Send invite' : 'Invite again', u.invite_pending ? 'Email them a link to join' : 'Send the email again') : '',
    canEditUser(u) && u.id !== S.me.id && u.role !== 'owner' ? item(`${da('toggle-active')} data-active="${u.active ? 1 : 0}"`, u.active ? 'out' : 'refresh', u.active ? 'Deactivate' : 'Reactivate', u.active ? 'Signs them out; their history is kept' : 'Lets them sign in and track time again', u.active ? 'pp-danger' : '') : '',
  ].filter((x) => x !== '');
  const dayBtn = u.tracks_time && u.active && !u.invited && !(fix && fix.act);
  return html`<li class="pp-row${u.active ? '' : ' off'}${extra ? ' pp-x' : ''}" data-k="u${u.id}" data-find="${(u.name + ' ' + u.email + ' ' + (u.title || '')).toLowerCase()}">
    <div class="pp-who">${pickBox(u)}<span class="avatar" style="background:${avColor(u.id)}" aria-hidden="true">${initials(u.name)}</span><span class="pp-two"><span class="pp-name"><b>${u.name}</b>${tags}</span><span class="pp-sub">${u.title || u.email}</span></span></div>
    <div class="pp-tm"><span>${u.team || html`<span class="faint">No team</span>`}</span>${manages ? html`<small>${manages}</small>` : ''}</div>
    <div class="pp-state">${statusOf(u, downloads, { setup })}</div>
    <div class="pp-sch">${fix ? html`<span class="pp-fix">${fix.text}</span>`
      : diffs.length ? html`<span class="pp-chip" title="${diffs.join(', ')}">${diffs[0]}</span>${diffs.length > 1 ? html`<span class="pp-chip more" title="${diffs.slice(1).join(', ')}">+${diffs.length - 1}</span>` : ''}`
      : u.tracks_time && u.active ? html`<span class="faint">Company schedule</span>` : ''}</div>
    <div class="pp-act">${fix && fix.act ? html`<button type="button" class="btn sm" data-act="${fix.act}" data-id="${u.id}" data-name="${u.name}">${fix.label}</button>` : ''}${dayBtn ? html`<a class="btn sm" href="#/timeline?user=${u.id}">View day</a>` : ''}${items.length ? html`<details class="hr-more pp-more" data-k="pm${u.id}"><summary class="btn sm icon" aria-label="More for ${u.name}" title="More">${raw('<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>')}</summary><div class="hr-menu" role="menu" aria-label="More for ${u.name}">${items}</div></details>` : ''}</div>
  </li>`;
}

const cmpV = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
const KIND_OF = (p) => (/^win32/.test(p || '') ? 'windows' : /^darwin arm64/.test(p || '') ? 'mac-arm' : /^darwin/.test(p || '') ? 'mac-intel' : null);
const OS_NAME = { windows: 'Windows', 'mac-arm': 'Mac', 'mac-intel': 'Mac' };

// Screenshots as words: how many over how many minutes ("2 every 10 min")
export const shotsText = (n, w) => shotsShort(n, w);
const SOURCE = { person: 'set for this person', team: 'from their team', company: 'company default' };
function shotsOptions(cur, inherited, inheritLabel) {
  return html`<option value="" ${cur == null ? raw('selected') : ''}>${inheritLabel}: ${inherited === 0 ? 'Off' : `${inherited} screenshot${inherited === 1 ? '' : 's'}`}</option>
    ${[[0, 'Off (time is still tracked)'], [1, '1 screenshot'], [2, '2 screenshots'], [3, '3 screenshots'], [4, '4 screenshots'], [5, '5 screenshots']].map(([v, t]) => html`<option value="${v}" ${cur === v ? raw('selected') : ''}>${t}</option>`)}`;
}
// the stretch of minutes those screenshots are spread over
function windowOptions(cur, inherited, inheritLabel) {
  return html`<option value="" ${cur == null ? raw('selected') : ''}>${inheritLabel}: every ${inherited || 10} minutes</option>
    ${SHOT_WINDOWS.map((v) => html`<option value="${v}" ${cur === v ? raw('selected') : ''}>Every ${v} minutes</option>`)}`;
}

// The zone their own computer reported, when it differs from the one Staffwarden uses for them.
function seenHint(u) {
  if (!u || !u.seen_tz || zoneOffset(u.seen_tz) == null || zoneOffset(u.seen_tz) === u.effective.tz_offset_min) return '';
  return html`<p class="hint tz-seen">Their computer is set to ${zoneName(u.seen_tz)} time. <button type="button" class="linkbtn" data-act="tz-use" data-z="${u.seen_tz}">Use it</button></p>`;
}
actions['tz-use'] = (el) => {
  const sel = el.closest('form').querySelector('[data-tz]'), v = `z:${el.dataset.z}`;
  if (![...sel.options].some((o) => o.value === v)) sel.add(new Option(`${el.dataset.z.replace(/_/g, ' ')} · ${tzLabel(zoneOffset(el.dataset.z))}`, v));
  sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true }));
  el.closest('.tz-seen').remove();
};
// Shift times are in the person's own zone; this says what that is in company time.
function tzHint(form) {
  const out = form.querySelector('[data-tzhint]'); if (!out) return;
  const sel = form.querySelector('[data-tz]'), v = sel.value, st = S.settings;
  const theirs = v.startsWith('z:') ? zoneOffset(v.slice(2)) : v.startsWith('o:') ? Number(v.slice(2)) : (st.tz_name ? zoneOffset(st.tz_name) : st.tz_offset_min);
  const ours = st.tz_name ? zoneOffset(st.tz_name) : st.tz_offset_min;
  const where = v.startsWith('z:') ? zoneShort(v.slice(2)) : v.startsWith('o:') ? tzLabel(theirs) : null;
  const toMin = (x) => { const [h, m] = String(x).split(':').map(Number); return h * 60 + m; };
  const s = form.querySelector('[name=shift_start]').value || st.shift_start, e = form.querySelector('[name=shift_end]').value || st.shift_end;
  if (!where || theirs === ours) { out.textContent = 'Shift and break times are in the company time zone.'; return; }
  const d = ours - theirs, sh = (x) => fmtMin((((toMin(x) + d) % 1440) + 1440) % 1440);
  const company = st.tz_name ? `${zoneShort(st.tz_name)} time` : 'company time';
  out.textContent = `Shift and break times are in ${where} time. ${hhmmText(s)} to ${hhmmText(e)} there is ${sh(s)} to ${sh(e)} in ${company} today.`;
}
document.addEventListener('change', (e) => { const f = e.target.closest && e.target.closest('form.modal'); if (f && f.querySelector('[data-tzhint]') && (e.target.matches('[data-tz]') || /^shift_/.test(e.target.name))) tzHint(f); });
document.addEventListener('input', (e) => { const f = e.target.closest && e.target.closest('form.modal'); if (f && f.querySelector('[data-tzhint]') && /^shift_/.test(e.target.name)) tzHint(f); });

actions['edit-user'] = (el) => {
  const id = el.dataset.id ? Number(el.dataset.id) : null;
  const u = id ? cache.users.find((x) => x.id === id) : null;
  const owner = S.me.role === 'owner';
  const wd = new Set(String((u && u.work_days) || S.settings.work_days).split(',').filter(Boolean).map(Number));
  const editingOwner = u && u.role === 'owner';
  const m = openModal({
    title: u ? `Edit ${u.name}` : 'Add a person', submit: u ? 'Save changes' : 'Add person', wide: true,
    body: html`
      <div class="grid2"><div class="field"><label class="f" for="pn">Full name</label><input id="pn" name="name" value="${u ? u.name : ''}" required maxlength="100"></div>
        <div class="field"><label class="f" for="pt">Job title</label><input id="pt" name="title" value="${(u && u.title) || ''}" maxlength="100"></div></div>
      <div class="grid2"><div class="field"><label class="f" for="pe">Work email</label><input id="pe" name="email" type="email" value="${u ? u.email : ''}" ${u ? raw('disabled') : raw('required')} autocomplete="off"></div>
        ${u ? html`<div class="field"><label class="f" for="pp">Reset password (optional)</label><input id="pp" name="password" type="text" minlength="10" autocomplete="off" placeholder="At least 10 characters"></div>`
          : html`<div class="field"><label class="f" for="phow">How they get in</label><select id="phow" name="how"><option value="invite" selected>Email them an invite</option><option value="password">Give them a password</option></select>
            <input id="pp" name="password" type="text" minlength="10" autocomplete="off" placeholder="First password, at least 10 characters" aria-label="First password" hidden style="margin-top:8px">
            <p class="hint" id="phow-h">They choose their own password from the email, and see what is tracked before they join.</p></div>`}</div>
      <div class="grid3"><div class="field"><label class="f" for="ptm">Team</label><select id="ptm" name="team_id"><option value="">No team</option>${cache.teams.map((t) => html`<option value="${t.id}" ${u && u.team_id === t.id ? raw('selected') : ''}>${t.name}</option>`)}</select></div>
        <div class="field"><label class="f" for="pr">Role</label><select id="pr" name="role" ${owner && !editingOwner ? '' : raw('disabled')}><option value="employee" ${!u || u.role === 'employee' ? raw('selected') : ''}>Employee</option><option value="manager" ${u && u.role === 'manager' ? raw('selected') : ''}>Manager</option>${editingOwner ? html`<option selected>Owner</option>` : ''}</select></div>
        <div class="field"><label class="f" for="pw">Weekly target (hours)</label><input id="pw" name="weekly_h" type="number" min="0" max="100" step="0.5" value="${u && u.weekly_target_min != null ? u.weekly_target_min / 60 : ''}" placeholder="${S.settings.weekly_target_min / 60} (company)"></div></div>
      <div class="grid2"><div class="field"><label class="f" for="psh">Screenshots</label><select id="psh" name="shots" ${owner ? '' : raw('disabled')}>${shotsOptions(u ? u.shots_per_10 : null, (() => { const t = cache.teams.find((x) => u && x.id === u.team_id); return t && t.shots_per_10 != null ? t.shots_per_10 : S.settings.shots_per_10; })(), (() => { const t = cache.teams.find((x) => u && x.id === u.team_id); return t && t.shots_per_10 != null ? 'Same as their team' : 'Company default'; })())}</select></div>
        <div class="field"><label class="f" for="pshw">Every</label><select id="pshw" name="shots_w" ${owner ? '' : raw('disabled')}>${windowOptions(u ? u.shots_window ?? null : null, (() => { const t = cache.teams.find((x) => u && x.id === u.team_id); return t && t.shots_window != null ? t.shots_window : S.settings.shots_window || 10; })(), (() => { const t = cache.teams.find((x) => u && x.id === u.team_id); return t && t.shots_window != null ? 'Same as their team' : 'Company default'; })())}</select></div></div>
        <p class="hint">${owner ? 'Taken at random moments while their timer runs: how many, spread over how many minutes. The most is 5 in 5 minutes. Off still tracks their time and activity.' : 'Only the owner changes screenshots and tracking.'}</p>
      <div class="field check"><input id="pod" type="checkbox" name="other_device" ${u && u.other_device ? raw('checked') : ''} ${owner ? '' : raw('disabled')}><label for="pod">Works on another device, like an iPad</label></div>
      <p class="hint" style="margin:-6px 0 14px">Their computer keeps the timer but sits unused. While the timer is on, the desktop app keeps that computer awake, does not mark idle time and does not measure keyboard and mouse activity. Screenshots of that computer show little, so you may want to turn them off. Needs desktop app 0.9.13 or later.</p>
      <h3 style="margin:6px 0 10px">Schedule</h3>
      <div class="field"><label class="f" for="pz">Time zone</label><select id="pz" name="tz" data-tz>${zoneOptions(u ? u.tz_name : null, { fixed: u ? u.tz_offset_min : null, inherit: `Company default: ${tzPlace(S.settings.tz_name, S.settings.tz_offset_min)}` })}</select>${seenHint(u)}</div>
      <div class="grid2"><div class="field"><label class="f" for="ps">Shift starts</label>${timeInput({ id: 'ps', name: 'shift_start', value: (u && u.shift_start) || '', placeholder: `Company: ${hhmmText(S.settings.shift_start)}` })}<p class="hint">Leave empty to follow the company</p></div>
        <div class="field"><label class="f" for="pe2">Shift ends</label>${timeInput({ id: 'pe2', name: 'shift_end', value: (u && u.shift_end) || '', placeholder: `Company: ${hhmmText(S.settings.shift_end)}` })}<p class="hint">Leave empty to follow the company</p></div></div>
      <div class="grid2"><div class="field"><label class="f" for="pbs">Break starts</label>${timeInput({ id: 'pbs', name: 'break_start', value: (u && u.break_start) || '', placeholder: S.settings.break_start ? `Company: ${hhmmText(S.settings.break_start)}` : 'No break' })}<p class="hint">Leave empty to follow the company</p></div>
        <div class="field"><label class="f" for="pbe">Break ends</label>${timeInput({ id: 'pbe', name: 'break_end', value: (u && u.break_end) || '', placeholder: S.settings.break_end ? `Company: ${hhmmText(S.settings.break_end)}` : 'No break' })}<p class="hint">Leave empty to follow the company</p></div></div>
      <p class="hint tz-hint" data-tzhint></p>
      <div class="field"><span class="f" style="display:block">Working days</span><div class="chips">${DAYS.map(([v, n]) => html`<label class="chip" style="display:inline-flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" name="wd" value="${v}" ${wd.has(v) ? raw('checked') : ''}> ${n}</label>`)}</div></div>
      ${dhSection(u)}
      ${u && (u.role !== 'employee' || owner) ? html`<div class="field check"><input id="ptr" type="checkbox" name="tracks" ${u.tracks_time ? raw('checked') : ''} ${owner ? '' : raw('disabled')}><label for="ptr">${u.role === 'employee' ? 'Tracks their time with the desktop app. Untick for a test or developer account: it then stays out of attendance, the dashboard and everyone’s lists.' : 'This person also tracks their own time with the desktop app'}</label></div>` : ''}
      ${owner && !editingOwner ? html`<div class="field check"><input id="phr" type="checkbox" name="hr" ${u && u.hr ? raw('checked') : ''}><label for="phr">In HR: sees people’s records, pay and time off, and runs payroll. Never screenshots or activity.</label></div>` : ''}
      ${owner && !S.me.dev_owner && u ? html`<div class="field check"><input id="pdev" type="checkbox" name="is_dev" ${u.is_dev ? raw('checked') : ''}><label for="pdev">${editingOwner ? 'Show me the developer pages: server health, desktop app releases, error reports and test tools.' : 'Developer access: everything you see and can do, including screenshots, activity, pay and HR records, plus the developer tools. They can’t change your account or give this access to anyone. Everyone is told.'}</label></div>` : ''}
      ${owner && !editingOwner ? html`<div class="field"><span class="f" style="display:block">Teams this person manages</span><div class="chips">${cache.teams.map((t) => html`<label class="chip" style="display:inline-flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" name="mg" value="${t.id}" ${u && u.manages.includes(t.id) ? raw('checked') : ''}> ${t.name}</label>`)}</div><p class="hint">Only used for managers. A manager with no team ticked sees everyone.</p></div>` : ''}
      ${u && u.id !== S.me.id && !editingOwner ? html`<div class="field"><button type="button" class="btn ${u.active ? 'danger' : ''}" data-act="toggle-active" data-id="${u.id}" data-active="${u.active ? 1 : 0}" data-name="${u.name}">${u.active ? 'Deactivate this account' : 'Reactivate this account'}</button><p class="hint">${u.active ? 'They are signed out and can no longer track time. Their history stays.' : 'They can sign in and track time again.'}</p></div>` : ''}`,
    onSubmit: async (fd, form) => {
      const dh = readDayHours(form);
      // a day with its own hours is a working day
      const wdv = [...new Set([...fd.getAll('wd').map(Number), ...Object.keys(dh).map(Number)])].sort();
      const defWd = String(S.settings.work_days).split(',').map(Number).sort();
      const sameWd = wdv.length === defWd.length && wdv.every((v, i) => v === defWd[i]);
      const num = (k) => (fd.get(k) === '' || fd.get(k) == null ? null : Number(fd.get(k)));
      const sched = {
        ...(readZone(String(fd.get('tz') || '')) || {}), shift_start: fd.get('shift_start') || null, shift_end: fd.get('shift_end') || null,
        break_start: fd.get('break_start') || null, break_end: fd.get('break_end') || null,
        work_days: sameWd ? null : wdv.join(','), weekly_target_min: fd.get('weekly_h') === '' ? null : Math.round(Number(fd.get('weekly_h')) * 60),
        day_hours: Object.keys(dh).length ? dh : null,
      };
      if (!wdv.length) throw new Error('Pick at least one working day');
      if (!fd.get('break_start') !== !fd.get('break_end')) throw new Error('Give the break both a start and an end, or leave both blank');
      const team_id = fd.get('team_id') ? Number(fd.get('team_id')) : null;
      if (!u) {
        const { day_hours, ...firstSched } = sched;
        const invite = fd.get('how') !== 'password';
        if (!invite && String(fd.get('password') || '').length < 10) throw new Error('Give a first password of at least 10 characters');
        const made = await post('/api/users', { email: fd.get('email'), name: fd.get('name'), ...(invite ? { invite: true } : { password: fd.get('password') }), title: fd.get('title') || null, role: fd.get('role') || 'employee', team_id, ...firstSched });
        if (made.invite_link) setTimeout(() => showInviteLink(fd.get('name'), made.invite_link), 50);
        const extra = { ...(owner && fd.get('hr') ? { hr: true } : {}), ...(day_hours ? { day_hours } : {}), ...(owner && fd.get('shots') ? { shots_per_10: Number(fd.get('shots')) } : {}), ...(owner && fd.get('shots_w') ? { shots_window: Number(fd.get('shots_w')) } : {}), ...(owner && fd.get('other_device') ? { other_device: true } : {}) };
        if (Object.keys(extra).length) await patch(`/api/users/${made.id}`, extra);
        if (owner && fd.get('role') === 'manager') { /* managers are assigned teams on the next edit */ }
        toast(invite ? (made.invite_sent ? `Invite sent to ${fd.get('email')}` : `${fd.get('name')} added`) : `${fd.get('name')} added`);
      } else {
        const body = { name: fd.get('name'), title: fd.get('title') || null, team_id, ...sched, ...(owner ? { shots_per_10: fd.get('shots') === '' ? null : Number(fd.get('shots')), shots_window: fd.get('shots_w') === '' || fd.get('shots_w') == null ? null : Number(fd.get('shots_w')), other_device: !!fd.get('other_device') } : {}) };
        if (fd.get('password')) body.password = fd.get('password');
        if (owner && !editingOwner) { body.role = fd.get('role'); body.manages = fd.getAll('mg').map(Number); body.hr = !!fd.get('hr'); }
        if (owner && u && !S.me.dev_owner && !!fd.get('is_dev') !== !!u.is_dev) body.is_dev = !!fd.get('is_dev');
        if (owner && !!fd.get('tracks') !== !!u.tracks_time) body.tracks_time = !!fd.get('tracks');
        await patch(`/api/users/${u.id}`, body);
        toast('Saved');
      }
      S.refresh();
    },
  });
  const f = [...document.querySelectorAll('#overlay form.modal')].pop();
  if (f) { dhUpdate(f); tzHint(f); }
  return m;
};
actions['toggle-active'] = async (el) => {
  const active = el.dataset.active === '1';
  if (active && !(await confirmBox({ title: `Deactivate ${el.dataset.name}?`, message: 'They will be signed out and cannot track time until you reactivate them. Their history is kept.', confirm: 'Deactivate', danger: true }))) return;
  try { await patch(`/api/users/${el.dataset.id}`, { active: !active }); toast(active ? 'Deactivated' : 'Reactivated'); document.querySelectorAll('#overlay .scrim').forEach((s) => s.remove()); S.refresh(); }
  catch (e) { toast(errMsg(e), true); }
};
actions['new-team'] = () => openModal({
  title: 'New team', submit: 'Create team',
  body: html`<div class="field"><label class="f" for="tn">Team name</label><input id="tn" name="name" maxlength="80" required placeholder="Design"></div>`,
  onSubmit: async (fd) => { await post('/api/teams', { name: fd.get('name') }); toast('Team created'); S.refresh(); },
});
// What a team has set for itself, in words, for its card.
const yesNo = (v) => (v ? 'On' : 'Off');
function teamDiffs(t) {
  const s = t.settings || {}, out = [];
  if (t.shots_per_10 != null) out.push(['Screenshots', t.shots_per_10 === 0 ? 'Off' : shotsText(t.shots_per_10, t.shots_window || (S.settings && S.settings.shots_window))]);
  if (s.blur_shots != null) out.push(['Blur', yesNo(s.blur_shots)]);
  if (s.capture_screens != null) out.push(['Screens', s.capture_screens === 'all' ? 'All screens' : 'The screen in use']);
  if (s.employees_can_delete_shots != null) out.push(['Delete own screenshots', s.employees_can_delete_shots ? 'Allowed' : 'Not allowed']);
  const shown = PRIVATE_KINDS.filter(([k]) => s.blackout_categories && s.blackout_categories[k] === false).map(([, l]) => l);
  const hidden = PRIVATE_KINDS.filter(([k]) => s.blackout_categories && s.blackout_categories[k] === true).map(([, l]) => l);
  if (shown.length) out.push(['Captured', shown.join(', ')]);
  if (hidden.length) out.push(['Hidden', hidden.join(', ')]);
  if (s.idle_limit_min != null) out.push(['Idle after', `${s.idle_limit_min} min`]);
  if (s.active_window_secs != null) out.push(['Counts as active', s.active_window_secs >= 60 ? '1 minute' : `${s.active_window_secs} seconds`]);
  return out;
}

// One team's own settings: each one follows the company until it is switched to This team.
actions['team-settings'] = (el) => {
  const t = (S.teamsCache || []).find((x) => String(x.id) === el.dataset.id);
  if (!t) return;
  const s = t.settings || {}, c = S.settings || {};
  const ccat = (k) => !c.blackout_categories || c.blackout_categories[k] !== false;
  const shotsWord = (n, w) => (n === 0 ? 'Off' : `On, ${shotsText(n, w)}`);
  const sw = (name, on, label, words = ['On', 'Off']) => html`<label class="switch"><input type="checkbox" name="${name}" ${on ? raw('checked') : ''} aria-label="${label}"><span></span></label><span class="ts-sw" aria-hidden="true"><i class="y">${words[0]}</i><i class="n">${words[1]}</i></span>`;
  const row = (key, label, hint, isTeam, companyText, control) => html`<div class="ts-row ${isTeam ? 'is-team' : ''}" data-ts="${key}">
    <div class="ts-t"><b>${label}</b><p>${hint}</p></div>
    <div class="ts-mode seg-r" role="radiogroup" aria-label="${label}: follow the company or set for this team">
      <label><input type="radio" name="m_${key}" value="company" ${isTeam ? '' : raw('checked')}><span>Company</span></label>
      <label><input type="radio" name="m_${key}" value="team" ${isTeam ? raw('checked') : ''}><span>This team</span></label>
    </div>
    <p class="ts-co">Company: <span>${companyText}</span></p>
    <div class="ts-val">${control}<span class="ts-cmp">Company: ${companyText}</span></div>
  </div>`;
  const shotsTeam = t.shots_per_10 != null, shotsVal = shotsTeam ? t.shots_per_10 : (c.shots_per_10 || 0);
  const body = html`<p class="muted ts-lead">For the ${plural(t.members, 'person', 'people')} in ${t.name}. Each setting follows the company until you switch it to This team. A person’s own setting still wins.</p>
    <h3 class="ts-h">Screenshots</h3>
    ${row('shots', 'Screenshots', 'Off means no screenshots at all for this team.', shotsTeam, shotsWord(c.shots_per_10 || 0, c.shots_window), html`${sw('v_shots', shotsVal > 0, `Screenshots for ${t.name}`)}<label class="ts-n"><select name="v_shots_n" aria-label="How many">${[1, 2, 3, 4, 5].map((n) => html`<option value="${n}" ${n === (shotsVal || 2) ? raw('selected') : ''}>${n}</option>`)}</select> every <select name="v_shots_w" aria-label="Every how many minutes">${SHOT_WINDOWS.map((w) => html`<option value="${w}" ${w === (t.shots_window || c.shots_window || 10) ? raw('selected') : ''}>${w}</option>`)}</select> min</label>`)}
    ${row('blur_shots', 'Blur screenshots', 'Shows what kind of work it is, without readable text.', s.blur_shots != null, yesNo(c.blur_shots), sw('v_blur_shots', s.blur_shots != null ? s.blur_shots : c.blur_shots, `Blur screenshots for ${t.name}`))}
    ${row('capture_screens', 'Screens to capture', 'With more than one screen connected.', s.capture_screens != null, c.capture_screens === 'all' ? 'All screens' : 'The screen in use', html`<select name="v_capture_screens" aria-label="Screens to capture for ${t.name}"><option value="active">The screen in use</option><option value="all" ${(s.capture_screens || c.capture_screens) === 'all' ? raw('selected') : ''}>All screens</option></select>`)}
    ${row('employees_can_delete_shots', 'People can delete their own screenshots', 'Deleted screenshots take their time with them.', s.employees_can_delete_shots != null, c.employees_can_delete_shots ? 'Allowed' : 'Not allowed', sw('v_employees_can_delete_shots', s.employees_can_delete_shots != null ? s.employees_can_delete_shots : c.employees_can_delete_shots, `Deleting own screenshots for ${t.name}`, ['Allowed', 'Not allowed']))}
    <h3 class="ts-h">Private windows</h3>
    <p class="muted small ts-sub">Painted black on the person’s computer before a screenshot leaves it. Turning one off asks the team to agree again.</p>
    <div class="ts-row ts-locked"><div class="ts-t"><b>Password managers</b><p>Passwords would be readable, so these are never captured.</p></div><span class="lockd">${icon('lock')}Always hidden</span></div>
    ${PRIVATE_KINDS.map(([k, label, hint]) => { const has = s.blackout_categories && typeof s.blackout_categories[k] === 'boolean'; return row(`bo_${k}`, label, hint, has, ccat(k) ? 'Hidden' : 'Captured', sw(`v_bo_${k}`, has ? s.blackout_categories[k] : ccat(k), `Hide ${label} for ${t.name}`, ['Hidden', 'Captured'])); })}
    <h3 class="ts-h">Activity</h3>
    ${row('idle_limit_min', 'Idle after', 'No keyboard or mouse for this long marks the time idle.', s.idle_limit_min != null, `${c.idle_limit_min} min`, html`<span class="unit-in"><input name="v_idle_limit_min" type="number" min="1" max="120" value="${s.idle_limit_min ?? c.idle_limit_min}" aria-label="Idle after, for ${t.name}"><em>min</em></span>`)}
    ${row('active_window_secs', 'Counts as active', 'Keyboard or mouse used within this long before each second.', s.active_window_secs != null, (c.active_window_secs || 30) >= 60 ? '1 minute' : `${c.active_window_secs || 30} seconds`, html`<select name="v_active_window_secs" aria-label="Counts as active, for ${t.name}">${[[2, '2 seconds'], [30, '30 seconds'], [60, '1 minute']].map(([v, l]) => html`<option value="${v}" ${v === (s.active_window_secs ?? c.active_window_secs ?? 30) ? raw('selected') : ''}>${l}</option>`)}</select>`)}`;
  openModal({
    title: /\bteam$/i.test(t.name) ? `${t.name} settings` : `${t.name} team settings`, submit: 'Save', wide: true, body,
    onSubmit: async (fd) => {
      const team = (k) => fd.get(`m_${k}`) === 'team', on = (k) => fd.get(`v_${k}`) === 'on';
      const settings = {
        blur_shots: team('blur_shots') ? on('blur_shots') : null,
        capture_screens: team('capture_screens') ? fd.get('v_capture_screens') : null,
        employees_can_delete_shots: team('employees_can_delete_shots') ? on('employees_can_delete_shots') : null,
        idle_limit_min: team('idle_limit_min') ? Number(fd.get('v_idle_limit_min')) : null,
        active_window_secs: team('active_window_secs') ? Number(fd.get('v_active_window_secs')) : null,
        blackout_categories: Object.fromEntries(PRIVATE_KINDS.map(([k]) => [k, team(`bo_${k}`) ? on(`bo_${k}`) : null])),
      };
      const shots_per_10 = team('shots') ? (on('shots') ? Number(fd.get('v_shots_n')) : 0) : null;
      const shots_window = team('shots') && on('shots') ? Number(fd.get('v_shots_w')) : null;
      await patch(`/api/teams/${t.id}`, { settings, shots_per_10, shots_window });
      toast('Saved'); S.refresh();
    },
  });
};
// switching a row between Company and This team shows or hides its own value
document.addEventListener('change', (e) => {
  const r = e.target.closest && e.target.closest('.ts-row');
  if (r && e.target.name && e.target.name.startsWith('m_')) r.classList.toggle('is-team', e.target.value === 'team');
});

actions['team-shots'] = (el) => openModal({
  title: `Screenshots for ${el.dataset.name}`, submit: 'Save',
  body: html`<div class="grid2"><div class="field"><label class="f" for="tsh">Screenshots</label><select id="tsh" name="shots">${shotsOptions(el.dataset.v === '' ? null : Number(el.dataset.v), S.settings.shots_per_10, 'Company default')}</select></div>
    <div class="field"><label class="f" for="tshw">Every</label><select id="tshw" name="shots_w">${windowOptions(el.dataset.w ? Number(el.dataset.w) : null, S.settings.shots_window || 10, 'Company default')}</select></div></div>
    <p class="hint">Applies to everyone in this team, unless a person has their own setting. The most is 5 in 5 minutes.</p>`,
  onSubmit: async (fd) => { await patch(`/api/teams/${el.dataset.id}`, { shots_per_10: fd.get('shots') === '' ? null : Number(fd.get('shots')), shots_window: fd.get('shots_w') === '' ? null : Number(fd.get('shots_w')) }); toast('Saved'); S.refresh(); },
});
actions['rename-team'] = (el) => openModal({
  title: 'Rename team', submit: 'Rename',
  body: html`<div class="field"><label class="f" for="tn">Team name</label><input id="tn" name="name" maxlength="80" required value="${el.dataset.name}"></div>`,
  onSubmit: async (fd) => { await patch(`/api/teams/${el.dataset.id}`, { name: fd.get('name') }); toast('Renamed'); S.refresh(); },
});
actions['del-team'] = async (el) => {
  if (!(await confirmBox({ title: `Delete the ${el.dataset.name} team?`, message: 'People in it are kept, but will have no team.', confirm: 'Delete team', danger: true }))) return;
  try { await del(`/api/teams/${el.dataset.id}`); toast('Team deleted'); S.refresh(); } catch (e) { toast(errMsg(e), true); }
};

// adding someone: an emailed invite, or a first password typed here
document.addEventListener('change', (e) => {
  const how = e.target.closest && e.target.closest('#phow');
  if (!how) return;
  const f = how.closest('form'), pw = f.querySelector('#pp'), hint = f.querySelector('#phow-h');
  pw.hidden = how.value !== 'password';
  if (how.value === 'password') pw.focus();
  hint.textContent = how.value === 'password' ? 'Share it with them. They can change it from their profile.' : 'They choose their own password from the email, and see what is tracked before they join.';
});
// email isn't set up: the link to pass on yourself
function showInviteLink(name, link) {
  const m = openModal({
    title: `Send ${String(name).split(' ')[0]} their invite`, submit: 'Copy the link', cancel: 'Done',
    body: html`<p>Email isn’t set up on this server, so send this link yourself, by chat or email. It works once, for 7 days.</p><input class="mt" readonly value="${link}" aria-label="Invite link" style="font-size:13px">`,
    onSubmit: async () => { if (!(await copyText(link))) throw new Error('Couldn’t copy. Select the link above and copy it.'); toast('Link copied'); },
  });
  const i = m.form.querySelector('input'); i.addEventListener('focus', () => i.select());
}
actions['invite-again'] = async (el) => {
  el.disabled = true;
  try {
    const r = await post(`/api/users/${el.dataset.id}/invite`);
    if (r.link) showInviteLink(el.dataset.name, r.link); else toast(`A new invite is on its way to ${el.dataset.name.split(' ')[0]}`);
  } catch (e) { toast(errMsg(e), true); }
  el.disabled = false;
};

// logins for people without a work email: a username and a one-time password each, shown once
const LKIT = { btn: 'btn', pri: 'primary', sm: 'sm' };
actions['create-logins'] = () => {
  const m = openModal({ title: 'Create logins', wide: true, footer: false, sub: 'For people without a work email. Each gets a username and a one-time password, and chooses their own password at first sign-in.', body: html`<div id="lgm"></div>` });
  const el = m.form.querySelector('#lgm');
  loginsEditor(el, { kit: LKIT, teams: cache.teams, managers: S.me.role === 'owner', rows: 3, cancel: true, onCreated: (r) => {
    m.form.querySelector('h2').textContent = 'Hand these out';
    const sub = m.form.querySelector('header p'); if (sub) sub.remove();
    loginsResult(el, r, { kit: LKIT, company: (S.settings && S.settings.org_name) || 'your company', onDone: () => m.close(), doneLabel: 'Done' });
    S.refresh();
  } });
};
actions['otp-new'] = async (el) => {
  const first = el.dataset.name.split(' ')[0];
  if (!(await confirmBox({ title: `New one-time password for ${first}?`, message: `${first}’s current password stops working and they’re signed out everywhere. They choose their own again at the next sign-in.`, confirm: 'Make a new password' }))) return;
  try {
    const r = await post(`/api/users/${el.dataset.id}/one-time-password`);
    const m = openModal({ title: `${first}’s new login`, wide: true, footer: false, body: html`<div id="lgm"></div>` });
    loginsResult(m.form.querySelector('#lgm'), { people: [{ name: r.name, username: r.username, password: r.password }], expires_at: r.expires_at, address: r.address }, { kit: LKIT, company: (S.settings && S.settings.org_name) || 'your company', onDone: () => m.close(), doneLabel: 'Done' });
    S.refresh();
  } catch (e) { toast(errMsg(e), true); }
};

// invite many at once: paste their emails, each gets an email to join (or a link to pass on)
const nameFrom = (email) => email.split('@')[0].split('+')[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ').slice(0, 100) || email;
actions['invite-many'] = () => {
  const m = openModal({
    title: 'Invite people', submit: 'Send invites', wide: true, sub: 'Each person gets an email to join. They set their own password and see what is tracked before they start.',
    body: html`<div class="field"><label class="f" for="iv-em">Their work emails</label><textarea id="iv-em" name="emails" rows="5" placeholder="liam@company.com, olivia@company.com" required></textarea>
        <p class="hint" id="iv-h">Paste a list from a spreadsheet, or type them separated by commas or new lines.</p></div>
      <div class="field" style="max-width:260px"><label class="f" for="iv-tm">Team</label><select id="iv-tm" name="team_id"><option value="">No team</option>${cache.teams.map((t) => html`<option value="${t.id}">${t.name}</option>`)}</select></div>
      <div id="iv-out"></div>`,
    onSubmit: async (fd, form) => {
      const list = [...new Set(String(fd.get('emails') || '').split(/[\s,;<>"()]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
      const bad = list.filter((e) => !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e));
      if (!list.length) throw new Error('Type at least one email');
      if (bad.length) throw new Error(`${bad.join(', ')} ${bad.length === 1 ? 'doesn’t' : 'don’t'} look complete. Check the part after the @.`);
      const team_id = fd.get('team_id') ? Number(fd.get('team_id')) : null;
      const links = [], failed = [];
      let sent = 0;
      for (const email of list) {
        try { const r = await post('/api/users', { email, name: nameFrom(email), role: 'employee', team_id, invite: true }); if (r.invite_link) links.push([email, r.invite_link]); else sent++; }
        catch (e) { failed.push(`${email}: ${errMsg(e)}`); }
      }
      S.refresh();
      const out = form.querySelector('#iv-out');
      out.innerHTML = html`${sent ? html`<p class="banner info" style="margin:0 0 10px"><span>${sent === 1 ? '1 invite sent' : `${sent} invites sent`}.</span></p>` : ''}
        ${links.length ? html`<p class="hint">Email isn’t set up on this server, so send each person their link yourself. Each works once, for 7 days.</p><ul class="iv-links">${links.map(([e, l], i) => html`<li><span>${e}</span><button type="button" class="btn sm" data-iv-copy="${i}">Copy link</button></li>`)}</ul>` : ''}
        ${failed.length ? html`<p class="err">${failed.join(' ')}</p>` : ''}`.toString();
      out.querySelectorAll('[data-iv-copy]').forEach((b) => b.addEventListener('click', async () => { b.textContent = (await copyText(links[Number(b.dataset.ivCopy)][1])) ? 'Copied' : 'Select and copy'; }));
      form.querySelector('#iv-em').value = failed.map((f) => f.split(':')[0]).join(', ');
      const btn = form.querySelector('button[type=submit]'); if (!failed.length) btn.style.display = 'none';
      form.querySelector('[data-close]').textContent = 'Done';
      return false;
    },
  });
  setTimeout(() => m.form.querySelector('#iv-em').focus(), 30);
};
