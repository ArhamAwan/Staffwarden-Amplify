'use strict';
// Several people on one task: each sees it as theirs, tracks their own time on it and hears about it;
// any of them sends it for review, the project manager approves it once, and a send-back reaches all.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, MIN } = require('./helpers');

let env, ids = {}, proj, task;
const T = (k) => env.tokens[k];
const one = (k, id) => env.ok('GET', `/api/tasks/${id}`, { token: T(k) });
const st = async (k, method, url, body) => (await env.api(method, url, { token: T(k), body })).status;
const notes = async (k) => (await env.ok('GET', '/api/notifications?limit=100', { token: T(k) })).items || [];

before(async () => {
  env = await makeEnv();
  ids.lead = (await env.person('lead', 'Liam Brooks')).id;
  ids.noah = (await env.person('noah', 'Noah Bennett')).id;
  ids.emma = (await env.person('emma', 'Emma Carter')).id;
  ids.ava = (await env.person('ava', 'Ava Morgan')).id;
  ids.out = (await env.person('out', 'Outside Person')).id;
  proj = await env.ok('POST', '/api/projects', { token: T('owner'), body: { name: 'Onboarding', key: 'ONB', lead_id: ids.lead, member_ids: [ids.noah, ids.emma, ids.ava] } });
});
after(() => env.close());

test('the project manager puts several people on a task; each sees it as theirs and hears about it', async () => {
  task = await env.ok('POST', '/api/tasks', { token: T('lead'), body: { title: 'Draft the timeline', project_id: proj.id, assignee_ids: [ids.noah, ids.emma], estimate_min: 360 } });
  assert.deepEqual(task.assignees.map((a) => a.id), [ids.noah, ids.emma]);
  assert.equal(task.assignee_id, ids.noah, 'the first person is the one older screens show');
  for (const k of ['noah', 'emma']) {
    const mine = await env.ok('GET', '/api/tasks?assignee=me', { token: T(k) });
    assert.ok(mine.some((t) => t.id === task.id), `${k} sees it in their tasks`);
    assert.ok((await notes(k)).some((n) => n.kind === 'task_assigned'), `${k} is told`);
    assert.equal((await one(k, task.id)).is_mine, true);
  }
  const forEmma = await env.ok('GET', `/api/tasks?assignee=${ids.emma}`, { token: T('owner') });
  assert.ok(forEmma.some((t) => t.id === task.id), 'the person filter finds it for anyone on it');
  const sum = await env.ok('GET', '/api/tasks/summary', { token: T('emma') });
  assert.equal(sum.open, 1);
});

test('people can be added and taken off; a member can join or leave but not move others', async () => {
  let t = await env.ok('PATCH', `/api/tasks/${task.id}`, { token: T('lead'), body: { assignee_ids: [ids.noah, ids.emma, ids.ava] } });
  assert.deepEqual(t.assignees.map((a) => a.id), [ids.noah, ids.emma, ids.ava]);
  assert.ok((await notes('ava')).some((n) => n.kind === 'task_assigned'), 'the newcomer is told');
  t = await env.ok('PATCH', `/api/tasks/${task.id}`, { token: T('ava'), body: { assignee_ids: [ids.noah, ids.emma] } });
  assert.deepEqual(t.assignees.map((a) => a.id), [ids.noah, ids.emma], 'Ava left');
  t = await env.ok('PATCH', `/api/tasks/${task.id}`, { token: T('ava'), body: { assignee_ids: [ids.noah, ids.emma, ids.ava] } });
  assert.equal(t.assignees.length, 3, 'and joined again');
  assert.equal(await st('ava', 'PATCH', `/api/tasks/${task.id}`, { assignee_ids: [ids.ava] }), 403, 'a member cannot take others off');
  assert.equal(await st('lead', 'PATCH', `/api/tasks/${task.id}`, { assignee_ids: [ids.noah, ids.out] }), 403, 'someone outside the project needs adding to the team first');
  t = await env.ok('PATCH', `/api/tasks/${task.id}`, { token: T('lead'), body: { assignee_ids: [ids.emma, ids.noah] } });
  assert.equal(t.assignee_id, ids.emma, 'the order follows the list');
  assert.equal(t.assignees.length, 2);
});

test('each person tracks their own time; any of them sends it for review; one approval; a send-back reaches all', async () => {
  const { ok, advance, ping } = env;
  await ok('POST', '/api/timer/start', { token: T('noah'), body: { task_id: task.id } });
  assert.equal((await one('lead', task.id)).status, 'in_progress', 'starting the timer moves it on');
  await ok('POST', '/api/timer/start', { token: T('emma'), body: { task_id: task.id } });
  for (let i = 0; i < 3; i++) { advance(10 * MIN); await ping('noah'); await ping('emma'); }
  await ok('POST', '/api/timer/stop', { token: T('noah'), body: {} });
  await ok('POST', '/api/timer/stop', { token: T('emma'), body: {} });
  assert.ok((await one('lead', task.id)).tracked_secs >= 55 * 60, 'both people’s time counts on the task');
  await ok('PATCH', `/api/tasks/${task.id}`, { token: T('emma'), body: { status: 'in_review' } });
  await ok('POST', `/api/tasks/${task.id}/send-back`, { token: T('lead'), body: { note: 'Add the dates' } });
  for (const k of ['noah', 'emma']) assert.ok((await notes(k)).some((n) => n.kind === 'task_sent_back'), `${k} hears it was sent back`);
  await ok('PATCH', `/api/tasks/${task.id}`, { token: T('noah'), body: { status: 'in_review' } });
  await ok('POST', `/api/tasks/${task.id}/approve`, { token: T('lead') });
  assert.equal((await one('lead', task.id)).status, 'done');
  for (const k of ['noah', 'emma']) assert.ok((await notes(k)).some((n) => n.kind === 'task_approved'), `${k} hears it was approved`);
});

test('setting one person the old way swaps that person and keeps the others', async () => {
  const t = await env.ok('POST', '/api/tasks', { token: T('lead'), body: { title: 'Shared', project_id: proj.id, assignee_ids: [ids.noah, ids.emma] } });
  const after = await env.ok('PATCH', `/api/tasks/${t.id}`, { token: T('lead'), body: { assignee_id: ids.ava } });
  assert.deepEqual(after.assignees.map((a) => a.id).sort(), [ids.emma, ids.ava].sort());
  assert.equal(after.assignee_id, ids.ava);
});
