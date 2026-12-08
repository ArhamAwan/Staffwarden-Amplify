'use strict';
// Someone on a night shift in a company that works days: after midnight they are still on yesterday's work
// day. The team dashboard's "today" shows their night (hours, screenshots), not an empty new day.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const at = (d, h, m = 0) => Date.UTC(2026, 11, d, h - 5, m);   // PKT

test('a night-shift person after midnight: the team dashboard shows their night, and their screenshots are on the calendar date', async () => {
  const e = await makeEnv({ start: at(2, 17) });
  try {
    const { ok, tokens, set, shot } = e;
    await ok('PUT', '/api/settings', { token: tokens.owner, body: { tz_name: 'Asia/Karachi', tz_offset_min: 300, shift_start: '09:00', shift_end: '18:00' } });
    const hj = await e.person('hj', 'Haram Testing');
    await ok('PATCH', `/api/users/${hj.id}`, { token: tokens.owner, body: { shift_start: '18:00', shift_end: '04:30' } });
    set(at(2, 21, 7));
    await ok('POST', '/api/timer/start', { token: tokens.hj, body: {} });
    set(at(3, 1, 20)); assert.equal((await shot('hj')).status, 200);
    set(at(3, 1, 30));
    const d = await ok('GET', '/api/dashboard/team', { token: tokens.owner });
    assert.equal(d.day, '2026-12-03', 'the company is on Thursday');
    const row = d.members.find((m) => m.user_id === hj.id);
    assert.equal(row.day, '2026-12-02', 'he is still on Wednesday night');
    assert.ok(row.worked_secs > 4 * 3600, `his night counts (${row.worked_secs}s)`);
    assert.equal(row.shots, 1);
    assert.ok(d.kpis.worked_secs >= row.worked_secs, 'and in the totals for today');
    // the Screenshots page goes by the calendar date: 1:20 AM on Thursday is on Thursday
    assert.equal((await ok('GET', `/api/screenshots?day=2026-12-03&user_id=${hj.id}`, { token: tokens.owner })).length, 1);
    assert.equal((await ok('GET', `/api/screenshots?day=2026-12-02&user_id=${hj.id}`, { token: tokens.owner })).length, 0);
    // a past day is that day for everyone
    const wed = await ok('GET', '/api/dashboard/team?day=2026-12-02', { token: tokens.owner });
    assert.equal(wed.members.find((m) => m.user_id === hj.id).day, '2026-12-02');
    // a day-shift person on Thursday stays on Thursday
    const ava = await e.person('ava', 'Ava Day');
    const d2 = await ok('GET', '/api/dashboard/team', { token: tokens.owner });
    assert.equal(d2.members.find((m) => m.user_id === ava.id).day, '2026-12-03');
  } finally { await e.close(); }
});
