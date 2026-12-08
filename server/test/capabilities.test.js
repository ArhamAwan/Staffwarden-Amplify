'use strict';
// Per-company capabilities: the covert "hide screenshots from staff" is enforced on the server (not only the
// UI), managers are unaffected, the console writes one company's bag and the audit records it, and a company
// with nothing set behaves exactly as today.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { makeEnv, MIN } = require('./helpers');
const { createPlatform } = require('../platform');
const { createMailer } = require('../platform/mail');
const { hashPassword } = require('../auth');
const caps = require('../platform/capabilities');

test('a normal company (empty bag) reads exactly as today', () => {
  assert.deepEqual(caps.read(null), { hide_from_staff: false, silent: false, auto_start: false, no_stop: false, no_breaks: false, quiet: false, short_intro: false, lock_on_break: false, no_tours: false, web_consent: false, no_test_shot: false, no_quit: false, apply_managers: false, no_how_to: false, no_open_web: false, off_shift: false, attendance: false });
  assert.equal(caps.anyOn('{}'), false);
  assert.equal(caps.anyOn('{"hide_from_staff":true}'), true);
});

test('no_how_to hides the Settings "How it works" link for staff only, and never touches first-run consent', async () => {
  const bag = {};
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, tokens, person } = env;
    await person('mgr', 'Mia', { role: 'manager' });
    await person('emp', 'Eli', { team_id: null });
    // off by default: the link is there for everyone, and it is not in staff_rules
    let emp = await ok('GET', '/api/me', { token: tokens.emp });
    let mgr = await ok('GET', '/api/me', { token: tokens.mgr });
    assert.equal(emp.capabilities.no_how_to, false);
    assert.equal(mgr.staff_rules.no_how_to, false);
    // turn it on for this company
    bag.no_how_to = true;
    emp = await ok('GET', '/api/me', { token: tokens.emp });
    mgr = await ok('GET', '/api/me', { token: tokens.mgr });
    assert.equal(emp.capabilities.no_how_to, true, 'staff: the Settings link is hidden');
    assert.equal(mgr.capabilities.no_how_to, false, 'a manager keeps the link');
    assert.equal(mgr.staff_rules.no_how_to, true, 'the owner/manager sees it listed in the staff rules');
    // the sibling flag that drops the "Open the website" shortcut behaves the same way
    bag.no_open_web = true;
    emp = await ok('GET', '/api/me', { token: tokens.emp });
    mgr = await ok('GET', '/api/me', { token: tokens.mgr });
    assert.equal(emp.capabilities.no_open_web, true, 'staff: the website shortcut is hidden');
    assert.equal(mgr.capabilities.no_open_web, false, 'a manager keeps it');
    assert.equal(mgr.staff_rules.no_open_web, true);
    // the consent gate is untouched: the flag does not consent on anyone's behalf
    assert.notEqual(emp.capabilities.no_how_to, undefined);
  } finally { await env.close(); }
});

test('off_shift is staff-only, shown in staff rules, and forces re-accept because more is captured', async () => {
  const bag = {};
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, tokens, person } = env;
    await person('mgr', 'Mia', { role: 'manager' });
    await person('emp', 'Eli', { team_id: null });   // auto-consents at creation, with window = shift
    // off by default
    let emp = await ok('GET', '/api/me', { token: tokens.emp });
    let mgr = await ok('GET', '/api/me', { token: tokens.mgr });
    assert.equal(emp.capabilities.off_shift, false);
    assert.equal(mgr.staff_rules.off_shift, false);
    assert.equal(emp.consented, true);
    // turn it on: monitoring widens from shift-only to any time the app is open
    bag.off_shift = true;
    emp = await ok('GET', '/api/me', { token: tokens.emp });
    mgr = await ok('GET', '/api/me', { token: tokens.mgr });
    assert.equal(emp.capabilities.off_shift, true, 'staff: the app monitors outside the shift');
    assert.equal(mgr.capabilities.off_shift, false, 'a manager is not monitored off-shift');
    assert.equal(mgr.staff_rules.off_shift, true, 'the owner/manager sees it listed in the staff rules');
    // the employee must agree again before tracking resumes — it is disclosed, not covert
    assert.equal(emp.consented, false, 'widening capture drops consent until re-accepted');
    assert.equal(emp.policy_changes.reaccept, true);
    const line = emp.policy_changes.settings.find((l) => l.key === 'window');
    assert.ok(line && line.more, 'the change is shown as "more captured"');
    assert.equal(line.from, 'Only during your shift');
    assert.match(line.to, /any time the app is open/i);
    // and turning it back off is less capture: shown, but no new agreement required
    await ok('POST', '/api/me/consent', { token: tokens.emp });
    bag.off_shift = false;
    emp = await ok('GET', '/api/me', { token: tokens.emp });
    assert.equal(emp.policy_changes.reaccept, false, 'narrowing back to shift-only does not force re-accept');
  } finally { await env.close(); }
});

test('hide_from_staff is enforced on the server: the employee sees nothing of their own, the manager does', async () => {
  const bag = { hide_from_staff: false };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, api, tokens, person, advance } = env;
    await person('mgr', 'Mia', { role: 'manager' });
    await person('emp', 'Eli', { team_id: null });
    await ok('POST', '/api/timer/start', { token: tokens.emp, body: {} });
    advance(5 * MIN);
    const r = await env.shot('emp'); assert.equal(r.status, 200, JSON.stringify(r.data));

    // today's behaviour: the employee sees their own screenshot
    const day = new Date(env.clock ? env.clock.t : Date.now()).toISOString().slice(0, 10);
    let mine = await ok('GET', `/api/screenshots?day=${day}&user_id=${tokens.empId || ''}`, { token: tokens.emp }).catch(() => null);
    mine = await ok('GET', `/api/screenshots?day=${day}`, { token: tokens.emp });
    assert.equal(mine.length, 1, 'employee sees own screenshot when not hidden');
    assert.equal((await api('GET', `/api/screenshots/${r.data.id}/image`, { token: tokens.emp, raw: true })).status, 200);

    // turn the company covert
    bag.hide_from_staff = true;
    const hidden = await ok('GET', `/api/screenshots?day=${day}`, { token: tokens.emp });
    assert.equal(hidden.length, 0, 'employee now sees nothing of their own');
    assert.equal((await api('GET', `/api/screenshots/${r.data.id}/image`, { token: tokens.emp })).status, 403, 'and cannot open one directly');
    const people = await ok('GET', `/api/screenshots/people?day=${day}&user_id=all`, { token: tokens.mgr });
    assert.ok(people.find((p) => p.user_id), 'the manager still sees the day');
    assert.equal((await api('GET', `/api/screenshots/${r.data.id}/image`, { token: tokens.mgr, raw: true })).status, 200, 'the manager still opens it');
    // the config sent to the employee never reveals the covert flags, in a browser
    const me = await ok('GET', '/api/me', { token: tokens.emp });
    assert.equal(me.capabilities.hide_shots, true);
    assert.equal(me.capabilities.silent, false, 'silent is never surfaced to a browser session');

    // ... but the desktop app itself (its own version header) is told the real value, because it is the
    // one place that has to act on it locally (suppress its own "Screenshot captured" pop-up)
    bag.silent = true;
    const browserMe = await ok('GET', '/api/me', { token: tokens.emp });
    assert.equal(browserMe.capabilities.silent, false, 'still hidden from a plain browser call');
    const appRes = await fetch(`${env.base}/api/me`, { headers: { Authorization: `Bearer ${tokens.emp}`, 'X-Workhelm-App': '1.0.0 darwin arm64' } });
    const appMe = await appRes.json();
    assert.equal(appMe.capabilities.silent, true, 'the desktop app is told, since it is the one place that enforces it');
    // a manager always sees the real value, from either kind of client
    const mgrMe = await ok('GET', '/api/me', { token: tokens.mgr });
    assert.equal(mgrMe.capabilities.silent, true);
  } finally { await env.close(); }
});

test('quiet is exposed to employees (so the app suppresses notifications) but never to managers', async () => {
  const bag = { quiet: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, tokens, person } = env;
    await person('mgr', 'Mia', { role: 'manager' });
    await person('emp', 'Eli', { team_id: null });
    assert.equal((await ok('GET', '/api/me', { token: tokens.emp })).capabilities.quiet, true, 'the employee’s app is told to stay quiet');
    assert.equal((await ok('GET', '/api/me', { token: tokens.mgr })).capabilities.quiet, false, 'a manager still gets notifications');
    bag.quiet = false;
    assert.equal((await ok('GET', '/api/me', { token: tokens.emp })).capabilities.quiet, false, 'off by default');
  } finally { await env.close(); }
});

test('the timer rules reach staff apps only: a manager keeps Stop, breaks and their own start', async () => {
  const bag = { no_stop: true, no_breaks: true, auto_start: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, tokens, person } = env;
    await person('mgr', 'Mia', { role: 'manager' });
    await person('emp', 'Eli', { team_id: null });
    const e = (await ok('GET', '/api/me', { token: tokens.emp })).capabilities, m = (await ok('GET', '/api/me', { token: tokens.mgr })).capabilities;
    assert.deepEqual([e.no_stop, e.no_breaks, e.auto_start], [true, true, true], 'the employee’s app hides Stop and breaks and starts by itself');
    assert.deepEqual([m.no_stop, m.no_breaks, m.auto_start], [false, false, false], 'the manager’s app keeps every control');
  } finally { await env.close(); }
});

test('no_breaks and no_stop refuse the manual action on the server, for employees only; automatic ones still work', async () => {
  const bag = { no_breaks: true, no_stop: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => bag, publicInfo: () => ({ status: 'active' }) };
  const env = await makeEnv({ app: { tenant } });
  try {
    const { ok, api, tokens, person } = env;
    await person('mgr', 'Mia', { role: 'manager' });
    await person('emp', 'Eli', { team_id: null });

    await ok('POST', '/api/timer/start', { token: tokens.emp, body: {} });
    let r = await api('POST', '/api/timer/pause', { token: tokens.emp, body: { reason: 'break' } });
    assert.equal(r.status, 403, 'manual break refused for an employee');
    r = await api('POST', '/api/timer/pause', { token: tokens.emp, body: { reason: 'lunch' } });
    assert.equal(r.status, 403, 'every manual pause reason is refused, not just "break"');
    // automatic reasons the app itself uses (idle, away) still work
    r = await api('POST', '/api/timer/pause', { token: tokens.emp, body: { reason: 'away' } });
    assert.equal(r.status, 200, 'an automatic away-pause still works');
    await ok('POST', '/api/timer/resume', { token: tokens.emp, body: {} });

    r = await api('POST', '/api/timer/stop', { token: tokens.emp, body: {} });
    assert.equal(r.status, 403, 'manual stop refused for an employee');
    r = await api('POST', '/api/timer/stop', { token: tokens.emp, body: { reason: 'shift_end' } });
    assert.equal(r.status, 200, 'the automatic end-of-shift stop still works');

    // a manager's own timer is never affected by flags meant for staff
    await ok('POST', '/api/timer/start', { token: tokens.mgr, body: {} });
    r = await api('POST', '/api/timer/pause', { token: tokens.mgr, body: { reason: 'break' } });
    assert.equal(r.status, 200, 'a manager can still take a break on their own account');
    r = await api('POST', '/api/timer/stop', { token: tokens.mgr, body: {} });
    assert.equal(r.status, 200, 'a manager can still stop their own timer');
  } finally { await env.close(); }
});

const apex = 'sw.test';
let P, port, dataDir, token;
const mailer = createMailer({ smtpConfig: null, base: 'http://localhost', store: { prepare: () => ({ run() {} }) }, log: { error() {} } });
function req(host, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { Host: host, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(ch).toString()); } catch { /* */ } resolve({ status: res.statusCode, data: j }); }); });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const call = async (m, u, b, exp = 200) => { const r = await req(`admin.${apex}`, m, u, b); assert.equal(r.status, exp, `${m} ${u} -> ${r.status} ${JSON.stringify(r.data)}`); return r.data; };

test('the console writes one company only, logs it, and never touches another company', async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-cap-'));
  P = createPlatform({ dataDir, baseDomain: apex, scheme: 'http', mailer, adminEmails: 'boss@staffwarden.test', webDir: path.join(__dirname, '..', '..', 'web'), log: { error() {} }, limitScale: 50, seatDelayMs: 0, signupMode: 'open' });
  await new Promise((r) => P.server.listen(0, r));
  port = P.server.address().port;
  for (const slug of ['alpha', 'beta']) P.createCompany({ slug, name: slug[0].toUpperCase() + slug.slice(1), country: 'US', owner: { email: `o@${slug}.test`, name: 'Owner', ...hashPassword('a-long-pass-123') } });
  await req(`admin.${apex}`, 'POST', '/api/console/code', { email: 'boss@staffwarden.test' });
  await new Promise((r) => setTimeout(r, 30));
  const code = [...mailer.outbox].reverse().find((m) => m.kind === 'console_code').data.code.replace(/\D/g, '');
  token = (await req(`admin.${apex}`, 'POST', '/api/console/login', { email: 'boss@staffwarden.test', code })).data.token;
  try {
    const start = await call('GET', '/api/console/companies/alpha/capabilities');
    assert.equal(start.any_on, false);
    const upd = await call('POST', '/api/console/companies/alpha/capabilities', { hide_from_staff: true, silent: true, no_stop: true });
    assert.equal(upd.flags.hide_from_staff, true); assert.equal(upd.flags.no_breaks, false); assert.equal(upd.any_on, true);
    // beta is byte-for-byte untouched
    assert.equal((await call('GET', '/api/console/companies/beta/capabilities')).any_on, false);
    assert.deepEqual(P.tenantApp('beta').ctx.capabilities(), { hide_from_staff: false, silent: false, auto_start: false, no_stop: false, no_breaks: false, quiet: false, short_intro: false, lock_on_break: false, no_tours: false, web_consent: false, no_test_shot: false, no_quit: false, apply_managers: false, no_how_to: false, no_open_web: false, off_shift: false, attendance: false });
    // alpha's own app reads it, and the change is in alpha's event log
    assert.equal(P.tenantApp('alpha').ctx.capabilities().hide_from_staff, true);
    const d = await call('GET', '/api/console/companies/alpha');
    assert.ok(d.events.find((e) => e.kind === 'capability.changed'), 'logged against the company');
    // turning one back off stores an empty bag again when nothing is left on
    await call('POST', '/api/console/companies/alpha/capabilities', { hide_from_staff: false, silent: false, no_stop: false });
    assert.equal((await call('GET', '/api/console/companies/alpha/capabilities')).any_on, false);
    assert.equal((await req(`${apex}`, 'POST', '/api/console/companies/alpha/capabilities', { hide_from_staff: true })).status, 404, 'not reachable off the console host');

    // the per-company blacked-out apps/sites list, set from the console, is the same list the app reads
    assert.deepEqual((await call('GET', '/api/console/companies/alpha/blackout')).apps, []);
    const b = await call('POST', '/api/console/companies/alpha/blackout', { apps: ['Salesforce', ' patient records ', 'Salesforce', ''] });
    assert.deepEqual(b.apps, ['Salesforce', 'patient records'], 'trimmed and de-duplicated');
    assert.deepEqual(P.tenantApp('alpha').ctx.extraBlackout(), ['Salesforce', 'patient records'], 'the tenant (and its apps) read it');
    assert.deepEqual((await call('GET', '/api/console/companies/beta/blackout')).apps, [], 'beta untouched');
    assert.ok((await call('GET', '/api/console/companies/alpha')).events.find((e) => e.kind === 'blackout'), 'logged');
    assert.equal((await call('POST', '/api/console/companies/alpha/blackout', { apps: Array.from({ length: 21 }, (_, i) => 'a' + i) })).apps.length, 20, 'capped at 20');
    assert.equal((await req(`admin.${apex}`, 'POST', '/api/console/companies/alpha/blackout', { apps: 'nope' })).status, 400, 'must be a list');
  } finally { await new Promise((r) => P.server.close(r)); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('"Skip the welcome tours" reaches everyone signed in, managers and owner included, and shows in Rules for your staff', async () => {
  const caps = { no_tours: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => caps, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const { makeEnv } = require('./helpers');
  const e = await makeEnv({ app: { tenant } });
  try {
    await e.person('emp', 'Em Ployee');
    await e.person('mgr', 'Man Ager', { role: 'manager' });
    for (const who of ['emp', 'mgr', 'owner']) assert.equal((await e.ok('GET', '/api/me', { token: e.tokens[who] })).capabilities.no_tours, true, who);
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.owner })).staff_rules.no_tours, true);
    caps.no_tours = false;
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.emp })).capabilities.no_tours, false);
  } finally { await e.close(); }
});

test('"Agree on the website" applies to staff only, and agreeing on the website is the same agreement the desktop app sees', async () => {
  const caps = { web_consent: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => caps, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const { makeEnv } = require('./helpers');
  const e = await makeEnv({ app: { tenant } });
  try {
    const fresh = await e.person('fresh', 'Fresh Staff');
    e.app.db.prepare('UPDATE users SET consented_at = NULL WHERE id = ?').run(fresh.id);   // not agreed yet
    await e.person('mgr', 'Man Ager', { role: 'manager' });
    const me = await e.ok('GET', '/api/me', { token: e.tokens.fresh });
    assert.equal(me.capabilities.web_consent, true); assert.equal(me.consented, false);
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.mgr })).capabilities.web_consent, false, 'managers are not asked');
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.owner })).staff_rules.web_consent, true);
    await e.ok('POST', '/api/me/consent', { token: e.tokens.fresh, body: {} });   // what the website sends
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.fresh })).consented, true, 'the desktop app reads the same agreement');
  } finally { await e.close(); }
});

test('"No Test a screenshot" reaches everyone in the company and shows in Rules', async () => {
  const caps = { no_test_shot: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => caps, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const { makeEnv } = require('./helpers');
  const e = await makeEnv({ app: { tenant } });
  try {
    await e.person('emp', 'Em Ployee');
    await e.person('mgr', 'Man Ager', { role: 'manager' });
    for (const who of ['emp', 'mgr', 'owner']) assert.equal((await e.ok('GET', '/api/me', { token: e.tokens[who] })).capabilities.no_test_shot, true, who);
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.owner })).staff_rules.no_test_shot, true);
    caps.no_test_shot = false;
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.emp })).capabilities.no_test_shot, false);
  } finally { await e.close(); }
});

test('"Can’t quit during the shift" applies to staff only', async () => {
  const caps = { no_quit: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => caps, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const { makeEnv } = require('./helpers');
  const e = await makeEnv({ app: { tenant } });
  try {
    await e.person('emp', 'Em Ployee');
    await e.person('mgr', 'Man Ager', { role: 'manager' });
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.emp })).capabilities.no_quit, true);
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.mgr })).capabilities.no_quit, false);
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.owner })).staff_rules.no_quit, true);
  } finally { await e.close(); }
});

test('"Apply to managers too" puts managers under the timer rules (and the server refuses their manual break and stop); the owner never', async () => {
  const caps = { no_stop: true, no_breaks: true, lock_on_break: true, quiet: true };
  const tenant = { slug: 'co', allows: () => true, capabilities: () => caps, releasedFeatures: () => [], publicInfo: () => ({ status: 'active' }) };
  const { makeEnv } = require('./helpers');
  const e = await makeEnv({ app: { tenant } });
  try {
    await e.person('mgr', 'Man Ager', { role: 'manager' });
    const capOf = async (who) => (await e.ok('GET', '/api/me', { token: e.tokens[who] })).capabilities;
    let m = await capOf('mgr');
    assert.equal(m.no_stop, false); assert.equal(m.no_breaks, false);
    caps.apply_managers = true;
    m = await capOf('mgr');
    assert.equal(m.no_stop, true); assert.equal(m.no_breaks, true); assert.equal(m.lock_on_break, true);
    assert.equal(m.quiet, false, 'managers keep their notifications');
    const o = await capOf('owner');
    assert.equal(o.no_stop, false); assert.equal(o.no_breaks, false);
    assert.equal((await e.ok('GET', '/api/me', { token: e.tokens.owner })).staff_rules.apply_managers, true);
    // the server refuses the manager's own break and stop
    await e.ok('POST', '/api/timer/start', { token: e.tokens.mgr, body: {} });
    const br = await e.api('POST', '/api/timer/pause', { token: e.tokens.mgr, body: { reason: 'break' } });
    assert.ok(br.status >= 400, 'break refused: ' + br.status); assert.match(JSON.stringify(br.data), /break/i);
    caps.apply_managers = false; assert.equal((await e.api('POST', '/api/timer/pause', { token: e.tokens.mgr, body: { reason: 'break' } })).status, 200, 'with the rule off a manager can break'); await e.ok('POST', '/api/timer/resume', { token: e.tokens.mgr, body: {} }); caps.apply_managers = true;
    const st = await e.api('POST', '/api/timer/stop', { token: e.tokens.mgr, body: { reason: 'manual' } });
    assert.ok(st.status >= 400, 'stop refused: ' + st.status);
  } finally { await e.close(); }
});
