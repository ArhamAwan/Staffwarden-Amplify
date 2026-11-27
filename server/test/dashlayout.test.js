'use strict';
// Each person arranges their own dashboard: which sections show and in what order. It is theirs alone.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');

let env;
before(async () => { env = await makeEnv(); await env.person('emma', 'Emma Carter'); });
after(() => env.close());

test('a person saves their layout and gets it back with /api/me; nobody else changes', async () => {
  const T = env.tokens;
  const out = await env.ok('PUT', '/api/me/dash-layout', { token: T.owner, body: { page: 'team', sections: [['week', true], ['hero', false], ['shots', true], ['week', false]] } });
  assert.deepEqual(out.dash_layout.team, [['week', true], ['hero', false], ['shots', true]], 'a repeated section is kept once');
  assert.deepEqual((await env.ok('GET', '/api/me', { token: T.owner })).dash_layout.team, [['week', true], ['hero', false], ['shots', true]]);
  assert.deepEqual((await env.ok('GET', '/api/me', { token: T.emma })).dash_layout, {});
  await env.ok('PUT', '/api/me/dash-layout', { token: T.emma, body: { page: 'me', sections: [['team', false]] } });
  assert.deepEqual((await env.ok('GET', '/api/me', { token: T.emma })).dash_layout, { me: [['team', false]] });
  await env.ok('PUT', '/api/me/dash-layout', { token: T.owner, body: { page: 'team', sections: [] } });
  assert.deepEqual((await env.ok('GET', '/api/me', { token: T.owner })).dash_layout, {}, 'an empty list resets to the default');
});

test('bad input is refused', async () => {
  const T = env.tokens;
  assert.equal((await env.api('PUT', '/api/me/dash-layout', { token: T.owner, body: { page: 'other', sections: [] } })).status, 400);
  assert.equal((await env.api('PUT', '/api/me/dash-layout', { token: T.owner, body: { page: 'me', sections: [['<b>', true]] } })).status, 400);
  assert.equal((await env.api('PUT', '/api/me/dash-layout', { token: T.owner, body: { page: 'me', sections: 'x' } })).status, 400);
});
