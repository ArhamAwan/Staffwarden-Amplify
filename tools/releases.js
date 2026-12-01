#!/usr/bin/env node
'use strict';
// Desktop releases from the command line, on the server (the same thing the console's Releases page does).
//
//   node tools/releases.js list                      every desktop release and who gets it
//   node tools/releases.js early 0.9.55              a new build: early access only (early companies + people who chose it)
//   node tools/releases.js stable 0.9.55             promote it: everyone is offered it (and required onto it)
//   node tools/releases.js company haramtest early   put one company on early access (or: stable)
//
// The first time `early` runs, the newest build already on the server below it is recorded as the one
// everyone has, so nobody is left without an update to stay on.
// Reads the platform database under DATA_DIR (default /var/lib/workhelm). Changes apply at once; no restart.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA = process.env.DATA_DIR || '/var/lib/workhelm';
const dbFile = path.join(DATA, 'platform', 'platform.db');
const dl = path.join(DATA, 'downloads');
const [cmd, a, b] = process.argv.slice(2);
const die = (m) => { console.error(m); process.exit(1); };
if (!fs.existsSync(dbFile)) die(`No platform database at ${dbFile} (set DATA_DIR)`);
const db = new DatabaseSync(dbFile);
db.exec('PRAGMA busy_timeout = 5000;');

const VER = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const cmp = (x, y) => { const p = String(x).split('.').map(Number), q = String(y).split('.').map(Number); for (let i = 0; i < 3; i++) if ((p[i] || 0) !== (q[i] || 0)) return (p[i] || 0) - (q[i] || 0); return 0; };
const iso = () => new Date().toISOString();
const who = `command line (${process.env.SUDO_USER || process.env.USER || 'server'})`;
const rows = () => db.prepare("SELECT * FROM releases WHERE kind = 'desktop' ORDER BY id").all();
const byKey = (k) => db.prepare('SELECT * FROM releases WHERE key = ?').get(k);
const log = (key, what) => db.prepare('INSERT INTO release_log (release_key, at, who, what) VALUES (?,?,?,?)').run(key, iso(), who, what);
// versions with an installer on the server (current folder and the kept previous ones)
function onServer() {
  const vs = new Set();
  const scan = (d) => { try { for (const f of fs.readdirSync(d)) { const m = /^Staffwarden-.*?(\d{1,4}\.\d{1,4}\.\d{1,4})/.exec(f); if (m && !f.endsWith('.sig')) vs.add(m[1]); } } catch { /* none */ } };
  scan(dl);
  try { for (const v of fs.readdirSync(path.join(dl, 'archive'))) if (VER.test(v)) scan(path.join(dl, 'archive', v)); } catch { /* none */ }
  return [...vs].sort(cmp);
}
function add(v, audience) {
  const key = `desktop-${v}`;
  if (byKey(key)) return false;
  db.prepare('INSERT INTO releases (key, title, note, kind, version, audience, companies, paused, created_at, released_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(key, `Desktop ${v}`, null, 'desktop', v, audience, '[]', 0, iso(), audience === 'nobody' ? null : iso());
  log(key, audience === 'everyone' ? 'recorded as the stable build everyone has' : 'published: early access only');
  return true;
}
const label = (r) => (r.paused ? 'paused' : r.audience === 'everyone' ? 'everyone (stable)' : r.audience === 'chosen' ? `chosen: ${JSON.parse(r.companies || '[]').join(', ') || 'none'} + early access` : 'early access only');

if (cmd === 'list' || !cmd) {
  const rs = rows();
  if (!rs.length) console.log('No desktop releases recorded yet: every app is offered the newest build on the server.');
  for (const r of rs.sort((x, y) => cmp(x.version, y.version))) console.log(`${r.version.padEnd(10)} ${label(r)}`);
  const early = db.prepare("SELECT slug FROM companies WHERE channel = 'early' AND status != 'deleted'").all().map((r) => r.slug);
  console.log(`\nCompanies on early access: ${early.length ? early.join(', ') : 'none'}`);
  console.log(`Installers on the server: ${onServer().join(', ') || 'none'}`);
} else if (cmd === 'early') {
  if (!VER.test(a || '')) die('Usage: releases.js early <version>   e.g. early 0.9.55');
  if (!onServer().includes(a)) console.warn(`Note: no ${a} installer is on the server yet (upload it, or apps can't be offered it).`);
  if (!rows().length) {
    const prev = onServer().filter((v) => cmp(v, a) < 0).pop();
    if (prev) { add(prev, 'everyone'); console.log(`${prev} recorded as the stable build everyone has.`); }
    else console.warn('Note: no older build is on the server, so stable companies are offered nothing until you promote one.');
  }
  console.log(add(a, 'nobody') ? `${a} is out to early access only.` : `${a} was already recorded (${label(byKey(`desktop-${a}`))}).`);
} else if (cmd === 'stable') {
  if (!VER.test(a || '')) die('Usage: releases.js stable <version>   e.g. stable 0.9.55');
  if (!onServer().includes(a)) die(`No ${a} installer is on the server. Upload it first.`);
  const key = `desktop-${a}`;
  if (!add(a, 'everyone')) {
    const r = byKey(key);
    if (r.audience === 'everyone' && !r.paused) { console.log(`${a} is already out to everyone.`); process.exit(0); }
    db.prepare("UPDATE releases SET audience = 'everyone', paused = 0, released_at = COALESCE(released_at, ?) WHERE key = ?").run(iso(), key);
    log(key, 'to everyone');
  }
  console.log(`${a} is now the stable build: every app is offered it, and asked to update before starting the timer.`);
} else if (cmd === 'company') {
  if (!a || !['stable', 'early'].includes(b)) die('Usage: releases.js company <slug> stable|early');
  const r = db.prepare("SELECT slug FROM companies WHERE slug = ? AND status != 'deleted'").get(a);
  if (!r) die(`No company "${a}"`);
  db.prepare('UPDATE companies SET channel = ? WHERE slug = ?').run(b, a);
  console.log(`${a} is on ${b === 'early' ? 'early access' : 'stable'}.`);
} else die('Commands: list | early <version> | stable <version> | company <slug> stable|early');
