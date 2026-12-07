'use strict';
const { need, int } = require('../lib/http');

// Check in and check out (a company rule, set from the owner console). When it is on, staff press Check in
// when they arrive and Check out when they leave, in the desktop app, and that, not when the timer starts,
// makes them present, late or absent. The timer, screenshots, hours and pay are not touched by any of this.
// One check-in a work day. A check-out not pressed is made at the end of the shift (shown as "by itself").
// With "only at the office" on, a check-in counts only from a work location (the office network or a live
// "I'm at the office"); remote workers and approved remote days check in from anywhere, marked Remote.
// A manager can add or fix a check-in for someone they manage (a missed one), marked as added by them.
module.exports = (ctx) => {
  const { db, cfg, route, calc, emit, audit, nowIso, clockNow, T, capabilities, checkInFor, canSee, isManager, isHR } = ctx;
  const officeOnly = () => !!capabilities().check_in_office;
  const rowOf = (uid, day) => db.prepare('SELECT * FROM attendance_marks WHERE user_id = ? AND day = ?').get(uid, day);
  const changed = (u) => { calc.bump(u.id); calc.bump(); emit('timer', u.id); };

  // where they are, as the check-in card shows it
  function placeOf(user, req) {
    if (!officeOnly() || !ctx.geofence || !ctx.geofence.where) return { state: 'any' };
    return ctx.geofence.where(user, req);
  }
  const canHere = (loc) => ['any', 'none', 'inside', 'remote_worker', 'remote_day'].includes(loc.state);
  const viaOf = (loc) => (loc.state === 'inside' ? 'office' : loc.state === 'remote_worker' || loc.state === 'remote_day' ? 'remote' : 'anywhere');
  const outsideHint = (loc) => `Check in works on the office network${loc.pin ? ', or press “I’m at the office” on the website' : ''}. Working from somewhere else today? Ask for a remote day on the website.`;
  const outsideText = (loc) => `You’re not at ${loc.place || 'the office'}. ${outsideHint(loc)}`;

  function state(user, req) {
    const on = checkInFor(user);
    if (!on) return { on: false };
    const day = calc.todayOf(user);
    const sp = calc.shiftSpan(user, day);
    const workday = calc.workDaySet(user).has(T.dow(day));
    const loc = placeOf(user, req);
    return {
      on: true, office_only: officeOnly(), day, workday,
      shift: { start: T.iso(sp.start), end: T.iso(sp.end) },
      grace_min: cfg.graceMin, on_time_until: T.iso(sp.start + (cfg.graceMin || 0) * 60000),
      check_in: calc.checkinFor(user, day),
      where: { state: loc.state, place: loc.place || null, by: loc.by || null, waiting: !!loc.waiting },
      can_check_in: canHere(loc),
      outside_text: canHere(loc) ? null : outsideHint(loc),
    };
  }

  route('GET', '/api/checkin', ({ user, req }) => state(user, req));

  route('POST', '/api/checkin/in', ({ user, req }) => {
    need(checkInFor(user), 409, 'Checking in isn’t used at your company');
    const day = calc.todayOf(user);
    const had = rowOf(user.id, day);
    need(!had, 409, 'You’ve already checked in today');
    const loc = placeOf(user, req);
    need(canHere(loc), 403, outsideText(loc));
    const at = nowIso();
    db.prepare('INSERT INTO attendance_marks (user_id, day, in_at, in_via, place, created_at) VALUES (?,?,?,?,?,?)')
      .run(user.id, day, at, viaOf(loc), loc.place || null, at);
    audit(user, 'checkin.in', user.id, `${day}${loc.place ? ` at ${loc.place}` : ''}${viaOf(loc) === 'remote' ? ' (remote)' : ''}`);
    changed(user);
    return state(user, req);
  });

  route('POST', '/api/checkin/out', ({ user, req }) => {
    need(checkInFor(user), 409, 'Checking in isn’t used at your company');
    const day = calc.todayOf(user);
    const r = rowOf(user.id, day);
    need(r, 409, 'Check in first');
    const cur = calc.checkinFor(user, day);
    need(!r.out_at && !(cur && cur.out_auto), 409, 'You’ve already checked out today');
    db.prepare('UPDATE attendance_marks SET out_at = ?, out_auto = 0 WHERE id = ?').run(nowIso(), r.id);
    audit(user, 'checkin.out', user.id, day);
    changed(user);
    return state(user, req);
  });

  // A manager (or HR, or the owner) adds or fixes someone's check-in: a day and clock times in that person's
  // own time zone. Never their own; never someone they don't manage.
  const atClock = (u, day, hhmm) => {
    need(T.validHhmm(hhmm), 400, 'Give the time as hours and minutes, like 09:05');
    const [ws] = T.dayWindow(day, calc.dayTz(u, day));
    return ws + calc.relMin(u, T.hhmm(hhmm)) * 60000;
  };
  route('POST', '/api/checkin/set', ({ user, body }) => {
    need(isManager(user) || isHR(user), 403, 'Only a manager, HR or the owner can add a check-in');
    const uid = int(Number(body.user_id), 'user_id', 1, 1e9);
    need(uid !== user.id, 403, 'Someone else adds your check-in');
    need(canSee(user, uid) || isHR(user), 403, 'You don’t manage this person');
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    need(u, 404, 'Person not found');
    need(checkInFor(u), 409, 'Check-ins aren’t used for this person');
    const day = String(body.day || '');
    need(T.isDay(day) && day <= calc.todayOf(u), 400, 'Choose a day that has started');
    const inMs = atClock(u, day, String(body.in || ''));
    const outMs = body.out ? atClock(u, day, String(body.out)) : null;
    need(outMs == null || outMs > inMs, 400, 'The check-out has to be after the check-in');
    need(inMs <= clockNow(), 400, 'That check-in time hasn’t come yet');
    const now = nowIso(), had = rowOf(uid, day);
    if (had) db.prepare('UPDATE attendance_marks SET in_at = ?, out_at = ?, out_auto = 0, added_by = ?, out_by = ? WHERE id = ?').run(T.iso(inMs), outMs ? T.iso(outMs) : null, user.id, outMs ? user.id : null, had.id);
    else db.prepare("INSERT INTO attendance_marks (user_id, day, in_at, in_via, out_at, added_by, out_by, created_at) VALUES (?,?,?,'added',?,?,?,?)").run(uid, day, T.iso(inMs), outMs ? T.iso(outMs) : null, user.id, outMs ? user.id : null, now);
    audit(user, had ? 'checkin.changed' : 'checkin.added', uid, `${day} ${body.in}${body.out ? `–${body.out}` : ''}`);
    changed(u);
    return { ok: true, check_in: calc.checkinFor(u, day) };
  });
  route('DELETE', '/api/checkin/set', ({ user, query }) => {
    need(isManager(user) || isHR(user), 403, 'Only a manager, HR or the owner can remove a check-in');
    const uid = int(Number(query.get('user_id')), 'user_id', 1, 1e9);
    need(uid !== user.id, 403, 'Someone else changes your check-in');
    need(canSee(user, uid) || isHR(user), 403, 'You don’t manage this person');
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    need(u, 404, 'Person not found');
    const day = String(query.get('day') || '');
    const r = rowOf(uid, day);
    need(r, 404, 'No check-in that day');
    db.prepare('DELETE FROM attendance_marks WHERE id = ?').run(r.id);
    audit(user, 'checkin.removed', uid, day);
    changed(u);
    return { ok: true };
  });
};
