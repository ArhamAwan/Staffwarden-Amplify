'use strict';
const { need, int, str, optStr } = require('../lib/http');

// Paid by the hour: each person's week of hours, sent by them and approved by their manager (or the owner or
// HR). Nobody approves their own. Approving snapshots each day's paid time and the hours by task; payroll pays
// those approved days at the rate on each day. A week can be sent back with a question, answered and sent
// again, and an approved week can be reopened with a reason (a paid one then shows the difference on the next
// payslip). Approved weeks are locked like approved timesheets.
//
//   hourly_weeks: one row per person per week once anything happened to it (status open | sent | back | approved)
module.exports = (ctx) => {
  const { db, route, calc, emit, emitTo, audit, nowIso, clockNow, canSee, isManager, isHR, T } = ctx;
  const nameOf = (id) => (id ? (db.prepare('SELECT name FROM users WHERE id = ?').get(id) || {}).name || null : null);
  const first = (n) => String(n || '').split(' ')[0];
  const LOW = 20;   // a day under this activity % is marked for a look before approving

  const weekOf = (day) => ctx.fmt().weekStart(day);
  const daysOf = (ws) => T.eachDay(ws, T.addDays(ws, 6));
  const label = (ws) => `${ctx.fmt().dayMD(ws)} – ${ctx.fmt().dayMD(T.addDays(ws, 6))}`;
  const rowOf = (uid, ws) => db.prepare('SELECT * FROM hourly_weeks WHERE user_id = ? AND week_start = ?').get(uid, ws);
  const hourlyPeople = () => db.prepare("SELECT u.* FROM users u JOIN pay_setup p ON p.user_id = u.id WHERE p.kind = 'hourly' AND u.active = 1").all();
  const userOf = (id) => { const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id)); need(u, 404, 'Person not found'); return u; };
  const isWeek = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && weekOf(s) === s;
  const weekParam = (s) => { need(isWeek(s), 400, 'week must be the first day of a week'); return s; };

  // ---------- one person's week, from what was tracked ----------
  function liveWeek(u, ws) {
    const today = calc.todayOf(u);
    const days = daysOf(ws).map((d) => {
      if (d > today) return { day: d, future: true, worked_secs: 0, idle_secs: 0, paid_secs: 0, activity_pct: null, tasks: [] };
      return calc.paidDay(u, d);
    });
    const tasks = new Map();
    for (const d of days) for (const t of d.tasks) {
      const k = t.task_id != null ? `t${t.task_id}` : t.title ? `n${t.title}` : 'none';
      const x = tasks.get(k) || { task_id: t.task_id, title: t.title, project: t.project, paid_secs: 0, idle_secs: 0 };
      x.paid_secs += t.paid_secs; x.idle_secs += t.idle_secs; tasks.set(k, x);
    }
    const noTask = days.reduce((n, d) => n + d.tasks.filter((t) => t.task_id == null && !t.title).reduce((a, t) => a + t.secs, 0), 0);
    return {
      week_start: ws, label: label(ws), ended: T.addDays(ws, 6) < today,
      days: days.map((d) => ({ day: d.day, future: !!d.future, paid_secs: d.paid_secs, idle_secs: d.idle_secs, worked_secs: d.worked_secs, activity_pct: d.activity_pct, low: d.paid_secs > 0 && d.activity_pct != null && d.activity_pct < LOW, tasks: d.tasks.map((t) => t.title || 'No task').filter((v, i, a) => a.indexOf(v) === i) })),
      tasks: [...tasks.values()].sort((a, b) => b.paid_secs - a.paid_secs),
      paid_secs: days.reduce((n, d) => n + d.paid_secs, 0), idle_secs: days.reduce((n, d) => n + d.idle_secs, 0), no_task_secs: noTask,
      running: days.some((d) => d.running),
    };
  }
  // what a person or approver sees of a week: the approved snapshot once approved, the live hours before
  function weekOut(u, ws) {
    const r = rowOf(u.id, ws);
    const status = r ? r.status : 'open';
    const w = liveWeek(u, ws);
    if (r && r.status === 'approved' && r.days) {
      const snap = JSON.parse(r.days);
      w.days = w.days.map((d) => ({ ...d, paid_secs: snap[d.day] ?? 0 }));
      w.paid_secs = r.paid_secs ?? Object.values(snap).reduce((n, s) => n + s, 0);
      if (r.tasks) w.tasks = JSON.parse(r.tasks);
    }
    return {
      ...w, status, sent_at: r ? r.sent_at : null,
      approved_by: r && r.approved_by ? nameOf(r.approved_by) : null, approved_at: r ? r.approved_at : null,
      question: r && r.question ? { text: r.question, by: nameOf(r.asked_by), at: r.asked_at } : null,
      answer: r ? r.answer || null : null, reopen_reason: r ? r.reopen_reason || null : null,
      can_send: status !== 'approved' && status !== 'sent' && ws <= calc.todayOf(u),
    };
  }
  function upsert(uid, ws, set) {
    if (!rowOf(uid, ws)) db.prepare('INSERT INTO hourly_weeks (user_id, week_start) VALUES (?,?)').run(uid, ws);
    const keys = Object.keys(set);
    db.prepare(`UPDATE hourly_weeks SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE user_id = ? AND week_start = ?`).run(...keys.map((k) => set[k]), uid, ws);
  }

  // ---------- who approves ----------
  // their team manager (anyone who manages them), the owner, or HR. Never themselves.
  const approverOf = (viewer, u) => !!viewer && viewer.id !== u.id && (viewer.role === 'owner' || isHR(viewer) || (isManager(viewer) && canSee(viewer, u.id)));
  const approversFor = (u) => db.prepare("SELECT * FROM users WHERE active = 1 AND (role IN ('owner','manager') OR hr = 1)").all().filter((m) => approverOf(m, u));
  const directFor = (u) => approversFor(u).filter((m) => m.role === 'manager');
  const needApprover = (viewer, u) => { need(calc.hourlyOf(u), 404, `${first(u.name)} isn’t paid by the hour`); need(u.id !== viewer.id, 403, 'Someone else approves your own hours'); need(approverOf(viewer, u), 403, 'Only their manager, the owner or HR approve these hours'); };

  // ---------- locking ----------
  ctx.hourlyLockOf = (uid, day) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    if (!u || !calc.hourlyOf(u)) return null;
    const r = rowOf(uid, weekOf(day));
    return r && r.status === 'approved' ? { period_start: r.week_start, period_end: T.addDays(r.week_start, 6), decided_by: r.approved_by, hourly: true } : null;
  };

  // ---------- the person's own hours ----------
  route('GET', '/api/hours/me', ({ user, query }) => {
    const hr = calc.hourlyOf(user);
    need(hr, 404, 'You’re not paid by the hour');
    const setup = db.prepare('SELECT base, currency FROM pay_setup WHERE user_id = ?').get(user.id);
    const today = calc.todayOf(user);
    const ws = query.get('week') && isWeek(query.get('week')) ? query.get('week') : weekOf(today);
    const back = db.prepare("SELECT week_start FROM hourly_weeks WHERE user_id = ? AND status = 'back' ORDER BY week_start DESC LIMIT 3").all(user.id).map((r) => weekOut(user, r.week_start));
    const recent = [];
    for (let i = 1; i <= 6; i++) {
      const w = T.addDays(weekOf(today), -7 * i), r = rowOf(user.id, w);
      const live = r && r.status === 'approved' ? null : liveWeek(user, w);
      recent.push({ week_start: w, label: label(w), status: r ? r.status : 'open', paid_secs: r && r.status === 'approved' ? r.paid_secs : live.paid_secs });
    }
    return {
      rate: setup ? setup.base : null, currency: setup ? setup.currency : null, options: hr,
      approvers: directFor(user).map((m) => m.name), week: weekOut(user, ws), back, recent, this_week: weekOf(today),
    };
  });

  route('POST', '/api/hours/me/:week/send', ({ user, params, body }) => {
    need(calc.hourlyOf(user), 404, 'You’re not paid by the hour');
    const ws = weekParam(params.week);
    need(ws <= calc.todayOf(user), 409, 'That week hasn’t started');
    const r = rowOf(user.id, ws);
    need(!r || (r.status !== 'approved' && r.status !== 'sent'), 409, r && r.status === 'approved' ? 'That week is already approved' : 'That week is already sent');
    const answer = r && r.status === 'back' ? optStr(body.answer, 'answer', 1000) : null;
    upsert(user.id, ws, { status: 'sent', sent_at: nowIso(), answer: answer || (r ? r.answer : null), nudged_at: null });
    const w = liveWeek(user, ws);
    const to = directFor(user);
    if (ctx.notify) ctx.notify.notify((to.length ? to : approversFor(user)).map((m) => m.id), { kind: 'hours_sent', title: `${user.name} sent ${label(ws)}${r && r.status === 'back' ? ' again' : ''}`, body: `${fmtH(w.paid_secs)} to approve${answer ? `. “${answer.slice(0, 120)}”` : ''}`, link: `#/hours?view=approve&week=${ws}`, actor: user, dedupe: `hrsent:${user.id}:${ws}:${Date.now()}` });
    audit(user, 'hours.sent', user.id, label(ws));
    emit('hours');
    return weekOut(user, ws);
  });

  // ---------- approving ----------
  route('GET', '/api/hours/weeks', ({ user, query }) => {
    need(isManager(user) || isHR(user), 403, 'Only managers, the owner and HR approve hours');
    const today = calc.companyToday();
    const ws = query.get('week') && isWeek(query.get('week')) ? query.get('week') : T.addDays(weekOf(today), -7);
    const people = hourlyPeople().filter((u) => approverOf(user, u));
    const rows = people.map((u) => {
      const w = weekOut(u, ws);
      const team = u.team_id ? (db.prepare('SELECT name FROM teams WHERE id = ?').get(u.team_id) || {}).name || null : null;
      return { user: { id: u.id, name: u.name, team }, ...w };
    }).sort((a, b) => ({ sent: 0, back: 1, open: 2, approved: 3 }[a.status] - { sent: 0, back: 1, open: 2, approved: 3 }[b.status]) || a.user.name.localeCompare(b.user.name));
    const month = today.slice(0, 7);
    const approvedThisMonth = db.prepare("SELECT days FROM hourly_weeks WHERE status = 'approved' AND days IS NOT NULL").all()
      .reduce((n, r) => n + Object.entries(JSON.parse(r.days)).filter(([d]) => d.startsWith(month)).reduce((a, [, s]) => a + s, 0), 0);
    return {
      week_start: ws, label: label(ws), this_week: weekOf(today), rows,
      waiting: rows.filter((r) => r.status === 'sent').length, sent_secs: rows.filter((r) => r.status === 'sent').reduce((n, r) => n + r.paid_secs, 0),
      idle_secs: rows.reduce((n, r) => n + r.idle_secs, 0), approved_month_secs: approvedThisMonth, month,
    };
  });

  route('POST', '/api/hours/:uid/:week/approve', ({ user, params }) => {
    const u = userOf(params.uid), ws = weekParam(params.week);
    needApprover(user, u);
    need(T.addDays(ws, 6) < calc.todayOf(u), 409, 'A week is approved once it has ended');
    const r = rowOf(u.id, ws);
    need(!r || r.status !== 'approved', 409, 'That week is already approved');
    const w = liveWeek(u, ws);
    need(!w.running, 409, `${first(u.name)}’s timer is still running in that week`);
    need(!w.no_task_secs, 409, `${fmtH(w.no_task_secs)} of this week has no task. Give it one first.`);
    const snap = Object.fromEntries(w.days.filter((d) => !d.future).map((d) => [d.day, d.paid_secs]));
    upsert(u.id, ws, { status: 'approved', approved_by: user.id, approved_at: nowIso(), days: JSON.stringify(snap), tasks: JSON.stringify(w.tasks), paid_secs: w.paid_secs, reopen_reason: null });
    if (ctx.notify) ctx.notify.notify(u.id, { kind: 'hours_decision', title: `Your ${label(ws)} was approved`, body: `${user.name} approved ${fmtH(w.paid_secs)}. They’re paid in the monthly payroll.`, link: `#/hours?week=${ws}`, actor: user, dedupe: `hrok:${ws}:${Date.now()}` });
    audit(user, 'hours.approved', u.id, `${label(ws)}: ${fmtH(w.paid_secs)}`);
    redoPayroll(); emit('hours'); emitTo(u.id, 'hours');
    return weekOut(u, ws);
  });

  route('POST', '/api/hours/:uid/:week/ask', ({ user, params, body }) => {
    const u = userOf(params.uid), ws = weekParam(params.week);
    needApprover(user, u);
    const r = rowOf(u.id, ws);
    need(!r || r.status !== 'approved', 409, 'That week is approved. Reopen it first.');
    const q = str(body.question, 'question', 1000);
    upsert(u.id, ws, { status: 'back', question: q, asked_by: user.id, asked_at: nowIso(), answer: null });
    if (ctx.notify) ctx.notify.notify(u.id, { kind: 'hours_decision', title: `${first(user.name)} asked about your ${label(ws)}`, body: q, link: `#/hours?week=${ws}`, actor: user });
    audit(user, 'hours.asked', u.id, `${label(ws)}: ${q.slice(0, 120)}`);
    emit('hours'); emitTo(u.id, 'hours');
    return weekOut(u, ws);
  });

  route('POST', '/api/hours/:uid/:week/remind', ({ user, params }) => {
    const u = userOf(params.uid), ws = weekParam(params.week);
    needApprover(user, u);
    const r = rowOf(u.id, ws);
    need(!r || r.status === 'open' || r.status === 'back', 409, 'That week is already sent');
    need(!r || !r.reminded_at || clockNow() - Date.parse(r.reminded_at) > 20 * 3600000, 429, `${first(u.name)} was reminded today already`);
    upsert(u.id, ws, { reminded_at: nowIso() });
    if (ctx.notify) ctx.notify.notify(u.id, { kind: 'hours_remind', title: `Send your hours for ${label(ws)}`, body: `${user.name} is waiting for them, so they can be approved and paid.`, link: `#/hours?week=${ws}`, actor: user });
    return { ok: true };
  });

  route('POST', '/api/hours/:uid/:week/reopen', ({ user, params, body }) => {
    const u = userOf(params.uid), ws = weekParam(params.week);
    needApprover(user, u);
    const r = rowOf(u.id, ws);
    need(r && r.status === 'approved', 409, 'That week isn’t approved');
    const reason = str(body.reason, 'reason', 500);
    // the approved days stay until it's approved again: payroll pays the difference then
    upsert(u.id, ws, { status: 'back', question: `Reopened: ${reason}`, asked_by: user.id, asked_at: nowIso(), reopen_reason: reason, answer: null });
    if (ctx.notify) ctx.notify.notify(u.id, { kind: 'hours_decision', title: `Your ${label(ws)} was reopened`, body: `${user.name}: ${reason}`, link: `#/hours?week=${ws}`, actor: user });
    audit(user, 'hours.reopened', u.id, `${label(ws)}: ${reason}`);
    emit('hours'); emitTo(u.id, 'hours');
    return weekOut(u, ws);
  });

  // time with no task in that week (from an older app, or a task that was deleted): give it one
  route('POST', '/api/hours/:uid/:week/assign', ({ user, params, body }) => {
    const u = userOf(params.uid), ws = weekParam(params.week);
    needApprover(user, u);
    const r = rowOf(u.id, ws);
    need(!r || r.status !== 'approved', 409, 'That week is approved. Reopen it first.');
    const taskId = int(body.task_id, 'task_id', 1, 1e9);
    const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
    need(t && ctx.taskVisible(user, t), 404, 'Task not found');
    const [s] = T.dayWindow(ws, calc.dayTz(u, ws)), [, e] = T.dayWindow(T.addDays(ws, 6), calc.dayTz(u, T.addDays(ws, 6)));
    const n = db.prepare('UPDATE time_entries SET task_id = ?, task_title = ?, project_id = COALESCE(project_id, ?) WHERE user_id = ? AND task_id IS NULL AND task_title IS NULL AND started_at >= ? AND started_at < ?')
      .run(t.id, t.title, t.project_id || null, u.id, T.iso(s), T.iso(e)).changes;
    calc.bump(u.id);
    audit(user, 'hours.assigned', u.id, `${label(ws)}: ${n} session${n === 1 ? '' : 's'} → ${t.title}`);
    emit('hours');
    return weekOut(u, ws);
  });

  // ---------- for payroll ----------
  // every approved day of this person: { day: paid secs }
  ctx.hoursApprovedDays = (uid) => {
    const out = {};
    for (const r of db.prepare("SELECT days FROM hourly_weeks WHERE user_id = ? AND status IN ('approved') AND days IS NOT NULL").all(uid)) Object.assign(out, JSON.parse(r.days));
    // a reopened week keeps what was approved until it's approved again
    for (const r of db.prepare("SELECT days FROM hourly_weeks WHERE user_id = ? AND status != 'approved' AND days IS NOT NULL").all(uid)) for (const [d, s] of Object.entries(JSON.parse(r.days))) if (!(d in out)) out[d] = s;
    return out;
  };
  // hourly people with days up to the end of this month not approved yet (a week waiting, sent back, or not sent)
  ctx.hoursWaiting = (period) => {
    const [y, m] = period.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), firstDay = `${period}-01`;
    const out = [];
    for (const u of hourlyPeople()) {
      for (let ws = weekOf(firstDay); ws <= last; ws = T.addDays(ws, 7)) {
        if (T.addDays(ws, 6) < firstDay) continue;
        const r = rowOf(u.id, ws);
        if (r && r.status === 'approved') continue;
        const w = liveWeek(u, ws);
        const inMonth = w.days.filter((d) => d.day >= firstDay && d.day <= last).reduce((n, d) => n + d.paid_secs, 0);
        if (inMonth <= 0) continue;
        out.push({ user_id: u.id, name: u.name, week_start: ws, label: label(ws), status: r ? r.status : 'open', paid_secs: w.paid_secs, month_secs: inMonth, sent_at: r ? r.sent_at : null, no_task_secs: w.no_task_secs, approvers: directFor(u).map((x) => first(x.name)) });
      }
    }
    return out;
  };
  function redoPayroll() { try { const runs = db.prepare("SELECT * FROM pay_runs WHERE status IN ('draft','review')").all(); for (const r of runs) ctx.payroll.compute(r); if (runs.length) emit('payroll'); } catch (e) { console.error('payroll after hours', e.message); } }

  // ---------- reminders, checked with the other scheduled notifications ----------
  // a week sent more than 3 days ago and still not approved: the owner hears once
  ctx.hoursSweep = () => {
    if (!ctx.notify) return 0;
    let n = 0;
    const cutoff = clockNow() - 3 * 86400000;
    for (const r of db.prepare("SELECT * FROM hourly_weeks WHERE status = 'sent' AND nudged_at IS NULL AND sent_at IS NOT NULL").all()) {
      if (Date.parse(r.sent_at) > cutoff) continue;
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(r.user_id);
      if (!u || !u.active) continue;
      const owners = db.prepare("SELECT id FROM users WHERE active = 1 AND role = 'owner'").all().map((x) => x.id);
      n += ctx.notify.notify(owners, { kind: 'hours_waiting', title: `${u.name}’s ${label(r.week_start)} has waited 3 days`, body: `${fmtH(r.paid_secs || liveWeek(u, r.week_start).paid_secs)} to approve. You can approve it too.`, link: `#/hours?view=approve&week=${r.week_start}`, dedupe: `hrwait:${r.id}` });
      db.prepare('UPDATE hourly_weeks SET nudged_at = ? WHERE id = ?').run(nowIso(), r.id);
    }
    return n;
  };

  const fmtH = (s) => { const m = Math.round((s || 0) / 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
};
