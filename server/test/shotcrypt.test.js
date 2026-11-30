'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { makeEnv, PNG, MIN } = require('./helpers');
const { createVault, loadMasterKey, isEncrypted } = require('../lib/shotcrypt');

const vaultFor = (scope, key = crypto.randomBytes(32), id = 'k1') => createVault({ masters: { [id]: key }, current: id, scope });

test('a screenshot round-trips and the file is not an image', () => {
  const v = vaultFor('acme');
  const enc = v.encrypt(PNG);
  assert.ok(isEncrypted(enc));
  assert.notEqual(enc.subarray(0, 4).toString('hex'), '89504e47');
  assert.ok(!enc.includes(PNG.subarray(0, 8)));
  assert.deepEqual(v.decrypt(enc), PNG);
  assert.notDeepEqual(v.encrypt(PNG), enc, 'a fresh key and IV every time');
});

test('a changed byte, the wrong key or another company fail closed', () => {
  const key = crypto.randomBytes(32);
  const v = vaultFor('acme', key);
  const enc = v.encrypt(PNG);
  const bad = Buffer.from(enc); bad[bad.length - 1] ^= 1;
  assert.throws(() => v.decrypt(bad));
  const bad2 = Buffer.from(enc); bad2[bad2.length - 20] ^= 1;
  assert.throws(() => v.decrypt(bad2));
  assert.throws(() => vaultFor('acme').decrypt(enc), 'another key');
  assert.throws(() => vaultFor('other', key).decrypt(enc), 'a file moved to another company');
  assert.deepEqual(vaultFor('acme', key).decrypt(enc), PNG);
});

test('older plaintext passes through open(), encrypted opens, and a missing key id throws', () => {
  const key = crypto.randomBytes(32);
  const v = vaultFor('acme', key);
  assert.deepEqual(v.open(PNG), PNG);
  assert.deepEqual(v.open(v.encrypt(PNG)), PNG);
  const rotated = createVault({ masters: { k2: crypto.randomBytes(32) }, current: 'k2', scope: 'acme' });
  assert.throws(() => rotated.open(v.encrypt(PNG)), /not available/);
  const both = createVault({ masters: { k1: key, k2: crypto.randomBytes(32) }, current: 'k2', scope: 'acme' });
  assert.deepEqual(both.open(v.encrypt(PNG)), PNG, 'files from the earlier key still open after a new key is added');
});

test('production refuses to start without a key; development makes its own', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sk-'));
  assert.throws(() => loadMasterKey({}, { dataDir: dir, production: true }), /SCREENSHOT_MASTER_KEY/);
  assert.throws(() => loadMasterKey({ SCREENSHOT_MASTER_KEY: 'short' }, { dataDir: dir, production: true }), /32 bytes/);
  const k = crypto.randomBytes(32);
  assert.equal(loadMasterKey({ SCREENSHOT_MASTER_KEY: k.toString('hex') }, { dataDir: dir, production: true }).fingerprint.length, 14);
  const a = loadMasterKey({}, { dataDir: dir, production: false }), b = loadMasterKey({}, { dataDir: dir, production: false });
  assert.deepEqual(a.key, b.key);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('uploads are encrypted on disk and still served; old files are secured by the sweep', async () => {
  const env = await makeEnv();
  try {
    const { ok, api, tokens, person, app, advance } = env;
    await person('ann', 'Ann');
    await ok('POST', '/api/timer/start', { token: tokens.ann, body: {} });
    advance(5 * MIN);
    const r = await env.shot('ann'); assert.equal(r.status, 200, JSON.stringify(r.data));
    const dir = path.join(app.cfg.dataDir, 'screenshots');
    const files = fs.readdirSync(dir).filter((f) => !f.startsWith('.'));
    assert.ok(files.length >= 1);
    for (const f of files) assert.ok(isEncrypted(fs.readFileSync(path.join(dir, f))), `${f} is encrypted on disk`);
    const img = await api('GET', `/api/screenshots/${r.data.id}/image`, { token: tokens.owner, raw: true });
    assert.equal(img.status, 200);
    assert.deepEqual(img.data, PNG, 'the viewer gets the original picture');

    // an older plaintext file: still served, then secured by the sweep without changing what is served
    const old = path.join(dir, 'old-plain.png'); fs.writeFileSync(old, PNG);
    app.ctx.db.prepare('INSERT INTO screenshots (user_id, slot_start, taken_at, file) SELECT user_id, slot_start, taken_at, ? FROM screenshots LIMIT 1').run('old-plain.png');
    const oldId = app.ctx.db.prepare("SELECT id FROM screenshots WHERE file = 'old-plain.png'").get().id;
    assert.deepEqual((await api('GET', `/api/screenshots/${oldId}/image`, { token: tokens.owner, raw: true })).data, PNG);
    const before = app.shotStats(); assert.equal(before.secured, before.total - 1);
    assert.equal(app.secureShots(10).done, 1);
    assert.ok(isEncrypted(fs.readFileSync(old)));
    const after = app.shotStats(); assert.equal(after.secured, after.total);
    assert.deepEqual((await api('GET', `/api/screenshots/${oldId}/image`, { token: tokens.owner, raw: true })).data, PNG);
    // the owner's Settings shows it
    const st = await ok('GET', '/api/admin/storage', { token: tokens.owner });
    assert.deepEqual(st.encryption, { on: true, secured: after.total, total: after.total });
    // purge still removes encrypted files
    app.purgeOld(-1);
    assert.equal(fs.readdirSync(dir).filter((f) => !f.startsWith('.')).length, 0);
  } finally { await env.close(); }
});
