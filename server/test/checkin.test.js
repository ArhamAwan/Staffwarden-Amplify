'use strict';
// Check in and check out (a company rule): off by default and nothing changes; on, staff check in and out
// themselves, attendance (present, late, absent) follows the check-in and not the timer, a check-out not
// pressed is made at the end of the shift, "only at the office" refuses a check-in away from the office
// network but not on a remote day, and a manager can add a missed check-in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, T0, MIN } = require('./helpers');

const OFFICE = '203.0.113.7', HOME = '198.51.100.20';
const FRI = '2026-10-23';   // T0 is 9:00 on this Friday in Pakistan, the start of the default shift

function caller(env) {
  return async (method, url, { token, body, ip } = {}) => {
    const res = await fetch(env.base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}
async function setup() {
  const bag = {};
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  const call = caller(env), t = env.tokens;
  await env.person('mona', 'Mona Manager', { role: 'manager' });
  const alice = await env.person('alice', 'Alice');
  const bob = await env.person('bob', 'Bob');
  const att = (id, day = FRI) => {
    const c = env.app.ctx.calc, u = env.app.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return c.attendanceFor(u, day, c.computeDay(u, day), c.loadCalendar([id], day, day));
  };
  return { env, call, t, bag, alice, bob, att };
}

test('off by default: no check-in, and attendance still comes from the timer', async () => {
  const { env, call, t, alice, att } = await setup();
  try {
    assert.equal((await call('GET', '/api/checkin', { token: t.alice })).data.on, false);
    assert.equal((await call('POST', '/api/checkin/in', { token: t.alice })).status, 409);
    env.advance(3 * MIN);
    await env.ok('POST', '/api/timer/start', { token: t.alice, body: {} });
    const a = att(alice.id);
    assert.equal(a.status, 'present');
    assert.equal(a.by_check_in, undefined);
  } finally { await env.close(); }
});

test('on: attendance follows the check-in; late after the grace; the timer alone is not being there', async () => {
  const { env, call, t, bag, alice, bob, att } = await setup();
  try {
    bag.check_in = true;
    const me = await env.ok('GET', '/api/me', { token: t.alice });
    assert.equal(me.capabilities.check_in, true);
    const mgr = await env.ok('GET', '/api/me', { token: t.mona });
    assert.equal(mgr.capabilities.check_in, false, 'a manager isn’t asked to check in');
    assert.equal(mgr.staff_rules.check_in, true);
    // Bob's timer runs from 9:00, but he never checks in
    await env.ok('POST', '/api/timer/start', { token: t.bob, body: {} });
    env.advance(4 * MIN);
    const st = await env.ok('POST', '/api/checkin/in', { token: t.alice });
    assert.equal(st.check_in.via, 'anywhere');
    assert.ok(st.check_in.in_at);
    assert.equal((await call('POST', '/api/checkin/in', { token: t.alice })).status, 409, 'once a day');
    let a = att(alice.id);
    assert.equal(a.status, 'present', '4 minutes in is inside the grace');
    assert.equal(a.first_in, st.check_in.in_at);
    // an hour later Bob is still not checked in: his timer doesn't count as being there
    env.advance(60 * MIN);
    const b = att(bob.id);
    assert.equal(b.status, 'not_started');
    assert.equal(b.worked_no_check_in, true);
    await env.ok('POST', '/api/checkin/in', { token: t.bob });
    assert.equal(att(bob.id).status, 'late');
    assert.ok(att(bob.id).late_by_min >= 60);
    // Alice checks out; can't twice
    const out = await env.ok('POST', '/api/checkin/out', { token: t.alice });
    assert.ok(out.check_in.out_at);
    assert.equal(out.check_in.out_auto, false);
    assert.equal((await call('POST', '/api/checkin/out', { token: t.alice })).status, 409);
    // Bob forgets: once the shift is over he's checked out at its end, by itself
    env.set(T0 + 9 * 60 * MIN + 5 * MIN);
    const bob2 = att(bob.id);
    assert.equal(bob2.check_in.out_auto, true);
    assert.equal(bob2.last_out, bob2.check_in.shift_end);
  } finally { await env.close(); }
});

test('only at the office: refused away from the office network, fine on a remote day; a manager adds a missed one', async () => {
  const { env, call, t, bag, alice, bob, att } = await setup();
  try {
    const loc = await call('POST', '/api/geofence/locations', { token: t.owner, ip: OFFICE, body: { name: 'Main office', add_my_network: true } });
    assert.equal(loc.status, 200, JSON.stringify(loc.data));
    bag.check_in = true; bag.check_in_office = true;
    const home = await call('GET', '/api/checkin', { token: t.alice, ip: HOME });
    assert.equal(home.data.can_check_in, false);
    assert.match(home.data.where.place, /Main office/);
    assert.match(home.data.outside_text, /office network/);
    assert.equal((await call('POST', '/api/checkin/in', { token: t.alice, ip: HOME })).status, 403);
    const ok = await call('POST', '/api/checkin/in', { token: t.alice, ip: OFFICE });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.check_in.via, 'office');
    assert.equal(ok.data.check_in.place, 'Main office');
    // a remote worker checks in anywhere, marked remote
    env.app.db.prepare("UPDATE users SET work_mode = 'remote' WHERE id = ?").run(bob.id);
    const r = await call('POST', '/api/checkin/in', { token: t.bob, ip: HOME });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.check_in.via, 'remote');
    // a manager adds a check-in for a day someone missed; not for themselves; staff can't
    const thu = '2026-10-26';   // the Monday after: Alice never checked in
    env.set(T0 + 3 * 24 * 60 * MIN + 2 * 60 * MIN);
    assert.equal(att(alice.id, thu).status, 'not_started');
    assert.equal((await call('POST', '/api/checkin/set', { token: t.alice, body: { user_id: bob.id, day: thu, in: '09:02' } })).status, 403);
    const add = await call('POST', '/api/checkin/set', { token: t.owner, body: { user_id: alice.id, day: thu, in: '09:02', out: '10:30' } });
    assert.equal(add.status, 200, JSON.stringify(add.data));
    const a = att(alice.id, thu);
    assert.equal(a.status, 'present');
    assert.equal(a.check_in.added_by, 'Owner');
    assert.equal(a.check_in.out_auto, false);
    assert.equal((await call('POST', '/api/checkin/set', { token: t.owner, body: { user_id: alice.id, day: thu, in: '18:00', out: '09:00' } })).status, 400);
    assert.equal((await call('DELETE', `/api/checkin/set?user_id=${alice.id}&day=${thu}`, { token: t.owner })).status, 200);
    assert.equal(att(alice.id, thu).status, 'not_started');
  } finally { await env.close(); }
});

test('a company database at version 46 from the other build (no attendance_marks) gets the table', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { openDb } = require('../db');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-v46-'));
  const file = path.join(dir, 'co.db');
  openDb(file).close();
  const raw = new DatabaseSync(file);
  raw.exec('DROP TABLE attendance_marks'); raw.exec('CREATE TABLE attendance_log (id INTEGER PRIMARY KEY)'); raw.exec('PRAGMA user_version = 46'); raw.close();
  const db = openDb(file);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 47);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'attendance_marks'").get());
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
