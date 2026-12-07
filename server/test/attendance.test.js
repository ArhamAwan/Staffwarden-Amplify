'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');

test('attendance: check in / out logs the hours a person says they worked, gated by the company rule', async () => {
  const bag = {};
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, api, tokens, person } = env;
    await person('mgr', 'Mia', { role: 'manager' });
    await person('emp', 'Eli', { team_id: null });

    // off by default: the control is not offered and the server refuses a check-in
    let me = await ok('GET', '/api/attendance/me', { token: tokens.emp });
    assert.equal(me.enabled, false);
    assert.equal((await api('POST', '/api/attendance/checkin', { token: tokens.emp, body: {} })).status, 403);

    // turn the rule on
    bag.attendance = true;
    me = await ok('GET', '/api/attendance/me', { token: tokens.emp });
    assert.equal(me.enabled, true);
    assert.equal(me.open, null);

    // check in opens a session; a second check in is idempotent (still one open)
    me = await ok('POST', '/api/attendance/checkin', { token: tokens.emp, body: {} });
    assert.ok(me.open && me.open.checked_in_at && !me.open.checked_out_at);
    const firstId = me.open.id;
    me = await ok('POST', '/api/attendance/checkin', { token: tokens.emp, body: {} });
    assert.equal(me.open.id, firstId, 'a second check-in does not open a second session');
    assert.equal(me.today.length, 1);

    // the manager sees the employee as checked in
    let view = await ok('GET', '/api/attendance/today', { token: tokens.mgr });
    let eli = view.people.find((p) => p.name === 'Eli');
    assert.ok(eli && eli.checked_in, 'the manager sees Eli checked in');

    // check out closes the session; the manager now sees them checked out
    me = await ok('POST', '/api/attendance/checkout', { token: tokens.emp, body: {} });
    assert.equal(me.open, null);
    assert.ok(me.today[0].checked_out_at, 'the session is closed');
    view = await ok('GET', '/api/attendance/today', { token: tokens.mgr });
    eli = view.people.find((p) => p.name === 'Eli');
    assert.equal(eli.checked_in, false, 'the manager sees Eli checked out');
    assert.equal(eli.sessions.length, 1);

    // a plain employee cannot read the company-wide view
    assert.equal((await api('GET', '/api/attendance/today', { token: tokens.emp })).status, 403);
  } finally { await env.close(); }
});
