'use strict';
// The phone app: its push address, what is (and is not) sent through the outside push service, moving a
// phone between accounts, switching it off without a session, and signing in with a one-time password.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const apppush = require('../lib/apppush');

let env, sara, omar, pushed, answer;
const TOKEN = 'ExponentPushToken[abcDEF123456_-xyz]', KEY = 'a'.repeat(36);
const wait = () => new Promise((r) => setTimeout(r, 50));
before(async () => {
  pushed = []; answer = () => ({ status: 200, json: async () => ({ data: { status: 'ok', id: 'x' } }) });
  env = await makeEnv({ app: { pushFetch: async (url, o) => { pushed.push({ url, o, body: (() => { try { return JSON.parse(o.body); } catch { return null; } })() }); return answer(); } } });
  sara = await env.person('sara', 'Sara Khan');
  omar = await env.person('omar', 'Omar Ali');
  for (const p of [sara, omar]) env.app.db.prepare("UPDATE users SET notify_prefs = json_set(COALESCE(notify_prefs, '{}'), '$.quiet', json('false')) WHERE id = ?").run(p.id);
});
after(() => env.close());

test('the app registers its address and shows as a phone', async () => {
  const { ok, api, tokens } = env;
  assert.equal((await api('POST', '/api/push/app', { token: tokens.sara, body: { token: 'https://evil.example/x', key: KEY, device: 'iPhone: 15' } })).status, 400);
  assert.equal((await api('POST', '/api/push/app', { token: tokens.sara, body: { token: TOKEN, key: 'short', device: 'iPhone: 15' } })).status, 400);
  assert.equal((await api('POST', '/api/push/app', { body: { token: TOKEN, key: KEY } })).status, 401);
  await ok('POST', '/api/push/app', { token: tokens.sara, body: { token: TOKEN, key: KEY, device: 'iPhone: iPhone 15' } });
  await ok('POST', '/api/push/app', { token: tokens.sara, body: { token: TOKEN, key: KEY, device: 'iPhone: iPhone 15' } });   // again: still one
  const prefs = await ok('GET', '/api/me/notify-prefs', { token: tokens.sara });
  assert.deepEqual(prefs.devices.map((d) => [d.kind, d.name]), [['phone', 'iPhone: iPhone 15']]);
  // whatever the app calls itself, it counts as a phone
  await ok('POST', '/api/push/app', { token: tokens.omar, body: { token: 'ExpoPushToken[omar-phone-000001]', key: 'b'.repeat(36), device: 'Mac · Chrome' } });
  assert.deepEqual((await ok('GET', '/api/me/notify-prefs', { token: tokens.omar })).devices.map((d) => d.kind), ['phone']);
});

test('only the headline leaves the server, and nothing about pay', async () => {
  const { ok, tokens } = env;
  pushed.length = 0;
  await ok('POST', '/api/tasks', { token: tokens.owner, body: { title: 'Call back the voicemails', assignee_id: sara.id, due_day: '2031-01-06' } });
  await wait();
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].url, apppush.EXPO_URL);
  assert.equal(pushed[0].body.to, TOKEN);
  assert.match(pushed[0].body.title, /Call back the voicemails/);
  assert.equal(pushed[0].body.body, undefined, 'the line under the headline stays on the server');
  assert.equal(JSON.stringify(pushed[0].body).includes('2031'), false);
  // something about the person's own record: a plain notice only
  pushed.length = 0;
  env.app.ctx.notify.notify(sara.id, { kind: 'changed', title: 'Your pay was set', body: 'Base salary: £ 2,900 a month' });
  await wait();
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].body.title, 'Staffwarden');
  assert.equal(/pay|2,900|salary/i.test(JSON.stringify(pushed[0].body)), false);
  // in the bell, on the server, the whole thing is there
  const bell = await ok('GET', '/api/notifications?limit=5', { token: tokens.sara });
  assert.ok(bell.items.some((n) => n.title === 'Your pay was set' && /2,900/.test(n.body)));
  // the person can switch a kind of alert off for the phone
  await ok('PUT', '/api/me/notify-prefs', { token: tokens.sara, body: { channels: { tasks: { phone: false } } } });
  pushed.length = 0;
  await ok('POST', '/api/tasks', { token: tokens.owner, body: { title: 'A second task', assignee_id: sara.id } });
  await wait();
  assert.equal(pushed.length, 0);
  await ok('PUT', '/api/me/notify-prefs', { token: tokens.sara, body: { channels: { tasks: { phone: true } } } });
});

test('a phone that no longer has the app is let go; a hiccup is not', async () => {
  const { tokens, ok } = env;
  const n = () => env.app.db.prepare("SELECT COUNT(*) n FROM push_subs WHERE owner_id = ? AND endpoint LIKE 'expo:%'").get(sara.id).n;
  answer = () => ({ status: 200, json: async () => ({ data: { status: 'error', message: 'x', details: { error: 'MessageRateExceeded' } } }) });
  env.app.ctx.notify.notify(sara.id, { kind: 'timeoff_decision', title: 'Your Friday off was approved' });
  await wait();
  assert.equal(n(), 1);
  answer = () => ({ status: 200, json: async () => ({ data: [{ status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }] }) });
  env.app.ctx.notify.notify(sara.id, { kind: 'timeoff_decision', title: 'Your Monday off was approved' });
  await wait();
  assert.equal(n(), 0);
  answer = () => ({ status: 200, json: async () => ({ data: { status: 'ok' } }) });
  await ok('POST', '/api/push/app', { token: tokens.sara, body: { token: TOKEN, key: KEY, device: 'iPhone: iPhone 15' } });
});

test('a phone moves with its key, cannot be taken without it, and can switch itself off signed out', async () => {
  const { api, ok, tokens } = env;
  // someone who only knows the address cannot point it at their own account
  assert.equal((await api('POST', '/api/push/app', { token: tokens.omar, body: { token: TOKEN, key: 'c'.repeat(36), device: 'iPhone: x' } })).status, 409);
  // the same phone, signed in as someone else, moves
  await ok('POST', '/api/push/app', { token: tokens.omar, body: { token: TOKEN, key: KEY, device: 'iPhone: iPhone 15' } });
  assert.equal(env.app.db.prepare('SELECT owner_id FROM push_subs WHERE endpoint = ?').get(`expo:${TOKEN}`).owner_id, omar.id);
  // off: the wrong key does nothing, the right one works with no session at all
  await api('POST', '/api/push/app/off', { body: { token: TOKEN, key: 'd'.repeat(36) } });
  assert.ok(env.app.db.prepare('SELECT 1 FROM push_subs WHERE endpoint = ?').get(`expo:${TOKEN}`));
  assert.equal((await api('POST', '/api/push/app/off', { body: { token: TOKEN, key: KEY } })).status, 200);
  assert.equal(env.app.db.prepare('SELECT 1 FROM push_subs WHERE endpoint = ?').get(`expo:${TOKEN}`), undefined);
  assert.equal((await api('POST', '/api/push/app/off', { body: { token: 'nope', key: KEY } })).status, 400);
});

test('a one-time password: the app may sign in, and only choose a password until it has', async () => {
  const { api, ok, tokens } = env;
  const nadia = await env.person('nadia', 'Nadia New');
  const otp = (await ok('POST', `/api/users/${nadia.id}/one-time-password`, { token: tokens.owner })).password;
  const email = env.app.db.prepare('SELECT email FROM users WHERE id = ?').get(nadia.id).email;
  assert.equal((await api('POST', '/api/auth/login', { body: { email, password: otp } })).status, 403);
  const inn = await ok('POST', '/api/auth/login', { body: { email, password: otp, can_set_password: true } });
  assert.equal(inn.user.must_change_pw, true);
  assert.equal((await api('GET', '/api/dashboard/me', { token: inn.token })).status, 403);
  await ok('POST', '/api/me/password', { token: inn.token, body: { current_password: otp, new_password: 'a-much-longer-password-42' } });
  assert.equal((await ok('GET', '/api/me', { token: inn.token })).must_change_pw, false);
  assert.equal((await api('GET', '/api/dashboard/me', { token: inn.token })).status, 200);
});
