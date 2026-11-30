'use strict';
// Timesheet approval: people send their week, a manager approves it (or sends it back), and an approved
// week is locked against changes until someone reopens it. Payroll warns about weeks not approved.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const H = 3600000, DAY = 86400000;

test('send, send back, approve, locked, reopen; reminders once; payroll warns', async () => {
  const start = Date.UTC(2026, 10, 23, 4, 0);   // Mon Nov 23, 09:00 PKT
  const e = await makeEnv({ start });
  await e.ok('PUT', '/api/settings', { token: e.tokens.owner, body: { tz_name: 'Asia/Karachi', tz_offset_min: 300, shift_start: '09:00', shift_end: '17:00', work_days: '1,2,3,4,5', ts_approval: 'week', ts_from: '2026-11-23' } });
  const team = await e.ok('POST', '/api/teams', { token: e.tokens.owner, body: { name: 'Support' } });
  const ana = await e.person('ana', 'Ana Ruiz', { team_id: team.id });
  const bo = await e.person('bo', 'Bo Lind', { team_id: team.id });
  const sam = await e.person('sam', 'Sam Carter', { role: 'manager' });
  await e.ok('PUT', `/api/users/${sam.id}/manages`, { token: e.tokens.owner, body: { team_ids: [team.id] } }).catch(() => {});
  // Friday evening. Ana and Bo worked Mon to Fri (added by the owner, which is worth a look)
  e.advance(4 * DAY + 9 * H);
  for (let d = 0; d < 5; d++) {
    for (const u of [ana, bo]) {
      const s = start + d * DAY, end = s + 8 * H;
      await e.ok('POST', '/api/time/manual', { token: e.tokens.owner, body: { user_id: u.id, start: new Date(s).toISOString(), end: new Date(end).toISOString(), note: 'Worked offline' } });
    }
  }
  // Friday is Ana's last work day: she can send her week
  let mine = await e.ok('GET', '/api/me/timesheet', { token: e.tokens.ana });
  assert.equal(mine.on, true); assert.equal(mine.period.start, '2026-11-23'); assert.equal(mine.status, 'open'); assert.equal(mine.can_send, true);
  assert.equal(mine.worked_secs, 5 * 8 * 3600);
  await e.ok('POST', '/api/me/timesheet/send', { token: e.tokens.ana, body: { start: '2026-11-23' } });
  assert.equal((await e.api('POST', '/api/me/timesheet/send', { token: e.tokens.ana, body: { start: '2026-11-23' } })).status, 409, 'once');
  // the owner's list: before the week ends nothing can be approved
  let list = await e.ok('GET', '/api/approvals?start=2026-11-23', { token: e.tokens.owner });
  const row = (id) => list.rows.find((r) => r.user_id === id);
  assert.equal(row(ana.id).status, 'ready'); assert.equal(row(bo.id).status, 'open');
  assert.ok(row(ana.id).flags.some((f) => f.kind === 'manual'), 'time added by hand is worth a look');
  assert.equal(row(ana.id).days.length, 7);
  assert.equal((await e.ok('POST', '/api/approvals/approve', { token: e.tokens.owner, body: { start: '2026-11-23', user_ids: [ana.id] } })).approved, 0, 'not before it ends');
  // Monday: the week has ended. Bo hasn't sent: a reminder, once
  e.advance(3 * DAY + 2 * H);   // Mon Nov 30, 11:00
  e.app.sweepNotify(); e.app.sweepNotify();
  const bell = async (k) => (await e.ok('GET', '/api/notifications', { token: e.tokens[k] }));
  const items = (b) => (b.items || b);
  assert.equal(items(await bell('bo')).filter((n) => n.kind === 'ts_remind').length, 1);
  assert.equal(items(await bell('ana')).filter((n) => n.kind === 'ts_remind').length, 0, 'Ana already sent hers');
  assert.equal(items(await bell('owner')).filter((n) => n.kind === 'ts_waiting').length, 1);
  // send back, then Ana sends again, then approved
  assert.equal((await e.api('POST', '/api/approvals/back', { token: e.tokens.owner, body: { start: '2026-11-23', user_id: ana.id, note: '' } })).status, 400);
  await e.ok('POST', '/api/approvals/back', { token: e.tokens.owner, body: { start: '2026-11-23', user_id: ana.id, note: 'Add a note on Tuesday' } });
  mine = await e.ok('GET', '/api/me/timesheet', { token: e.tokens.ana });
  assert.equal(mine.period.start, '2026-11-23', 'the week sent back comes first'); assert.equal(mine.status, 'back'); assert.equal(mine.note, 'Add a note on Tuesday');
  await e.ok('POST', '/api/me/timesheet/send', { token: e.tokens.ana, body: { start: '2026-11-23' } });
  assert.equal((await e.api('POST', '/api/approvals/approve', { token: e.tokens.ana, body: { start: '2026-11-23', user_ids: [ana.id] } })).status, 403, 'nobody approves their own');
  const ok = await e.ok('POST', '/api/approvals/approve', { token: e.tokens.owner, body: { start: '2026-11-23', user_ids: [ana.id, bo.id] } });
  assert.equal(ok.approved, 2, 'an ended week can be approved even if not sent');
  list = await e.ok('GET', '/api/approvals?start=2026-11-23', { token: e.tokens.owner });
  assert.equal(list.counts.approved, 2);
  // locked: no time added or removed, no time asked for, in that week
  const wed = Date.UTC(2026, 10, 25, 14, 0);
  const add = await e.api('POST', '/api/time/manual', { token: e.tokens.owner, body: { user_id: ana.id, start: new Date(wed).toISOString(), end: new Date(wed + H).toISOString(), note: 'Call' } });
  assert.equal(add.status, 409); assert.equal(add.data.locked, true); assert.match(add.data.error, /locked/);
  const req = await e.api('POST', '/api/time-requests', { token: e.tokens.ana, body: { start: new Date(wed).toISOString(), end: new Date(wed + H).toISOString(), reason: 'Call' } });
  assert.equal(req.status, 409);
  // this week is still open
  const now = e.clock.t;
  await e.ok('POST', '/api/time/manual', { token: e.tokens.owner, body: { user_id: ana.id, start: new Date(now - 2 * H).toISOString(), end: new Date(now - H).toISOString(), note: 'Call' } });
  // reopening needs a reason, tells Ana, and opens it again
  assert.equal((await e.api('POST', '/api/approvals/reopen', { token: e.tokens.owner, body: { start: '2026-11-23', user_id: ana.id, reason: '' } })).status, 400);
  await e.ok('POST', '/api/approvals/reopen', { token: e.tokens.owner, body: { start: '2026-11-23', user_id: ana.id, reason: 'Client call wasn’t tracked' } });
  assert.ok(items(await bell('ana')).some((n) => n.kind === 'ts_decision' && /reopened/.test(n.title)));
  await e.ok('POST', '/api/time/manual', { token: e.tokens.owner, body: { user_id: ana.id, start: new Date(wed).toISOString(), end: new Date(wed + H).toISOString(), note: 'Call' } });
  // payroll: November has Ana's week not approved now
  await e.ok('PUT', `/api/hr/people/${ana.id}/pay`, { token: e.tokens.owner, body: { base: 100000 } });
  const run = await e.ok('POST', '/api/payroll/runs', { token: e.tokens.owner, body: { period: '2026-11' } });
  const chk = run.checks.find((c) => c.kind === 'timesheets');
  assert.ok(chk, 'payroll warns about weeks not approved'); assert.match(chk.text, /Ana Ruiz/);
  // off: nothing is locked and the list is closed
  await e.ok('PUT', '/api/settings', { token: e.tokens.owner, body: { ts_approval: 'off' } });
  assert.equal((await e.api('GET', '/api/approvals', { token: e.tokens.owner })).status, 409);
  assert.equal((await e.ok('GET', '/api/me/timesheet', { token: e.tokens.ana })).on, false);
  await e.close();
});
