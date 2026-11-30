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
