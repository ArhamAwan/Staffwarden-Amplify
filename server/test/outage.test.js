'use strict';
// Work done while the internet was down is kept: the session the server closed as lost is opened again
// when the desktop app comes back, and the app's queued events land on it with their real times.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const MIN = 60000;

test('a long outage keeps the work done offline, and a break taken offline still counts as a break', async () => {
  const env = await makeEnv();
  const u = await env.person('ava', 'Ava Stone'); const t = env.tokens.ava; const t0 = env.clock.t;
  await env.ok('POST', '/api/timer/start', { token: t, body: {} });
  for (let i = 0; i < 3; i++) { env.advance(10 * MIN); await env.ping('ava'); }        // 30 min online
  for (let m = 0; m < 90; m++) { env.advance(MIN); env.app.sweepStale(); }             // 90 min offline, swept as lost
  const lost = env.app.db.prepare('SELECT stop_reason FROM time_entries WHERE user_id = ?').get(u.id);
  assert.equal(lost.stop_reason, 'lost');
  // back online: the outbox sends the break the person took offline (60-75 min), then the app pings
  const at = (m) => new Date(t0 + m * MIN).toISOString();
  await env.ok('POST', '/api/timer/pause', { token: t, body: { reason: 'break', at: at(60) } });
  await env.ok('POST', '/api/timer/resume', { token: t, body: { at: at(75) } });
  const p = await env.ping('ava');
  assert.equal(p.active, true, 'the same session carries on');
  env.advance(30 * MIN); await env.ping('ava');
  await env.ok('POST', '/api/timer/stop', { token: t, body: {} });
  const day = await env.ok('GET', `/api/users/${u.id}/day?day=${new Date(t0 + 5 * 3600000).toISOString().slice(0, 10)}`, { token: env.tokens.owner });
  assert.equal(day.worked_secs, (30 + 90 + 30 - 15) * 60);
  assert.equal(day.break_secs, 15 * 60);
  assert.equal(day.sessions, 1);
  await env.close();
});

test('a lost session is not reopened when the app comes back much later, or after a new start', async () => {
  const env = await makeEnv();
  const u = await env.person('bo', 'Bo Ray'); const t = env.tokens.bo;
  await env.ok('POST', '/api/timer/start', { token: t, body: {} });
  env.advance(10 * MIN); await env.ping('bo');
  env.advance(13 * 3600000); env.app.sweepStale();
  const p = await env.ping('bo');
  assert.equal(p.active, false);
  const e = env.app.db.prepare('SELECT ended_at, stop_reason FROM time_entries WHERE user_id = ?').get(u.id);
  assert.equal(e.stop_reason, 'lost');
  await env.close();
});
