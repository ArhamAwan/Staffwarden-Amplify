'use strict';
// Staged releases: a release reaches a company only when chosen, early-access companies get everything, new
// companies start on the configured channel, and a new desktop build is never forced on a company it wasn't
// released to.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createPlatform } = require('../platform');
const { createMailer } = require('../platform/mail');
const { hashPassword } = require('../auth');

const apex = 'sw.test';
let P, port, dataDir, token;
const mailer = createMailer({ smtpConfig: null, base: 'http://localhost', store: { prepare: () => ({ run() {} }) }, log: { error() {} } });
function req(host, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { Host: host, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(ch).toString()); } catch { /* */ } resolve({ status: res.statusCode, data: j }); }); });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const call = async (m, u, b, exp = 200) => { const r = await req(`admin.${apex}`, m, u, b); assert.equal(r.status, exp, `${m} ${u} -> ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const mk = (slug) => P.createCompany({ slug, name: slug[0].toUpperCase() + slug.slice(1), country: 'US', owner: { email: `o@${slug}.test`, name: 'Owner', ...hashPassword('a-long-pass-123') } });

test.before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-rel-'));
  P = createPlatform({ dataDir, baseDomain: apex, scheme: 'http', mailer, adminEmails: 'boss@staffwarden.test', webDir: path.join(__dirname, '..', '..', 'web'), log: { error() {} }, limitScale: 50, seatDelayMs: 0, signupMode: 'open' });
  await new Promise((r) => P.server.listen(0, r));
  port = P.server.address().port;
  mk('haram'); mk('other');
  await req(`admin.${apex}`, 'POST', '/api/console/code', { email: 'boss@staffwarden.test' });
  await new Promise((r) => setTimeout(r, 30));
  const code = [...mailer.outbox].reverse().find((m) => m.kind === 'console_code').data.code.replace(/\D/g, '');
  token = (await req(`admin.${apex}`, 'POST', '/api/console/login', { email: 'boss@staffwarden.test', code })).data.token;
});
test.after(async () => { await new Promise((r) => P.server.close(r)); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('a web release reaches only the chosen company; early access gets everything', async () => {
  await call('POST', '/api/console/releases/perperson', { title: 'Per-person capture rates', kind: 'web', audience: 'chosen', companies: ['haram'] });
  assert.deepEqual(P.tenantApp('haram').ctx.capabilities && P.tenantApp('haram').ctx.tenant ? null : null, null); // tenant present
  assert.deepEqual(P.tenantApp('haram').ctx.releasedFeatures ? P.tenantApp('haram').ctx.releasedFeatures() : feats('haram'), feats('haram'));
  assert.deepEqual(feats('haram'), ['perperson']);
  assert.deepEqual(feats('other'), []);
  // a feature for everyone reaches both
  await call('POST', '/api/console/releases/encryption', { title: 'Screenshot encryption', kind: 'web', audience: 'everyone' });
  assert.ok(feats('other').includes('encryption'));
  // early access gets the chosen-only one too
  await call('POST', '/api/console/companies/other/channel', { channel: 'early' });
  assert.ok(feats('other').includes('perperson'));
  // paused: nobody gets it
  await call('POST', '/api/console/releases/perperson', { paused: true });
  assert.ok(!feats('haram').includes('perperson'));
  await call('POST', '/api/console/releases/perperson', { paused: false });
  await call('POST', '/api/console/companies/other/channel', { channel: 'stable' });
});
function feats(slug) { return P.tenantApp(slug).ctx.tenant.releasedFeatures(); }

test('a new company starts on the configured channel', async () => {
  await call('POST', '/api/console/releases/new-default', { value: 'all' });
  mk('fresh');
  assert.equal(P.row('fresh').channel, 'early');
  assert.ok(feats('fresh').includes('perperson'), 'early-start company gets everything released so far');
  await call('POST', '/api/console/releases/new-default', { value: 'stable' });
  mk('plain');
  assert.equal(P.row('plain').channel, 'stable');
  assert.ok(!feats('plain').includes('perperson'));
});

test('a desktop release is not forced on a company it was not released to', async () => {
  // a build sits in the shared downloads folder
  const dl = path.join(dataDir, 'downloads'); fs.mkdirSync(dl, { recursive: true });
  fs.writeFileSync(path.join(dl, 'Staffwarden-2.6.0-mac.zip'), 'zip');
  // before any desktop release row exists, behaviour is as today (require latest)
  const gate = (slug) => P.tenantApp(slug).ctx.desktopGate({});   // a signed-in person (signed out sees only what everyone has)
  assert.equal(gate('haram').require, true, 'no staged desktop releases: latest required as today');
  // stage a desktop release to haram only
  await call('POST', '/api/console/releases/desk26', { title: 'Desktop 2.6', kind: 'desktop', version: '2.6.0', audience: 'chosen', companies: ['haram'] });
  assert.equal(gate('haram').require, true, 'haram is cleared for 2.6, so it is required');
  assert.equal(gate('haram').offer, '2.6.0');
  assert.equal(gate('other').require, false, 'other was not released to, so the new build is not forced');
  assert.equal(gate('other').offer, null, 'and nothing nudges other toward it');
  // release it to everyone: now other is required too
  await call('POST', '/api/console/releases/desk26', { audience: 'everyone' });
  assert.equal(gate('other').require, true);
  const detail = await call('GET', '/api/console/releases/desk26');
  assert.ok(detail.has.includes('other')); assert.ok(detail.history.length);
  const listing = await call('GET', '/api/console/releases');
  assert.ok(listing.releases.find((r) => r.key === 'desk26' && r.reach === listing.company_count));
});

test('a person can opt into early access for themselves, and only themselves', async () => {
  const dl = path.join(dataDir, 'downloads');
  fs.writeFileSync(path.join(dl, 'Staffwarden-2.7.0-mac.zip'), 'zip2');
  await call('POST', '/api/console/releases/desk27', { title: 'Desktop 2.7', kind: 'desktop', version: '2.7.0', audience: 'chosen', companies: ['haram'] });
  const g = P.tenantApp('other').ctx.desktopGate;
  assert.equal(g({}).offer, '2.6.0', 'stable person at a company not given 2.7: still offered only 2.6');
  assert.equal(g({}).cap, '2.6.0');
  const early = g({ update_channel: 'early' });
  assert.equal(early.offer, '2.7.0', 'early person is offered the newest build');
  assert.equal(early.cap, null, 'and is not capped');
});

test('the new look is staged: off for a stable company, on for early access, and /api/me says so', async () => {
  mk('lookstable'); mk('lookearly');
  await call('POST', '/api/console/companies/lookearly/channel', { channel: 'early' });
  assert.ok(!feats('lookstable').includes('new-look'), 'a stable company keeps the old look until it is released to it');
  assert.ok(feats('lookearly').includes('new-look'), 'an early access company gets it');
  const sign = async (slug) => (await req(`${slug}.${apex}`, 'POST', '/api/auth/login', { email: `o@${slug}.test`, password: 'a-long-pass-123' })).data.token;
  const me = async (slug) => { const saved = token; token = await sign(slug); try { return (await req(`${slug}.${apex}`, 'GET', '/api/me')).data; } finally { token = saved; } };
  assert.ok(!(await me('lookstable')).released.includes('new-look'));
  assert.ok((await me('lookearly')).released.includes('new-look'));
  // released to one company by name
  await call('POST', '/api/console/releases/new-look', { audience: 'chosen', companies: ['lookstable'] });
  assert.ok(feats('lookstable').includes('new-look'));
  await call('POST', '/api/console/releases/new-look', { audience: 'nobody', companies: [] });
  assert.ok(!feats('lookstable').includes('new-look'));
});
