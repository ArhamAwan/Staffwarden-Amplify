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
