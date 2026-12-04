'use strict';
// Paid by the hour: flexible hours (never absent, no timer rules), paid time = counted time less idle, a week
// sent and approved by their manager (never themselves), no-task time given a task first, approved hours paid
// at the rate on each day, and a week changed after it was paid shows as an adjustment on the next payslip.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, MIN } = require('./helpers');

const HOUR = 60 * MIN;
let env, hamza, waseem, taskId, caps;
before(async () => {
  caps = { no_stop: true, no_breaks: true, auto_start: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => caps, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  env = await makeEnv({ app: { tenant } });
  waseem = await env.person('waseem', 'Waseem Abbas', { role: 'manager' });
  hamza = await env.person('hamza', 'Hamza Rauf');
  env.set(Date.UTC(2026, 10, 1, 7, 0));   // Sun 1 Nov 2026, noon in Pakistan
});
after(() => env.close());

const day = (y, m, d, h, mi = 0) => Date.UTC(y, m - 1, d, h - 5, mi);   // a Pakistan clock time
async function session(startMs, mins, { idleAt = null, idleMins = 0, task = taskId } = {}) {
  const { ok, tokens } = env;
  env.set(startMs);
  const s = await ok('POST', '/api/timer/start', { token: tokens.hamza, body: task ? { task_id: task } : {} });
  if (idleAt != null) {
    env.set(startMs + idleAt * MIN);
    await ok('POST', '/api/timer/idle', { token: tokens.hamza, body: { state: 'start', at: new Date(startMs + idleAt * MIN).toISOString() } });
    env.set(startMs + (idleAt + idleMins) * MIN);
    await ok('POST', '/api/timer/idle', { token: tokens.hamza, body: { state: 'end' } });
  }
  env.set(startMs + mins * MIN);
  await ok('POST', '/api/timer/stop', { token: tokens.hamza, body: { reason: 'manual' } });
  return s;
}

test('hourly pay is set with its options, and the company timer rules no longer apply', async () => {
  const { ok, tokens } = env;
  let me = await ok('GET', '/api/me', { token: tokens.hamza });
  assert.equal(me.capabilities.no_stop, true, 'a salaried employee is under the rules');
  assert.equal(me.capabilities.hourly, null);
  await ok('PUT', `/api/hr/people/${hamza.id}/pay`, { token: tokens.owner, body: { kind: 'hourly', base: 1000, currency: 'PKR', effective_from: '2026-11-01' } });
  me = await ok('GET', '/api/me', { token: tokens.hamza });
  assert.equal(me.capabilities.no_stop, false); assert.equal(me.capabilities.no_breaks, false); assert.equal(me.capabilities.auto_start, false);
  assert.deepEqual(me.capabilities.hourly, { own_tasks: false, pay_idle: false, paid_leave: false });
  const p = await ok('GET', `/api/hr/people/${hamza.id}`, { token: tokens.owner });
  assert.equal(p.pay.kind, 'hourly'); assert.equal(p.pay.tax_mode, 'none', 'no tax or EOBI by default');
  assert.equal(p.history[0].per, 'hour');
  const own = await env.api('POST', '/api/tasks', { token: tokens.hamza, body: { title: 'My own thing' } });
  assert.equal(own.status, 403, 'only the manager gives tasks unless "own tasks" is on');
  const t = await ok('POST', '/api/tasks', { token: tokens.waseem, body: { title: 'Edit January promo reel', assignee_id: hamza.id } });
  taskId = t.id || (t.task && t.task.id);
  assert.ok(taskId);
});

test('paid time leaves out idle; no shift means never absent; an offline start is never refused for its task', async () => {
  const { ok, api, tokens } = env;
  await session(day(2026, 11, 2, 22), 120, { idleAt: 60, idleMins: 30 });   // Mon 2 Nov, late at night: 2h, 30m idle
  await session(day(2026, 11, 4, 10), 60);                                   // Wed 4 Nov: 1h
  // a task done meanwhile: a live start is refused, the same start made offline is kept without it
  const t2 = await ok('POST', '/api/tasks', { token: tokens.waseem, body: { title: 'Captions for 6 shorts', assignee_id: hamza.id } });
  const t2id = t2.id || (t2.task && t2.task.id);
  await ok('DELETE', `/api/tasks/${t2id}`, { token: tokens.waseem });
  env.set(day(2026, 11, 5, 12));
  assert.equal((await api('POST', '/api/timer/start', { token: tokens.hamza, body: { task_id: t2id } })).status, 404);
  await ok('POST', '/api/timer/start', { token: tokens.hamza, body: { task_id: t2id, started_at: new Date(day(2026, 11, 5, 11, 30)).toISOString() } });
  env.set(day(2026, 11, 5, 12));
  await ok('POST', '/api/timer/stop', { token: tokens.hamza, body: { reason: 'manual' } });
  const h = await ok('GET', '/api/hours/me?week=2026-11-02', { token: tokens.hamza });
  const d = (x) => h.week.days.find((y) => y.day === x);
  assert.equal(d('2026-11-02').paid_secs, 90 * 60, 'Mon: 2h less 30m idle (day runs midnight to midnight)');
  assert.equal(d('2026-11-02').idle_secs, 30 * 60);
  assert.equal(d('2026-11-03').paid_secs, 0);
  assert.equal(d('2026-11-05').paid_secs, 30 * 60);
  assert.equal(h.week.no_task_secs, 30 * 60, 'the offline session kept its time, without the task');
  assert.equal(h.week.paid_secs, (90 + 60 + 30) * 60);
  // never absent on a day without work
  const att = await ok('GET', `/api/users/${hamza.id}/day?day=2026-11-03`, { token: tokens.waseem });
  assert.equal(att.attendance.status, 'off'); assert.equal(att.attendance.expected_secs, 0);
});

test('the week is sent, approved by the manager (never by themselves), no-task time first given a task', async () => {
  const { ok, api, tokens } = env;
  env.set(day(2026, 11, 9, 10));
  await ok('POST', '/api/hours/me/2026-11-02/send', { token: tokens.hamza });
  assert.equal((await api('POST', '/api/hours/me/2026-11-02/send', { token: tokens.hamza })).status, 409, 'sent once');
  const list = await ok('GET', '/api/hours/weeks?week=2026-11-02', { token: tokens.waseem });
  const row = list.rows.find((r) => r.user.id === hamza.id);
  assert.equal(row.status, 'sent'); assert.equal(row.paid_secs, 180 * 60);
  assert.equal((await api('POST', `/api/hours/${hamza.id}/2026-11-02/approve`, { token: tokens.hamza })).status, 403);
  const blocked = await api('POST', `/api/hours/${hamza.id}/2026-11-02/approve`, { token: tokens.waseem });
  assert.equal(blocked.status, 409); assert.match(blocked.data.error, /no task/);
  await ok('POST', `/api/hours/${hamza.id}/2026-11-02/assign`, { token: tokens.waseem, body: { task_id: taskId } });
  const w = await ok('POST', `/api/hours/${hamza.id}/2026-11-02/approve`, { token: tokens.waseem });
  assert.equal(w.status, 'approved'); assert.equal(w.paid_secs, 180 * 60);
  // the approved week is locked
  const lock = await api('POST', '/api/hours/me/2026-11-02/send', { token: tokens.hamza });
  assert.equal(lock.status, 409);
});

test('approved hours are paid at the rate on each day; a raise mid-month makes two lines', async () => {
  const { ok, tokens } = env;
  env.set(day(2026, 11, 17, 10));
  await ok('PUT', `/api/hr/people/${hamza.id}/pay`, { token: tokens.owner, body: { kind: 'hourly', base: 1200, effective_from: '2026-11-18' } });
  await session(day(2026, 11, 17, 14), 60);   // Tue 17 Nov: 1h at 1,000
  await session(day(2026, 11, 19, 14), 90);   // Thu 19 Nov: 1h30m at 1,200
  env.set(day(2026, 11, 23, 10));
  await ok('POST', '/api/hours/me/2026-11-16/send', { token: tokens.hamza });
  await ok('POST', `/api/hours/${hamza.id}/2026-11-16/approve`, { token: tokens.waseem });
  env.set(Date.UTC(2026, 11, 2, 5, 0));
  const run = await ok('POST', '/api/payroll/runs', { token: tokens.owner, body: { period: '2026-11' } });
  const detail = await ok('GET', `/api/payroll/runs/${run.id || run.run.id}`, { token: tokens.owner });
  const slip = detail.slips.find((s) => s.user_id === hamza.id);
  const hrs = slip.lines.filter((l) => /^hrs:/.test(l.key));
  const at = (rate) => hrs.find((l) => l.rate === rate);
  assert.equal(at(1000).amount, 4000, '3h on 2–5 Nov + 1h on 17 Nov at 1,000');
  assert.equal(at(1200).amount, 1800, '1h30m on 19 Nov at 1,200');
  assert.ok(!slip.lines.some((l) => l.kind === 'attendance'), 'never absent or short');
  assert.ok(!slip.lines.some((l) => l.key === 'eobi'), 'no EOBI unless turned on');
  assert.equal(slip.net, 5800);
});

test('a paid week reopened and approved again shows the difference on the next payslip', async () => {
  const { ok, tokens } = env;
  const runId = env.app.db.prepare("SELECT id FROM pay_runs WHERE period = '2026-11'").get().id;
  await ok('POST', `/api/payroll/runs/${runId}/approve`, { token: tokens.owner });
  // idle becomes paid: the week of 2 Nov is worth 30m more
  await ok('PUT', `/api/hr/people/${hamza.id}/pay`, { token: tokens.owner, body: { kind: 'hourly', hourly: { pay_idle: true } } });
  await ok('POST', `/api/hours/${hamza.id}/2026-11-02/reopen`, { token: tokens.waseem, body: { reason: 'Idle on Monday was a call' } });
  await ok('POST', '/api/hours/me/2026-11-02/send', { token: tokens.hamza, body: { answer: 'Yes, a client call' } });
  await ok('POST', `/api/hours/${hamza.id}/2026-11-02/approve`, { token: tokens.waseem });
  env.set(Date.UTC(2027, 0, 2, 5, 0));
  const run = await ok('POST', '/api/payroll/runs', { token: tokens.owner, body: { period: '2026-12' } });
  const detail = await ok('GET', `/api/payroll/runs/${run.id || run.run.id}`, { token: tokens.owner });
  const slip = detail.slips.find((s) => s.user_id === hamza.id);
  const adj = slip.lines.find((l) => l.key === 'hrs:adj');
  assert.ok(adj, JSON.stringify(slip.lines));
  assert.equal(adj.amount, 500, '30m more at 1,000');
  assert.ok(!slip.lines.some((l) => l.key === 'hrs:1000' || l.key === 'hrs:1200'), 'nothing paid twice');
});
