'use strict';
// A break sent twice is still one break, and a laptop whose clock is wrong still gets its real hours.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const MIN = 60000;

const send = (env, token, url, body, sentAt) => fetch(env.base + url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(sentAt ? { 'X-Sent-At': sentAt } : {}) },
  body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, data: await r.json() }));

test('a pause sent again after its resume does not open a second break', async () => {
  const env = await makeEnv();
  const u = await env.person('ava', 'Ava Stone'); const t = env.tokens.ava; const t0 = env.clock.t;
  const at = (m) => new Date(t0 + m * MIN).toISOString();
  await env.ok('POST', '/api/timer/start', { token: t, body: {} });
  env.advance(3 * 3600000); await env.ping('ava');
  await env.ok('POST', '/api/timer/pause', { token: t, body: { at: at(60) } });
  await env.ok('POST', '/api/timer/resume', { token: t, body: { at: at(70) } });
  const again = await env.ok('POST', '/api/timer/pause', { token: t, body: { at: at(60) } });   // replayed
  assert.equal(again.already, true);
  await env.ok('POST', '/api/timer/idle', { token: t, body: { state: 'start', at: at(90) } });
  await env.ok('POST', '/api/timer/idle', { token: t, body: { state: 'end', at: at(100) } });
  const idleAgain = await env.ok('POST', '/api/timer/idle', { token: t, body: { state: 'start', at: at(90) } });
  assert.equal(idleAgain.already, true);
  await env.ok('POST', '/api/timer/stop', { token: t, body: { ended_at: at(120) } });
  const day = await env.ok('GET', `/api/users/${u.id}/day?day=${at(0).slice(0, 10)}`, { token: env.tokens.owner });
  assert.equal(day.worked_secs, 110 * 60);
  assert.equal(day.break_count, 1);
  assert.equal(day.idle_secs, 10 * 60);
  await env.close();
});

test('a new break right at the moment of the last resume is still a new break', async () => {
  const env = await makeEnv();
  const u = await env.person('bo', 'Bo Ray'); const t = env.tokens.bo; const t0 = env.clock.t;
  const at = (m) => new Date(t0 + m * MIN).toISOString();
  await env.ok('POST', '/api/timer/start', { token: t, body: {} });
  env.advance(2 * 3600000); await env.ping('bo');
  await env.ok('POST', '/api/timer/pause', { token: t, body: { at: at(30) } });
  await env.ok('POST', '/api/timer/resume', { token: t, body: { at: at(40) } });
  const p2 = await env.ok('POST', '/api/timer/pause', { token: t, body: { at: at(50) } });
  assert.notEqual(p2.already, true);
  await env.ok('POST', '/api/timer/resume', { token: t, body: { at: at(60) } });
  await env.ok('POST', '/api/timer/stop', { token: t, body: { ended_at: at(120) } });
  const day = await env.ok('GET', `/api/users/${u.id}/day?day=${at(0).slice(0, 10)}`, { token: env.tokens.owner });
  assert.equal(day.break_count, 2);
  assert.equal(day.worked_secs, 100 * 60);
  await env.close();
});

test('a laptop clock 3 hours behind or ahead is corrected from the moment the app sent each event', async () => {
  for (const off of [-3, 3]) {
    const env = await makeEnv();
    const u = await env.person('cy', 'Cy Park'); const t = env.tokens.cy; const t0 = env.clock.t;
    const H = 3600000, lap = (ms) => new Date(ms + off * H).toISOString();   // what the laptop's clock says
    await env.ok('POST', '/api/timer/start', { token: t, body: {} });
    env.advance(H); await env.ping('cy');
    // a break from 60 to 75 min, sent live, both dated and sent by the wrong clock
    assert.equal((await send(env, t, '/api/timer/pause', { at: lap(env.clock.t) }, lap(env.clock.t))).status, 200);
    env.advance(15 * MIN);
    assert.equal((await send(env, t, '/api/timer/resume', { at: lap(env.clock.t) }, lap(env.clock.t))).status, 200);
    // offline: stop at 150 min on the laptop, sent an hour later when the internet is back
    const stopAt = t0 + 150 * MIN;
    env.advance(60 * MIN); await env.ping('cy'); env.advance(15 * MIN);
    const s = await send(env, t, '/api/timer/stop', { ended_at: lap(stopAt) }, lap(env.clock.t));
    assert.equal(s.status, 200);
    assert.equal(s.data.ended_at, new Date(stopAt).toISOString());
    const day = await env.ok('GET', `/api/users/${u.id}/day?day=${new Date(t0).toISOString().slice(0, 10)}`, { token: env.tokens.owner });
    assert.equal(day.worked_secs, (150 - 15) * 60, `clock ${off}h`);
    assert.equal(day.break_secs, 15 * 60);
    await env.close();
  }
});

test('a few seconds of network delay are not treated as a wrong clock', async () => {
  const env = await makeEnv();
  const u = await env.person('di', 'Di Lane'); const t = env.tokens.di; const t0 = env.clock.t;
  await env.ok('POST', '/api/timer/start', { token: t, body: {} });
  env.advance(30 * MIN); await env.ping('di');
  const r = await send(env, t, '/api/timer/stop', { ended_at: new Date(t0 + 20 * MIN).toISOString() }, new Date(env.clock.t - 20000).toISOString());
  assert.equal(r.data.ended_at, new Date(t0 + 20 * MIN).toISOString());
  await env.close();
});

test('a screenshot and activity from a laptop 3 hours behind land at the real time', async () => {
  const env = await makeEnv();
  const u = await env.person('ed', 'Ed Moss'); const t = env.tokens.ed;
  const H = 3600000, lap = (ms) => new Date(ms - 3 * H).toISOString();
  await env.ok('POST', '/api/timer/start', { token: t, body: {} });
  env.advance(25 * MIN); await env.ping('ed');
  const now = env.clock.t, slot = Math.floor((now - 3 * H) / 600000) * 600000;
  const shot = await send(env, t, '/api/screenshots', { slot_start: new Date(slot).toISOString(), taken_at: lap(now), image_base64: env.PNG.toString('base64') }, lap(now));
  assert.equal(shot.status, 200, JSON.stringify(shot.data));
  const row = env.app.db.prepare('SELECT slot_start, taken_at FROM screenshots WHERE user_id = ?').get(u.id);
  assert.equal(row.taken_at, new Date(now).toISOString());
  assert.equal(row.slot_start, new Date(Math.floor(now / 600000) * 600000).toISOString());
  const act = await send(env, t, '/api/activity', { slot_start: new Date(slot).toISOString(), tracked_secs: 300, active_secs: 200 }, lap(now));
  assert.equal(act.status, 200);
  const a = env.app.db.prepare('SELECT slot_start FROM activity_slots WHERE user_id = ?').get(u.id);
  assert.equal(a.slot_start, new Date(Math.floor(now / 600000) * 600000).toISOString());
  await env.close();
});

test('a start sent late from an offline app keeps its real time, but never more than 12 hours back or into tracked time', async () => {
  const env = await makeEnv();
  await env.person('fa', 'Fa Lee'); const t = env.tokens.fa; const t0 = env.clock.t;
  env.advance(40 * MIN);
  const a = await env.ok('POST', '/api/timer/start', { token: t, body: { started_at: new Date(t0).toISOString() } });
  assert.equal(a.started_at, new Date(t0).toISOString());
  env.advance(20 * MIN);
  await env.ok('POST', '/api/timer/stop', { token: t, body: {} });          // stopped at t0 + 60
  env.advance(10 * MIN);
  const b = await env.ok('POST', '/api/timer/start', { token: t, body: { started_at: new Date(t0 + 30 * MIN).toISOString() } });
  assert.equal(b.started_at, new Date(t0 + 60 * MIN).toISOString(), 'not into time already tracked');
  await env.ok('POST', '/api/timer/stop', { token: t, body: {} });
  env.advance(20 * 3600000);
  const c = await env.ok('POST', '/api/timer/start', { token: t, body: { started_at: new Date(env.clock.t - 15 * 3600000).toISOString() } });
  assert.equal(c.started_at, new Date(env.clock.t - 12 * 3600000).toISOString(), 'at most 12 hours back');
  await env.close();
});
