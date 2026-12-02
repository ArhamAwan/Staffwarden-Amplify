'use strict';
// "Screenshots during breaks": a company rule. Off: a screenshot taken on a break is refused, as always.
// On: staff screenshots on a break are accepted (never while idle), staff are told and asked to agree again,
// and a manager's own breaks stay screenshot-free. Another company is never affected.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, MIN } = require('./helpers');

test('screenshots during breaks: refused by default, accepted with the rule, disclosed and re-agreed', async () => {
  const bag = { shots_on_break: false };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, api, tokens, person, advance, clock, shot } = env;
    await person('emp', 'Eli', { team_id: null });
    await person('mgr', 'Mia', { role: 'manager' });
    for (const k of ['emp', 'mgr']) await ok('POST', '/api/timer/start', { token: tokens[k], body: {} });
    advance(5 * MIN);
    for (const k of ['emp', 'mgr']) await ok('POST', '/api/timer/pause', { token: tokens[k], body: { reason: 'lunch' } });
    advance(2 * MIN);

    // off: a screenshot on a break is refused, as it always was
    let r = await shot('emp'); assert.equal(r.status, 409); assert.match(r.data.error, /paused/);
    assert.equal((await ok('GET', '/api/me', { token: tokens.emp })).capabilities.shots_on_break, false);

    // on: staff are asked to agree again before tracking goes on, with the new term in words
    bag.shots_on_break = true;
    const me = await ok('GET', '/api/me', { token: tokens.emp });
    assert.equal(me.capabilities.shots_on_break, true);
    assert.equal(me.consented, false, 'more is captured now: they agree again');
    const line = me.policy_changes.settings.find((l) => l.key === 'brkshots');
    assert.ok(line && line.more, 'the change is listed and counts as more');
    assert.match(line.to, /continue while you are on a break/);
    await ok('POST', '/api/me/consent', { token: tokens.emp, body: {} });
    assert.equal((await ok('GET', '/api/me', { token: tokens.emp })).consented, true);

    // now a screenshot on the break is accepted for staff
    advance(MIN);
    r = await shot('emp'); assert.equal(r.status, 200, JSON.stringify(r.data));
    // a manager's own break: still refused, the rule is for staff
    r = await shot('mgr'); assert.equal(r.status, 409);
    assert.equal((await ok('GET', '/api/me', { token: tokens.mgr })).capabilities.shots_on_break, false);

    // never while idle
    await ok('POST', '/api/timer/resume', { token: tokens.emp, body: {} });
    advance(MIN);
    await ok('POST', '/api/timer/idle', { token: tokens.emp, body: { state: 'start' } });
    advance(MIN);
    r = await shot('emp'); assert.equal(r.status, 409);
    void clock; void api;
  } finally { await env.close(); }
});
