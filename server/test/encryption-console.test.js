'use strict';
// The console's Encryption page: the sweep only starts once the key is backed up twice, it secures every
// company's older screenshots, and one company's files never open under another company's key.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createPlatform } = require('../platform');
const { createMailer } = require('../platform/mail');
const { isEncrypted } = require('../lib/shotcrypt');
const { hashPassword } = require('../auth');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const apex = 'sw.test';
let P, port, dataDir, token;
const mailer = createMailer({ smtpConfig: null, base: 'http://localhost', store: { prepare: () => ({ run() {} }) }, log: { error() {} } });

function req(host, method, url, { body, token: tk } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { Host: host, 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString(); let json = null; try { json = JSON.parse(text); } catch { /* html */ } resolve({ status: res.statusCode, data: json, text }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const call = async (method, url, body, expect = 200) => { const r = await req(`admin.${apex}`, method, url, { body, token }); assert.equal(r.status, expect, `${method} ${url} -> ${r.status} ${r.text}`); return r.data; };

test.before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-enc-'));
  P = createPlatform({ dataDir, baseDomain: apex, scheme: 'http', mailer, adminEmails: 'boss@staffwarden.test', webDir: path.join(__dirname, '..', '..', 'web'), log: { error() {} }, encryptPassMs: 25, limitScale: 50, seatDelayMs: 0, signupMode: 'open' });
  await new Promise((r) => P.server.listen(0, r));
  port = P.server.address().port;
  for (const [slug, name] of [['alpha', 'Alpha Travel'], ['beta', 'Beta Dental']]) P.createCompany({ slug, name, country: 'US', owner: { email: `o@${slug}.test`, name: 'Owner', ...hashPassword('a-long-pass-123') } });
  await req(`admin.${apex}`, 'POST', '/api/console/code', { body: { email: 'boss@staffwarden.test' } });
  await new Promise((r) => setTimeout(r, 30));
  const code = [...mailer.outbox].reverse().find((m) => m.kind === 'console_code').data.code.replace(/\D/g, '');
  token = (await req(`admin.${apex}`, 'POST', '/api/console/login', { body: { email: 'boss@staffwarden.test', code } })).data.token;
});
test.after(async () => { await new Promise((r) => P.server.close(r)); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('the sweep waits for both key copies, then secures every company, and a file does not open under another company', async () => {
  // older plaintext screenshots in two companies
  const dirs = {};
  for (const slug of ['alpha', 'beta']) {
    const app = P.tenantApp(slug); dirs[slug] = path.join(app.cfg.dataDir, 'screenshots');
    for (let i = 0; i < 7; i++) fs.writeFileSync(path.join(dirs[slug], `old${i}.png`), PNG);
  }
  const page = await call('GET', '/api/console/encryption');
  assert.equal(page.on, true); assert.equal(page.total, 14); assert.equal(page.secured, 0); assert.match(page.fingerprint, /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.equal(page.test.ok, true); assert.equal(page.can_start, false);
  assert.equal(page.backup.stored_on_server, true);

  // without both copies confirmed it refuses
  await call('POST', '/api/console/encryption/backfill', { action: 'start' }, 400);
  await call('POST', '/api/console/encryption/backup', { step: 'password_manager' });
  await call('POST', '/api/console/encryption/backfill', { action: 'start' }, 400);
  await call('POST', '/api/console/encryption/backup', { step: 'nonsense' }, 400);
  const withBoth = await call('POST', '/api/console/encryption/backup', { step: 'offline' });
  assert.equal(withBoth.can_start, true); assert.equal(withBoth.backup.offline.by, 'boss@staffwarden.test');
  await call('POST', '/api/console/encryption/backfill', { action: 'start', speed: 'fast' });
  for (let i = 0; i < 80; i++) { const p = await call('GET', '/api/console/encryption'); if (p.secured === 14) break; await new Promise((r) => setTimeout(r, 50)); }
  const done = await call('GET', '/api/console/encryption');
  assert.equal(done.secured, 14); assert.equal(done.percent, 100);
  for (const slug of ['alpha', 'beta']) for (const f of fs.readdirSync(dirs[slug])) assert.ok(isEncrypted(fs.readFileSync(path.join(dirs[slug], f))), `${slug}/${f}`);

  // alpha's encrypted file, put in beta's folder, does not open there
  const moved = fs.readFileSync(path.join(dirs.alpha, 'old0.png'));
  assert.throws(() => P.tenantApp('beta').ctx.vault.open(moved));
  assert.deepEqual(P.tenantApp('alpha').ctx.vault.open(moved), PNG);

  // taking a confirmation back stops a running sweep from starting again
  const undone = await call('POST', '/api/console/encryption/backup', { step: 'offline', undo: true });
  assert.equal(undone.can_start, false);
  await call('POST', '/api/console/encryption/backfill', { action: 'start' }, 400);
  assert.equal((await req(`admin.${apex}`, 'GET', '/api/console/encryption')).status, 401, 'console sign-in required');
});
