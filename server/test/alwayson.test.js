'use strict';
// Two company rules. "Track whenever the laptop is on": the timer may run at any hour, so being on time is being at
// the computer when the shift starts, not when the timer began. "Screenshots while idle": they are accepted for 30
// minutes after the keyboard and mouse go quiet, and no longer. Both widen what is recorded, so each person is
// shown the change and has to agree again. Off by default, and then nothing changes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, T0, MIN } = require('./helpers');

const FRI = '2026-10-23';   // T0 is 9:00 on this Friday in Pakistan, the start of the default 9-to-6 shift
const HOUR = 60 * MIN;

async function setup(startAt = T0, released = ['any-time-tracking']) {
  const bag = {};
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, releasedFeatures: () => released, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  await env.person('mona', 'Mona Manager', { role: 'manager' });
  const alice = await env.person('alice', 'Alice');
  const bob = await env.person('bob', 'Bob');
  if (startAt !== T0) env.set(startAt);
  const att = (id, day = FRI) => {
    const c = env.app.ctx.calc, u = env.app.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return c.attendanceFor(u, day, c.computeDay(u, day), c.loadCalendar([id], day, day));
  };
  const idle = (key, state, atMs) => env.ok('POST', '/api/timer/idle', { token: env.tokens[key], body: { state, at: new Date(atMs).toISOString() } });
  return { env, t: env.tokens, bag, alice, bob, att, idle };
}

test('off by default: the rules are not told to anyone and idle screenshots are refused', async () => {
  const { env, t, idle } = await setup();
  try {
    const me = await env.ok('GET', '/api/me', { token: t.alice });
    assert.equal(me.capabilities.always_on, false);
    assert.equal(me.capabilities.idle_shots, 0);
    await env.ok('POST', '/api/timer/start', { token: t.alice, body: {} });
    env.advance(20 * MIN);
    await idle('alice', 'start', T0 + 8 * MIN);
    assert.equal((await env.shot('alice', T0 + 15 * MIN)).status, 409);
  } finally { await env.close(); }
});

test('switching a rule on: it applies at once, with no new question for the person; managers are not under it', async () => {
  const { env, t, bag } = await setup();
  try {
    bag.always_on = true; bag.idle_shots = true;
    const me = await env.ok('GET', '/api/me', { token: t.alice });
    assert.equal(me.capabilities.always_on, true);
    assert.equal(me.capabilities.auto_start, true, 'tracked whenever it is on means starting by itself');
    assert.equal(me.capabilities.idle_shots, 30);
    // the person's agreement still covers this: no new consent step, no "What changed" screen
    assert.equal(me.consented, true, 'no new question is asked');
    assert.equal(me.policy_changes.reaccept, false);
    assert.equal(me.policy_changes.settings.length, 0);
    // the timer starts straight away
    await env.ok('POST', '/api/timer/start', { token: t.alice, body: {} });
    const mgr = await env.ok('GET', '/api/me', { token: t.mona });
    assert.equal(mgr.capabilities.always_on, false);
    assert.equal(mgr.capabilities.idle_shots, 0);
    assert.equal(mgr.staff_rules.always_on, true);
    assert.equal(mgr.staff_rules.idle_shots, true);
    assert.equal(mgr.consented, true, 'nothing changed for the manager');
    bag.always_on = false; bag.idle_shots = false;
    const back = await env.ok('GET', '/api/me', { token: t.alice });
    assert.equal(back.consented, true);
  } finally { await env.close(); }
});

test('idle screenshots: accepted for 30 minutes after the keyboard and mouse go quiet, then refused; never on a break', async () => {
  const { env, t, bag, idle } = await setup();
  try {
    bag.idle_shots = true;
    await env.ok('POST', '/api/me/consent', { token: t.alice });
    await env.ok('POST', '/api/timer/start', { token: t.alice, body: {} });
    env.advance(60 * MIN);
    await idle('alice', 'start', T0 + 5 * MIN);
    assert.equal((await env.shot('alice', T0 + 20 * MIN)).status, 200, '15 minutes into idle');
    assert.equal((await env.shot('alice', T0 + 34 * MIN)).status, 200, '29 minutes into idle');
    assert.equal((await env.shot('alice', T0 + 45 * MIN)).status, 409, '40 minutes into idle');
    await idle('alice', 'end', T0 + 50 * MIN);
    assert.equal((await env.shot('alice', T0 + 55 * MIN)).status, 200, 'back at the keyboard');
    await env.ok('POST', '/api/timer/pause', { token: t.alice, body: { reason: 'break' } });
    env.advance(5 * MIN);
    assert.equal((await env.shot('alice')).status, 409, 'a break is never captured');
  } finally { await env.close(); }
});

test('any time: on time means being at the computer when the shift starts, whenever the timer began', async () => {
  // 6:00 in the morning, three hours before the 9:00 shift
  const { env, t, bag, alice, bob, att, idle } = await setup(T0 - 3 * HOUR);
  try {
    bag.always_on = true;
    // both laptops are open from 6:00, so both timers run from 6:00
    await env.ok('POST', '/api/timer/start', { token: t.alice, body: {} });
    await env.ok('POST', '/api/timer/start', { token: t.bob, body: {} });
    env.advance(HOUR);                                   // 7:00
    assert.equal(att(alice.id).status, 'present', 'working before the shift is simply working');
    // Bob walks away at 7:00 and is not back until 10:15; Alice keeps working
    await idle('bob', 'start', T0 - 2 * HOUR);
    env.advance(2 * HOUR + 30 * MIN);                    // 9:30
    const a = att(alice.id);
    assert.equal(a.status, 'present');
    assert.equal(a.late_by_min, 0);
    assert.equal(a.first_in, new Date(T0).toISOString(), 'she arrived at the start of her shift, not at 6:00');
    const b0 = att(bob.id);
    assert.equal(b0.status, 'not_started', 'his timer has run since 6:00, but he has not been there since 9:00');
    env.advance(45 * MIN);                               // 10:15
    await idle('bob', 'end', T0 + 75 * MIN);
    env.advance(15 * MIN);                               // 10:30
    const b = att(bob.id);
    assert.equal(b.status, 'late');
    assert.equal(b.late_by_min, 75);
    assert.equal(b.first_in, new Date(T0 + 75 * MIN).toISOString());
    // the hours before the shift still count as work
    const c = env.app.ctx.calc, u = env.app.db.prepare('SELECT * FROM users WHERE id = ?').get(alice.id);
    assert.equal(c.computeDay(u, FRI).worked_secs, 4.5 * 3600);
  } finally { await env.close(); }
});

test('any time, rule off: the same morning is on time for both, as before', async () => {
  const { env, t, bob, att, idle } = await setup(T0 - 3 * HOUR);
  try {
    await env.ok('POST', '/api/timer/start', { token: t.bob, body: {} });
    env.advance(HOUR);
    await idle('bob', 'start', T0 - 2 * HOUR);
    env.advance(2 * HOUR + 30 * MIN);
    const b = att(bob.id);
    assert.equal(b.status, 'present');
    assert.equal(b.late_by_min, 0);
  } finally { await env.close(); }
});

test('with the "any-time-tracking" release missing: toggles sit in the console but do nothing', async () => {
  const { env, t, bag, idle } = await setup(T0, []);
  try {
    bag.always_on = true; bag.idle_shots = true;
    const me = await env.ok('GET', '/api/me', { token: t.alice });
    assert.equal(me.capabilities.always_on, false);
    assert.equal(me.capabilities.idle_shots, 0);
    assert.equal(me.capabilities.auto_start, false, 'auto_start is also gated through always_on');
    const mgr = await env.ok('GET', '/api/me', { token: t.mona });
    assert.equal(mgr.staff_rules.always_on, false);
    assert.equal(mgr.staff_rules.idle_shots, false);
    await env.ok('POST', '/api/timer/start', { token: t.alice, body: {} });
    env.advance(20 * MIN);
    await idle('alice', 'start', T0 + 8 * MIN);
    assert.equal((await env.shot('alice', T0 + 15 * MIN)).status, 409, 'idle screenshot refused without the release');
  } finally { await env.close(); }
});
