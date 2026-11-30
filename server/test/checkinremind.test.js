'use strict';
// The check-in reminder: a manager's nudge, and the automatic one 15 minutes before the shift ends.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const MIN = 60000;

test('a manager nudge and the 15-minutes-before-the-end reminder both reach the person, once', async () => {
  const start = Date.UTC(2026, 10, 23, 4, 0);   // Mon 09:00 PKT
  const e = await makeEnv({ start });
  await e.ok('PUT', '/api/settings', { token: e.tokens.owner, body: { tz_name: 'Asia/Karachi', tz_offset_min: 300, shift_start: '09:00', shift_end: '17:00', work_days: '1,2,3,4,5' } });
  const u = await e.person('ana', 'Ana Ruiz');
  const notes = async () => (await e.ok('GET', '/api/notifications', { token: e.tokens.ana })).items || (await e.ok('GET', '/api/notifications', { token: e.tokens.ana }));
  await e.ok('POST', '/api/checkins/nudge', { token: e.tokens.owner, body: { user_id: u.id } });
  let n = (await notes()).filter((x) => x.kind === 'checkin_reminder');
  assert.equal(n.length, 1); assert.match(n[0].title, /asking for your check-in/);
  await e.ok('POST', '/api/timer/start', { token: e.tokens.ana, body: {} });
  e.advance(7.5 * 3600000); await e.ping('ana');            // 16:30: half an hour before the end, nothing yet
  e.app.sweepNotify();
  assert.equal((await notes()).filter((x) => x.kind === 'checkin_reminder' && /Time to check in/.test(x.title)).length, 0);
  e.advance(20 * MIN); await e.ping('ana');                  // 16:50: ten minutes before the end
  e.app.sweepNotify(); e.advance(MIN); e.app.sweepNotify();
  n = (await notes()).filter((x) => x.kind === 'checkin_reminder' && /Time to check in/.test(x.title));
  assert.equal(n.length, 1, 'reminded once, not every minute');
  await e.close();
});
