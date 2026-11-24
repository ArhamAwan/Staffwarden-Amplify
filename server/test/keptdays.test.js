'use strict';
// Finished days are kept and reused by the dashboard; any change to them must show straight away.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const H = 3600000;

test('a finished day reused by the dashboard updates when time is added, removed or arrives late', async () => {
  const env = await makeEnv();
  const u = await env.person('ava', 'Ava Stone'); const t = env.tokens.ava, o = env.tokens.owner;
  const t0 = env.clock.t;
  await env.ok('POST', '/api/timer/start', { token: t, body: {} });
  env.advance(2 * H); await env.ping('ava');
  await env.ok('POST', '/api/timer/stop', { token: t, body: {} });
  const day0 = new Date(t0 + 5 * H).toISOString().slice(0, 10);
  env.advance(26 * H);                                                   // the next day: day0 is finished
  const worked = async () => (await env.ok('GET', `/api/dashboard/team?day=${day0}`, { token: o })).members.find((m) => m.user_id === u.id).worked_secs;
  assert.equal(await worked(), 2 * 3600);
  assert.equal(await worked(), 2 * 3600);                                // second look: kept numbers
  // a manager adds an hour to that day
  await env.ok('POST', '/api/time/manual', { token: o, body: { user_id: u.id, start: new Date(t0 - 2 * H).toISOString(), end: new Date(t0 - H).toISOString(), note: 'call before the shift' } });
  assert.equal(await worked(), 3 * 3600);
  // ...and removes it again
  const id = env.app.db.prepare("SELECT id FROM time_entries WHERE source = 'manual'").get().id;
  await env.ok('DELETE', `/api/time/entries/${id}?reason=${encodeURIComponent('added by mistake')}`, { token: o });
  assert.equal(await worked(), 2 * 3600);
  // a screenshot for that day arriving late (from the app's outbox) shows in its count
  const before = (await env.ok('GET', `/api/dashboard/team?day=${day0}`, { token: o })).members.find((m) => m.user_id === u.id).shots;
  env.app.ctx.calc.touchedAt(u, t0 + H);
  env.app.db.prepare("INSERT INTO screenshots (user_id, slot_start, taken_at, file) VALUES (?,?,?,'x.jpg')").run(u.id, new Date(t0 + H).toISOString(), new Date(t0 + H).toISOString());
  const after = (await env.ok('GET', `/api/dashboard/team?day=${day0}`, { token: o })).members.find((m) => m.user_id === u.id).shots;
  assert.equal(after, before + 1);
  await env.close();
});
