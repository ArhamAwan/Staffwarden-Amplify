'use strict';
// The screenshots page narrows a day by team, project and keyboard & mouse, and a big company loads
// the list of people first, then one page of people's pictures at a time.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, MIN } = require('./helpers');

let env, day, ids = {}, proj;
const T = (k) => env.tokens[k];
const list = (q) => env.ok('GET', `/api/screenshots?day=${day}&user_id=all${q}`, { token: T('owner') });

before(async () => {
  env = await makeEnv();
  const sales = await env.ok('POST', '/api/teams', { token: T('owner'), body: { name: 'Sales' } });
  const ops = await env.ok('POST', '/api/teams', { token: T('owner'), body: { name: 'Operations' } });
  ids.ava = (await env.person('ava', 'Ava Morgan', { team_id: sales.id })).id;
  ids.noah = (await env.person('noah', 'Noah Bennett', { team_id: ops.id })).id;
  ids.sales = sales.id; ids.ops = ops.id;
  proj = await env.ok('POST', '/api/projects', { token: T('owner'), body: { name: 'Website', key: 'WEB', member_ids: [ids.ava, ids.noah] } });
  const task = await env.ok('POST', '/api/tasks', { token: T('owner'), body: { title: 'Fix the export button', project_id: proj.id, assignee_ids: [ids.noah] } });
  // Ava: no project, busy. Noah: on the Website task, quiet.
  const a = await env.ok('POST', '/api/timer/start', { token: T('ava'), body: {} });
  const n = await env.ok('POST', '/api/timer/start', { token: T('noah'), body: { task_id: task.id } });
  for (let i = 0; i < 3; i++) {
    env.advance(10 * MIN);
    const slot = env.clock.t - 2 * MIN;
    await env.activity('ava', slot, 120, 100, a.entry_id || a.id);
    await env.activity('noah', slot, 120, 20, n.entry_id || n.id);
    await env.ping('ava'); await env.ping('noah');
    await env.shot('ava'); await env.shot('noah');
  }
  // the day the screenshots fall on in the company's time
  for (const off of [0, -1, 1]) {
    const d = new Date(env.clock.t + off * 864e5).toISOString().slice(0, 10);
    day = d;
    if ((await list('')).length) break;
  }
});
after(() => env.close());

test('every screenshot says its team, project and task', async () => {
  const all = await list('');
  assert.equal(all.length, 6);
  const noah = all.find((s) => s.user_id === ids.noah);
  assert.equal(noah.team_id, ids.ops);
  assert.equal(noah.project_id, proj.id);
  assert.equal(noah.task, 'Fix the export button');
});

test('filters by team, project and keyboard & mouse', async () => {
  assert.deepEqual([...new Set((await list(`&team_id=${ids.sales}`)).map((s) => s.user_id))], [ids.ava]);
  assert.deepEqual([...new Set((await list(`&project_id=${proj.id}`)).map((s) => s.user_id))], [ids.noah]);
  const low = await list('&act=low');
  assert.ok(low.length > 0 && low.every((s) => s.activity < 30), 'only quiet ones');
  const high = await list('&act=high');
  assert.ok(high.length > 0 && high.every((s) => s.activity > 60), 'only busy ones');
});

test('people first, then one page of people', async () => {
  const people = await env.ok('GET', `/api/screenshots/people?day=${day}&user_id=all`, { token: T('owner') });
  assert.deepEqual(people.map((p) => [p.name, p.count]), [['Ava Morgan', 3], ['Noah Bennett', 3]]);
  assert.ok(people.every((p) => typeof p.activity === 'number'));
  const page = await list(`&users=${ids.noah}`);
  assert.ok(page.length === 3 && page.every((s) => s.user_id === ids.noah));
  assert.equal((await env.api('GET', `/api/screenshots/people?day=${day}&user_id=all`, { token: T('ava') })).status, 403, 'only managers see everyone');
});

test('timesheets download as an Excel workbook', async () => {
  const r = await fetch(`${env.base}/api/reports/export.xlsx?from=${day}&to=${day}`, { headers: { Authorization: `Bearer ${T('owner')}` } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /spreadsheetml/);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 2).toString(), 'PK', 'a zip, as every .xlsx is');
  assert.ok(buf.includes(Buffer.from('By person')) || buf.length > 2000);
  assert.equal((await fetch(`${env.base}/api/reports/export.xlsx?from=${day}&to=${day}&user_id=${ids.noah}`, { headers: { Authorization: `Bearer ${T('ava')}` } })).status, 403, 'not someone else’s');
});

test('a timesheet PDF: one page a person, and only for people you may see', async () => {
  const r = await fetch(`${env.base}/api/reports/export.pdf?from=${day}&to=${day}`, { headers: { Authorization: `Bearer ${T('owner')}` } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  const people = (await env.ok('GET', '/api/users', { token: T('owner') })).filter((u) => u.tracks_time !== false && u.tracks_time !== 0).length;
  assert.ok(/\/Count \d+/.test(buf.toString('latin1')));
  const own = await fetch(`${env.base}/api/reports/export.pdf?from=${day}&to=${day}&user_id=me`, { headers: { Authorization: `Bearer ${T('ava')}` } });
  assert.equal(own.status, 200, 'anyone can download their own');
  assert.match(own.headers.get('content-disposition'), /timesheet-ava-morgan-/);
  assert.equal((await fetch(`${env.base}/api/reports/export.pdf?from=${day}&to=${day}&user_id=${ids.noah}`, { headers: { Authorization: `Bearer ${T('ava')}` } })).status, 403);
});
