'use strict';
// Break grace (early access): a break taken at the scheduled break time gets 15 minutes after it ends; the
// server puts the timer back on work at that moment if the app didn't (asleep, offline). Only where the
// feature is released (early-access company, or a person who chose early access), only for staff, and only
// for a break that began at the scheduled time.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, MIN } = require('./helpers');

// 09:00 PKT on Friday; the company break is 13:00 to 14:00 PKT
const at = (h, m = 0, s = 0) => Date.UTC(2026, 9, 23, h - 5, m, s);

test('a break at the scheduled time ends 15 minutes after it, only where released and only for staff', async () => {
  const released = [];
  const tenant = { slug: 'co', allows: () => true, capabilities: () => ({}), releasedFeatures: () => released, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, api, tokens, person, set, app } = env;
    await ok('PUT', '/api/settings', { token: tokens.owner, body: { break_start: '13:00', break_end: '14:00' } });
    await person('emp', 'Eli', { team_id: null });
    await person('two', 'Tia', { team_id: null });
    await person('mgr', 'Mia', { role: 'manager' });
    const sweep = () => app.ctx.breakGrace.sweep();
    const openPause = async (tok) => { const me = await ok('GET', '/api/me', { token: tok }); return app.db.prepare('SELECT p.* FROM pauses p WHERE p.user_id = ? ORDER BY id DESC LIMIT 1').get(me.id); };

    // not released yet: nothing in /api/me, and a long break stays a break
    assert.equal((await ok('GET', '/api/me', { token: tokens.emp })).break_grace, null);
    set(at(12, 0));
    for (const k of ['emp', 'two', 'mgr']) await ok('POST', '/api/timer/start', { token: tokens[k], body: {} });
    set(at(13, 2));
    await ok('POST', '/api/timer/pause', { token: tokens.emp, body: { reason: 'lunch' } });
    set(at(14, 30)); sweep();
    assert.equal((await openPause(tokens.emp)).ended_at, null, 'not released: untouched');
    await ok('POST', '/api/timer/resume', { token: tokens.emp, body: {} });

    // released (early access): staff are told, managers are not
    released.push('break-grace');
    assert.deepEqual((await ok('GET', '/api/me', { token: tokens.emp })).break_grace, { minutes: 15, early_min: 10, manual: true, scheduled: false });
    assert.equal((await ok('GET', '/api/me', { token: tokens.mgr })).break_grace, null, 'a manager’s own timer is never moved');
  } finally { await env.close(); }
});

test('the server ends an overrun break at the end of the grace, with a note, and leaves other breaks alone', async () => {
  const released = ['break-grace'];
  const tenant = { slug: 'co', allows: () => true, capabilities: () => ({}), releasedFeatures: () => released, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ start: at(12, 0), app: { tenant } });
  try {
    const { ok, tokens, person, set, app } = env;
    await ok('PUT', '/api/settings', { token: tokens.owner, body: { break_start: '13:00', break_end: '14:00' } });
    const eli = await person('emp', 'Eli', { team_id: null });
    const tia = await person('two', 'Tia', { team_id: null });
    const mia = await person('mgr', 'Mia', { role: 'manager' });
    const sweep = () => app.ctx.breakGrace.sweep();
    const lastPause = (id) => app.db.prepare('SELECT * FROM pauses WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(id);
    for (const k of ['emp', 'two', 'mgr']) await ok('POST', '/api/timer/start', { token: tokens[k], body: {} });

    // Eli: a break 5 minutes before the scheduled one still counts as it. Tia: a break at 11:xx doesn't.
    set(at(12, 55)); await ok('POST', '/api/timer/pause', { token: tokens.emp, body: { reason: 'lunch' } });
    set(at(12, 56)); await ok('POST', '/api/timer/pause', { token: tokens.mgr, body: { reason: 'lunch' } });
    set(at(12, 40)); await ok('POST', '/api/timer/pause', { token: tokens.two, body: { reason: 'break', at: new Date(at(12, 40)).toISOString() } });

    // inside the grace, and in the 2 minutes the app is given to do it itself: nothing yet
    set(at(14, 10)); assert.equal(sweep(), 0);
    set(at(14, 16)); assert.equal(sweep(), 0, 'the app gets the first couple of minutes');
    // then the server does it, dated exactly at the end of the grace
    set(at(14, 18)); assert.equal(sweep(), 1);
    assert.equal(lastPause(eli.id).ended_at, new Date(at(14, 15)).toISOString());
    assert.equal(lastPause(mia.id).ended_at, null, 'a manager’s break is never ended');
    assert.equal(lastPause(tia.id).ended_at, null, 'a break before the scheduled time is not this break');
    const note = app.db.prepare("SELECT * FROM notifications WHERE user_id = ? AND kind = 'break_over'").get(eli.id);
    assert.ok(note, 'a note in the bell');
    assert.match(note.body, /ended at 2:00 PM\. 15 minutes later your timer went back to work by itself/);
    // the app's own resume, sent late, is harmless
    const r = await ok('POST', '/api/timer/resume', { token: tokens.emp, body: { at: new Date(at(14, 15)).toISOString() } });
    assert.equal(r.already, true);
    // running again: the day counts the break as 12:55 to 14:15
    const day = app.ctx.calc.computeDay(app.db.prepare('SELECT * FROM users WHERE id = ?').get(eli.id), '2026-10-23', { detail: true });
    assert.equal(Math.round(day.break_secs / 60), 80);
    assert.equal(sweep(), 0, 'once only');
  } finally { await env.close(); }
});

test('a person who chose early access in their own app gets it before their company does', async () => {
  const tenant = { slug: 'co', allows: () => true, capabilities: () => ({}), releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ start: at(12, 0), app: { tenant } });
  try {
    const { ok, tokens, person } = env;
    await ok('PUT', '/api/settings', { token: tokens.owner, body: { break_start: '13:00', break_end: '14:00' } });
    await person('emp', 'Eli', { team_id: null });
    assert.equal((await ok('GET', '/api/me', { token: tokens.emp })).break_grace, null);
    await ok('POST', '/api/me/update-channel', { token: tokens.emp, body: { channel: 'early' } });
    assert.equal((await ok('GET', '/api/me', { token: tokens.emp })).break_grace.minutes, 15);
  } finally { await env.close(); }
});
void MIN;

test('"No break button": the scheduled break is the only break, only at its time, and it ends by itself', async () => {
  const bag = { no_breaks: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ start: at(12, 0), app: { tenant } });
  try {
    const { ok, api, tokens, person, set, app } = env;
    await ok('PUT', '/api/settings', { token: tokens.owner, body: { break_start: '13:00', break_end: '14:00' } });
    const eli = await person('emp', 'Eli', { team_id: null });
    await person('mgr', 'Mia', { role: 'manager' });
    const me = await ok('GET', '/api/me', { token: tokens.emp });
    assert.deepEqual(me.break_grace, { minutes: 15, early_min: 10, manual: false, scheduled: true }, 'the app is told how scheduled breaks end');
    assert.equal((await ok('GET', '/api/me', { token: tokens.mgr })).break_grace, null, 'managers keep their own breaks');
    await ok('POST', '/api/timer/start', { token: tokens.emp, body: {} });

    // staff can't take a break themselves, nor dress one up as the scheduled one outside its time
    set(at(12, 30));
    assert.equal((await api('POST', '/api/timer/pause', { token: tokens.emp, body: { reason: 'lunch' } })).status, 403);
    const early = await api('POST', '/api/timer/pause', { token: tokens.emp, body: { reason: 'scheduled' } });
    assert.equal(early.status, 403); assert.match(early.data.error, /isn’t your break time/);

    // at the break time it opens (the app does this by itself)
    set(at(13, 0, 20));
    await ok('POST', '/api/timer/pause', { token: tokens.emp, body: { reason: 'scheduled' } });
    const last = () => app.db.prepare('SELECT * FROM pauses WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(eli.id);
    assert.equal(last().reason, 'scheduled');

    // the app was asleep: the server ends it 15 minutes after the break, wherever the company is
    set(at(14, 10)); assert.equal(app.ctx.breakGrace.sweep(), 0);
    set(at(14, 18)); assert.equal(app.ctx.breakGrace.sweep(), 1);
    assert.equal(last().ended_at, new Date(at(14, 15)).toISOString());
    const day = app.ctx.calc.computeDay(app.db.prepare('SELECT * FROM users WHERE id = ?').get(eli.id), '2026-10-23', { detail: true });
    assert.equal(Math.round(day.break_secs / 60), 75, 'the break counts from 1:00 to 2:15');
  } finally { await env.close(); }
});

test('a scheduled break always ends, even when the break time was changed while the person was on it', async () => {
  const bag = { no_breaks: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ start: at(12, 0), app: { tenant } });
  try {
    const { ok, tokens, person, set, app } = env;
    await ok('PUT', '/api/settings', { token: tokens.owner, body: { break_start: '13:00', break_end: '13:30' } });
    const eli = await person('emp', 'Eli', { team_id: null });
    await ok('POST', '/api/timer/start', { token: tokens.emp, body: {} });
    set(at(13, 0, 10));
    await ok('POST', '/api/timer/pause', { token: tokens.emp, body: { reason: 'scheduled' } });
    // the owner moves the break to 13:05-13:30 while Eli is on it: the break no longer lines up
    await ok('PUT', '/api/settings', { token: tokens.owner, body: { break_start: '13:05', break_end: '13:30' } });
    const last = () => app.db.prepare('SELECT * FROM pauses WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(eli.id);
    set(at(13, 40)); assert.equal(app.ctx.breakGrace.sweep(), 0);
    set(at(13, 48)); assert.equal(app.ctx.breakGrace.sweep(), 1, 'ended, not left open until the shift ends');
    assert.equal(last().ended_at, new Date(at(13, 45)).toISOString(), '15 minutes after the break end it was told');
  } finally { await env.close(); }
});
