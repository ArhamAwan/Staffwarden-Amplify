'use strict';
const { need, int, str, HttpError } = require('../lib/http');

// Timesheet approval and locking (Settings › Timesheets).
//
// When it is on, each person's hours are checked once a period (a week, two weeks or a calendar month).
// If people send their own period first, it waits as "Not sent yet" until they do; otherwise every ended
// period is waiting. An approver (the person's team manager or the owner, or only the owner and HR) approves
// it, or sends it back with what to fix. An approved period is locked: time in it can't be added, removed or
// changed (by hand, by deciding a time request, or by asking for time) until someone reopens it with a
// reason, which tells the person and goes in the audit log. A period can only be approved once it has
// ended, so the timer itself is never stopped. Nobody approves their own hours.
//
//   timesheets: one row per person per period once anything happened to it (sent, approved, sent back)
module.exports = (ctx) => {
  const { db, cfg, route, calc, emit, audit, nowIso, clockNow, canSee, isManager, isHR, visibleUsers, saveSetting, T } = ctx;
  db.exec(`CREATE TABLE IF NOT EXISTS timesheets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    period_start TEXT NOT NULL, period_end TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sent','approved','back')),
    sent_at TEXT, decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL, decided_at TEXT, note TEXT,
    reopened_by INTEGER REFERENCES users(id) ON DELETE SET NULL, reopened_at TEXT, reopen_reason TEXT,
    UNIQUE (user_id, period_start)
  )`);

  const MODES = ['off', 'week', 'two', 'month'];
  const on = () => MODES.includes(cfg.tsApproval) && cfg.tsApproval !== 'off';
  const nameOf = (id) => (id ? (db.prepare('SELECT name FROM users WHERE id = ?').get(id) || {}).name || null : null);

  // ---------- periods ----------
  function periodOf(day, mode = cfg.tsApproval) {
    if (mode === 'month') {
      const start = `${day.slice(0, 7)}-01`;
      const [y, m] = day.slice(0, 7).split('-').map(Number);
      const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      return { start, end: T.addDays(next, -1) };
    }
    const ws = ctx.fmt().weekStart(day);
    if (mode === 'two') {
      const anchor = ctx.fmt().weekStart(cfg.tsFrom || '2026-01-05');
      const k = Math.floor(T.daysBetween(anchor, ws) / 14);
      const start = T.addDays(anchor, k * 14);
      return { start, end: T.addDays(start, 13) };
    }
    return { start: ws, end: T.addDays(ws, 6) };
  }
  const prevPeriod = (p) => periodOf(T.addDays(p.start, -1));
  const nextPeriod = (p) => periodOf(T.addDays(p.end, 1));
  // approvals start with the period that held the day they were turned on; earlier ones stay as they were
  function firstStart() {
    if (!on()) return null;
    if (!cfg.tsFrom) saveSetting('tsFrom', periodOf(calc.companyToday()).start);
    return periodOf(cfg.tsFrom).start;
  }
  const inScope = (p) => on() && p.start >= firstStart();
  const label = (p) => (cfg.tsApproval === 'month' ? new Date(`${p.start}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : `${ctx.fmt().dayMD(p.start)} – ${ctx.fmt().dayMD(p.end)}`);
  const ended = (u, p) => p.end < calc.todayOf(u);
  // a person may send their period from its last work day on
  function canSendNow(u, p) {
    const today = calc.todayOf(u);
    if (today > p.end) return true;
    if (today < p.start) return false;
    const work = calc.workDaySet(u);
    let last = null;
    for (const d of T.eachDay(p.start, p.end)) if (work.has(T.dow(d))) last = d;
    return !!last && today >= last;
  }

  // ---------- locking ----------
  const rowOf = (uid, start) => db.prepare('SELECT * FROM timesheets WHERE user_id = ? AND period_start = ?').get(uid, start);
  // the approved period that holds this person's day, if approvals are on
  function lockOf(uid, day) {
    if (!day) return null;
    // someone paid by the hour: their approved week (whatever the company's timesheet setting)
    const hl = ctx.hourlyLockOf ? ctx.hourlyLockOf(uid, day) : null;
    if (hl) return hl;
    if (!on()) return null;
    return db.prepare("SELECT * FROM timesheets WHERE user_id = ? AND status = 'approved' AND period_start <= ? AND period_end >= ?").get(uid, day, day) || null;
  }
  // refuse a change to time in a locked period (the days of a span, in the person's own day)
  function needUnlocked(uid, ...ms) {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    if (!u) return;
    for (const t of ms) {
      if (!Number.isFinite(t)) continue;
      const day = T.localDay(t, calc.dayTz(u, T.localDay(t, calc.dayTz(u))));
      const l = lockOf(uid, day);
      if (l) throw new HttpError(409, `${u.name.split(' ')[0]}’s ${l.hourly ? `${ctx.fmt().dayMD(l.period_start)} – ${ctx.fmt().dayMD(l.period_end)}` : label({ start: l.period_start, end: l.period_end })} was approved${l.decided_by ? ` by ${nameOf(l.decided_by)}` : ''} and is locked. Reopen it first.`, { locked: true, period_start: l.period_start, user_id: uid });
    }
  }
  ctx.tsLockOf = lockOf;
  ctx.tsNeedUnlocked = needUnlocked;

  // ---------- who approves whom ----------
  const approverOf = (user) => (cfg.tsApprover === 'owner_hr' ? user.role === 'owner' || isHR(user) : isManager(user));
  function approvable(user) {
    if (!approverOf(user)) return [];
    const list = cfg.tsApprover === 'owner_hr' ? db.prepare("SELECT * FROM users WHERE active = 1 AND tracks_time = 1").all() : visibleUsers(user, { tracking: true });
    // hourly people's weeks are approved on their own page (Approve hours), whatever this setting says
    return list.filter((u) => u.id !== user.id && u.active && u.tracks_time && u.role !== 'owner' && !calc.hourlyOf(u));
  }
  const needApprover = (user, uid) => {
    need(approverOf(user), 403, cfg.tsApprover === 'owner_hr' ? 'Only the owner and HR approve timesheets' : 'Only managers approve timesheets');
    need(uid !== user.id, 403, 'Someone else approves your own hours');
    need(cfg.tsApprover === 'owner_hr' || canSee(user, uid), 404, 'Person not found');
  };

  // where a person's period stands
  function statusOf(u, p, row = rowOf(u.id, p.start)) {
    if (row) return row.status === 'sent' ? 'ready' : row.status;
    if (!ended(u, p)) return 'open';
    return cfg.tsSubmit === false ? 'ready' : 'missing';
  }

  // things worth a look before approving: time added by hand, long idle, work on a day off, open requests
  function flagsOf(u, p, cells) {
    const out = [];
    const [ws] = T.dayWindow(p.start, calc.dayTz(u, p.start)), [, we] = T.dayWindow(p.end, calc.dayTz(u, p.end));
    const manual = db.prepare("SELECT started_at, ended_at, note, created_by FROM time_entries WHERE user_id = ? AND source IN ('manual','request') AND started_at >= ? AND started_at < ?").all(u.id, T.iso(ws), T.iso(we));
    const manSecs = manual.reduce((a, e) => a + Math.max(0, (Date.parse(e.ended_at) - Date.parse(e.started_at)) / 1000), 0);
    if (manSecs >= 60) out.push({ kind: 'manual', secs: Math.round(manSecs), text: `${dur(manSecs)} added by hand` });
    for (const [d, c] of Object.entries(cells)) if (c.idle_secs >= 2 * 3600) out.push({ kind: 'idle', day: d, secs: c.idle_secs, text: `Idle ${dur(c.idle_secs)} on ${ctx.fmt().dayShort(d).split(/[ ,]/)[0]}` });
    if (Object.values(cells).some((c) => c.extra && c.worked_secs > 0)) out.push({ kind: 'extra', text: 'Worked on a day off' });
    const worked = Object.values(cells).reduce((n, c) => n + (c.worked_secs || 0), 0), due = Object.values(cells).reduce((n, c) => n + (c.expected_secs || 0), 0);
    if (!worked) out.unshift({ kind: 'none', text: due ? 'No time tracked' : 'No time tracked and none due' });
    const reqs = db.prepare("SELECT COUNT(*) AS n FROM time_requests WHERE user_id = ? AND status = 'pending' AND day >= ? AND day <= ?").get(u.id, p.start, p.end).n;
    if (reqs) out.push({ kind: 'request', n: reqs, text: `${reqs} open time request${reqs === 1 ? '' : 's'}` });
    return out;
  }
  const dur = (s) => { const m = Math.round(s / 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
  // per day: worked, and how much of it was added by hand
  function daysOf(u, p, cells) {
    const manualByDay = {};
    const [ws] = T.dayWindow(p.start, calc.dayTz(u, p.start)), [, we] = T.dayWindow(p.end, calc.dayTz(u, p.end));
    for (const e of db.prepare("SELECT started_at, ended_at, note FROM time_entries WHERE user_id = ? AND source IN ('manual','request') AND started_at >= ? AND started_at < ?").all(u.id, T.iso(ws), T.iso(we))) {
      const d = T.localDay(Date.parse(e.started_at), calc.dayTz(u));
      const m = manualByDay[d] || (manualByDay[d] = { secs: 0, notes: [] });
      m.secs += Math.max(0, (Date.parse(e.ended_at) - Date.parse(e.started_at)) / 1000); if (e.note) m.notes.push(e.note);
    }
    return T.eachDay(p.start, p.end).map((d) => { const c = cells[d] || {}; const m = manualByDay[d]; return { day: d, worked_secs: c.worked_secs || 0, expected_secs: c.expected_secs || 0, idle_secs: c.idle_secs || 0, status: c.status || null, extra: !!c.extra, manual_secs: m ? Math.round(m.secs) : 0, manual_notes: m ? m.notes.slice(0, 3) : [] }; });
  }
  function rowOut(u, p, g, viewer) {
    const r = rowOf(u.id, p.start), st = statusOf(u, p, r);
    const team = u.team_id ? (db.prepare('SELECT name FROM teams WHERE id = ?').get(u.team_id) || {}).name : null;
    return {
      user_id: u.id, name: u.name, title: u.title || null, team, status: st,
      worked_secs: g.totals.worked_secs, expected_secs: g.totals.expected_secs,
      flags: flagsOf(u, p, g.cells), days: daysOf(u, p, g.cells),
      sent_at: r ? r.sent_at : null, decided_at: r ? r.decided_at : null, decided_by: r ? nameOf(r.decided_by) : null, note: r ? r.note : null,
      reopened_at: r ? r.reopened_at : null, reopened_by: r ? nameOf(r.reopened_by) : null, reopen_reason: r ? r.reopen_reason : null,
      can_approve: !!viewer && ['ready', 'missing', 'back'].includes(st) && ended(u, p),
    };
  }
  const periodOut = (p) => ({ start: p.start, end: p.end, label: label(p) });

  // ---------- the approver's list ----------
  route('GET', '/api/approvals', ({ user, query }) => {
    need(on(), 409, 'Timesheet approval is off. Turn it on in Settings › Timesheets.');
    need(approverOf(user), 403, cfg.tsApprover === 'owner_hr' ? 'Only the owner and HR approve timesheets' : 'Only managers approve timesheets');
    const today = calc.companyToday();
    let p = query.get('start') && T.isDay(query.get('start')) ? periodOf(query.get('start')) : prevPeriod(periodOf(today));
    const first = firstStart();
    if (p.start < first) p = periodOf(first);
    let list = approvable(user);
    const team = query.get('team_id');
    if (team) list = list.filter((u) => u.team_id === Number(team));
    const g = calc.grid(list, p.start, p.end);
    const byId = new Map(g.rows.map((r) => [r.user_id, r]));
    const rows = list.map((u) => rowOut(u, p, byId.get(u.id), user));
    const counts = { ready: 0, back: 0, missing: 0, approved: 0, open: 0 };
    for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
    const prev = prevPeriod(p), next = nextPeriod(p);
    return {
      mode: cfg.tsApproval, submit: cfg.tsSubmit !== false, period: periodOut(p), ended: p.end < today,
      prev: prev.start >= first ? periodOut(prev) : null, next: next.start <= today ? periodOut(next) : null,
      rows, counts, teams: db.prepare('SELECT id, name FROM teams ORDER BY name').all(),
    };
  });

  // how many periods are waiting for this approver (the badge on Timesheets)
  ctx.tsWaitingFor = (user) => {
    if (!on() || !approverOf(user)) return 0;
    const sent = db.prepare("SELECT user_id FROM timesheets WHERE status = 'sent' AND period_start >= ?").all(firstStart());
    if (!sent.length) return 0;
    const mine = new Set(approvable(user).map((u) => u.id));
    return sent.filter((r) => mine.has(r.user_id)).length;
  };

  function decide(user, uid, start, fn) {
    needApprover(user, uid);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    need(u && u.active, 404, 'Person not found');
    need(T.isDay(start), 400, 'start must be a date');
    const p = periodOf(start);
    need(inScope(p), 400, 'Approvals start later than that period');
    return fn(u, p, rowOf(u.id, p.start));
  }
  const upsert = (u, p, f) => {
    const r = rowOf(u.id, p.start);
    if (r) { const k = Object.keys(f); db.prepare(`UPDATE timesheets SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => f[x]), r.id); }
    else { const k = ['user_id', 'period_start', 'period_end', ...Object.keys(f)]; db.prepare(`INSERT INTO timesheets (${k.join(', ')}) VALUES (${k.map(() => '?').join(',')})`).run(u.id, p.start, p.end, ...Object.values(f)); }
  };

  route('POST', '/api/approvals/approve', ({ user, body }) => {
    need(on(), 409, 'Timesheet approval is off');
    const ids = Array.isArray(body.user_ids) ? body.user_ids.map((x) => int(x, 'user_ids', 1, 1e9)) : [int(body.user_id, 'user_id', 1, 1e9)];
    need(ids.length && ids.length <= 1000, 400, 'Pick who to approve');
    const start = String(body.start || '');
    let done = 0;
    const skipped = [];
    db.exec('BEGIN');
    try {
      for (const uid of ids) {
        decide(user, uid, start, (u, p) => {
          const st = statusOf(u, p);
          if (st === 'approved') return;
          if (!ended(u, p)) { skipped.push({ user_id: uid, why: 'The period hasn’t ended yet' }); return; }
          upsert(u, p, { status: 'approved', decided_by: user.id, decided_at: nowIso(), note: null });
          audit(user, 'timesheet.approved', uid, `${p.start} to ${p.end}`);
          ctx.notify.notify(uid, { kind: 'ts_decision', title: `Your ${label(p)} was approved`, body: `${user.name} approved it. Those hours are locked and go to payroll as they are.`, link: `#/timesheets?mine=1&start=${p.start}`, actor: user, dedupe: `tsok:${p.start}` });
          emit('timesheets', uid);
          done++;
        });
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { approved: done, skipped };
  });

  route('POST', '/api/approvals/back', ({ user, body }) => {
    need(on(), 409, 'Timesheet approval is off');
    const uid = int(body.user_id, 'user_id', 1, 1e9);
    const note = str(body.note, 'note', 500).trim();
    need(note, 400, 'Say what needs fixing, so they know what to do');
    return decide(user, uid, String(body.start || ''), (u, p) => {
      need(statusOf(u, p) !== 'approved', 409, 'It’s already approved. Reopen it first.');
      upsert(u, p, { status: 'back', decided_by: user.id, decided_at: nowIso(), note });
      audit(user, 'timesheet.sent_back', uid, `${p.start} to ${p.end}: ${note}`);
      ctx.notify.notify(uid, { kind: 'ts_decision', title: `${user.name.split(' ')[0]} sent back your ${label(p)}`, body: note, link: `#/timesheets?mine=1&start=${p.start}`, actor: user });
      emit('timesheets', uid);
      return { ok: true };
    });
  });

  route('POST', '/api/approvals/reopen', ({ user, body }) => {
    need(on(), 409, 'Timesheet approval is off');
    const uid = int(body.user_id, 'user_id', 1, 1e9);
    const reason = str(body.reason, 'reason', 500).trim();
    need(reason, 400, 'Say why it’s being reopened. The person is told.');
    return decide(user, uid, String(body.start || ''), (u, p, r) => {
      need(r && r.status === 'approved', 409, 'Only an approved period can be reopened');
      // a month already approved or paid in Payroll stays closed: a correction goes on the next payslip
      const months = [...new Set([p.start.slice(0, 7), p.end.slice(0, 7)])];
      const paid = db.prepare(`SELECT period FROM pay_runs WHERE status IN ('approved','paid') AND period IN (${months.map(() => '?').join(',')})`).get(...months);
      need(!paid, 409, `${new Date(`${paid ? paid.period : '2000-01'}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })} is already approved in Payroll, so this period stays closed. Put the correction on the next payslip.`);
      db.prepare("UPDATE timesheets SET status = 'sent', sent_at = COALESCE(sent_at, ?), reopened_by = ?, reopened_at = ?, reopen_reason = ?, decided_by = NULL, decided_at = NULL WHERE id = ?").run(nowIso(), user.id, nowIso(), reason, r.id);
      audit(user, 'timesheet.reopened', uid, `${p.start} to ${p.end}: ${reason}`);
      const tell = [uid, ...(r.decided_by && r.decided_by !== user.id ? [r.decided_by] : [])];
      ctx.notify.notify(tell, { kind: 'ts_decision', title: `${u.name.split(' ')[0]}’s ${label(p)} was reopened`, body: `${user.name}: ${reason}`, link: `#/timesheets?view=approve&start=${p.start}`, actor: user });
      emit('timesheets', uid);
      return { ok: true };
    });
  });

  // ---------- a person's own period ----------
  route('GET', '/api/me/timesheet', ({ user, query }) => {
    // the owner's hours aren't approved by anyone, and someone who doesn't track time has none
    if (!on() || !user.tracks_time || user.role === 'owner') return { on: false };
    const today = calc.todayOf(user);
    let p = query.get('start') && T.isDay(query.get('start')) ? periodOf(query.get('start')) : periodOf(today);
    // the period that is due (the last one, while it isn't sent or approved yet) comes first
    if (!query.get('start')) { const last = prevPeriod(p); if (inScope(last) && ['missing', 'back', 'ready'].includes(statusOf(user, last))) p = last; }
    const first = firstStart();
    if (p.start < first) p = periodOf(first);
    const g = calc.grid([user], p.start, p.end).rows[0];
    const row = rowOut(user, p, g, null);
    const prev = prevPeriod(p), next = nextPeriod(p);
    return {
      on: true, mode: cfg.tsApproval, submit: cfg.tsSubmit !== false, period: periodOut(p), ...row,
      can_send: cfg.tsSubmit !== false && ['open', 'missing', 'back'].includes(row.status) && canSendNow(user, p),
      can_unsend: row.status === 'ready' && !!rowOf(user.id, p.start),
      remind: cfg.tsRemind || 'mon10',
      prev: prev.start >= first ? periodOut(prev) : null, next: next.start <= today ? periodOut(next) : null,
    };
  });
  route('POST', '/api/me/timesheet/send', ({ user, body }) => {
    need(on(), 409, 'Timesheet approval is off');
    need(user.tracks_time && user.role !== 'owner', 400, 'Your hours aren’t approved by anyone');
    need(cfg.tsSubmit !== false, 400, 'Your hours don’t need sending: your manager approves them once the period ends');
    const p = periodOf(T.isDay(body.start) ? body.start : calc.todayOf(user));
    need(inScope(p), 400, 'Approvals start later than that period');
    const st = statusOf(user, p);
    need(!['ready', 'approved'].includes(st) || !rowOf(user.id, p.start), 409, st === 'approved' ? 'It’s already approved' : 'It’s already sent');
    need(canSendNow(user, p), 400, 'You can send it from the last work day of the period');
    upsert(user, p, { status: 'sent', sent_at: nowIso(), note: null, decided_by: null, decided_at: null });
    audit(user, 'timesheet.sent', user.id, `${p.start} to ${p.end}`);
    const approvers = db.prepare("SELECT * FROM users WHERE active = 1 AND role IN ('owner','manager')").all().filter((m) => m.id !== user.id && approverOf(m) && (cfg.tsApprover === 'owner_hr' || canSee(m, user.id)));
    // the team's own manager hears about it; the owner only when nobody else approves this person
    const direct = approvers.filter((m) => m.role !== 'owner');
    ctx.notify.notify((direct.length ? direct : approvers).map((m) => m.id), { kind: 'ts_sent', title: `${user.name} sent ${label(p)} for approval`, body: null, link: `#/timesheets?view=approve&start=${p.start}`, actor: user });
    emit('timesheets', user.id);
    return { ok: true };
  });
  route('POST', '/api/me/timesheet/unsend', ({ user, body }) => {
    need(on(), 409, 'Timesheet approval is off');
    const p = periodOf(T.isDay(body.start) ? body.start : calc.todayOf(user));
    const r = rowOf(user.id, p.start);
    need(r && r.status === 'sent', 409, r && r.status === 'approved' ? 'It’s already approved' : 'It isn’t sent');
    db.prepare('DELETE FROM timesheets WHERE id = ?').run(r.id);
    audit(user, 'timesheet.unsent', user.id, `${p.start} to ${p.end}`);
    emit('timesheets', user.id);
    return { ok: true };
  });

  // ---------- payroll: periods in the month that aren't approved ----------
  ctx.tsUnapproved = (month, userIds) => {
    if (!on() || cfg.tsPayrollWarn === false) return null;
    const from = `${month}-01`, to = periodOf(from, 'month').end;
    const people = [];
    let n = 0;
    for (const uid of userIds) {
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
      if (!u || !u.active || !u.tracks_time) continue;
      let p = periodOf(from), miss = 0;
      while (p.start <= to) {
        if (inScope(p) && ended(u, p) && statusOf(u, p) !== 'approved') miss++;
        p = nextPeriod(p);
      }
      if (miss) { n += miss; people.push({ id: uid, name: u.name }); }
    }
    return n ? { periods: n, people } : null;
  };

  // ---------- reminders ----------
  // At the chosen time on the first day(s) after a period ends: people who haven't sent theirs, then the
  // approvers with periods waiting. Once each per period.
  const REMIND = { mon10: [1, 600], mon15: [1, 900], tue10: [2, 600] };
  ctx.tsSweep = () => {
    if (!on()) return 0;
    const [rdow, rmin] = REMIND[cfg.tsRemind] || REMIND.mon10;
    const now = clockNow(), tz = calc.companyTz();
    const today = T.localDay(now, tz);
    const p = prevPeriod(periodOf(today));
    if (!inScope(p)) return 0;
    // only in the week after the period ends, from the chosen weekday and time on
    if (today > T.addDays(p.end, 7)) return 0;
    const due = (() => { for (let d = T.addDays(p.end, 1); d <= today; d = T.addDays(d, 1)) if (T.dow(d) === rdow) return d < today || T.localMinOfDay(now, tz) >= rmin; return false; })();
    if (!due) return 0;
    let n = 0;
    const people = db.prepare('SELECT * FROM users WHERE active = 1 AND tracks_time = 1').all();
    if (cfg.tsSubmit !== false) {
      for (const u of people) if (statusOf(u, p) === 'missing' || statusOf(u, p) === 'back') n += ctx.notify.notify(u.id, { kind: 'ts_remind', title: `Send your ${label(p)} for approval`, body: 'Check your hours, ask for anything missing, then send it.', link: `#/timesheets?mine=1&start=${p.start}`, dedupe: `tsr:${p.start}` });
    }
    for (const m of db.prepare("SELECT * FROM users WHERE active = 1 AND role IN ('owner','manager')").all()) {
      if (!approverOf(m)) continue;
      const waiting = approvable(m).filter((u) => statusOf(u, p) === 'ready').length;
      if (waiting) n += ctx.notify.notify(m.id, { kind: 'ts_waiting', title: `${waiting} ${waiting === 1 ? 'timesheet is' : 'timesheets are'} waiting for you`, body: `${label(p)}. Approve the ones with nothing to check in one go.`, link: `#/timesheets?view=approve&start=${p.start}`, dedupe: `tsa:${p.start}` });
    }
    return n;
  };
  ctx.tsPeriodOf = periodOf;
  ctx.tsOn = on;
};
