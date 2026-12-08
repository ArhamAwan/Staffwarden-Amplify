// Paid by the hour (server: routes/hours.js). Two views:
//   - My hours: an hourly person's week, day by day (paid, idle, activity, tasks), sending it for approval,
//     answering a question about a week that was sent back, and the weeks before
//   - Approve hours (?view=approve): for their manager, the owner and HR: everyone's week, hours by task,
//     low-activity days marked, approve, ask about it, remind, reopen, and giving no-task time a task
import { html, raw, icon, dur, plural, dayMD, dayShort, money } from '../util.js';
import { get, post, qs } from '../api.js';
import { S, actions, toast, errMsg, openModal, avatar, tag, empty, qAttr } from '../ui.js';

const hm = (s) => dur(s || 0);
const ST = { open: ['Not sent yet', 'idle'], sent: ['Waiting for approval', 'pending'], back: ['Sent back', 'late'], approved: ['Approved', 'approved'] };
const stTag = (s) => tag(ST[s][1], ST[s][0]);
const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const wk = (d) => dayShort(d).split(/[ ,]/)[0];

export default {
  title: 'Hours',
  async load(q) {
    const approve = q.get('view') === 'approve' && (S.me.role === 'owner' || S.me.role === 'manager' || S.me.hr);
    if (approve) return { approve: true, d: await get(`/api/hours/weeks${qs({ week: q.get('week') || undefined })}`) };
    return { approve: false, d: await get(`/api/hours/me${qs({ week: q.get('week') || undefined })}`) };
  },
  render({ approve, d }, q) { return approve ? approveView(d, q) : mineView(d); },
};

// ---------- the person's own hours ----------
function dayTable(w) {
  const rows = w.days.map((x) => html`<tr data-k="d${x.day}" class="${x.future ? 'hrs-fut' : ''}"><td class="nowrap"><b>${wk(x.day)}</b> <span class="muted">${dayMD(x.day)}</span></td>
    <td class="hrs-tasks">${x.future ? '' : x.tasks.length ? x.tasks.join(', ') : html`<span class="muted">No time</span>`}</td>
    <td class="num r">${x.future || !x.paid_secs ? html`<span class="muted">–</span>` : hm(x.paid_secs)}</td>
    <td class="num r">${x.idle_secs ? html`<span class="hrs-idle">${hm(x.idle_secs)}</span>` : html`<span class="muted">–</span>`}</td>
    <td class="num r">${x.activity_pct == null || x.future ? html`<span class="muted">–</span>` : html`${x.activity_pct}%${x.low ? html` <span class="hrs-low">low</span>` : ''}`}</td></tr>`);
  return html`<div class="tbl-wrap"><table class="t hrs-t"><thead><tr><th>Day</th><th>Tasks</th><th class="r">Paid</th><th class="r">Idle, not paid</th><th class="r">Activity</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
function mineView(d) {
  const w = d.week, first = (n) => String(n || '').split(' ')[0];
  const nav = html`<span class="datenav"><button class="btn icon" data-act="q" data-q="week" data-v="${addDays(w.week_start, -7)}" aria-label="Week before">${icon('left')}</button><span class="lbl num">${w.label}</span><button class="btn icon" data-act="q" data-q="week" data-v="${addDays(w.week_start, 7)}" aria-label="Week after" ${w.week_start >= d.this_week ? raw('disabled') : ''}>${icon('right')}</button></span>`;
  const back = d.back.map((b) => html`<section class="panel hrs-back" data-k="b${b.week_start}"><header><h2>Sent back: ${b.label}</h2><span class="muted small">${b.question ? `${first(b.question.by)}, ${dayMD(b.question.at.slice(0, 10))}` : ''}</span></header><div class="body">
    ${b.question ? html`<p class="hrs-q">“${b.question.text}”</p>` : ''}
    <div class="hrs-ans"><label class="f" for="ans-${b.week_start}">Your answer</label><textarea id="ans-${b.week_start}" name="answer" rows="2" maxlength="1000" required placeholder="What happened, and anything you changed"></textarea>
      <div class="hrs-acts"><a class="btn" href="#/timesheets?week=${b.week_start}">Fix my time</a><button class="btn primary" type="button" data-act="hours-answer" data-week="${b.week_start}">Answer and send again</button></div></div></div></section>`);
  const sendBtn = w.can_send ? html`<button class="btn primary" data-act="hours-send" data-week="${w.week_start}" data-label="${w.label}" data-paid="${hm(w.paid_secs)}">Send for approval</button>` : '';
  const status = w.status === 'approved' ? html`${stTag('approved')} <span class="muted small">by ${w.approved_by}</span>` : stTag(w.status);
  const recent = d.recent.map((r) => html`<li class="clickable" data-act="go" data-href="#/hours?week=${r.week_start}" tabindex="0" data-k="r${r.week_start}"><span class="what">${r.label}</span><span class="len num">${r.paid_secs ? hm(r.paid_secs) : 'No time'}</span><span class="when">${r.paid_secs || r.status !== 'open' ? stTag(r.status) : ''}</span></li>`);
  return html`
    <div class="page-h"><div><h1>My hours</h1><p class="sub">Paid by the hour${d.rate != null ? ` · ${money(d.rate, d.currency)} an hour` : ''}${d.approvers.length ? ` · approved by ${d.approvers.join(' or ')}` : ''}</p></div><div class="tools">${nav}</div></div>
    ${back}
    <section class="panel"><header><div><h2>${w.week_start === d.this_week ? 'This week' : 'Week'} · ${w.label}</h2><p class="muted small">${w.status === 'open' && w.week_start === d.this_week ? 'Send it on Sunday, or earlier if you’re done for the week.' : w.status === 'sent' ? 'Sent. Your manager approves it or asks you about it.' : w.status === 'approved' ? 'Approved and locked. A mistake found later is fixed on your next payslip.' : ''}</p></div><div class="hrs-acts">${status}${sendBtn}</div></header>
      <div class="body flush">${dayTable(w)}</div>
      <footer class="hrs-foot"><span>Paid ${w.status === 'approved' ? '' : 'so far'}: <b class="num">${hm(w.paid_secs)}</b>${w.idle_secs ? html` · idle not paid ${hm(w.idle_secs)}` : ''}${w.no_task_secs ? html` · <span class="hrs-low">${hm(w.no_task_secs)} with no task</span>` : ''}</span><a href="#/timesheets?week=${w.week_start}">Missing some time? Ask for it</a></footer></section>
    ${w.tasks.length ? html`<section class="panel"><header><h2>By task</h2></header><div class="body flush"><ul class="blist">${w.tasks.map((t) => html`<li><span class="what">${t.title || 'No task'}${t.project ? html` <span class="muted small">${t.project}</span>` : ''}</span><span class="len num">${hm(t.paid_secs)}</span><span class="when muted small">${t.idle_secs ? `${hm(t.idle_secs)} idle` : ''}</span></li>`)}</ul></div></section>` : ''}
    <section class="panel"><header><h2>Weeks before</h2></header><div class="body flush"><ul class="blist hrs-recent">${recent}</ul></div></section>
    <p class="muted small hrs-note">Time with no keyboard or mouse for the idle limit, or with your computer asleep, shows here but isn’t paid${S.me.capabilities && S.me.capabilities.hourly && S.me.capabilities.hourly.pay_idle ? ' (for you it is paid)' : ''}. Asking for missing time works like everyone else’s, but you pick the task it was for.</p>`;
}

// ---------- approving ----------
// One card a person: their week as seven day tiles, then what's in the way of approving it (what stops it,
// with the button that fixes it) and what's only worth a look, then Approve. A week that's ready and sent
// with nothing to look at is one line; an approved week is one line with Reopen.
const first = (n) => String(n || '').split(' ')[0];
const dataOf = (r) => ({ 'data-uid': r.user.id, 'data-week': r.week_start, 'data-name': r.user.name });
const attrs = (o) => raw(Object.entries(o).map(([k, v]) => `${k}="${String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join(' '));
const avgAct = (r) => {
  const act = r.days.filter((x) => x.activity_pct != null && x.paid_secs);
  const paid = act.reduce((n, x) => n + x.paid_secs, 0);
  return paid ? Math.round(act.reduce((n, x) => n + x.activity_pct * x.paid_secs, 0) / paid) : null;
};
// ready: it can be approved right now; needs: something is in the way (time with no task, or the week isn't
// over yet, or it's back with them)
const groupOf = (r) => (r.status === 'approved' ? 'approved' : r.ended && !r.no_task_secs && r.status !== 'back' ? 'ready' : 'needs');
const GROUPS = [['', 'Everyone'], ['needs', 'Needs you'], ['ready', 'Ready'], ['approved', 'Approved']];

function dayTile(r, x) {
  if (x.future || (!x.paid_secs && !x.idle_secs)) return html`<div class="hap-day none"><span>${wk(x.day)} ${Number(x.day.slice(8))}</span><b>–</b></div>`;
  const all = x.paid_secs + (x.idle_secs || 0), paid = all ? Math.round((x.paid_secs / all) * 100) : 0;
  const bar = html`<span class="hap-bar" aria-hidden="true"><i style="width:${paid}%"></i><i class="idle" style="width:${100 - paid}%"></i></span>`;
  const inner = html`<span>${wk(x.day)} ${Number(x.day.slice(8))}</span><b class="num">${hm(x.paid_secs)}</b>${bar}<small>${x.activity_pct == null ? (x.idle_secs ? `${hm(x.idle_secs)} idle` : '') : x.low ? `${x.activity_pct}% active, look` : `${x.activity_pct}% active`}</small>`;
  return x.low
    ? html`<a class="hap-day low" href="#/timeline?user=${r.user.id}&day=${x.day}" aria-label="${wk(x.day)}: ${hm(x.paid_secs)} paid, ${x.activity_pct}% active. Open that day’s timeline and screenshots">${inner}</a>`
    : html`<div class="hap-day" title="${x.idle_secs ? `${hm(x.idle_secs)} idle, not paid` : ''}">${inner}</div>`;
}
function issuesOf(r) {
  const out = [], name = first(r.user.name), nt = r.tasks.find((t) => !t.task_id) || null;
  if (r.no_task_secs) {
    const idle = nt && nt.idle_secs ? `, plus ${hm(nt.idle_secs)} idle,` : '';
    out.push({ stop: true, ic: 'tasks', t: r.no_task_secs >= r.paid_secs + r.idle_secs ? 'None of this week’s time is on a task' : `${hm(nt ? nt.paid_secs : r.no_task_secs)} of this week isn’t on a task`,
      s: `${nt ? hm(nt.paid_secs) : hm(r.no_task_secs)} paid${idle} came from an older app or a task that was deleted. Put it on one of ${name}’s tasks to approve the week.`,
      b: html`<button class="btn" data-act="hours-assign" ${attrs({ ...dataOf(r), 'data-secs': hm(r.no_task_secs) })}>Give it a task</button>` });
  }
  if (!r.ended) out.push({ stop: true, ic: 'clock', t: 'The week isn’t over yet', s: `It can be approved from Monday. ${r.status === 'open' ? `${name} sends it when they’re done.` : ''}` });
  if (r.status === 'back') out.push({ stop: true, ic: 'chat', t: `Sent back to ${name}`, s: r.question ? `You asked: “${r.question.text}”` : 'Waiting for their answer.',
    b: html`<button class="btn" data-act="hours-remind" ${attrs(dataOf(r))}>Remind ${name}</button>` });
  else if (r.status === 'open' && r.ended) out.push({ ic: 'bell', t: `${name} hasn’t sent this week`, s: 'You can approve it without waiting, or remind them.',
    b: html`<button class="btn" data-act="hours-remind" ${attrs(dataOf(r))}>Remind ${name}</button>` });
  if (r.answer && r.status === 'sent') out.push({ ic: 'chat', t: `${name}’s answer`, s: `“${r.answer}”` });
  const low = r.days.filter((x) => x.low);
  if (low.length) out.push({ ic: 'camera', t: low.length === 1 ? `${dayShort(low[0].day).split(',')[0]} was ${low[0].activity_pct}% active` : `${low.length} days under 20% active`, s: 'Worth a look before you approve. It doesn’t stop you.',
    b: html`<a class="btn" href="#/timeline?user=${r.user.id}&day=${low[0].day}">${low.length === 1 ? `${wk(low[0].day)}’s screenshots` : 'See the screenshots'}</a>` });
  return out;
}
function statusLine(r) {
  if (r.status === 'sent') return tag('pending', r.sent_at ? `Sent ${dayMD(r.sent_at.slice(0, 10))}` : 'Sent');
  return stTag(r.status);
}
function approveBtn(r, ready) {
  return ready
    ? html`<button class="btn primary" data-act="hours-approve" ${attrs({ ...dataOf(r), 'data-paid': hm(r.paid_secs) })}>Approve ${hm(r.paid_secs)}</button>`
    : html`<button class="btn" disabled title="Sort out what’s above first">Approve ${hm(r.paid_secs)}</button>`;
}
function personCard(r) {
  const g = groupOf(r), avg = avgAct(r), name = first(r.user.name);
  if (g === 'approved') {
    return html`<section class="panel hap hap-line" data-k="u${r.user.id}">${avatar({ id: r.user.id, name: r.user.name })}
      <span class="hap-grow"><b>${r.user.name}</b> <span class="muted">· approved ${r.approved_at ? dayMD(r.approved_at.slice(0, 10)) : ''}${r.approved_by ? ` by ${first(r.approved_by)}` : ''} · ${hm(r.paid_secs)}</span></span>
      <button class="btn" data-act="hours-reopen" ${attrs(dataOf(r))}>Reopen</button></section>`;
  }
  const issues = issuesOf(r), stops = issues.filter((i) => i.stop).length;
  const ask = r.status !== 'back' ? html`<button class="btn" data-act="hours-ask" ${attrs(dataOf(r))}>Ask about it</button>` : '';
  if (g === 'ready' && r.status === 'sent' && !issues.length) {
    return html`<section class="panel hap hap-line" data-k="u${r.user.id}">${avatar({ id: r.user.id, name: r.user.name })}
      <span class="hap-grow"><span class="hap-name"><b>${r.user.name}</b>${statusLine(r)}</span><span class="muted">Nothing in the way · ${hm(r.paid_secs)} paid${r.idle_secs ? ` · ${hm(r.idle_secs)} idle` : ''}${avg != null ? ` · ${avg}% active` : ''}</span></span>
      <span class="hap-btns">${ask}${approveBtn(r, true)}</span></section>`;
  }
  const sub = stops ? (r.no_task_secs ? 'Can’t be approved until its time is on a task' : !r.ended ? 'This week is still going' : `Waiting for ${name}’s answer`) : 'Ready to approve';
  return html`<section class="panel hap ${stops ? 'hap-stop' : ''}" data-k="u${r.user.id}">
    <div class="hap-head">${avatar({ id: r.user.id, name: r.user.name })}
      <div class="hap-grow"><span class="hap-name"><b>${r.user.name}</b>${statusLine(r)}</span><span class="muted">${sub}</span></div>
      <dl class="hap-sums"><div><dt>Paid</dt><dd class="num">${hm(r.paid_secs)}</dd></div><div><dt>Idle, not paid</dt><dd class="num hrs-idle">${r.idle_secs ? hm(r.idle_secs) : '–'}</dd></div><div><dt>Activity</dt><dd class="num">${avg == null ? '–' : `${avg}%`}</dd></div></dl></div>
    <div class="hap-days">${r.days.map((x) => dayTile(r, x))}</div>
    ${issues.length ? html`<ul class="hap-issues">${issues.map((i) => html`<li class="${i.stop ? 'stop' : ''}"><span class="hap-ic" aria-hidden="true">${icon(i.ic)}</span><div class="hap-grow"><b>${i.t}</b><span class="muted">${i.s}</span></div>${i.b || ''}</li>`)}</ul>` : ''}
    <div class="hap-foot"><details><summary>Hours by task</summary><div class="hrs-bytask">${r.tasks.map((t) => html`<span>${t.title || 'No task'}</span><span class="muted">${t.project || ''}</span><span class="num">${hm(t.paid_secs)}</span><span class="num hrs-idle">${t.idle_secs ? `${hm(t.idle_secs)} idle` : ''}</span>`)}</div>
      <a class="small" href="#/timeline?user=${r.user.id}&day=${r.week_start}">Open the timeline and screenshots</a></details>
      <span class="hap-btns">${ask}${approveBtn(r, g === 'ready')}</span></div></section>`;
}
function approveView(d, q) {
  const nav = html`<span class="datenav"><button class="btn icon" data-act="q" data-q="week" data-v="${addDays(d.week_start, -7)}" aria-label="Week before">${icon('left')}</button><span class="lbl num">${d.label}</span><button class="btn icon" data-act="q" data-q="week" data-v="${addDays(d.week_start, 7)}" aria-label="Week after" ${d.week_start >= d.this_week ? raw('disabled') : ''}>${icon('right')}</button></span>`;
  const order = { needs: 0, ready: 1, approved: 2 };
  const rows = [...d.rows].sort((a, b) => order[groupOf(a)] - order[groupOf(b)] || a.user.name.localeCompare(b.user.name));
  const count = (k) => (k ? rows.filter((r) => groupOf(r) === k).length : rows.length);
  const show = GROUPS.some(([k]) => k === q.get('show')) ? q.get('show') || '' : '';
  const shown = show ? rows.filter((r) => groupOf(r) === show) : rows;
  const paid = rows.reduce((n, r) => n + r.paid_secs, 0);
  const tabs = html`<div class="seg" role="group" aria-label="Show">${GROUPS.map(([k, t]) => html`<button type="button" data-act="q" ${raw(qAttr('show', k))} aria-pressed="${String(show === k)}">${t} <span class="hap-n ${k === 'needs' && count(k) ? 'warn' : ''}">${count(k)}</span></button>`)}</div>`;
  return html`
    <div class="page-h"><div><h1>Approve hours</h1><p class="sub">People paid by the hour. Approving locks their week and puts it in payroll.</p></div><div class="tools">${nav}</div></div>
    ${rows.length ? html`<div class="hap-bar-top">${tabs}<p class="muted">${d.label}: <b class="num">${hm(paid)}</b> paid${d.idle_secs ? html`, <b class="num hrs-idle">${hm(d.idle_secs)}</b> idle and not paid` : ''}. <b class="num">${hm(d.approved_month_secs)}</b> approved this month.</p></div>` : ''}
    ${!rows.length ? html`<section class="panel">${empty('Nobody paid by the hour', 'Set someone’s pay to “By the hour” on People and pay, and their weeks show up here.')}</section>`
      : shown.length ? html`<div class="hap-list">${shown.map(personCard)}</div>`
      : html`<section class="panel">${empty(show === 'approved' ? 'Nothing approved yet this week' : show === 'ready' ? 'Nobody is ready to approve' : 'Nothing needs you', 'Pick Everyone to see the whole week.')}</section>`}
    <p class="muted small hrs-note">Their manager, the owner and HR approve. Nobody approves their own hours. Reopening a week needs a reason; if it was already paid, the difference goes on the next payslip. A week approved after its month’s payroll is closed goes into the next payroll.</p>`;
}

// ---------- actions ----------
const go = async (fn, ok) => { try { await fn(); if (ok) toast(ok); S.refresh(); } catch (e) { toast(errMsg(e), true); } };
actions['hours-send'] = (b) => openModal({
  title: `Send ${b.dataset.label} for approval?`, submit: 'Send', sub: `${b.dataset.paid} paid this week. Your manager approves it or asks you about it.`,
  body: html`<p class="muted small">Check the days first: time you forgot to track can be asked for before you send.</p>`,
  onSubmit: async () => { await post(`/api/hours/me/${b.dataset.week}/send`, {}); toast('Sent for approval'); S.refresh(); },
});
actions['hours-answer'] = (b) => {
  const f = b.closest(".hrs-ans"), a = f.querySelector("textarea");
  if (!a.value.trim()) { a.focus(); toast('Write your answer first', true); return; }
  go(() => post(`/api/hours/me/${b.dataset.week}/send`, { answer: a.value.trim() }), 'Answered and sent again');
};
actions['hours-approve'] = (b) => go(() => post(`/api/hours/${b.dataset.uid}/${b.dataset.week}/approve`, {}), `${b.dataset.name.split(' ')[0]}’s ${b.dataset.paid} approved`);
actions['hours-remind'] = (b) => go(() => post(`/api/hours/${b.dataset.uid}/${b.dataset.week}/remind`, {}), `${b.dataset.name.split(' ')[0]} was reminded`);
actions['hours-ask'] = (b) => openModal({
  title: `Ask ${b.dataset.name.split(' ')[0]} about this week`, submit: 'Send back', sub: 'The week goes back to them with your question. They answer and send it again.',
  body: html`<div class="field"><label class="f" for="hq">Your question</label><textarea id="hq" name="question" rows="3" maxlength="1000" required placeholder="Wednesday shows 2h 40m on captions, but the screenshots are mostly video. Can you explain?"></textarea></div>`,
  onSubmit: async (fd) => { await post(`/api/hours/${b.dataset.uid}/${b.dataset.week}/ask`, { question: fd.get('question') }); toast('Sent back with your question'); S.refresh(); },
});
actions['hours-reopen'] = (b) => openModal({
  title: `Reopen ${b.dataset.name.split(' ')[0]}’s week?`, submit: 'Reopen', danger: true, sub: 'It goes back to them to fix and send again. If it was already paid, the difference goes on their next payslip.',
  body: html`<div class="field"><label class="f" for="hr-r">Reason (they see this)</label><input id="hr-r" name="reason" maxlength="500" required placeholder="A session was counted twice"></div>`,
  onSubmit: async (fd) => { await post(`/api/hours/${b.dataset.uid}/${b.dataset.week}/reopen`, { reason: fd.get('reason') }); toast('Reopened'); S.refresh(); },
});
actions['hours-assign'] = async (b) => {
  let tasks = [];
  try { tasks = await get(`/api/tasks${qs({ assignee: b.dataset.uid, done_days: 60 })}`); } catch (e) { toast(errMsg(e), true); return; }
  if (!tasks.length) { toast(`${b.dataset.name.split(' ')[0]} has no tasks to put this time on. Add one on Tasks first.`, true); return; }
  openModal({
    title: `Give ${b.dataset.secs} a task`, submit: 'Save', sub: `${b.dataset.name.split(' ')[0]}’s time with no task this week goes on the task you pick.`,
    body: html`<div class="field"><label class="f" for="ha-t">Task</label><select id="ha-t" name="task_id" required>${tasks.map((t) => html`<option value="${t.id}">${t.title}${t.project ? ` · ${t.project}` : ''}</option>`)}</select></div>`,
    onSubmit: async (fd) => { await post(`/api/hours/${b.dataset.uid}/${b.dataset.week}/assign`, { task_id: Number(fd.get('task_id')) }); toast('Saved'); S.refresh(); },
  });
};
