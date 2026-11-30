// Timesheet approval (server: routes/approvals.js). Three parts:
//   - Timesheets › Approvals, for approvers: who is waiting, flags worth a look, approve many at once,
//     send back with a note, reopen an approved period
//   - "Your week" at the top of a person's own timesheet: their hours, send for approval, its status
//   - Settings › Timesheets: on or off, how often, who approves, reminders
// Approved periods are locked by the server; the pages only say so.
import { html, raw, esc, icon, dur, plural, dayMD, dayShort, dowShort, dayNum, dow, weekDays } from '../util.js';
import { scopeLine } from './setscope.js';
import { get, post, put, qs } from '../api.js';
import { S, actions, toast, errMsg, openModal, avatar, findPeople, findBox, longList, noMatch, qAttr, empty } from '../ui.js';

const ST = { ready: ['Waiting for you', 'ap-wait'], back: ['Sent back', 'ap-back'], missing: ['Not sent yet', 'ap-none'], approved: ['Approved', 'ap-ok'], open: ['Still running', 'ap-none'] };
export const approvalOn = () => !!S.settings && S.settings.ts_approval && S.settings.ts_approval !== 'off';
const hm = (s) => dur(s || 0);
// in a month's grid the first day sits under its own weekday
const lead = (day, i) => (i === 0 ? `grid-column-start:${weekDays().indexOf(dow(day)) + 1}` : '');
const DOW3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const heads = () => weekDays().map((d) => html`<span class="ap-wh" aria-hidden="true">${DOW3[d]}</span>`);
const periodWord = () => ({ week: 'week', two: 'two weeks', month: 'month' }[S.settings.ts_approval] || 'week');

// ---------- the approver's list ----------
const picked = new Set();
let pickedKey = '';
export async function loadApprovals(q) {
  return get(`/api/approvals${qs({ start: q.get('start') || undefined, team_id: q.get('team') || undefined })}`);
}
export function approvalsView(d, q) {
  const key = `${d.period.start}|${q.get('team') || ''}`;
  if (key !== pickedKey) { picked.clear(); pickedKey = key; }
  const f = ['ready', 'back', 'missing', 'approved', 'all'].includes(q.get('st')) ? q.get('st') : d.counts.ready ? 'ready' : 'all';
  const order = { ready: 0, back: 1, missing: 2, open: 3, approved: 4 };
  const sorted = [...d.rows].sort((a, b) => order[a.status] - order[b.status] || (b.flags.length > 0) - (a.flags.length > 0) || a.name.localeCompare(b.name));
  const list = findPeople(sorted.filter((r) => f === 'all' || r.status === f), q);
  const pg = longList(list, q), rows = pg.items;
  const open = d.rows.find((r) => String(r.user_id) === q.get('who')) || rows[0] || null;
  const clean = list.filter((r) => r.can_approve && r.status === 'ready' && !r.flags.length);
  const box = (k, label, n, tone) => html`<button type="button" class="ap-box ${tone}" data-act="q" ${raw(qAttr('st', k))} aria-pressed="${f === k}"><b class="num">${n}</b><span><i></i>${label}</span></button>`;
  const nav = html`<span class="datenav"><button class="btn icon" data-act="q" ${raw(qAttr('start', d.prev ? d.prev.start : ''))} aria-label="Earlier" ${d.prev ? '' : raw('disabled')}>${icon('left')}</button><span class="lbl num">${d.period.label}</span><button class="btn icon" data-act="q" ${raw(qAttr('start', d.next ? d.next.start : ''))} aria-label="Later" ${d.next ? '' : raw('disabled')}>${icon('right')}</button></span>`;
  return html`
    <div class="ap-bar">${nav}${d.ended ? '' : html`<span class="tag late"><i></i>Still running: approve once it ends</span>`}
      <span class="ap-lock muted small">${icon('lock')}Approving locks the ${periodWord()}: no time can be added, removed or changed until it’s reopened.</span></div>
    <div class="ap-boxes" role="group" aria-label="Show">${box('ready', 'Waiting for you', d.counts.ready || 0, 'wait')}${box('back', 'Sent back to fix', d.counts.back || 0, 'back')}${box('missing', d.submit ? 'Not sent yet' : 'Not approved', (d.counts.missing || 0) + (d.counts.open || 0), 'none')}${box('approved', 'Approved and locked', d.counts.approved || 0, 'ok')}${box('all', 'Everyone', d.rows.length, 'all')}</div>
    <div class="ap-wrap">
      <section class="panel flush ap-list" data-ap-list>
        <div class="ap-sel" data-ap-sel hidden><span class="ap-cb on" data-act="ap-all" role="checkbox" aria-checked="true" tabindex="0" aria-label="Select all shown"></span><b data-ap-n></b><span class="muted small" data-ap-h></span><span class="sp"></span>
          <button class="btn sm" type="button" data-act="ap-clear">Clear</button><button class="btn sm" type="button" data-act="ap-back-many">Send back…</button><button class="btn sm primary" type="button" data-act="ap-ok-many" data-start="${d.period.start}">Approve and lock</button></div>
        <div class="ap-tools" data-ap-tools>${findBox(q)}${clean.length ? html`<button class="btn sm primary" type="button" data-act="ap-ok-many" data-start="${d.period.start}" data-ids="${clean.map((r) => r.user_id).join(',')}">${icon('check')}Approve ${clean.length} with nothing to check</button>` : ''}</div>
        ${list.length ? html`<div class="ap-tr ap-th" role="row"><span><span class="ap-cb" data-act="ap-all" role="checkbox" aria-checked="false" tabindex="0" aria-label="Select all shown"></span></span><span>Person</span><span>Worked</span><span>Of</span><span>Worth a look</span><span>Status</span></div>
          ${rows.map((r) => html`<div class="ap-tr${open && open.user_id === r.user_id ? ' on' : ''}" data-ap-row="${r.user_id}" data-secs="${r.worked_secs}">
            <span>${r.can_approve ? html`<span class="ap-cb${picked.has(r.user_id) ? ' on' : ''}" data-act="ap-tick" data-id="${r.user_id}" role="checkbox" aria-checked="${picked.has(r.user_id)}" tabindex="0" aria-label="Select ${r.name}"></span>` : ''}</span>
            <a class="ap-p" href="#" data-act="q" ${raw(qAttr('who', String(r.user_id)))}>${avatar(r, true)}<span><b>${r.name}</b><small>${r.team || r.title || ''}</small></span></a>
            <span class="num ap-h">${hm(r.worked_secs)}</span><span class="num muted">${r.expected_secs ? hm(r.expected_secs) : '–'}</span>
            <span class="ap-flag">${r.status === 'back' ? html`<span class="muted">${r.note || ''}</span>` : r.flags.length ? r.flags[0].text + (r.flags.length > 1 ? ` +${r.flags.length - 1}` : '') : ''}</span>
            <span><span class="tag ${ST[r.status][1]}"><i></i>${ST[r.status][0]}</span></span></div>`)}${pg.more}`
          : q.get('find') ? html`<div class="body">${noMatch(q)}</div>` : html`<div class="body">${empty(f === 'ready' ? 'Nothing waiting for you' : 'Nobody here', f === 'ready' ? `Every ${periodWord()} that was sent is decided.` : 'Pick another box above.')}</div>`}
      </section>
      ${open ? drawer(open, d) : ''}
    </div>`;
}

function drawer(r, d) {
  const max = Math.max(9 * 3600, ...r.days.map((x) => x.worked_secs));
  const many = r.days.length > 7;
  const ok = icon('check'), warn = icon('alert');
  const checks = [
    ...r.flags.map((x) => html`<li class="warn">${warn}${x.text}</li>`),
    ...(r.flags.length ? [] : [html`<li>${ok}Nothing unusual this ${periodWord()}</li>`]),
    ...(r.flags.some((x) => x.kind === 'request') ? [] : [html`<li>${ok}No open time requests</li>`]),
  ];
  return html`<aside class="panel ap-dr" aria-label="${r.name}’s ${periodWord()}">
    <header class="ap-dh">${avatar(r)}<div><h2>${r.name}</h2><p class="muted small">${[r.team || r.title, d.period.label].filter(Boolean).join(' · ')}</p></div><span class="tag ${ST[r.status][1]}"><i></i>${ST[r.status][0]}</span></header>
    <div class="ap-days${many ? ' many' : ''}">${many ? heads() : ''}${r.days.map((x, i) => html`<a class="ap-day" style="${many ? lead(x.day, i) : ''}" href="#/timeline?user=${r.user_id}&day=${x.day}" title="${dayShort(x.day)}: ${hm(x.worked_secs)}${x.manual_secs ? `, ${hm(x.manual_secs)} added by hand` : ''}">
      <span class="ap-dn">${many ? dayNum(x.day) : html`${dowShort(x.day)} ${dayNum(x.day)}`}</span>
      <span class="ap-db"><i style="width:${Math.round((100 * Math.max(0, x.worked_secs - x.manual_secs)) / max)}%"></i>${x.manual_secs ? html`<i class="m" style="width:${Math.round((100 * x.manual_secs) / max)}%"></i>` : ''}</span>
      <b class="num">${x.worked_secs ? hm(x.worked_secs) : '–'}</b>
      ${x.manual_secs && !many ? html`<em>${hm(x.manual_secs)} added by hand${x.manual_notes.length ? `: ${x.manual_notes[0]}` : ', no note'}</em>` : ''}</a>`)}</div>
    <div class="ap-tot"><span>Worked</span><b class="num">${hm(r.worked_secs)}${r.expected_secs ? html` <span class="muted">of ${hm(r.expected_secs)}</span>` : ''}</b></div>
    <ul class="ap-checks">${checks}</ul>
    ${r.status === 'back' && r.note ? html`<p class="ap-note warn">Sent back${r.decided_by ? ` by ${r.decided_by}` : ''}: “${r.note}”</p>` : ''}
    ${r.status === 'approved' ? html`<p class="ap-note ok">Approved${r.decided_by ? ` by ${r.decided_by}` : ''}${r.decided_at ? ` on ${dayShort(r.decided_at.slice(0, 10))}` : ''}. Locked.</p>` : ''}
    ${r.reopen_reason && r.status !== 'approved' ? html`<p class="ap-note">Reopened by ${r.reopened_by || 'a manager'}: “${r.reopen_reason}”</p>` : ''}
    <footer class="ap-df">${r.status === 'approved' ? html`<button class="btn" type="button" data-act="ap-reopen" data-id="${r.user_id}" data-start="${d.period.start}" data-name="${r.name}">Reopen…</button>`
      : r.can_approve ? html`<button class="btn" type="button" data-act="ap-back" data-id="${r.user_id}" data-start="${d.period.start}" data-name="${r.name}" data-hint="${r.flags[0] ? r.flags[0].kind : ''}">Send back…</button><button class="btn primary" type="button" data-act="ap-ok" data-id="${r.user_id}" data-start="${d.period.start}">Approve and lock</button>`
      : html`<span class="muted small">${d.ended ? '' : `Can be approved once the ${periodWord()} ends.`}</span>`}</footer>
  </aside>`;
}

// selection lives here, so it survives a refresh; the bar is updated in place
function syncSel(root = document) {
  const list = root.querySelector('[data-ap-list]'); if (!list) return;
  const shown = [...list.querySelectorAll('[data-act="ap-tick"]')];
  const on = shown.filter((x) => picked.has(Number(x.dataset.id)));
  for (const x of shown) { const v = picked.has(Number(x.dataset.id)); x.classList.toggle('on', v); x.setAttribute('aria-checked', String(v)); x.closest('.ap-tr').classList.toggle('sel', v); }
  const bar = list.querySelector('[data-ap-sel]'), tools = list.querySelector('[data-ap-tools]');
  bar.hidden = !on.length; tools.hidden = !!on.length;
  bar.querySelector('[data-ap-n]').textContent = `${on.length} selected`;
  bar.querySelector('[data-ap-h]').textContent = `· ${dur(on.reduce((a, x) => a + Number(x.closest('.ap-tr').dataset.secs || 0), 0))} in all`;
  for (const a of list.querySelectorAll('[data-act="ap-all"]')) { a.classList.toggle('on', on.length && on.length === shown.length); a.classList.toggle('some', on.length > 0 && on.length < shown.length); a.setAttribute('aria-checked', on.length === shown.length && on.length ? 'true' : on.length ? 'mixed' : 'false'); }
}
// on a narrow screen the person's week is under the list: a tap on a person brings it into view
let shownWho = null;
export const approvalsAfter = (view, d, q) => {
  syncSel(view);
  const who = q && q.get('who');
  if (who && who !== shownWho && window.innerWidth < 1100) { const dr = view.querySelector('.ap-dr'); if (dr) dr.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  shownWho = who;
};
actions['ap-tick'] = (el) => { const id = Number(el.dataset.id); if (picked.has(id)) picked.delete(id); else picked.add(id); syncSel(); };
actions['ap-all'] = () => { const shown = [...document.querySelectorAll('[data-act="ap-tick"]')].map((x) => Number(x.dataset.id)); const all = shown.every((id) => picked.has(id)); shown.forEach((id) => (all ? picked.delete(id) : picked.add(id))); syncSel(); };
actions['ap-clear'] = () => { picked.clear(); syncSel(); };
async function approve(start, ids, el) {
  if (el) el.disabled = true;
  try {
    const r = await post('/api/approvals/approve', { start, user_ids: ids });
    ids.forEach((id) => picked.delete(id));
    toast(r.skipped && r.skipped.length ? `${plural(r.approved, 'timesheet')} approved. ${r.skipped.length} not yet: ${r.skipped[0].why.toLowerCase()}` : `${plural(r.approved, 'timesheet')} approved and locked`);
    S.refreshNow ? S.refreshNow() : S.refresh();
  } catch (e) { toast(errMsg(e), true); if (el) el.disabled = false; }
}
actions['ap-ok'] = (el) => approve(el.dataset.start, [Number(el.dataset.id)], el);
actions['ap-ok-many'] = (el) => approve(el.dataset.start, el.dataset.ids ? el.dataset.ids.split(',').map(Number) : [...picked], el);
const HINT = { manual: 'The time added by hand has no note. Add what you worked on, or remove it.', idle: 'Thursday has a long idle stretch. Was it work? Add a note, or ask for it to be taken off.', extra: 'You worked on a day off. Say why, or move it to a work day.', request: 'Answer the open time request first, then send it again.' };
function backModal(start, ids, name, hint) {
  openModal({
    title: ids.length === 1 ? `Send ${name.split(' ')[0]}’s ${periodWord()} back` : `Send ${ids.length} back`, submit: 'Send back',
    sub: ids.length === 1 ? `${name.split(' ')[0]} is told, fixes it, and sends it again.` : 'Each of them is told, fixes theirs, and sends it again.',
    body: html`<div class="field"><label class="f" for="ap-note">What needs fixing?</label><textarea id="ap-note" name="note" rows="3" maxlength="500" required placeholder="${HINT[hint] || 'Say what to change, so they can fix it and send it again.'}"></textarea></div>`,
    onSubmit: async (fd) => {
      const note = String(fd.get('note') || '').trim();
      if (!note) throw new Error('Say what needs fixing');
      for (const id of ids) await post('/api/approvals/back', { start, user_id: id, note });
      ids.forEach((id) => picked.delete(id));
      toast(ids.length === 1 ? 'Sent back' : `${ids.length} sent back`); S.refresh();
      return true;
    },
  });
}
actions['ap-back'] = (el) => backModal(el.dataset.start, [Number(el.dataset.id)], el.dataset.name, el.dataset.hint);
actions['ap-back-many'] = (el) => { const start = el.parentElement.querySelector('[data-start]').dataset.start; backModal(start, [...picked], 'them', ''); };
actions['ap-reopen'] = (el) => {
  const first = el.dataset.name.split(' ')[0];
  openModal({
    title: `Reopen ${first}’s ${periodWord()}?`, submit: 'Reopen it',
    sub: `It goes back to “Waiting for you” and has to be approved again. ${first} is told, and it’s kept in the audit log.`,
    body: html`<div class="field"><label class="f" for="ap-why">Why reopen it?</label><textarea id="ap-why" name="reason" rows="3" maxlength="500" required placeholder="A client call on Tuesday wasn’t tracked"></textarea></div>`,
    onSubmit: async (fd) => {
      const reason = String(fd.get('reason') || '').trim();
      if (!reason) throw new Error('Say why');
      await post('/api/approvals/reopen', { start: el.dataset.start, user_id: Number(el.dataset.id), reason });
      toast('Reopened'); S.refresh();
      return true;
    },
  });
};

// ---------- "Your week" on a person's own timesheet ----------
export async function loadMine(q) {
  if (!approvalOn()) return null;
  try { return await get(`/api/me/timesheet${qs({ start: q.get('start') || undefined })}`); } catch { return null; }
}
export function yourWeek(m) {
  if (!m || !m.on) return '';
  const w = periodWord();
  const S2 = { open: ['Not sent yet', 'ap-none'], missing: ['Not sent yet', 'ap-none'], ready: [m.submit ? 'Waiting for approval' : 'Waiting for approval', 'ap-wait'], back: ['Sent back', 'ap-back'], approved: ['Approved and locked', 'ap-ok'] }[m.status];
  const many = m.days.length > 7;
  const due = { mon10: 'Monday 10:00', mon15: 'Monday 15:00', tue10: 'Tuesday 10:00' }[m.remind] || 'Monday';
  let note = '', foot = '', btns = '';
  if (m.status === 'back') note = html`<p class="ap-note warn"><b>Sent back${m.decided_by ? ` by ${m.decided_by}` : ''}:</b> “${m.note}”</p>`;
  if (m.status === 'ready' && m.sent_at) note = html`<p class="ap-note ok">Sent on ${dayShort(m.sent_at.slice(0, 10))}. You can take it back until it’s approved.</p>`;
  if (m.status === 'ready' && !m.sent_at) note = html`<p class="ap-note">Your manager approves it now that the ${w} has ended.</p>`;
  if (m.status === 'approved') note = html`<p class="ap-note ok">Approved${m.decided_by ? ` by ${m.decided_by}` : ''}. These hours are locked and go to payroll as they are.</p>`;
  if (['open', 'missing'].includes(m.status) && m.submit) note = html`<p class="muted small ap-help">Missing a meeting or time with the app off? Ask for it from the day on your timeline before sending.</p>`;
  if (m.can_send) btns = html`<button class="btn primary" type="button" data-act="ts-send" data-start="${m.period.start}">${m.status === 'back' ? 'Send again' : 'Send for approval'}</button>`;
  if (m.can_unsend) btns = html`<button class="btn" type="button" data-act="ts-unsend" data-start="${m.period.start}">Take it back</button>`;
  if (['open', 'missing'].includes(m.status) && m.submit && !m.can_send) foot = `You can send it from the last work day of the ${w}`;
  else if (m.status === 'missing') foot = `Due ${due}`;
  else if (m.status === 'back') foot = 'Fix it, then send again';
  return html`<section class="panel ap-mine" aria-label="Your ${w} for approval">
    <header class="ap-mh"><div><h2>Your ${w}, ${m.period.label}</h2><p class="muted small">${m.submit ? 'Check your hours, then send them for approval.' : 'Approved by your manager once it ends.'}</p></div>
      <span class="ap-mnav">${m.prev ? html`<button class="btn icon sm" data-act="q" ${raw(qAttr('start', m.prev.start))} aria-label="Earlier">${icon('left')}</button>` : ''}${m.next ? html`<button class="btn icon sm" data-act="q" ${raw(qAttr('start', m.next.start))} aria-label="Later">${icon('right')}</button>` : ''}</span>
      <span class="tag ${S2[1]}"><i></i>${S2[0]}</span></header>
    <div class="ap-mb"><div class="ap-mt"><b class="num">${hm(m.worked_secs)}</b>${m.expected_secs ? html`<span class="muted">of ${hm(m.expected_secs)}</span>` : ''}</div>
      <div class="ap-md${many ? ' many' : ''}">${many ? heads() : ''}${m.days.map((x, i) => html`<a style="${many ? lead(x.day, i) : ''}" href="#/timeline?day=${x.day}" class="${x.manual_secs ? 'm' : ''}${dow(x.day) % 6 === 0 ? ' we' : ''}" title="${dayShort(x.day)}">${many ? dayNum(x.day) : dowShort(x.day)}<b class="num">${x.worked_secs ? hm(x.worked_secs) : '–'}</b></a>`)}</div>
      ${note}</div>
    ${btns || foot ? html`<footer class="ap-df"><span class="muted small">${foot}</span>${btns}</footer>` : ''}
  </section>`;
}
actions['ts-send'] = async (el) => { el.disabled = true; try { await post('/api/me/timesheet/send', { start: el.dataset.start }); toast('Sent for approval'); S.refresh(); } catch (e) { toast(errMsg(e), true); el.disabled = false; } };
actions['ts-unsend'] = async (el) => { el.disabled = true; try { await post('/api/me/timesheet/unsend', { start: el.dataset.start }); toast('Taken back'); S.refresh(); } catch (e) { toast(errMsg(e), true); el.disabled = false; } };

// ---------- Settings › Timesheets ----------
export function tsBlock(s, row) {
  const mode = s.ts_approval || 'off';
  const seg = (name, cur, list) => html`<div class="seg-r" role="radiogroup">${list.map(([v, t]) => html`<label><input type="radio" name="${name}" value="${v}" ${cur === v ? raw('checked') : ''}><span>${t}</span></label>`)}</div>`;
  return html`<section class="panel sset" id="set-timesheets" data-k="set-timesheets"><header><div><h2>Timesheet approval</h2><p>Someone checks each person’s hours once a period. After that the hours are locked, so payroll and invoices use time nobody can change later.</p>${scopeLine('timesheets')}</div></header><div class="body">
    <form data-submit="save-ts" novalidate>
      ${row('Approve hours', 'Off keeps things as they are.', seg('ts_approval', mode, [['off', 'Off'], ['week', 'Weekly'], ['two', 'Every 2 weeks'], ['month', 'Monthly']]), { wide: true })}
      <div class="ts-more">
        ${row('Who approves', 'Never your own hours.', html`<select name="ts_approver" id="s-tsa"><option value="manager" ${s.ts_approver !== 'owner_hr' ? raw('selected') : ''}>The person’s team manager, or the owner</option><option value="owner_hr" ${s.ts_approver === 'owner_hr' ? raw('selected') : ''}>Only the owner and HR</option></select>`, { id: 's-tsa' })}
        ${row('People send their own first', 'They look over their hours and ask for anything missing. Off: approvers can approve any ended period straight away.', html`<label class="switch"><input type="checkbox" id="s-tss" name="ts_submit" ${s.ts_submit !== false ? raw('checked') : ''}><span></span></label>`, { id: 's-tss', tog: true })}
        ${row('Reminders', 'To people who haven’t sent theirs, then to approvers with periods waiting. As a notification.', html`<select name="ts_remind" id="s-tsr">${[['mon10', 'Monday 10:00'], ['mon15', 'Monday 15:00'], ['tue10', 'Tuesday 10:00']].map(([v, t]) => html`<option value="${v}" ${(s.ts_remind || 'mon10') === v ? raw('selected') : ''}>${t}</option>`)}</select>`, { id: 's-tsr' })}
        ${row('Payroll', 'Before a month is paid, warn when a period in it isn’t approved yet.', html`<label class="switch"><input type="checkbox" id="s-tsp" name="ts_payroll_warn" ${s.ts_payroll_warn !== false ? raw('checked') : ''}><span></span></label>`, { id: 's-tsp', tog: true })}
        ${s.ts_from ? row('Started', 'Periods before this were left as they were.', html`<span class="muted">${dayMD(s.ts_from)}</span>`) : ''}
      </div>
      <p class="err sx-ferr" data-err></p><div class="ts-save"><button class="btn primary" type="submit">Save</button></div>
    </form></div></section>`;
}
// showing the other rows as soon as approval is turned on
// the rows under "Approve hours" follow the choice on screen (css :has), so a live refresh can't flip them
actions['save-ts'] = async (form) => {
  const fd = new FormData(form);
  const body = { ts_approval: fd.get('ts_approval') || 'off' };
  if (body.ts_approval !== 'off') {
    Object.assign(body, { ts_approver: fd.get('ts_approver'), ts_submit: fd.get('ts_submit') === 'on', ts_remind: fd.get('ts_remind'), ts_payroll_warn: fd.get('ts_payroll_warn') === 'on' });
    // turning it on (or back on) starts with this period: earlier ones are left as they were
    if (!S.settings.ts_approval || S.settings.ts_approval === 'off' || S.settings.ts_approval !== body.ts_approval) body.ts_from = null;
  }
  try {
    await put('/api/settings', body);
    form.querySelectorAll('[data-dirty]').forEach((x) => delete x.dataset.dirty);
    S.settings = await get('/api/settings');
    toast(body.ts_approval === 'off' ? 'Timesheet approval is off' : 'Saved. Approvals are on Timesheets › Approvals.');
    S.refresh();
    return true;
  } catch (e) { const er = form.querySelector('[data-err]'); if (er) er.textContent = errMsg(e); else toast(errMsg(e), true); }
};
export { esc };
