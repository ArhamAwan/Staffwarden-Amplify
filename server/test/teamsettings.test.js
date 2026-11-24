'use strict';
// A team can follow the company or have its own screenshot, private-window and activity settings. What
// applies to a person is their team's setting where it has one; the desktop app asks for exactly that.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');

let env, sales, support, emma, olivia;
test.before(async () => {
  env = await makeEnv();
  sales = await env.ok('POST', '/api/teams', { token: env.tokens.owner, body: { name: 'Sales' } });
  support = await env.ok('POST', '/api/teams', { token: env.tokens.owner, body: { name: 'Support' } });
  emma = await env.person('emma', 'Emma Clark', { team_id: sales.id });
  olivia = await env.person('olivia', 'Olivia Hart', { team_id: support.id });
  await env.person('mo', 'Mo Lane', { role: 'manager', team_id: support.id });
});
test.after(() => env.close());

const mine = (key) => env.ok('GET', '/api/settings?for=me', { token: env.tokens[key] });

test('a team follows the company until it has its own settings, and the desktop app gets them', async () => {
  const { ok, tokens } = env;
  assert.equal((await mine('olivia')).blur_shots, false);
  await ok('PATCH', `/api/teams/${support.id}`, { token: tokens.owner, body: { settings: { blur_shots: true, idle_limit_min: 15, capture_screens: 'all', blackout_categories: { social: false } } } });
  const o = await mine('olivia'), e = await mine('emma');
  assert.equal(o.blur_shots, true);
  assert.equal(o.idle_limit_min, 15);
  assert.equal(o.capture_screens, 'all');
  assert.equal(o.blackout_categories.social, false, 'the team captures social media');
  assert.equal(o.blackout_categories.passwords, true);
  assert.equal(e.blur_shots, false, 'another team still follows the company');
  assert.equal(e.blackout_categories.social, true);
  // the Settings page still shows the company's values
  const company = await ok('GET', '/api/settings', { token: tokens.owner });
  assert.equal(company.blur_shots, false);
  assert.equal(company.blackout_categories.social, true);
  const teams = await ok('GET', '/api/teams', { token: tokens.owner });
  assert.deepEqual(teams.find((t) => t.id === support.id).settings, { blur_shots: true, idle_limit_min: 15, capture_screens: 'all', blackout_categories: { social: false } });
  // back to the company, one setting at a time
  await ok('PATCH', `/api/teams/${support.id}`, { token: tokens.owner, body: { settings: { blur_shots: null, capture_screens: null } } });
  assert.equal((await mine('olivia')).blur_shots, false);
  assert.equal((await mine('olivia')).idle_limit_min, 15);
});

test('capturing more for a team asks its people to agree again; capturing less only tells them', async () => {
  const { ok, tokens, app } = env;
  const consented = async (key) => (await ok('GET', '/api/me', { token: tokens[key] })).consented;
  await ok('POST', '/api/me/consent', { token: tokens.olivia });
  // messaging apps no longer hidden: more is captured, so Olivia agrees again before tracking
  await ok('PATCH', `/api/teams/${support.id}`, { token: tokens.owner, body: { settings: { blackout_categories: { messaging: false } } } });
  assert.equal(await consented('olivia'), false);
  assert.equal(await consented('emma'), true, 'other teams are not affected');
  const change = app.db.prepare("SELECT * FROM changes WHERE user_id = ? ORDER BY id DESC LIMIT 1").get(olivia.id);
  assert.match(change.lines, /Messaging apps/);
  await ok('POST', '/api/me/consent', { token: tokens.olivia });
  // blur on is less: no new agreement needed
  await ok('PATCH', `/api/teams/${support.id}`, { token: tokens.owner, body: { settings: { blur_shots: true } } });
  assert.equal(await consented('olivia'), true);
});

test('deleting your own screenshots follows the team', async () => {
  const { ok, api, tokens } = env;
  await ok('PUT', '/api/settings', { token: tokens.owner, body: { employees_can_delete_shots: false } });
  await ok('PATCH', `/api/teams/${sales.id}`, { token: tokens.owner, body: { settings: { employees_can_delete_shots: true } } });
  assert.equal((await mine('emma')).employees_can_delete_shots, true);
  assert.equal((await mine('olivia')).employees_can_delete_shots, false);
  await ok('POST', '/api/timer/start', { token: tokens.emma, body: {} });
  const r = await env.shot('emma');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await api('DELETE', `/api/screenshots/${r.data.id}`, { token: tokens.emma })).status, 200);
  await ok('POST', '/api/timer/stop', { token: tokens.emma, body: {} });
});

test('only the owner sets them, password managers stay hidden, and nonsense is refused', async () => {
  const { api, tokens } = env;
  const patch = (token, settings) => api('PATCH', `/api/teams/${support.id}`, { token, body: { settings } });
  assert.equal((await patch(tokens.mo, { blur_shots: true })).status, 403, 'a manager cannot');
  assert.equal((await patch(tokens.owner, { blackout_categories: { passwords: false } })).status, 400);
  assert.equal((await patch(tokens.owner, { blackout_categories: { games: false } })).status, 400);
  assert.equal((await patch(tokens.owner, { idle_limit_min: 500 })).status, 400);
  assert.equal((await patch(tokens.owner, { shift_start: '09:00' })).status, 400);
  assert.equal((await patch(tokens.owner, { blur_shots: 'yes' })).status, 400);
});

test('a shift or break that ends when it starts is refused, a real one saves', async () => {
  const { ok, api, tokens } = env;
  const patch = (body) => api('PATCH', `/api/users/${olivia.id}`, { token: tokens.owner, body });
  assert.equal((await patch({ shift_start: '12:30', shift_end: '01:00', break_start: '12:30', break_end: '12:30' })).status, 400);
  assert.equal((await patch({ shift_start: '09:00', shift_end: '09:00' })).status, 400);
  await ok('PATCH', `/api/users/${olivia.id}`, { token: tokens.owner, body: { shift_start: '12:30', shift_end: '01:00', break_start: '18:30', break_end: '19:00' } });
  const u = (await ok('GET', '/api/users', { token: tokens.owner })).find((x) => x.id === olivia.id);
  assert.deepEqual([u.shift_start, u.shift_end, u.break_start, u.break_end], ['12:30', '01:00', '18:30', '19:00']);
});
