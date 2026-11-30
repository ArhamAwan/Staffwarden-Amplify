'use strict';
// Many people at once: a spreadsheet of names, teams, hours and pay (checked row by row, nothing saved until
// the last step), and changing hours, pay or team for everyone ticked.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const X = require('../lib/xlsx');
const { readSheet } = require('../lib/sheetread');

test('the reader: an Excel file from the writer, and CSV with quotes, semicolons and a BOM', () => {
  const buf = X.workbook([{ name: 'Staff', cols: [10, 10], rows: [[{ v: 'Full name', s: 'head' }, 'Work email', 'Salary'], ['Ava Price', 'ava@x.test', 120000], ['Liam & Co', 'liam@x.test', '']] }]);
  const rows = readSheet(buf, 'a.xlsx');
  assert.deepEqual(rows[0], ['Full name', 'Work email', 'Salary']);
  assert.deepEqual(rows[1], ['Ava Price', 'ava@x.test', '120000']);
  assert.equal(rows[2][0], 'Liam & Co');
  const csv = readSheet(Buffer.from('﻿Name;Email;Notes\r\n"Price, Ava";ava@x.test;"said ""hi"""\r\n'), 'a.csv');
  assert.deepEqual(csv, [['Name', 'Email', 'Notes'], ['Price, Ava', 'ava@x.test', 'said "hi"']]);
  assert.throws(() => readSheet(Buffer.from('not a zip at all'), 'old.xls'), /old Excel/);
});

test('import: read, match, check every row, add and update; a manager can’t import pay', async () => {
  const e = await makeEnv();
  const { ok, api, tokens } = e;
  await ok('PUT', '/api/settings', { token: tokens.owner, body: { date_format: 'dmy' } });
  const support = await ok('POST', '/api/teams', { token: tokens.owner, body: { name: 'Support' } });
  await e.person('mia', 'Mia Kelly', { team_id: support.id });
  const csv = [
    'Full name,Work email,Dept,Position,Timings,Days,Joined,Salary,Cur',
    'Ava Price,ava.price@example.com,Support,Agent,09:00 - 17:00,Mon-Fri,1/12/2026,"120,000",PKR',
    'Owen Ross,owen.ross@example.com,Night support,Agent,10pm - 6am,Sun-Thu,1/12/2026,90000,PKR',
    'Bad Email,lucas.turner@example,Support,,,,,,',
    'Emma Morgan,emma.morgan@example.com,Support,,9 - 5,Mon-Fri,,,',
    'Liam Collins,liam.collins@example.com,Support,,,,,120000,USD',
    'Mia Kelly,mia@test.com,Support,Team lead,,,,,',
    'Ava Twin,ava.price@example.com,Support,,,,,,',
  ].join('\n');
  const read = await ok('POST', '/api/people/import/read', { token: tokens.owner, body: { name: 'roster.csv', data_base64: Buffer.from(csv).toString('base64') } });
  assert.deepEqual(read.map, ['name', 'email', 'team', 'title', 'shift', 'work_days', 'start_date', 'pay', 'currency'], 'columns matched by their names');
  assert.equal(read.rows.length, 7);
  const chk = await ok('POST', '/api/people/import/check', { token: tokens.owner, body: { rows: read.rows, map: read.map } });
  const by = (email, i = 0) => chk.rows.filter((r) => r.email === email)[i];
  assert.equal(by('ava.price@example.com').kind, 'new'); assert.equal(by('ava.price@example.com').hours, '09:00 – 17:00'); assert.equal(by('ava.price@example.com').joined_on, '2026-12-01', 'read the company’s way (day first)');
  assert.equal(by('owen.ross@example.com').hours, '22:00 – 06:00'); assert.equal(by('owen.ross@example.com').days, 'Sun – Thu'); assert.equal(by('owen.ross@example.com').team_new, true);
  assert.match(by('lucas.turner@example').why[0], /\.com/);
  assert.match(by('emma.morgan@example.com').why[0], /morning to evening/);
  assert.match(by('liam.collins@example.com').why[0], /looks wrong/);
  assert.equal(by('mia@test.com').kind, 'update'); assert.deepEqual(by('mia@test.com').changes.map((c) => c.field), ['Job title']);
  assert.match(by('ava.price@example.com', 1).why[0], /Same email as row 2/);
  assert.deepEqual(chk.counts, { new: 2, update: 1, same: 0, bad: 4 });
  assert.deepEqual(chk.new_teams, ['Night support']);
  // a manager's sheet with pay is refused whole
  const lead = await e.person('lead', 'Lead Person', { role: 'manager' });
  await ok('PATCH', `/api/users/${lead.id}`, { token: tokens.owner, body: { manages: [support.id] } });
  const mgr = await api('POST', '/api/people/import/check', { token: tokens.lead, body: { rows: read.rows, map: read.map } });
  assert.equal(mgr.status, 403); assert.match(mgr.data.error, /monthly pay/);
  // add: the good rows only, the new team made, nobody paid for until they join
  const done = await ok('POST', '/api/people/import/commit', { token: tokens.owner, body: { rows: read.rows, map: read.map, invite: 'later' } });
  assert.equal(done.added, 2); assert.equal(done.updated, 1); assert.equal(done.skipped.length, 4);
  const users = await ok('GET', '/api/users', { token: tokens.owner });
  const ava = users.find((u) => u.email === 'ava.price@example.com'), owen = users.find((u) => u.email === 'owen.ross@example.com');
  assert.equal(ava.invited, true); assert.equal(ava.shift_start, '09:00'); assert.equal(owen.work_days, '0,1,2,3,4');
  assert.equal(users.find((u) => u.email === 'mia@test.com').title, 'Team lead');
  const rec = await ok('GET', `/api/hr/people/${ava.id}`, { token: tokens.owner });
  assert.equal(rec.pay.base, 120000); assert.equal(rec.record.joined_on, '2026-12-01');
  // the same sheet again: nothing new, nothing changed
  const again = await ok('POST', '/api/people/import/check', { token: tokens.owner, body: { rows: read.rows, map: read.map } });
  assert.equal(again.counts.new, 0); assert.equal(again.counts.same, 3);
  // the template and the people as Excel read back with the same columns
  const tpl = await api('GET', '/api/people/import/template.xlsx', { token: tokens.owner, raw: true });
  assert.equal(tpl.status, 200);
  assert.equal(readSheet(tpl.data, 't.xlsx')[0][0], 'Name');
  await e.close();
});

test('bulk: hours, team and pay for many people, with a preview first; only the owner and HR change pay', async () => {
  const e = await makeEnv();
  const { ok, api, tokens } = e;
  const a = await ok('POST', '/api/teams', { token: tokens.owner, body: { name: 'Support' } });
  const b = await ok('POST', '/api/teams', { token: tokens.owner, body: { name: 'Night support' } });
  const ids = [];
  for (const k of ['p1', 'p2', 'p3']) { const u = await e.person(k, `Person ${k}`, { team_id: a.id }); ids.push(u.id); }
  await ok('PATCH', `/api/users/${ids[2]}`, { token: tokens.owner, body: { shift_start: '22:00', shift_end: '06:00', work_days: '2,3,4,5,6' } });
  const pre = await ok('POST', '/api/users/bulk', { token: tokens.owner, body: { user_ids: ids, preview: true, change: { kind: 'hours', shift_start: '22:00', shift_end: '06:00', work_days: '2,3,4,5,6' } } });
  assert.equal(pre.changed, 2); assert.equal(pre.unchanged, 1);
  assert.equal((await ok('GET', `/api/users/${ids[0]}`, { token: tokens.owner })).shift_start, null, 'a preview changes nothing');
  await ok('POST', '/api/users/bulk', { token: tokens.owner, body: { user_ids: ids, change: { kind: 'hours', shift_start: '22:00', shift_end: '06:00', work_days: '2,3,4,5,6' } } });
  assert.equal((await ok('GET', `/api/users/${ids[0]}`, { token: tokens.owner })).shift_start, '22:00');
  const ch = await ok('GET', '/api/me/changes', { token: tokens.p1 });
  assert.ok(ch.length >= 1, 'each person is told');
  await ok('POST', '/api/users/bulk', { token: tokens.owner, body: { user_ids: ids, change: { kind: 'team', team_id: b.id } } });
  assert.equal((await ok('GET', `/api/users/${ids[1]}`, { token: tokens.owner })).team_id, b.id);
  for (const id of ids.slice(0, 2)) await ok('PUT', `/api/hr/people/${id}/pay`, { token: tokens.owner, body: { base: 100000 } });
  const pay = await ok('POST', '/api/users/bulk', { token: tokens.owner, body: { user_ids: ids, preview: true, change: { kind: 'pay', mode: 'pct', value: 10, round: 500, effective_from: '2027-01-01' } } });
  assert.equal(pay.changed, 2); assert.match(pay.warn, /no pay set/);
  await ok('POST', '/api/users/bulk', { token: tokens.owner, body: { user_ids: ids, change: { kind: 'pay', mode: 'pct', value: 10, round: 500, effective_from: '2027-01-01', note: 'Yearly raise' } } });
  assert.equal((await ok('GET', `/api/hr/people/${ids[0]}`, { token: tokens.owner })).pay.base, 110000);
  const lead = await e.person('lead', 'Lead Person', { role: 'manager' });
  await ok('PATCH', `/api/users/${lead.id}`, { token: tokens.owner, body: { manages: [b.id] } });
  assert.equal((await api('POST', '/api/users/bulk', { token: tokens.lead, body: { user_ids: ids.slice(0, 2), change: { kind: 'pay', mode: 'set', value: 1 } } })).status, 403);
  assert.equal((await api('POST', '/api/users/bulk', { token: tokens.lead, body: { user_ids: ids, change: { kind: 'team', team_id: a.id } } })).status, 403, 'only into their own teams');
  await e.close();
});
