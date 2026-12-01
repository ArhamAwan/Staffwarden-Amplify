'use strict';
// Early first, stable later: a newly published desktop build reaches early access only (companies on early
// access, and people who chose it); everyone else keeps being offered the build released to everyone, served
// from the archive, until the new one is promoted.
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
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-early-'));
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

const raw = (host, url) => new Promise((resolve, reject) => { http.get({ host: '127.0.0.1', port, path: url, headers: { Host: host } }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); }).on('error', reject); });

test('a new build goes to early access first; everyone else keeps the stable one until it is promoted', async () => {
  const dl = path.join(dataDir, 'downloads');
  fs.mkdirSync(path.join(dl, 'archive', '2.9.0'), { recursive: true });
  fs.writeFileSync(path.join(dl, 'Staffwarden-3.0.0-mac-arm.zip'), 'new');
  fs.writeFileSync(path.join(dl, 'archive', '2.9.0', 'Staffwarden-2.9.0-mac-arm.zip'), 'old');
  const ctx = (s) => P.tenantApp(s).ctx;
  const latestFor = (s, u) => ctx(s).latestApp('darwin', 'arm64', ctx(s).desktopGate(u).cap);
  assert.equal(latestFor('other', {}).version, '3.0.0', 'before any staging: newest for everyone, as today');

  // publishing 3.0.0 (replacing 2.9.0) records it for early access and 2.9.0 as everyone's
  ctx('other').tenant.recordBuild('3.0.0', '2.9.0', 'dev');
  const rel = await call('GET', '/api/console/releases');
  assert.equal(rel.releases.find((r) => r.key === 'desktop-3.0.0').audience, 'nobody');
  assert.equal(rel.releases.find((r) => r.key === 'desktop-2.9.0').audience, 'everyone');

  const stable = latestFor('other', {});
  assert.equal(stable.version, '2.9.0', 'a stable person is offered the stable build');
  assert.match(stable.url, /\/downloads\/archive\/2\.9\.0\/Staffwarden-2\.9\.0-mac-arm\.zip$/);
  assert.equal(stable.file, 'Staffwarden-2.9.0-mac-arm.zip', 'the signed name, which the app checks');
  assert.equal(ctx('other').desktopGate({}).require, false, 'and is never forced onto 3.0.0');
  assert.equal(latestFor('other', { update_channel: 'early' }).version, '3.0.0', 'a person who chose early access gets 3.0.0');

  await call('POST', '/api/console/companies/haram/channel', { channel: 'early' });
  assert.equal(latestFor('haram', {}).version, '3.0.0', 'a company on early access gets 3.0.0');
  // over HTTP, at each company's own address (how the desktop app asks)
  const at = async (slug) => (await req(`${slug}.${apex}`, 'GET', '/api/app/latest?platform=darwin&arch=arm64')).data.version;
  const saved = token; token = null;
  assert.equal(await at('haram'), '3.0.0', 'the early-access company is offered the early build at its own address');
  assert.equal(await at('other'), '2.9.0', 'a stable company is offered the stable build');
  token = saved;

  // the public download buttons (signed out) offer the stable build, and the archived file is served
  const pub = await req(`other.${apex}`, 'GET', '/api/downloads');
  assert.equal(pub.data[0].file, 'archive/2.9.0/Staffwarden-2.9.0-mac-arm.zip');
  assert.equal((await raw(`other.${apex}`, '/downloads/archive/2.9.0/Staffwarden-2.9.0-mac-arm.zip')).body, 'old');
  assert.equal((await raw(`other.${apex}`, '/downloads/archive/2.9.0/..%2F..%2Fstore.db')).status, 404);
  assert.equal((await raw(`other.${apex}`, '/downloads/archive/x/Staffwarden-2.9.0-mac-arm.zip')).status, 404);

  // promote: everyone gets 3.0.0
  await call('POST', '/api/console/releases/desktop-3.0.0', { audience: 'everyone' });
  assert.equal(latestFor('other', {}).version, '3.0.0');
  assert.equal(ctx('other').desktopGate({}).require, true);
  assert.equal((await req(`other.${apex}`, 'GET', '/api/downloads')).data[0].file, 'Staffwarden-3.0.0-mac-arm.zip');
});
