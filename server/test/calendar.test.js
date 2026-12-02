'use strict';
// Calendar links: a private feed of a person's schedule (shifts, time off, holidays, client calls) that
// Google Calendar subscribes to, and a team calendar of who is off for managers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');

test('calendar link: off until the owner turns it on; shifts across midnight, leave, holidays; a new link ends the old', async () => {
  const start = Date.UTC(2026, 11, 7, 4, 0);   // Mon Dec 7, 09:00 PKT
  const e = await makeEnv({ start, app: { publicUrl: 'https://acme.example.test' } });
  const { ok, api, tokens } = e;
  await ok('PUT', '/api/settings', { token: tokens.owner, body: { tz_name: 'Asia/Karachi', tz_offset_min: 300, shift_start: '09:00', shift_end: '17:00', work_days: '1,2,3,4,5' } });
  const ava = await e.person('ava', 'Ava Price');
  assert.equal((await api('POST', '/api/me/calendar', { token: tokens.ava, body: {} })).status, 409, 'off until the owner turns it on');
  await ok('PUT', '/api/settings', { token: tokens.owner, body: { cal_feed: { on: true } } });
  // a night shift, a day off on Thursday, a public holiday on Friday
  await ok('PATCH', `/api/users/${ava.id}`, { token: tokens.owner, body: { shift_start: '22:00', shift_end: '06:00' } });
  e.app.db.prepare("INSERT INTO leave_requests (user_id, kind, start_day, end_day, status, created_at) VALUES (?, 'vacation', '2026-12-10', '2026-12-10', 'approved', ?)").run(ava.id, new Date().toISOString());
  e.app.db.prepare("INSERT OR IGNORE INTO holidays (day, name) VALUES ('2026-12-11', 'Founders Day')").run();
  const mine = await ok('POST', '/api/me/calendar', { token: tokens.ava, body: {} });
  assert.match(mine.me.url, /^https:\/\/acme\.example\.test\/api\/cal\/[A-Za-z0-9_-]+\.ics$/);
  const path = new URL(mine.me.url).pathname;
  const res = await fetch(e.base + path);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/calendar/);
  const ics = await res.text();
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /X-WR-CALNAME:Staffwarden: Ava/);
  // Tue Dec 8, 22:00 PKT = 17:00 UTC, to 06:00 PKT next day = 01:00 UTC
  assert.match(ics, /UID:shift-\d+-2026-12-08@acme\.example\.test\r\nDTSTAMP:\d+T\d+Z\r\nDTSTART:20261208T170000Z\r\nDTEND:20261209T010000Z/);
  assert.ok(!/shift-\d+-2026-12-10@/.test(ics), 'no shift on a day off');
  assert.ok(!/shift-\d+-2026-12-11@/.test(ics), 'no shift on a holiday');
  assert.match(ics, /SUMMARY:Annual leave/); assert.match(ics, /SUMMARY:Public holiday: Founders Day/);
  assert.ok(!/worked|activity|screenshot/i.test(ics.replace(/X-WR-CALDESC:[^\r]*/, '')), 'nothing about work done');
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'lines folded');
  // a new link turns the old one off; a manager gets a team calendar
  const again = await ok('POST', '/api/me/calendar', { token: tokens.ava, body: {} });
  assert.notEqual(again.me.url, mine.me.url);
  assert.equal((await fetch(e.base + path)).status, 404);
  assert.equal((await api('POST', '/api/me/calendar', { token: tokens.ava, body: { kind: 'team' } })).status, 403);
  const team = await ok('POST', '/api/me/calendar', { token: tokens.owner, body: { kind: 'team' } });
  const tics = await (await fetch(e.base + new URL(team.team.url).pathname)).text();
  assert.match(tics, /SUMMARY:Ava Price off/);
  // turned off: the link stops
  await ok('PATCH', `/api/users/${ava.id}`, { token: tokens.owner, body: { active: false } });
  assert.equal((await fetch(e.base + new URL(again.me.url).pathname)).status, 404);
  await e.close();
});

test('calendar link with tasks on: a task due in the range shows, a done one does not (the feed answers, not a 500)', async () => {
  const start = Date.UTC(2026, 11, 7, 4, 0);
  const e = await makeEnv({ start, app: { publicUrl: 'https://acme.example.test' } });
  const { ok, tokens } = e;
  await ok('PUT', '/api/settings', { token: tokens.owner, body: { tz_name: 'Asia/Karachi', tz_offset_min: 300, cal_feed: { on: true, tasks: true } } });
  const ava = await e.person('ava', 'Ava Price');
  const p = await ok('POST', '/api/projects', { token: tokens.owner, body: { name: 'Website' } });
  await ok('POST', '/api/tasks', { token: tokens.owner, body: { project_id: p.id, title: 'Send the April invoices', assignee_id: ava.id, due_day: '2026-12-09' } });
  const done = await ok('POST', '/api/tasks', { token: tokens.owner, body: { project_id: p.id, title: 'Old thing', assignee_id: ava.id, due_day: '2026-12-09' } });
  e.app.db.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(done.id);
  const mine = await ok('POST', '/api/me/calendar', { token: tokens.ava, body: {} });
  const res = await fetch(e.base + new URL(mine.me.url).pathname);
  assert.equal(res.status, 200);
  const ics = await res.text();
  assert.match(ics, /SUMMARY:Due: Send the April invoices/);
  assert.ok(!/Old thing/.test(ics));
  await e.close();
});
