'use strict';
// Payroll fairness: short hours (an option), pay never below nothing, tax in a bonus month, and expenses in
// another currency than someone's pay.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, MIN } = require('./helpers');

let env, sam, nora, bo, run;
const slip = (who) => run.slips.find((s) => s.user_id === who.id);
const line = (who, key) => slip(who).lines.find((l) => l.key === key);

before(async () => {
  env = await makeEnv();
  const { ok, tokens } = env;
  env.set(Date.UTC(2026, 8, 20, 8));
  sam = await env.person('sam', 'Sam Short', {});
  nora = await env.person('nora', 'Nora Owes', {});
  bo = await env.person('bo', 'Bo Bonus', {});
  await ok('PUT', `/api/hr/people/${sam.id}/pay`, { token: tokens.owner, body: { base: 176000, currency: 'PKR', tax_mode: 'none' } });
  await ok('PUT', `/api/hr/people/${nora.id}/pay`, { token: tokens.owner, body: { base: 100000, currency: 'PKR', tax_mode: 'none' } });
  await ok('PUT', `/api/hr/people/${bo.id}/pay`, { token: tokens.owner, body: { base: 300000, currency: 'PKR', tax_mode: 'pk' } });
  // Nora: an advance as big as a month, decided in September so October repays it
  const adv = await ok('POST', '/api/advances', { token: tokens.nora, body: { amount: 100000, months: 1, reason: 'Family' } });
  await ok('POST', `/api/advances/${adv.id}/decide`, { token: tokens.owner, body: { approve: true } });
  // Nora's pay moves to dollars after an approved rupee expense
  const ex = await ok('POST', '/api/expenses', { token: tokens.nora, body: { amount: 2500, category: 'travel', spent_on: '2026-09-18', note: 'Taxi to the client' } });
  await ok('POST', `/api/expenses/${ex.id}/decide`, { token: tokens.owner, body: { approve: true } });
  await ok('PUT', `/api/hr/people/${nora.id}/pay`, { token: tokens.owner, body: { base: 400, currency: 'USD', tax_mode: 'none' } });
  // Sam and Bo work every working day of October: Sam an hour, Bo a full day; Nora never comes
  for (let d = 1; d <= 31; d++) {
    const dow = new Date(Date.UTC(2026, 9, d)).getUTCDay(); if (dow === 0 || dow === 6) continue;
    for (const [who, mins] of [['sam', 60], ['bo', 480]]) {
      env.set(Date.UTC(2026, 9, d, 4, 0)); await ok('POST', '/api/timer/start', { token: tokens[who], body: {} });
      for (let m = 10; m <= mins; m += 10) { env.set(Date.UTC(2026, 9, d, 4, m)); await env.ping(who); }
      await ok('POST', '/api/timer/stop', { token: tokens[who], body: {} });
    }
  }
  env.set(Date.UTC(2026, 10, 2, 8));
  run = await ok('POST', '/api/payroll/runs', { token: tokens.owner, body: { period: '2026-10' } });
});
after(() => env.close());

test('short hours: off by default, then shown or taken off when chosen', async () => {
  const { ok, tokens } = env;
  assert.equal(line(sam, 'short'), undefined, 'off by default: an hour a day is paid in full, as before');
  await ok('PUT', '/api/payroll/rules', { token: tokens.owner, body: { short: { mode: 'show', allow_hours: 2 } } });
  run = await ok('POST', `/api/payroll/runs/${run.run.id}/refresh`, { token: tokens.owner });
  const shown = line(sam, 'short');
  assert.equal(shown.counted, false, 'show only: on the slip, not counted');
  await ok('PUT', '/api/payroll/rules', { token: tokens.owner, body: { short: { mode: 'deduct', allow_hours: 2 } } });
  run = await ok('POST', `/api/payroll/runs/${run.run.id}/refresh`, { token: tokens.owner });
  const l = line(sam, 'short');
  // 22 working days of 8 hours, 22 worked: 154 hours short, 2 allowed = 152 at 176,000 / 176 h = 1,000 an hour
  assert.equal(l.counted, true);
  assert.equal(l.amount, -152000);
  assert.match(l.source, /152 hours under the target on the 22 days worked, after 2 hours allowed/);
  assert.equal(line(bo, 'short'), undefined, 'a full day is never short');
  assert.equal((await env.api('PUT', '/api/payroll/rules', { token: tokens.owner, body: { short: { mode: 'sometimes' } } })).status, 400);
  await ok('PUT', '/api/payroll/rules', { token: tokens.owner, body: { short: { mode: 'off' } } });
  run = await ok('POST', `/api/payroll/runs/${run.run.id}/refresh`, { token: tokens.owner });
});

test('pay never goes below nothing: the advance waits, and HR is told', async () => {
  const s = slip(nora);
  assert.equal(s.net, 0);
  const adv = s.lines.find((l) => l.kind === 'advance');
  assert.ok(adv && adv.amount === 0 && /Nothing taken this month.*100,000 left, taken in the months after/.test(adv.source), adv && adv.source);
  assert.ok(run.checks.some((c) => c.kind === 'zero' && /Nora Owes/.test(c.text)));
});

test('a bonus month is taxed on the year, not as twelve bonus months', async () => {
  const { ok, tokens } = env;
  const before0 = slip(bo).tax;
  assert.equal(before0, 34667, 'a plain month: 3.6M a year on the brackets');
  await ok('POST', `/api/payroll/runs/${run.run.id}/items`, { token: tokens.owner, body: { user_id: bo.id, kind: 'bonus', amount: 300000, reason: 'Year-end bonus' } });
  run = await ok('GET', `/api/payroll/runs/${run.run.id}`, { token: tokens.owner });
  // the bonus adds 75,000 to the year's tax (3.6M -> 3.9M), not 89,833
  assert.equal(slip(bo).tax, 34667 + 75000);
  assert.match(slip(bo).facts.tax_note, /extra of/);
});

test('expenses in another currency than the pay are flagged, not lost', () => {
  const c = run.checks.find((x) => x.kind === 'expenses');
  assert.ok(c && /Nora Owes/.test(c.text) && /Pay these by hand/.test(c.text));
});

test('attendance starts on the HR joining date when it is later than the account', async () => {
  const { ok, tokens } = env;
  env.set(Date.UTC(2026, 10, 2, 8));
  const late = await env.person('jo', 'Jo Later', {});
  await ok('PUT', `/api/hr/people/${late.id}/record`, { token: tokens.owner, body: { joined_on: '2026-11-16' } });
  env.set(Date.UTC(2026, 10, 11, 12));
  const g = await ok('GET', `/api/attendance?from=2026-11-09&to=2026-11-10&user_id=${late.id}`, { token: tokens.owner });
  const text = JSON.stringify(g);
  assert.ok(!/"status":"absent"/.test(text), 'not absent before they start');
  assert.match(text, /"status":"before"/);
});
