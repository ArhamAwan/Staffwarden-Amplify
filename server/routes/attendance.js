'use strict';
const { need } = require('../lib/http');

// Check in / Check out attendance (the `attendance` company rule). Each check-in is one row, closed when
// the person checks out. It records the hours the person says they worked, shown to their managers. It is
// deliberately separate from capture and from pay: the company handles pay on its own, and checking out
// records attendance only — it never stops screenshots (the desktop app says so plainly).
module.exports = (ctx) => {
  const { db, route, nowIso, isManager, isHR, canSee, audit } = ctx;
  const on = () => ctx.attendanceOn();
  const staffOnly = (u) => need(u.kind !== 'client', 404, 'Not found');
  const today = () => ctx.calc.companyToday();
  const openRow = (uid) => db.prepare('SELECT * FROM attendance_log WHERE user_id = ? AND checked_out_at IS NULL ORDER BY id DESC LIMIT 1').get(uid);
  const slim = (r) => (r ? { id: r.id, day: r.day, checked_in_at: r.checked_in_at, checked_out_at: r.checked_out_at, out_auto: !!r.out_auto } : null);
  const meState = (uid) => ({
    enabled: on(),
    open: slim(openRow(uid)),
    today: db.prepare('SELECT * FROM attendance_log WHERE user_id = ? AND day = ? ORDER BY id').all(uid, today()).map(slim),
  });

  route('GET', '/api/attendance/me', ({ user }) => { staffOnly(user); return meState(user.id); });

  route('POST', '/api/attendance/checkin', ({ user }) => {
    staffOnly(user);
    need(on(), 403, 'Check in is not turned on for your company');
    if (!openRow(user.id)) {
      const now = nowIso();
      db.prepare('INSERT INTO attendance_log (user_id, day, checked_in_at, source) VALUES (?, ?, ?, ?)').run(user.id, today(), now, 'app');
      audit(user, 'attendance.checkin', user.id, `Checked in at ${now}`);
    }
    return meState(user.id);
  });

  route('POST', '/api/attendance/checkout', ({ user }) => {
    staffOnly(user);
    need(on(), 403, 'Check in is not turned on for your company');
    const r = openRow(user.id);
    if (r) {
      const now = nowIso();
      db.prepare('UPDATE attendance_log SET checked_out_at = ? WHERE id = ?').run(now, r.id);
      audit(user, 'attendance.checkout', user.id, `Checked out at ${now}`);
    }
    return meState(user.id);
  });

  // Managers, the owner and HR: today's attendance for everyone they can see.
  route('GET', '/api/attendance/today', ({ user }) => {
    need(isManager(user) || isHR(user), 403, 'Managers only');
    const day = today();
    const rows = db.prepare('SELECT a.*, u.name, u.title FROM attendance_log a JOIN users u ON u.id = a.user_id WHERE a.day = ? AND u.active = 1 ORDER BY u.name, a.id')
      .all(day).filter((r) => r.user_id === user.id || canSee(user, r.user_id));
    const byUser = new Map();
    for (const r of rows) {
      if (!byUser.has(r.user_id)) byUser.set(r.user_id, { id: r.user_id, name: r.name, title: r.title || null, checked_in: false, sessions: [] });
      const p = byUser.get(r.user_id);
      p.sessions.push(slim(r));
      if (!r.checked_out_at) p.checked_in = true;
    }
    return { enabled: on(), day, people: [...byUser.values()] };
  });
};
