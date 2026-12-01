'use strict';
// A company's people limit (what it bought, set in the console): adding, inviting, importing, making
// logins and switching someone back on are refused past it; the owner isn't counted; lowering it switches
// nobody off; no limit means today's behaviour; and only the company it was set for is affected.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { makeEnv } = require('./helpers');
const { createPlatform } = require('../platform');
const { createMailer } = require('../platform/mail');
const { hashPassword } = require('../auth');

test('the people limit is enforced on every way of adding someone, and never switches anyone off', async () => {
  let limit = null;
  const tenant = { slug: 'co', allows: () => true, capabilities: () => ({}), peopleLimit: () => limit, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, api, tokens, person } = env;
    // no limit: today's behaviour, and nothing about a limit in /api/me
    await person('mgr', 'Mia', { role: 'manager' });
    const a = await person('a', 'Ann', { team_id: null });
    assert.equal((await ok('GET', '/api/me', { token: tokens.owner })).people_limit, null);

    limit = 3; // the owner isn't counted: Mia and Ann use 2 of 3
    let me = await ok('GET', '/api/me', { token: tokens.owner });
    assert.deepEqual(me.people_limit, { max: 3, used: 2 });
    assert.deepEqual((await ok('GET', '/api/me', { token: tokens.mgr })).people_limit, { max: 3, used: 2 }, 'a manager sees it too');
    assert.equal((await ok('GET', '/api/me', { token: tokens.a })).people_limit, null, 'staff never see it');

    await person('b', 'Ben', { team_id: null }); // the third place
    let r = await api('POST', '/api/users', { token: tokens.owner, body: { email: 'c@test.com', name: 'Cal', password: 'c-pass-12345', role: 'employee' } });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /plan is for 3 people, and all 3 places are used/);
    assert.equal(r.data.people_limit, 3);

    // logins in bulk: refused as a whole, so nobody is half-added
    r = await api('POST', '/api/users/logins', { token: tokens.owner, body: { people: [{ name: 'Dee One' }] } });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    limit = 4;
    r = await api('POST', '/api/users/logins', { token: tokens.owner, body: { people: [{ name: 'Dee One' }, { name: 'Dee Two' }] } });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /only 1 more can join/);
    assert.equal((await ok('GET', '/api/users', { token: tokens.owner })).filter((u) => u.active && u.role !== 'owner').length, 3, 'nobody added');

    // a spreadsheet with more new people than places: refused before anything is written
    const csv = ['Full name,Work email', 'Eve East,eve@example.com', 'Finn Fox,finn@example.com'].join('\n');
    const read = await ok('POST', '/api/people/import/read', { token: tokens.owner, body: { name: 'x.csv', data_base64: Buffer.from(csv).toString('base64') } });
    r = await api('POST', '/api/people/import/commit', { token: tokens.owner, body: { rows: read.rows, map: read.map, invite: 'later' } });
    assert.equal(r.status, 403, JSON.stringify(r.data));
    assert.ok(!(await ok('GET', '/api/users', { token: tokens.owner })).some((u) => u.email === 'eve@example.com'), 'no one from the sheet was added');

    // archiving frees a place; switching them back on when it's taken is refused
    await ok('PATCH', `/api/users/${a.id}`, { token: tokens.owner, body: { active: false } });
    await ok('POST', '/api/users', { token: tokens.owner, body: { email: 'g@test.com', name: 'Gus', password: 'g-pass-12345', role: 'employee' } });
    await ok('POST', '/api/users', { token: tokens.owner, body: { email: 'h@test.com', name: 'Hal', password: 'h-pass-12345', role: 'employee' } });
    r = await api('PATCH', `/api/users/${a.id}`, { token: tokens.owner, body: { active: true } });
    assert.equal(r.status, 403, 'switching Ann back on would go past the limit');

    // lowering it below who's there switches nobody off, it only stops adding
    limit = 2;
    me = await ok('GET', '/api/me', { token: tokens.owner });
    assert.deepEqual(me.people_limit, { max: 2, used: 4 });
    assert.equal((await ok('GET', '/api/users', { token: tokens.owner })).filter((u) => u.active && u.role !== 'owner').length, 4);
    assert.ok(await ok('GET', '/api/me', { token: tokens.b }), 'Ben still signs in and works');
    // other changes to people already there still work
    const ben = (await ok('GET', '/api/users', { token: tokens.owner })).find((u) => u.email === 'b@test.com');
    await ok('PATCH', `/api/users/${ben.id}`, { token: tokens.owner, body: { title: 'Agent' } });

    // no limit again: back to normal
    limit = null;
    await ok('PATCH', `/api/users/${a.id}`, { token: tokens.owner, body: { active: true } });
  } finally { await env.close(); }
});

const apex = 'sw.test';
let P, port, dataDir, token;
const mailer = createMailer({ smtpConfig: null, base: 'http://localhost', store: { prepare: () => ({ run() {} }) }, log: { error() {} } });
function req(host, method, url, body, auth = token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { Host: host, 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => { let d = s; try { d = JSON.parse(s); } catch { /* text */ } resolve({ status: res.statusCode, data: d }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const call = async (m, u, b, exp = 200) => { const r = await req(`admin.${apex}`, m, u, b); assert.equal(r.status, exp, `${m} ${u} -> ${r.status} ${JSON.stringify(r.data)}`); return r.data; };

test('the console sets one company’s limit, logs it, and every other company keeps no limit', async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-lim-'));
  P = createPlatform({ dataDir, baseDomain: apex, scheme: 'http', mailer, adminEmails: 'boss@staffwarden.test', webDir: path.join(__dirname, '..', '..', 'web'), log: { error() {} }, limitScale: 50, seatDelayMs: 0, signupMode: 'open' });
  await new Promise((r) => P.server.listen(0, r));
  port = P.server.address().port;
  for (const slug of ['alpha', 'beta']) P.createCompany({ slug, name: slug[0].toUpperCase() + slug.slice(1), country: 'US', owner: { email: `o@${slug}.test`, name: 'Owner', ...hashPassword('a-long-pass-123') } });
  await req(`admin.${apex}`, 'POST', '/api/console/code', { email: 'boss@staffwarden.test' });
  await new Promise((r) => setTimeout(r, 30));
  const code = [...mailer.outbox].reverse().find((m) => m.kind === 'console_code').data.code.replace(/\D/g, '');
  token = (await req(`admin.${apex}`, 'POST', '/api/console/login', { email: 'boss@staffwarden.test', code })).data.token;
  try {
    assert.equal((await call('GET', '/api/console/companies/alpha')).people_limit, null, 'no limit until one is set');
    await call('POST', '/api/console/companies/alpha/people-limit', { limit: 0 }, 400);
    await call('POST', '/api/console/companies/alpha/people-limit', { limit: 2.5 }, 400);
    const d = await call('POST', '/api/console/companies/alpha/people-limit', { limit: 1 });
    assert.equal(d.people_limit, 1); assert.equal(d.people_counted, 0);
    assert.ok((await call('GET', '/api/console/companies/alpha')).events.find((e) => e.kind === 'people_limit' && /1 person/.test(e.detail)), 'logged against the company');
    assert.equal(P.tenantApp('alpha').ctx.peopleLimit(), 1);
    assert.equal(P.tenantApp('beta').ctx.peopleLimit(), null, 'beta is untouched');
    assert.equal((await call('GET', '/api/console/companies/beta')).people_limit, null);

    // alpha's owner adds one person, then the second is refused; beta adds freely
    const signIn = async (slug) => (await req(`${slug}.${apex}`, 'POST', '/api/auth/login', { email: `o@${slug}.test`, password: 'a-long-pass-123' }, null)).data.token;
    const oa = await signIn('alpha'), ob = await signIn('beta');
    const add = (slug, tok, k) => req(`${slug}.${apex}`, 'POST', '/api/users', { email: `${k}@${slug}.test`, name: `Person ${k}`, password: 'a-long-pass-123', role: 'employee' }, tok);
    assert.equal((await add('alpha', oa, 'p1')).status, 200);
    const no = await add('alpha', oa, 'p2');
    assert.equal(no.status, 403); assert.match(no.data.error, /plan is for 1 person/);
    for (const k of ['p1', 'p2', 'p3']) assert.equal((await add('beta', ob, k)).status, 200, 'beta has no limit');
    assert.equal((await call('GET', '/api/console/companies/alpha')).people_counted, 1);

    // cleared: alpha adds freely again
    assert.equal((await call('POST', '/api/console/companies/alpha/people-limit', { limit: null })).people_limit, null);
    assert.equal((await add('alpha', oa, 'p2')).status, 200);
    assert.equal((await req(apex, 'POST', '/api/console/companies/alpha/people-limit', { limit: 5 })).status, 404, 'not reachable off the console host');
  } finally { await new Promise((r) => P.server.close(r)); fs.rmSync(dataDir, { recursive: true, force: true }); }
});
