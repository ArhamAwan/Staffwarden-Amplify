// Paid by the hour (server: routes/hours.js). Two views:
//   - My hours: an hourly person's week, day by day (paid, idle, activity, tasks), sending it for approval,
//     answering a question about a week that was sent back, and the weeks before
//   - Approve hours (?view=approve): for their manager, the owner and HR: everyone's week, hours by task,
//     low-activity days marked, approve, ask about it, remind, reopen, and giving no-task time a task
import { html, raw, icon, dur, plural, dayMD, dayShort, money } from '../util.js';
import { get, post, qs } from '../api.js';
import { S, actions, toast, errMsg, openModal, avatar, tag, empty } from '../ui.js';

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
function approveView(d) {
  const nav = html`<span class="datenav"><button class="btn icon" data-act="q" data-q="week" data-v="${addDays(d.week_start, -7)}" aria-label="Week before">${icon('left')}</button><span class="lbl num">${d.label}</span><button class="btn icon" data-act="q" data-q="week" data-v="${addDays(d.week_start, 7)}" aria-label="Week after" ${d.week_start >= d.this_week ? raw('disabled') : ''}>${icon('right')}</button></span>`;
  const head = html`<tr><th>Person</th>${(d.rows[0] ? d.rows[0].days : []).map((x) => html`<th class="r">${wk(x.day)}</th>`)}<th class="r">Paid</th><th class="r">Idle</th><th class="r">Activity</th></tr>`;
  const rows = d.rows.map((r) => {
    const low = r.days.filter((x) => x.low);
    const act = r.days.filter((x) => x.activity_pct != null && x.paid_secs);
    const avg = act.length ? Math.round(act.reduce((n, x) => n + x.activity_pct * x.paid_secs, 0) / act.reduce((n, x) => n + x.paid_secs, 0)) : null;
    const who = html`<span class="person">${avatar({ id: r.user.id, name: r.user.name })}<span><b>${r.user.name}</b><span>${r.status === 'sent' && r.sent_at ? `Sent ${dayMD(r.sent_at.slice(0, 10))}` : ST[r.status][0]}${r.no_task_secs ? html` · <span class="hrs-low">${hm(r.no_task_secs)} with no task</span>` : ''}</span></span></span>`;
    const btns = r.status === 'approved'
      ? html`<button class="btn sm" data-act="hours-reopen" data-uid="${r.user.id}" data-week="${r.week_start}" data-name="${r.user.name}">Reopen</button>`
      : html`${r.no_task_secs ? html`<button class="btn sm" data-act="hours-assign" data-uid="${r.user.id}" data-week="${r.week_start}" data-name="${r.user.name}" data-secs="${hm(r.no_task_secs)}">Give it a task</button>` : ''}
        ${r.status === 'open' || r.status === 'back' ? html`<button class="btn sm" data-act="hours-remind" data-uid="${r.user.id}" data-week="${r.week_start}" data-name="${r.user.name}">Remind ${r.user.name.split(' ')[0]}</button>` : ''}
        ${r.status !== 'back' ? html`<button class="btn sm" data-act="hours-ask" data-uid="${r.user.id}" data-week="${r.week_start}" data-name="${r.user.name}">Ask about it</button>` : ''}
        ${r.ended && !r.no_task_secs ? html`<button class="btn sm primary" data-act="hours-approve" data-uid="${r.user.id}" data-week="${r.week_start}" data-name="${r.user.name}" data-paid="${hm(r.paid_secs)}">Approve</button>` : ''}`;
    return html`<tbody class="hrs-p" data-k="u${r.user.id}"><tr><td>${who}</td>${r.days.map((x) => html`<td class="num ${x.low ? 'hrs-lowc' : ''}" title="${x.low ? `Activity ${x.activity_pct}%: worth a look` : ''}">${x.future || !x.paid_secs ? html`<span class="muted">–</span>` : hm(x.paid_secs)}</td>`)}
      <td class="num"><b>${hm(r.paid_secs)}</b></td><td class="num">${r.idle_secs ? html`<span class="hrs-idle">${hm(r.idle_secs)}</span>` : html`<span class="muted">–</span>`}</td>
      <td class="num">${avg == null ? html`<span class="muted">–</span>` : `${avg}%`}${low.length ? html`<div class="hrs-low small">${low.map((x) => `${wk(x.day)} ${x.activity_pct}%`).join(', ')} · check</div>` : ''}</td>
      </tr>
      <tr class="hrs-detail"><td colspan="${r.days.length + 4}"><div class="hrs-drow"><details><summary>By task${r.answer ? ' · their answer' : ''}${r.question && r.status === 'back' ? ' · your question' : ''}</summary>
        ${r.question && r.status === 'back' ? html`<p class="hrs-q small">You asked: “${r.question.text}”</p>` : ''}${r.answer ? html`<p class="hrs-q small">${r.user.name.split(' ')[0]}: “${r.answer}”</p>` : ''}
        <div class="hrs-bytask">${r.tasks.map((t) => html`<span>${t.title || 'No task'}</span><span class="muted">${t.project || ''}</span><span class="num">${hm(t.paid_secs)}</span><span class="num hrs-idle">${t.idle_secs ? `${hm(t.idle_secs)} idle` : ''}</span>`)}</div>
        <a class="small" href="#/timeline?user=${r.user.id}&day=${r.week_start}">Open the timeline and screenshots for this week</a></details><span class="hrs-btns">${btns}</span></div></td></tr></tbody>`;
  });
  return html`
    <div class="page-h"><div><h1>Approve hours</h1><p class="sub">People paid by the hour · ${d.label}</p></div><div class="tools">${nav}</div></div>
    <div class="hrs-stats"><div class="panel"><span>Waiting for you</span><b class="num">${plural(d.waiting, 'person', 'people')}</b><small>${hm(d.sent_secs)} sent this week</small></div>
      <div class="panel"><span>Idle, not paid</span><b class="num">${hm(d.idle_secs)}</b><small>Shown so you can check it</small></div>
      <div class="panel"><span>Approved this month</span><b class="num">${hm(d.approved_month_secs)}</b><small>Goes into this month’s payroll</small></div></div>
    <section class="panel flush">${d.rows.length ? html`<div class="tbl-wrap"><table class="t hrs-ap">${raw('<thead>')}${head}${raw('</thead>')}${rows}</table></div>` : empty('Nobody paid by the hour', 'Set someone’s pay to “By the hour” on People and pay, and their weeks show up here.')}</section>
    <div class="muted small hrs-note"><p>Approving locks the week. Reopening it needs a reason; if the week was already paid, the difference goes on the next payslip as an adjustment.</p>
      <p>Time with no task (from an older app, or a task that was deleted) needs a task before the week can be approved. Days under 20% activity are marked so you can look at the screenshots first.</p>
      <p>Their manager, the owner and HR can approve. Nobody approves their own hours. A week approved after its month’s payroll is closed goes into the next payroll.</p></div>`;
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
