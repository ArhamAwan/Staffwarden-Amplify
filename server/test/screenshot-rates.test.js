'use strict';
// The owner setting the screenshot rate for several people at once (the per-person Screenshots page).
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');

test('bulk screenshot rate: owner sets many at once, null clears to default, owner-only', async () => {
  const env = await makeEnv();
  try {
    const { ok, api, tokens, person } = env;
    const a = await person('alice', 'Alice', { team_id: null });
    const b = await person('bob', 'Bob', { team_id: null });
    await person('mgr', 'Mia', { role: 'manager' });

    // set both employees to 3 per 10 min in one call
    let r = await ok('POST', '/api/users/screenshot-rates', { token: tokens.owner, body: { ids: [a.id, b.id], shots_per_10: 3 } });
    assert.equal(r.changed, 2);
    let alice = await ok('GET', `/api/users/${a.id}`, { token: tokens.owner });
    assert.equal(alice.shots_per_10, 3);
    assert.equal(alice.effective.shots_per_10, 3);
    assert.equal(alice.effective.shots_source, 'person');

    // setting the same value again changes nobody
    r = await ok('POST', '/api/users/screenshot-rates', { token: tokens.owner, body: { ids: [a.id, b.id], shots_per_10: 3 } });
    assert.equal(r.changed, 0);

    // null clears a person's own rate back to the company default
    r = await ok('POST', '/api/users/screenshot-rates', { token: tokens.owner, body: { ids: [a.id], shots_per_10: null } });
    assert.equal(r.changed, 1);
    alice = await ok('GET', `/api/users/${a.id}`, { token: tokens.owner });
    assert.equal(alice.shots_per_10, null);
    assert.equal(alice.effective.shots_source, 'company');

    // a manager cannot set rates; only the owner
    assert.equal((await api('POST', '/api/users/screenshot-rates', { token: tokens.mgr, body: { ids: [b.id], shots_per_10: 1 } })).status, 403);

    // the owner can't be given a rate through this (skipped, not an error)
    const ownerId = (await ok('GET', '/api/me', { token: tokens.owner })).id;
    r = await ok('POST', '/api/users/screenshot-rates', { token: tokens.owner, body: { ids: [ownerId], shots_per_10: 2 } });
    assert.equal(r.changed, 0, 'the owner is skipped');

    // out of range is rejected
    assert.equal((await api('POST', '/api/users/screenshot-rates', { token: tokens.owner, body: { ids: [b.id], shots_per_10: 9 } })).status, 400);
  } finally { await env.close(); }
});

test('custom screenshot schedule: a count over a stretch of minutes, up to 5 in 5 minutes', async () => {
  const env = await makeEnv();
  try {
    const { ok, api, tokens, person } = env;
    const a = await person('alice', 'Alice', { team_id: null });
    // the company default: 3 every 15 minutes, which the person's app is told
    await ok('PUT', '/api/settings', { token: tokens.owner, body: { shots_per_10: 3, shots_window: 15 } });
    let me = await ok('GET', '/api/me', { token: tokens.alice });
    assert.deepEqual([me.shots_per_10, me.shots_window], [3, 15]);
    // the most there can be: 5 in 5 minutes
    let r = await ok('POST', '/api/users/screenshot-rates', { token: tokens.owner, body: { ids: [a.id], shots_per_10: 5, shots_window: 5 } });
    assert.equal(r.changed, 1);
    me = await ok('GET', '/api/me', { token: tokens.alice });
    assert.deepEqual([me.shots_per_10, me.shots_window, me.shots_source], [5, 5, 'person']);
    // more than that is refused, and only the listed stretches of minutes
    assert.equal((await api('POST', '/api/users/screenshot-rates', { token: tokens.owner, body: { ids: [a.id], shots_per_10: 6, shots_window: 5 } })).status, 400);
    assert.equal((await api('POST', '/api/users/screenshot-rates', { token: tokens.owner, body: { ids: [a.id], shots_per_10: 2, shots_window: 3 } })).status, 400);
    // back to the company default clears both
    await ok('POST', '/api/users/screenshot-rates', { token: tokens.owner, body: { ids: [a.id], shots_per_10: null } });
    me = await ok('GET', '/api/me', { token: tokens.alice });
    assert.deepEqual([me.shots_per_10, me.shots_window, me.shots_source], [3, 15, 'company']);
  } finally { await env.close(); }
});
