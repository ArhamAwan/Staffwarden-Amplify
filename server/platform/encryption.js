'use strict';
// The console's Encryption page: whether screenshots are encrypted, how far the older ones have got, and the
// master key's backup checklist. Securing the older screenshots only starts once both backup copies of the
// key are confirmed, because losing the key loses every encrypted screenshot.
const crypto = require('node:crypto');
const { createVault } = require('../lib/shotcrypt');

const SPEEDS = { gentle: 4, normal: 20, fast: 80 };   // screenshots secured on each pass (a pass every 2 seconds)

function mountEncryption({ on, consoleUser, store, iso, need, HttpError, slugs, tenantApp, keys, log, opts = {} }) {
  const get = (k, d) => { const r = store.prepare('SELECT value FROM kv WHERE key = ?').get(k); if (!r) return d; try { return JSON.parse(r.value); } catch { return d; } };
  const put = (k, v) => store.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));

  // One company's numbers, kept for a short while (counting means looking at every file's first bytes).
  const cache = new Map();
  function stats(slug, fresh) {
    const hit = cache.get(slug);
    if (hit && !fresh && Date.now() - hit.at < 20000) return hit.s;
    const app = tenantApp(slug);
    const s = app ? app.shotStats() : { total: 0, secured: 0, bytes: 0 };
    cache.set(slug, { at: Date.now(), s });
    return s;
  }
  const names = () => new Map(store.prepare("SELECT slug, name FROM companies WHERE status != 'deleted'").all().map((r) => [r.slug, r.name]));

  // Makes sure a file written now is encrypted and opens again: a quick end-to-end check anyone can ask for.
  function selfTest() {
    let ok = true, detail = 'Sample decrypted and matched';
    try {
      const v = createVault({ masters: keys.masters, current: keys.current, scope: 'self-test' });
      const sample = crypto.randomBytes(2048);
      if (!v.decrypt(v.encrypt(sample)).equals(sample)) throw new Error('mismatch');
      const tampered = Buffer.from(v.encrypt(sample)); tampered[tampered.length - 1] ^= 1;
      let rejected = false; try { v.decrypt(tampered); } catch { rejected = true; }
      if (!rejected) throw new Error('a changed file was accepted');
    } catch (e) { ok = false; detail = `Failed: ${e.message}`; }
    const r = { at: iso(), ok, detail };
    put('enc.test', r);
    return r;
  }

  const gate = () => { const b = get('enc.backup', {}); return !!(b.password_manager && b.offline); };
  const state = () => get('enc.backfill', { state: 'idle', speed: 'normal' });

  // One pass: secure a few files, the company with the most left first.
  function tick() {
    const st = state();
    if (st.state !== 'running') return { ran: false };
    if (!gate()) { put('enc.backfill', { ...st, state: 'idle' }); return { ran: false }; }
    const rows = slugs().map((slug) => ({ slug, s: stats(slug, true) })).filter((x) => x.s.total > x.s.secured).sort((a, b) => (b.s.total - b.s.secured) - (a.s.total - a.s.secured));
    if (!rows.length) { put('enc.backfill', { ...st, state: 'done', finished_at: iso() }); return { ran: true, done: 0, finished: true }; }
    let budget = SPEEDS[st.speed] || SPEEDS.normal, done = 0;
    for (const { slug } of rows) {
      if (budget <= 0) break;
      const app = tenantApp(slug); if (!app) continue;
      const r = app.secureShots(budget);
      budget -= r.done; done += r.done; cache.delete(slug);
      if (r.failed) log.error && log.error('encryption', slug, `${r.failed} files could not be secured`);
    }
    return { ran: true, done };
  }
  const timer = setInterval(() => { try { tick(); } catch (e) { log.error && log.error('encryption', e.message); } }, opts.passMs || 2000);
  if (timer.unref) timer.unref();
  const testTimer = setInterval(selfTest, 6 * 3600 * 1000); if (testTimer.unref) testTimer.unref();
  selfTest();

  function page() {
    const n = names();
    const list = slugs().map((slug) => ({ slug, name: n.get(slug) || slug, ...stats(slug) }));
    const total = list.reduce((a, c) => a + c.total, 0), secured = list.reduce((a, c) => a + c.secured, 0);
    const st = state();
    const speed = SPEEDS[st.speed] || SPEEDS.normal;
    const left = total - secured;
    const backup = get('enc.backup', {});
    return {
      on: true, key_id: keys.current, fingerprint: keys.fingerprint,
      test: get('enc.test', null),
      total, secured, left, percent: total ? Math.round((100 * secured) / total) : 100,
      state: st.state, speed: st.speed, eta_min: st.state === 'running' && left ? Math.ceil(left / (speed / 2) / 60) : null,
      can_start: gate(), backup: { stored_on_server: true, password_manager: backup.password_manager || null, offline: backup.offline || null },
      companies: list.filter((c) => c.total).sort((a, b) => (a.secured / (a.total || 1)) - (b.secured / (b.total || 1)) || b.total - a.total),
      company_count: list.length,
    };
  }

  on('GET', '/api/console/encryption', ({ req }) => { consoleUser(req); return page(); });
  on('POST', '/api/console/encryption/test', ({ req }) => { consoleUser(req); return selfTest(); });
  // "I've stored it": the copy in a password manager, and the offline copy. Each is recorded with who and when.
  on('POST', '/api/console/encryption/backup', ({ req, body }) => {
    const who = consoleUser(req);
    const step = body.step;
    need(step === 'password_manager' || step === 'offline', 400, 'step must be password_manager or offline');
    const b = get('enc.backup', {});
    b[step] = body.undo ? null : { by: who, at: iso() };
    put('enc.backup', b);
    // taking a confirmation back stops the sweep: it must not run without both copies
    if (!gate() && state().state === 'running') put('enc.backfill', { ...state(), state: 'idle' });
    return page();
  });
  on('POST', '/api/console/encryption/backfill', ({ req, body }) => {
    consoleUser(req);
    const st = state();
    const speed = body.speed && SPEEDS[body.speed] ? body.speed : st.speed;
    if (body.action === 'start') {
      need(gate(), 400, 'Confirm both copies of the key first: the sweep only starts once the key is safe.');
      put('enc.backfill', { state: 'running', speed, started_at: st.started_at || iso() });
    } else if (body.action === 'pause') put('enc.backfill', { ...st, speed, state: 'paused' });
    else put('enc.backfill', { ...st, speed });
    return page();
  });
  return { tick, selfTest, page };
}

module.exports = { mountEncryption };
