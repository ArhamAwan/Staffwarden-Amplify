'use strict';
// Colour themes: each person picks their own; the owner picks everyone's default; clients have none.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');

test('each person picks dark, light or their computer’s; the owner sets the default; old themes read as dark', async () => {
  const env = await makeEnv();
  try {
    await env.person('sara', 'Sara Khan');
    await env.person('ali', 'Ali Subhan');
    const me = (k) => env.ok('GET', '/api/me', { token: env.tokens[k] });
    assert.equal((await me('sara')).theme, 'dark');
    const r = await env.ok('PUT', '/api/me/theme', { token: env.tokens.sara, body: { theme: 'light' } });
    assert.equal(r.theme, 'light');
    assert.equal((await me('sara')).theme, 'light');
    assert.equal((await me('ali')).theme, 'dark', 'only for her');
    assert.equal((await env.api('PUT', '/api/me/theme', { token: env.tokens.sara, body: { theme: 'neon' } })).status, 400);
    assert.equal((await env.api('PUT', '/api/me/theme', { token: env.tokens.sara, body: { theme: 'gold' } })).status, 400, 'the old themes are gone');
    assert.equal((await env.api('PUT', '/api/theme-default', { token: env.tokens.sara, body: { theme: 'light' } })).status, 403);
    await env.ok('PUT', '/api/theme-default', { token: env.tokens.owner, body: { theme: 'system' } });
    assert.equal((await me('ali')).theme, 'system', 'people who never picked follow the default');
    assert.equal((await me('sara')).theme, 'light', 'a person’s own pick stays');
    await env.ok('PUT', '/api/me/theme', { token: env.tokens.sara, body: { theme: null } });
    const s = await me('sara');
    assert.equal(s.theme, 'system'); assert.equal(s.theme_own, null); assert.equal(s.theme_default, 'system');
    // someone who had picked one of the old themes sees dark
    env.app.db.prepare("UPDATE users SET theme = 'gold' WHERE email = 'ali@test.com'").run();
    assert.equal((await me('ali')).theme, 'dark');
  } finally { await env.close(); }
});
