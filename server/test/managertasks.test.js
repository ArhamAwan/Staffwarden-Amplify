'use strict';
// A manager can be given tasks like anyone else, even when they don't track their own time:
// the owner gives one to them, they see it as theirs, and a project lead can give one to a manager on the project.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');

let env, ids = {};
before(async () => {
  env = await makeEnv();
  const team = await env.ok('POST', '/api/teams', { token: env.tokens.owner, body: { name: 'Ops' } });
  ids.mona = (await env.person('mona', 'Mona', { role: 'manager', team_id: team.id })).id;
  ids.leo = (await env.person('leo', 'Leo', { team_id: team.id })).id;
  ids.ivy = (await env.person('ivy', 'Ivy', { team_id: team.id })).id;
});
after(() => env.close());

test('the owner can give a task to a manager who does not track time', async () => {
  const users = await env.ok('GET', '/api/users', { token: env.tokens.owner });
  const mona = users.find((u) => u.id === ids.mona);
  assert.equal(!!mona.tracks_time, false, 'managers do not track time by default');
  assert.equal(!!mona.active, true, 'so the web picker must not use tracks_time to decide who can get work');
  const t = await env.ok('POST', '/api/tasks', { token: env.tokens.owner, body: { title: 'Plan the rota', assignee_id: ids.mona } });
  assert.equal(t.assignee_id, ids.mona);
  const mine = await env.ok('GET', '/api/tasks?assignee=me', { token: env.tokens.mona });
  assert.ok(mine.some((x) => x.id === t.id), 'the manager sees it in their own list');
  const r = await env.api('PATCH', `/api/tasks/${t.id}`, { token: env.tokens.mona, body: { status: 'in_progress' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});

test('a project lead can give a task to a manager on the project', async () => {
  const p = await env.ok('POST', '/api/projects', { token: env.tokens.owner, body: { name: 'Launch', lead_id: ids.leo, member_ids: [ids.mona] } });
  const t = await env.ok('POST', '/api/tasks', { token: env.tokens.leo, body: { title: 'Sign off copy', project_id: p.id, assignee_id: ids.mona } });
  assert.equal(t.assignee_id, ids.mona);
});

test('a manager doing a task approves it themselves; an employee still sends theirs to be checked', async () => {
  const p = await env.ok('POST', '/api/projects', { token: env.tokens.owner, body: { name: 'Rebrand', lead_id: ids.leo, member_ids: [ids.mona] } });
  const t = await env.ok('POST', '/api/tasks', { token: env.tokens.leo, body: { title: 'Pick the fonts', project_id: p.id, assignee_id: ids.mona } });
  const v = await env.ok('GET', `/api/tasks/${t.id}`, { token: env.tokens.mona });
  assert.deepEqual(v.approver.ids, [ids.mona]);
  assert.equal(v.approver.why, 'self');
  assert.equal(v.can_approve, true);
  await env.ok('PATCH', `/api/tasks/${t.id}`, { token: env.tokens.mona, body: { status: 'in_progress' } });
  const done = await env.ok('PATCH', `/api/tasks/${t.id}`, { token: env.tokens.mona, body: { status: 'done' } });
  assert.equal(done.status, 'done');
  // an employee who doesn't run the project still sends theirs to the project manager
  const e = await env.ok('POST', '/api/tasks', { token: env.tokens.owner, body: { title: 'Write copy', project_id: p.id, assignee_id: ids.ivy } });
  const ev = await env.ok('GET', `/api/tasks/${e.id}`, { token: env.tokens.ivy });
  assert.deepEqual(ev.approver.ids, [ids.leo]);
  await env.ok('PATCH', `/api/tasks/${e.id}`, { token: env.tokens.ivy, body: { status: 'in_progress' } });
  const r = await env.api('PATCH', `/api/tasks/${e.id}`, { token: env.tokens.ivy, body: { status: 'done' } });
  assert.equal(r.status, 403);
});

test('an employee who runs a project approves their own work in it', async () => {
  const p = await env.ok('POST', '/api/projects', { token: env.tokens.owner, body: { name: 'Website', lead_id: ids.leo } });
  const t = await env.ok('POST', '/api/tasks', { token: env.tokens.leo, body: { title: 'New hero', project_id: p.id } });
  const v = await env.ok('GET', `/api/tasks/${t.id}`, { token: env.tokens.leo });
  assert.equal(v.approver.why, 'self-lead');
  assert.equal(v.can_approve, true);
  await env.ok('PATCH', `/api/tasks/${t.id}`, { token: env.tokens.leo, body: { status: 'in_progress' } });
  assert.equal((await env.ok('PATCH', `/api/tasks/${t.id}`, { token: env.tokens.leo, body: { status: 'done' } })).status, 'done');
});

test('a manager created with teams ticked manages only those teams from the start', async () => {
  const { makeEnv } = require('./helpers');
  const env = await makeEnv();
  const sales = await env.ok('POST', '/api/teams', { token: env.tokens.owner, body: { name: 'Sales' } });
  const ops = await env.ok('POST', '/api/teams', { token: env.tokens.owner, body: { name: 'Ops' } });
  const sid = sales.id || sales.team.id, oid = ops.id || ops.team.id;
  const m = await env.person('mgr', 'Mia Grant', { role: 'manager', manages: [sid] });
  assert.deepEqual(m.manages, [sid]);
  const other = await env.person('opsy', 'Oli Page', { team_id: oid });
  assert.equal((await env.api('GET', `/api/users/${other.id}/day`, { token: env.tokens.mgr })).status >= 403, true, 'cannot see the other team');
  const bad = await env.api('POST', '/api/users', { token: env.tokens.owner, body: { email: 'x@test.com', name: 'X Y', password: 'x-pass-123-long', role: 'manager', manages: [99999] } });
  assert.equal(bad.status, 404);
  assert.equal(env.app.db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'x@test.com'").get().n, 0, 'nothing created on a bad team');
  await env.close();
});
