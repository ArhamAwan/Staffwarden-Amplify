'use strict';
// Invoices for companies paying by bank transfer: paying from the end of the trial, the most people in each
// month (in the company's own time zone), their own price in PKR, extra lines, part of a month, the 1st at
// 10:00, emails with the PDF and a link that opens without signing in, reminders that stop, payments (part and
// full), pausing and turning back on, cancelling and making again, a final invoice when they switch back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createPlatform } = require('../platform');
const { createMailer } = require('../platform/mail');

const clock = { t: Date.UTC(2026, 10, 2, 6, 0) };   // Mon 2 Nov 2026, 11:00 in Pakistan
const at5 = (y, m, d, h, mi = 0) => Date.UTC(y, m - 1, d, h - 5, mi);   // a Pakistan clock time
const base = createMailer({ smtpConfig: null, base: 'http://localhost', store: { prepare: () => ({ run() {} }) }, log: { error() {} } });
const mailer = { ...base, configured: true };   // as if a mail server were set up: messages stay in the outbox
const mails = (kind) => base.outbox.filter((m) => m.kind === kind);
const apex = 'staffwarden.test';
const at = (slug) => `${slug}.${apex}`;
let P, port, dataDir, ctok, owner;

function req(host, method, url, { body, token } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { Host: host, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const buf = Buffer.concat(chunks); const text = buf.toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { /* not json */ } resolve({ status: res.statusCode, data: json, text, buf, headers: res.headers }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const ok = async (...a) => { const r = await req(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]} -> ${r.status} ${r.text.slice(0, 300)}`); return r.data; };
// the console's sign-in lasts 12 hours, and this test moves the clock by weeks: sign in again when needed
async function login() {
  await ok(at('admin'), 'POST', '/api/console/code', { body: { email: 'boss@staffwarden.test' } });
  const code = [...base.outbox].reverse().find((m) => m.kind === 'console_code').data.code.replace(/\D/g, '');
  ctok = (await ok(at('admin'), 'POST', '/api/console/login', { body: { email: 'boss@staffwarden.test', code } })).token;
}
const creq = async (method, url, o) => { await fresh(); return req(at('admin'), method, url, { ...o, token: ctok }); };
const fresh = async () => { if (!ctok || (await req(at('admin'), 'GET', '/api/console/invoice-settings', { token: ctok })).status === 401) await login(); };
const con = async (method, url, body) => { await fresh(); return ok(at('admin'), method, url, { token: ctok, body }); };
const sweepAt = async (t) => { clock.t = t; await P.sweep(); };
const codeFor = (email) => [...base.outbox].reverse().find((m) => m.kind === 'code' && m.to === email).data.code.replace(/\D/g, '');

test.before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-inv-'));
  P = createPlatform({ dataDir, baseDomain: apex, scheme: 'http', now: () => clock.t, mailer, seatDelayMs: 0, limitScale: 50, adminEmails: 'boss@staffwarden.test', signupMode: 'open', webDir: path.join(__dirname, '..', '..', 'web'), log: { error() {} }, sweepMs: 3600000 });
  await new Promise((r) => P.server.listen(0, r));
  port = P.server.address().port;
  // a company in Pakistan
  const s = await ok(apex, 'POST', '/api/platform/signup/start', { body: { agree: true, name: 'Sara Khan', email: 'sara@indus.test', password: 'a-long-pass-123' } });
  await ok(apex, 'POST', '/api/platform/signup/verify', { body: { token: s.token, code: codeFor('sara@indus.test') } });
  const c = await ok(apex, 'POST', '/api/platform/signup/company', { body: { token: s.token, company: 'Indus Travel', slug: 'indus', country: 'PK', size: '11-50' } });
  owner = (await ok(at('indus'), 'POST', '/api/auth/handoff', { body: { code: c.handoff } })).token;
  for (const n of ['Ali', 'Bina', 'Chand']) await ok(at('indus'), 'POST', '/api/users', { token: owner, body: { email: `${n.toLowerCase()}@indus.test`, name: `${n} Raza`, password: 'a-long-pass-123', role: 'employee' } });
  await P.syncSeats('indus');
  await login();
});
test.after(async () => { await new Promise((r) => P.server.close(r)); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('nothing goes out until the invoice details are filled in', async () => {
  const st = await con('GET', '/api/console/invoice-settings');
  assert.ok(st.blockers.pkr.some((b) => /business name/.test(b)));
  const saved = await con('POST', '/api/console/invoice-settings', { business: 'Amplify Media Technologies', address: 'Office 4, F-7, Islamabad', prefix: 'sw', days: 7, banks: { pkr: { bank: 'Meezan Bank', title: 'Amplify Media Technologies', number: '0101-0001', iban: 'PK00MEZN0001' } } });
  assert.equal(saved.prefix, 'SW');
  assert.deepEqual(saved.blockers.pkr, []);
  assert.deepEqual(saved.blockers.usd, [], 'one bank account is enough: USD invoices show the PKR one');
  assert.equal((await creq('POST', '/api/console/invoice-settings', { token: ctok, body: { prefix: 'S W!' } })).status, 400);
});

test('transfer during the trial: paying starts when the trial ends, at their own price, with extra lines', async () => {
  await con('POST', '/api/console/companies/indus/flags', { manual_billing: true });
  assert.equal(P.row('indus').billing_starts, null, 'still on trial: nothing billed yet');
  let b = await con('POST', '/api/console/companies/indus/invoicing', { currency: 'pkr', price: '1,100', from_month: '2026-11', emails: 'accounts@indus.test', billed_to: 'Indus Travel (Pvt) Ltd, Blue Area, Islamabad' });
  assert.equal(b.price_text, 'Rs 1,100');
  assert.deepEqual(b.emails, ['accounts@indus.test']);
  assert.equal((await creq('POST', '/api/console/companies/indus/invoicing', { token: ctok, body: { emails: 'a@x.test, not-an-email' } })).status, 400);
  b = (await con('POST', '/api/console/companies/indus/invoicing/extras', { label: 'Setup and training', kind: 'amount', value: '10,000', once: true })).billing;
  b = (await con('POST', '/api/console/companies/indus/invoicing/extras', { label: 'Yearly deal discount, 10%', kind: 'percent', value: -10, until_month: '2027-06' })).billing;
  assert.equal(b.extras.length, 2);
  // the trial ends on 9 Nov: the next round makes them a paying company (no more "Trial, 0 days left")
  await sweepAt(at5(2026, 11, 10, 9));
  const r = P.row('indus');
  assert.equal(r.status, 'active');
  assert.equal(r.billing_starts, r.trial_ends_at);
  // billed in advance: the month the trial ends in is invoiced the day it ends, whole
  assert.equal(mails('invoice_new').length, 1);
  const nov = (await con('GET', '/api/console/invoices')).rows[0];
  assert.equal(nov.number, 'SW-2026-0001'); assert.equal(nov.period, '2026-11'); assert.equal(nov.seats, 3); assert.equal(nov.due_on, '2026-11-17');
  const nd = await con('GET', `/api/console/invoices/${nov.id}`);
  // 3 × 1,100 = 3,300; setup 10,000 once; 10% off Staffwarden only (−330)
  assert.deepEqual(nd.lines.map((l) => l.amount_text), ['Rs 3,300', 'Rs 10,000', '−Rs 330']);
  assert.equal(nd.total_text, 'Rs 12,970');
  await con('POST', `/api/console/invoices/${nov.id}/pay`, { paid_on: '2026-11-10', reference: 'NOV-1' });
  // more people mid-month, then fewer: the most at one time counts
  for (const n of ['Dua', 'Ehsan']) await ok(at('indus'), 'POST', '/api/users', { token: owner, body: { email: `${n.toLowerCase()}@indus.test`, name: `${n} Malik`, password: 'a-long-pass-123', role: 'employee' } });
  clock.t = at5(2026, 11, 15, 12); await P.syncSeats('indus');
  const users = await ok(at('indus'), 'GET', '/api/users', { token: owner });
  const dua = (Array.isArray(users) ? users : users.users).find((u) => u.email === 'dua@indus.test');
  await ok(at('indus'), 'PATCH', `/api/users/${dua.id}`, { token: owner, body: { active: false } });
  clock.t = at5(2026, 11, 20, 12); await P.syncSeats('indus');
  assert.equal(P.row('indus').seats, 4);
});

test('the 1st at 10:00 Pakistan time: that month, in advance, the PDF attached and a link that needs no sign-in', async () => {
  await sweepAt(at5(2026, 12, 1, 9, 30));
  assert.equal(mails('invoice_new').length, 1, 'not before 10:00 on the 1st');
  await sweepAt(at5(2026, 12, 1, 10, 5));
  const m = mails('invoice_new').slice(1);
  assert.equal(m.length, 1);
  assert.equal(m[0].to, 'accounts@indus.test, sara@indus.test', 'the billing address, with the owner copied');
  assert.equal(m[0].attachments[0].type, 'application/pdf');
  assert.ok(m[0].attachments[0].size > 1500);
  const list = await con('GET', '/api/console/invoices');
  const inv = list.rows.find((x) => x.period === '2026-12');
  assert.equal(inv.number, 'SW-2026-0002');
  assert.equal(inv.due_on, '2026-12-08'); assert.equal(inv.seats, 4);
  const d = await con('GET', `/api/console/invoices/${inv.id}`);
  // December, whole: the 4 people on it on the 1st × 1,100 = 4,400; the setup was one time; 10% off (−440)
  assert.deepEqual(d.lines.map((l) => l.amount_text), ['Rs 4,400', '−Rs 440']);
  assert.match(d.lines[0].detail, /People on it on 1 Dec/);
  assert.equal(d.total_text, 'Rs 3,960');
  // the link in the email, and its PDF; a made-up one is refused
  const page = await req(apex, 'GET', `/invoice/${d.link.split('/invoice/')[1]}`);
  assert.equal(page.status, 200); assert.match(page.text, /SW-2026-0002/); assert.match(page.text, /Meezan Bank/);
  const pdf = await req(apex, 'GET', `/invoice/${d.link.split('/invoice/')[1]}.pdf`);
  assert.equal(pdf.headers['content-type'], 'application/pdf'); assert.equal(pdf.buf.slice(0, 5).toString(), '%PDF-');
  assert.equal((await req(apex, 'GET', '/invoice/not-a-real-token-at-all-1234')).status, 404);
  // made once: another round doesn't make it again
  await sweepAt(at5(2026, 12, 1, 15));
  assert.equal(mails('invoice_new').length, 2);
  // the owner sees it in Settings › Billing and can download it
  const bill = await ok(at('indus'), 'GET', '/api/billing', { token: owner });
  assert.equal(bill.invoicing.invoices[0].number, 'SW-2026-0002');
  assert.equal(bill.invoicing.bank.bank, 'Meezan Bank');
  const own = await req(at('indus'), 'GET', `/api/billing/invoices/${inv.id}/pdf`, { token: owner });
  assert.equal(own.status, 200); assert.equal(own.buf.slice(0, 5).toString(), '%PDF-');
});

test('reminders: 2 days before, on the day, late (and you are told), then weekly twice and they stop', async () => {
  await sweepAt(at5(2026, 12, 6, 11));
  assert.equal(mails('invoice_soon').length, 1);
  await sweepAt(at5(2026, 12, 8, 11));
  assert.equal(mails('invoice_due').length, 1);
  await sweepAt(at5(2026, 12, 9, 11));
  assert.equal(mails('invoice_late').length, 1);
  assert.equal(mails('invoice_late_admin')[0].to, 'boss@staffwarden.test');
  await sweepAt(at5(2026, 12, 9, 18));
  assert.equal(mails('invoice_late').length, 1, 'once a stage');
  // a missed week sends only the latest stage, not two at once
  await sweepAt(at5(2026, 12, 20, 11));
  assert.equal(mails('invoice_late').length, 2);
  const late = await con('GET', '/api/console/invoices?show=late');
  assert.equal(late.rows.length, 1); assert.equal(late.rows[0].late_days, 12);
  assert.equal(late.late[0].text, 'Rs 3,960');
});

test('pausing is your call; part payment, then the rest turns them back on', async () => {
  const id = (await con('GET', '/api/console/invoices?show=waiting')).rows[0].id;
  await con('POST', '/api/console/companies/indus/pause', { reason: 'SW-2026-0002 not paid' });
  assert.equal(P.row('indus').status, 'paused');
  let d = await con('POST', `/api/console/invoices/${id}/pay`, { paid_on: '2026-12-20', amount: '2,000', reference: '88213' });
  assert.equal(d.status, 'open'); assert.ok(d.part); assert.equal(d.left_text, 'Rs 1,960');
  assert.match(mails('invoice_paid').at(-1).subject, /received Rs 2,000/);
  assert.equal(P.row('indus').status, 'paused', 'still owes the rest');
  assert.equal((await creq('POST', `/api/console/invoices/${id}/pay`, { token: ctok, body: { amount: '10,000' } })).status, 400, 'more than what’s left');
  assert.equal((await creq('POST', `/api/console/invoices/${id}/cancel`, { token: ctok, body: { reason: 'x' } })).status, 409, 'part paid: no cancelling');
  d = await con('POST', `/api/console/invoices/${id}/pay`, { paid_on: '2026-12-21' });
  assert.equal(d.status, 'paid'); assert.equal(d.paid_on, '2026-12-21');
  assert.equal(P.row('indus').status, 'active', 'paid in full: on again');
  assert.match(mails('invoice_paid').at(-1).subject, /is paid/);
  // no more reminders for a paid invoice
  const n = mails('invoice_late').length;
  await sweepAt(at5(2026, 12, 23, 11));
  assert.equal(mails('invoice_late').length, n);
});

test('a month with nobody joining still counts; cancel and make again with a new number', async () => {
  // nobody joined or left: the daily round still recorded it (4 people)
  await sweepAt(at5(2027, 1, 1, 10, 30));
  const jan = (await con('GET', '/api/console/invoices')).rows.find((x) => x.period === '2027-01');
  assert.equal(jan.number, 'SW-2027-0001', 'numbers start again each year');
  assert.equal(jan.seats, 4);
  const d = await con('GET', `/api/console/invoices/${jan.id}`);
  assert.deepEqual(d.lines.map((l) => l.amount_text), ['Rs 4,400', '−Rs 440'], 'setup was one time; the discount carries on');
  // a wrong price: change it from January and make January's invoice again
  assert.equal((await creq('POST', '/api/console/companies/indus/invoicing', { token: ctok, body: { currency: 'pkr', price: '1,000', from_month: '2027-01' } })).status, 409, 'January is invoiced: cancel first');
  assert.equal((await creq('POST', `/api/console/invoices/${jan.id}/cancel`, { token: ctok, body: {} })).status, 400, 'a reason is needed');
  await con('POST', `/api/console/invoices/${jan.id}/cancel`, { reason: 'Wrong price' });
  await con('POST', '/api/console/companies/indus/invoicing', { currency: 'pkr', price: '1,000', from_month: '2027-01' });
  const c = await creq('GET', '/api/console/companies/indus/invoicing', { token: ctok });
  assert.equal(c.data.price_text, 'Rs 1,000');
  // the round makes January again (the cancelled one doesn't count)
  await sweepAt(at5(2027, 1, 1, 12));
  const again = (await con('GET', '/api/console/invoices?show=waiting')).rows[0];
  assert.equal(again.number, 'SW-2027-0002'); assert.equal(again.total_text, 'Rs 3,600');
  assert.match(mails('invoice_cancelled').at(-1).text, /Wrong price/);
  const cancelled = await con('GET', '/api/console/invoices?show=cancelled');
  assert.equal(cancelled.rows[0].number, 'SW-2027-0001');
});

test('cancel and make again in one step; a manual invoice; never two billings for one company', async () => {
  const open = (await con('GET', '/api/console/invoices?show=waiting')).rows[0];
  const r = await con('POST', `/api/console/invoices/${open.id}/cancel`, { reason: 'Billed to the wrong office', remake: true });
  assert.equal(r.made.number, 'SW-2027-0003'); assert.equal(r.made.replaces, 'SW-2027-0002');
  assert.match(mails('invoice_cancelled').at(-1).text, /replaced by invoice SW-2027-0003/);
  const m = await con('POST', '/api/console/companies/indus/invoices', { lines: [{ label: 'Extra training day', amount: '15,000' }], note: 'As agreed' });
  assert.equal(m.kind, 'manual'); assert.equal(m.total_text, 'Rs 15,000');
  // a company still on a card can't also be invoiced
  const s = await ok(apex, 'POST', '/api/platform/signup/start', { body: { agree: true, name: 'Tom Ford', email: 'tom@ridge.test', password: 'a-long-pass-123' } });
  await ok(apex, 'POST', '/api/platform/signup/verify', { body: { token: s.token, code: codeFor('tom@ridge.test') } });
  await ok(apex, 'POST', '/api/platform/signup/company', { body: { token: s.token, company: 'Ridge Co', slug: 'ridge', country: 'US', size: '11-50' } });
  P.store.prepare("UPDATE companies SET stripe_subscription = 'sub_x', stripe_status = 'active' WHERE slug = 'ridge'").run();
  const refused = await creq('POST', '/api/console/companies/ridge/flags', { token: ctok, body: { manual_billing: true } });
  assert.equal(refused.status, 409); assert.match(refused.data.error, /charged twice/);
});

test('back to a card: January was billed in advance, so no final invoice; nothing after', async () => {
  clock.t = at5(2027, 1, 10, 12);
  await con('POST', '/api/console/companies/indus/flags', { manual_billing: false });
  const rows = (await con('GET', '/api/console/invoices?slug=indus')).rows;
  assert.ok(!rows.some((x) => x.kind === 'final'), 'January is already invoiced');
  assert.equal(rows.filter((x) => x.period === '2027-01' && x.status !== 'cancelled').length, 1);
  // February brings nothing: they're on a card now
  const before = mails('invoice_new').length;
  await sweepAt(at5(2027, 2, 1, 11));
  assert.equal(mails('invoice_new').length, before);
});

test('the dollar rate for switching to PKR, and a test invoice emailed only to you', async () => {
  // no live look-up off the server: a starting rate, then your own
  let b = await con('GET', '/api/console/companies/indus/invoicing');
  assert.equal(b.fx.source, 'start');
  assert.equal(b.fx.rate, 280);
  await con('POST', '/api/console/invoice-settings', { usd_pkr: '281.5' });
  b = await con('GET', '/api/console/companies/indus/invoicing');
  assert.deepEqual([b.fx.rate, b.fx.source], [281.5, 'set']);
  assert.equal((await creq('POST', '/api/console/invoice-settings', { body: { usd_pkr: '3' } })).status, 400);
  await con('POST', '/api/console/invoice-settings', { usd_pkr: '' });
  assert.equal((await con('GET', '/api/console/invoice-settings')).fx.source, 'start');
  // the test: the real PDF, to the console user only, nothing saved
  const before = (await con('GET', '/api/console/invoices?show=all')).rows.length;
  const n = mails('invoice_test').length;
  const r = await con('POST', '/api/console/companies/indus/invoicing/test');
  assert.equal(r.to, 'boss@staffwarden.test');
  const m = mails('invoice_test');
  assert.equal(m.length, n + 1);
  const last = m[m.length - 1];
  assert.deepEqual([].concat(last.to), ['boss@staffwarden.test']);
  assert.equal(last.attachments.length, 1);
  assert.equal((await con('GET', '/api/console/invoices?show=all')).rows.length, before);
});

test('a test invoice still shows something for a company on its trial with nobody on it', async () => {
  const s = await ok(apex, 'POST', '/api/platform/signup/start', { body: { agree: true, name: 'Tess Tee', email: 'tess@trial.test', password: 'a-long-pass-123' } });
  await ok(apex, 'POST', '/api/platform/signup/verify', { body: { token: s.token, code: codeFor('tess@trial.test') } });
  await ok(apex, 'POST', '/api/platform/signup/company', { body: { token: s.token, company: 'Trial Co', slug: 'trialco', country: 'PK', size: '1-10' } });
  await con('POST', '/api/console/companies/trialco/flags', { manual_billing: true });
  const r = await con('POST', '/api/console/companies/trialco/invoicing/test');
  assert.ok(r.notes.length >= 1, JSON.stringify(r));
  assert.match(r.amount, /\$/);
});

test('a test invoice can be deleted for good, and then its test company removed', async () => {
  await con('POST', '/api/console/companies/trialco/invoicing', { currency: 'usd', price: '5' });
  const inv = await con('POST', '/api/console/companies/trialco/invoices', { lines: [{ label: 'Test charge', amount: '10' }] });
  const id = inv.id || (inv.invoice && inv.invoice.id);
  assert.ok(id, JSON.stringify(inv).slice(0, 200));
  await con('POST', `/api/console/invoices/${id}/pay`, {});
  assert.equal((await con('GET', '/api/console/companies/trialco')).removable, false);
  assert.equal((await creq('POST', '/api/console/companies/trialco/remove', { body: { confirm: 'trialco' } })).status, 400);
  await con('DELETE', `/api/console/invoices/${id}`);
  assert.equal((await creq('GET', `/api/console/invoices/${id}`)).status, 404);
  assert.equal((await con('GET', '/api/console/companies/trialco')).removable, true);
  await con('POST', '/api/console/companies/trialco/remove', { confirm: 'trialco' });
});

test('a preview PDF to download, and a company whose invoices are not emailed (no reminders either)', async () => {
  await con('POST', '/api/console/companies/indus/flags', { manual_billing: true });
  await con('POST', '/api/console/companies/indus/invoicing', { currency: 'usd', price: '5' });
  const res = await creq('GET', '/api/console/companies/indus/invoicing/preview.pdf');
  assert.equal(res.status, 200);
  assert.equal(res.text.slice(0, 5), '%PDF-');
  const b = await con('POST', '/api/console/companies/indus/invoicing', { send: false });
  assert.equal(b.send, false);
  const n0 = mails('invoice_new').length;
  const inv = await con('POST', '/api/console/companies/indus/invoices', { lines: [{ label: 'Set-up', amount: '20' }], send: false });
  assert.equal(inv.emailed, false);
  assert.equal(mails('invoice_new').length, n0, 'not emailed');
  // past its due day: no reminder goes to a company you send invoices to yourself
  const r0 = ['invoice_soon', 'invoice_due', 'invoice_late'].reduce((s, k) => s + mails(k).filter((m) => m.data && m.data.number === inv.number).length, 0);
  await sweepAt(clock.t + 12 * 86400000);
  const r1 = ['invoice_soon', 'invoice_due', 'invoice_late'].reduce((s, k) => s + mails(k).filter((m) => m.data && m.data.number === inv.number).length, 0);
  assert.equal(r1, r0);
  // pressing Email it still sends it
  await con('POST', `/api/console/invoices/${inv.id}/send`);
  assert.equal(mails('invoice_new').length, n0 + 1);
  assert.equal((await con('GET', `/api/console/invoices/${inv.id}`)).emailed, true);
  await con('POST', '/api/console/companies/indus/invoicing', { send: true });
});

test('people to bill set by hand: billed as set, whoever is on it; empty bills everyone on it', async () => {
  P.store.prepare("UPDATE companies SET people_limit = 25 WHERE slug = 'indus'").run();
  let b = await con('POST', '/api/console/companies/indus/invoicing', { people: '20' });
  assert.equal(b.people, 20);
  assert.equal(b.people_limit, 25);
  assert.equal(b.next_people, 20);
  assert.equal(b.next_by_fixed, true);
  const res = await creq('GET', '/api/console/companies/indus/invoicing/preview.pdf');
  assert.equal(res.status, 200);
  assert.equal((await creq('POST', '/api/console/companies/indus/invoicing', { body: { people: '2.5' } })).status, 400);
  b = await con('POST', '/api/console/companies/indus/invoicing', { people: null });
  assert.equal(b.people, null);
  assert.equal(b.next_by_fixed, false);
  P.store.prepare("UPDATE companies SET people_limit = NULL WHERE slug = 'indus'").run();
});

test('New invoice › Subscription: the monthly invoice for a month, worked out and made with nothing typed', async () => {
  await con('POST', '/api/console/companies/indus/flags', { manual_billing: true });
  const s0 = await con('GET', '/api/console/invoice-settings');
  await con('POST', '/api/console/invoice-settings', { banks: { ...s0.banks, usd: { bank: 'Payoneer', title: 'Staffwarden', iban: 'US00TEST0001' } } });
  // the run already billed this month in advance: cancel it, to make it here
  let pv = await con('GET', '/api/console/companies/indus/invoicing/month');
  const made = (await con('GET', '/api/console/invoices?slug=indus')).rows.find((x) => x.number === pv.months[0].invoiced);
  if (made) { await con('POST', `/api/console/invoices/${made.id}/cancel`, { reason: 'Made by hand instead' }); pv = await con('GET', '/api/console/companies/indus/invoicing/month'); }
  assert.ok(pv.months.length >= 1);
  assert.equal(pv.months[0].this_month, true, 'this month first');
  assert.ok(pv.lines.length >= 1, JSON.stringify(pv).slice(0, 300));
  assert.ok(pv.total_text);
  const month = pv.months.find((m) => !m.invoiced && m.this_month).month;
  const inv = await con('POST', '/api/console/companies/indus/invoices/month', { month, send: false });
  assert.equal(inv.kind, 'monthly');
  assert.equal(inv.period, month);
  assert.equal(inv.emailed, false);
  const again = await creq('POST', '/api/console/companies/indus/invoices/month', { body: { month, send: false } });
  assert.equal(again.status, 409);
  assert.match(again.data.error, /already invoiced/);
  assert.equal((await con('GET', `/api/console/companies/indus/invoicing/month?month=${month}`)).invoiced, inv.number);
});

test('End the trial: a transfer company on its trial starts paying now', async () => {
  const s = await ok(apex, 'POST', '/api/platform/signup/start', { body: { agree: true, name: 'Ena Trial', email: 'ena@trial.test', password: 'a-long-pass-123' } });
  await ok(apex, 'POST', '/api/platform/signup/verify', { body: { token: s.token, code: codeFor('ena@trial.test') } });
  await ok(apex, 'POST', '/api/platform/signup/company', { body: { token: s.token, company: 'Ena Co', slug: 'enaco', country: 'PK', size: '1-10' } });
  assert.equal((await creq('POST', '/api/console/companies/enaco/end-trial', { body: {} })).status, 409, 'needs bank transfer first');
  await con('POST', '/api/console/companies/enaco/flags', { manual_billing: true });
  await con('POST', '/api/console/companies/enaco/invoicing', { people: 3 });
  // still on the trial: only this month is offered (they didn't pay for last month), already worked out
  const pv0 = await con('GET', '/api/console/companies/enaco/invoicing/month');
  assert.deepEqual(pv0.months.map((m) => m.this_month), [true]);
  assert.equal(pv0.nothing, false);
  // a pause left over from before (say, the demo ended) and then more trial days, with no 'active' in between:
  // they're on again, so this month is still billed
  const ins = P.store.prepare('INSERT INTO company_events (slug, at, kind, detail) VALUES (?, ?, ?, ?)');
  ins.run('enaco', new Date(clock.t - 20 * 86400000).toISOString(), 'paused', 'The demo ended');
  ins.run('enaco', new Date(clock.t - 10 * 86400000).toISOString(), 'demo.made_real', 'by test');
  assert.equal((await con('GET', '/api/console/companies/enaco/invoicing/month')).nothing, false, 'made real ends the pause');
  P.store.prepare("DELETE FROM company_events WHERE slug = 'enaco' AND kind = 'demo.made_real'").run();
  const pz = await con('GET', '/api/console/companies/enaco/invoicing/month');
  assert.equal(pz.nothing, true, 'still paused: nothing to bill');
  assert.match(pz.why, /paused for all of/);
  ins.run('enaco', new Date(clock.t - 5 * 86400000).toISOString(), 'extended', '7 days by test');
  assert.equal((await con('GET', '/api/console/companies/enaco/invoicing/month')).nothing, false, 'more trial days end the pause');
  const c = await con('POST', '/api/console/companies/enaco/end-trial', {});
  assert.equal(c.status, 'active');
});
