'use strict';
// Encryption at rest for screenshots. AES-256-GCM, a random key for every file, that key wrapped by a key
// made from the master key and the company, so a file moved to another company will not open.
//
// File layout (everything after the magic is covered by the GCM tags):
//   'SWE1' | version(1) | keyIdLen(1) | keyId | wrapIv(12) | wrappedKey(32) | wrapTag(16) | iv(12) | tag(16) | ciphertext
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAGIC = Buffer.from('SWE1');
const VERSION = 1;
const HEAD_MIN = MAGIC.length + 2;

const isEncrypted = (buf) => buf.length > HEAD_MIN && buf.subarray(0, 4).equals(MAGIC);

// The master key: 32 random bytes, as base64 or hex, in SCREENSHOT_MASTER_KEY. Never in git or a package.
function parseKey(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const b = /^[0-9a-f]{64}$/i.test(t) ? Buffer.from(t, 'hex') : Buffer.from(t, 'base64');
  return b.length === 32 ? b : null;
}

// A short fingerprint to write next to each backup copy of the key: it identifies the key without revealing it.
function fingerprint(key) {
  const h = crypto.createHash('sha256').update('staffwarden-key-fingerprint').update(key).digest('hex').slice(0, 12).toUpperCase();
  return `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`;
}

// The key a server runs with. In production it must be set (the server refuses to start without it, rather than
// quietly saving plaintext). Elsewhere a random key is kept beside the data so development and tests just work.
function loadMasterKey(env, { dataDir, production }) {
  const fromEnv = parseKey(env.SCREENSHOT_MASTER_KEY);
  if (env.SCREENSHOT_MASTER_KEY && !fromEnv) throw new Error('SCREENSHOT_MASTER_KEY must be 32 bytes, as 64 hex characters or base64.');
  const id = String(env.SCREENSHOT_KEY_ID || 'k1').replace(/[^\w.-]/g, '').slice(0, 24) || 'k1';
  if (fromEnv) return { key: fromEnv, id, fingerprint: fingerprint(fromEnv), source: 'env' };
  if (production) throw new Error('Set SCREENSHOT_MASTER_KEY (32 random bytes, base64 or hex) before starting in production. Without it, screenshots cannot be encrypted.');
  const file = path.join(dataDir, '.dev-screenshot-key');
  let key = null;
  try { key = parseKey(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  if (!key) { key = crypto.randomBytes(32); fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, key.toString('base64'), { mode: 0o600 }); }
  return { key, id, fingerprint: fingerprint(key), source: 'dev-file' };
}

// A vault for one company. `masters` maps key id -> key so files written under an earlier key still open.
function createVault({ masters, current, scope }) {
  const wrapKeys = new Map();
  const wrapKey = (id) => {
    if (!wrapKeys.has(id)) {
      const m = masters[id];
      if (!m) throw new Error(`Screenshot key ${id} is not available`);
      wrapKeys.set(id, Buffer.from(crypto.hkdfSync('sha256', m, Buffer.from('staffwarden-screenshots-v1'), Buffer.from(`company:${scope}`), 32)));
    }
    return wrapKeys.get(id);
  };
  const aad = (id) => Buffer.concat([MAGIC, Buffer.from([VERSION]), Buffer.from(`${scope}|${id}`)]);

  function encrypt(plain) {
    const id = current, idb = Buffer.from(id);
    const dek = crypto.randomBytes(32), wrapIv = crypto.randomBytes(12), iv = crypto.randomBytes(12);
    const w = crypto.createCipheriv('aes-256-gcm', wrapKey(id), wrapIv); w.setAAD(aad(id));
    const wrapped = Buffer.concat([w.update(dek), w.final()]), wrapTag = w.getAuthTag();
    const c = crypto.createCipheriv('aes-256-gcm', dek, iv); c.setAAD(aad(id));
    const body = Buffer.concat([c.update(plain), c.final()]), tag = c.getAuthTag();
    return Buffer.concat([MAGIC, Buffer.from([VERSION, idb.length]), idb, wrapIv, wrapped, wrapTag, iv, tag, body]);
  }
  function decrypt(buf) {
    if (!isEncrypted(buf)) throw new Error('Not an encrypted screenshot');
    if (buf[4] !== VERSION) throw new Error('Unknown screenshot format');
    const n = buf[5];
    let o = 6;
    const id = buf.subarray(o, o + n).toString(); o += n;
    const wrapIv = buf.subarray(o, o + 12); o += 12;
    const wrapped = buf.subarray(o, o + 32); o += 32;
    const wrapTag = buf.subarray(o, o + 16); o += 16;
    const iv = buf.subarray(o, o + 12); o += 12;
    const tag = buf.subarray(o, o + 16); o += 16;
    const body = buf.subarray(o);
    const w = crypto.createDecipheriv('aes-256-gcm', wrapKey(id), wrapIv); w.setAAD(aad(id)); w.setAuthTag(wrapTag);
    const dek = Buffer.concat([w.update(wrapped), w.final()]);
    const d = crypto.createDecipheriv('aes-256-gcm', dek, iv); d.setAAD(aad(id)); d.setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]);
  }
  // What a reader gets from a file on disk: encrypted ones are opened, older plaintext ones pass through.
  const open = (buf) => (isEncrypted(buf) ? decrypt(buf) : buf);
  return { encrypt, decrypt, open, isEncrypted, current };
}

module.exports = { createVault, loadMasterKey, parseKey, fingerprint, isEncrypted };
