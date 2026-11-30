'use strict';
// Pay in dollars, pounds or euros is kept to the cent; rupees stay whole.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv } = require('./helpers');
const { fmtMoney, roundFor, amountIn } = require('../lib/money');

test('money: cents where the currency has them, whole units otherwise', () => {
  assert.equal(fmtMoney(2500.5, 'USD'), '$ 2,500.50');
  assert.equal(fmtMoney(2500, 'USD'), '$ 2,500');
  assert.equal(fmtMoney(120000.4, 'PKR'), 'Rs 120,000');
  assert.equal(roundFor(1136.5909, 'USD'), 1136.59);
  assert.equal(amountIn('2500.50', 'base', 0, 1e8, 'USD'), 2500.5);
  assert.throws(() => amountIn(2500.505, 'base', 0, 1e8, 'USD'));
  assert.throws(() => amountIn(120000.5, 'base', 0, 1e8, 'PKR'));
});

test('a USD salary with cents, part month, allowance and an expense: every line to the cent', async () => {
  const e = await makeEnv({ start: Date.UTC(2026, 10, 3, 6, 0) }); const o = e.tokens.owner;
  const u = await e.person('sam', 'Sam Porter');
  await e.ok('PUT', `/api/hr/people/${u.id}/record`, { token: o, body: { joined_on: '2026-10-19' } });
  await e.ok('PUT', `/api/hr/people/${u.id}/pay`, { token: o, body: { base: 2500.5, currency: 'USD', tax_mode: 'none', allowances: [{ label: 'Internet', amount: 45.25 }] } });
  assert.equal((await e.api('PUT', `/api/hr/people/${u.id}/pay`, { token: o, body: { base: 2500.555, currency: 'USD', tax_mode: 'none' } })).status, 400);
  assert.equal((await e.api('PUT', `/api/hr/people/${u.id}/pay`, { token: o, body: { base: 120000.5, currency: 'PKR', tax_mode: 'none' } })).status, 400);
  const ins = e.app.db.prepare('INSERT INTO time_entries (user_id, started_at, ended_at) VALUES (?,?,?)');
  for (let d = 19; d <= 31; d++) { const day = `2026-10-${d}`; const dow = new Date(day + 'T00:00:00Z').getUTCDay(); if (dow && dow !== 6) ins.run(u.id, `${day}T04:00:00.000Z`, `${day}T12:00:00.000Z`); }
  const run = await e.ok('POST', '/api/payroll/runs', { token: o, body: { period: '2026-10' } });
  const rid = run.id || run.run.id;
  await e.ok('POST', `/api/payroll/runs/${rid}/items`, { token: o, body: { user_id: u.id, kind: 'bonus', amount: 99.99, reason: 'Target met' } });
  const full = await e.ok('GET', `/api/payroll/runs/${rid}`, { token: o });
  const s = (full.slips || full.payslips).find((x) => x.user_id === u.id);
  const line = (k) => (s.lines.find((l) => l.key === k) || {}).amount;
  assert.equal(line('base'), 1136.59);            // 2,500.50 × 10 / 22
  assert.equal(line('alw:Internet'), 45.25);
  assert.equal(s.net, 1281.83);                    // 1,136.59 + 45.25 + 99.99
  await e.ok('POST', `/api/payroll/runs/${rid}/submit`, { token: o, body: {} });
  await e.ok('POST', `/api/payroll/runs/${rid}/approve`, { token: o, body: {} });
  for (const f of ['bank.csv', 'register.csv', 'bank.xlsx', 'register.xlsx']) assert.equal((await e.api('GET', `/api/payroll/runs/${rid}/${f}`, { token: o, raw: true })).status, 200, f);
  const slip = await e.api('GET', `/api/payroll/slips/${s.id}/pdf`, { token: o, raw: true });
  assert.equal(slip.status, 200);
  await e.close();
});
