'use strict';
// The People list: each person's hours so far today and when they started, next to their live state.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, MIN } = require('./helpers');

let env, ids = {};
before(async () => {
  env = await makeEnv();
  ids.ana = (await env.person('ana', 'Ana')).id;
  ids.ben = (await env.person('ben', 'Ben')).id;
});
after(() => env.close());

test('the list carries hours today, the first start and since when the state holds', async () => {
  const { ok, advance, tokens, ping } = env;
  await ok('POST', '/api/timer/start', { token: tokens.ana, body: {} });
  for (let i = 0; i < 9; i++) { advance(10 * MIN); await ping('ana'); }
  const list = await ok('GET', '/api/users?all=1', { token: tokens.owner });
  const ana = list.find((u) => u.id === ids.ana), ben = list.find((u) => u.id === ids.ben);
  assert.equal(ana.state, 'working');
  assert.ok(ana.today_secs >= 89 * 60 && ana.today_secs <= 91 * 60, `about 90 minutes, got ${ana.today_secs}`);
  assert.ok(ana.first_start, 'when they started');
  assert.ok(ana.state_since, 'since when they have been working');
  assert.equal(ben.today_secs, 0);
  assert.equal(ben.state, 'offline');
});
