'use strict';
// Invoices for companies that pay by bank transfer, in advance. On the 1st (10:00 in the company's own time zone)
// each one is invoiced for that month (the month its trial ends in, on the day it ends; always whole calendar
// months): the number of people set for it by hand, else the people on it then, × its own price, in USD or PKR, only
// for the days it was billable (from the end of its trial, to the day it closed or went back to a card, less
// whole days it was paused), plus its extra lines. The invoice is emailed from Staffwarden's own address to
// the billing addresses with the owner copied, the PDF attached and a link that opens without signing in.
// Reminders: 2 days before it's due, on the day, then 1, 7 and 14 days late; then they stop and the console
// flags it. Nothing is ever paused automatically. Money is kept in hundredths (cents, or paisa for rupees,
// where every amount is rounded to whole rupees).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pdf, PAGE_W } = require('../lib/pdf');
const PNG = require('../lib/png');
const { HttpError, need } = require('../lib/http');

const DAY = 86400000;
const CURRENCIES = ['usd', 'pkr'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STAGES = [['soon', -2], ['due', 0], ['late1', 1], ['late2', 7], ['late3', 14]];
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

const round = (v, cur) => (cur === 'pkr' ? Math.round(v / 100) * 100 : Math.round(v));
function fmt(v, cur) {
  const neg = v < 0, a = Math.abs(v);
  const s = cur === 'pkr' ? `Rs ${Math.round(a / 100).toLocaleString('en-US')}` : `$${(a / 100).toLocaleString('en-US', { minimumFractionDigits: a % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
  return neg ? `−${s}` : s;
}
const monthLabel = (m) => (m ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : '');
const dayLong = (d) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const dayShort = (d) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}`;
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const monthAdd = (m, n) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const monthDays = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
const isMonth = (s) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
// money typed in a form: "1,100", "Rs 1,100", "$3.20" → hundredths
function parseMoney(s, cur) {
  const v = Number(String(s ?? '').replace(/[^0-9.\-]/g, ''));
  if (!Number.isFinite(v) || String(s ?? '').trim() === '') return null;
  return round(Math.round(v * 100), cur);
}
const DEFAULTS = { business: '', address: '', tax_no: '', prefix: 'SW', days: 7, banks: { pkr: { bank: '', title: '', number: '', iban: '' }, usd: { bank: '', title: '', number: '', iban: '', swift: '' } } };

function createInvoicing({ store, now, iso, row, setRow, event, mailer, tenantApp, countSeats, urlOf, apexUrl, consoleUrl, adminEmails, markActive, listCents, webDir, log, liveFx = false }) {
  // ---------------- invoice details (kept in the platform's key-value table) ----------------
  function settings() {
    let v = {};
    try { v = JSON.parse((store.prepare("SELECT value FROM kv WHERE key = 'invoices'").get() || {}).value || '{}'); } catch { v = {}; }
    return { ...DEFAULTS, ...v, banks: { pkr: { ...DEFAULTS.banks.pkr, ...((v.banks || {}).pkr || {}) }, usd: { ...DEFAULTS.banks.usd, ...((v.banks || {}).usd || {}) } } };
  }
  function saveSettings(b, who) {
    const cur = settings();
    const str = (x, n) => String(x ?? '').trim().slice(0, n);
    const next = {
      business: b.business != null ? str(b.business, 120) : cur.business,
      address: b.address != null ? str(b.address, 300) : cur.address,
      tax_no: b.tax_no != null ? str(b.tax_no, 60) : cur.tax_no,
      prefix: b.prefix != null ? str(b.prefix, 8).toUpperCase() : cur.prefix,
      days: b.days != null ? Math.round(Number(b.days)) : cur.days,
      banks: { pkr: { ...cur.banks.pkr }, usd: { ...cur.banks.usd } },
      usd_pkr: b.usd_pkr === undefined ? (cur.usd_pkr ?? null) : (b.usd_pkr === null || String(b.usd_pkr).trim() === '' ? null : Math.round(Number(String(b.usd_pkr).replace(/[,\s]/g, '')) * 100) / 100),
    };
    need(next.usd_pkr === null || (Number.isFinite(next.usd_pkr) && next.usd_pkr >= 50 && next.usd_pkr <= 2000), 400, 'The dollar rate is how many rupees one dollar buys, like 280');
    need(/^[A-Z0-9]{1,8}$/.test(next.prefix), 400, 'The number prefix is 1 to 8 letters or digits, like SW');
    need(Number.isInteger(next.days) && next.days >= 0 && next.days <= 90, 400, 'Days to pay is 0 to 90');
    for (const c of CURRENCIES) {
      const src = (b.banks || {})[c];
      if (src) for (const k of Object.keys(next.banks[c])) if (src[k] != null) next.banks[c][k] = str(src[k], 80);
    }
    store.prepare("INSERT INTO kv (key, value) VALUES ('invoices', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
    event('*', 'invoice.settings', `Invoice details saved by ${who}`);
    return next;
  }
  // ---------------- the dollar rate, to turn a dollar price into rupees ----------------
  // Your own rate from Invoice details when you set one; otherwise the day's rate, looked up at most every
  // 12 hours on the live server; 280 until the first look-up. It's only used to fill in a rupee price when a
  // company is switched to PKR: an invoice always uses the price saved for that company.
  const FX_START = 280;
  function fx() {
    const set = settings().usd_pkr;
    if (set) return { rate: set, source: 'set', at: null };
    let v = null;
    try { v = JSON.parse((store.prepare("SELECT value FROM kv WHERE key = 'fx_usd_pkr'").get() || {}).value || 'null'); } catch { v = null; }
    return v && v.rate ? { rate: v.rate, source: 'live', at: v.at } : { rate: FX_START, source: 'start', at: null };
  }
  let fxBusy = false;
  async function refreshFx() {
    if (!liveFx || fxBusy) return;
    const f = fx();
    if (f.source === 'live' && f.at && now() - Date.parse(f.at) < 12 * 3600 * 1000) return;
    fxBusy = true;
    try {
      const j = await (await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(8000) })).json();
      const v = Number(j && j.rates && j.rates.PKR);
      if (v >= 50 && v <= 2000) store.prepare("INSERT INTO kv (key, value) VALUES ('fx_usd_pkr', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ rate: Math.round(v * 100) / 100, at: iso() }));
    } catch (e) { log.warn && log.warn('fx', e.message); } finally { fxBusy = false; }
  }

  // what stops invoices for a currency from going out (empty = nothing)
  function blockers(cur) {
    const s = settings(), out = [];
    if (!mailer.configured) out.push('Sending email isn’t set up on the server yet');
    if (!s.business) out.push('Add your business name in Invoice details');
    if (!bankFor(s, cur)) out.push('Add a bank account in Invoice details');
    return out;
  }
  // the account an invoice shows under How to pay: the one in the invoice's own currency, or else the other one
  // (with its currency named), so one account is enough
  const filled = (b) => !!(b && b.bank && b.title && (b.iban || b.number));
  function bankFor(s, cur) {
    if (filled(s.banks[cur])) return { ...s.banks[cur], cur, other: false };
    const o = CURRENCIES.find((c) => c !== cur && filled(s.banks[c]));
    return o ? { ...s.banks[o], cur: o, other: true } : null;
  }
  const bankRows = (b, number) => (b ? [['Bank', b.bank], ['Account title', b.title], ['Account number', b.number], ['IBAN', b.iban], ['SWIFT code', b.swift], ['Account currency', b.other ? b.cur.toUpperCase() : null]] : []).concat([['Reference', number]]).filter((x) => x[1]);

  // ---------------- a company's own time zone, months and the most people in each ----------------
  const tzOf = (slug, at = now()) => { try { const a = tenantApp(slug); return a ? a.ctx.calc.companyTz(at) : 0; } catch { return 0; } };
  const localDay = (slug, ms = now()) => new Date(ms + tzOf(slug, ms) * 60000).toISOString().slice(0, 10);
  const localHour = (slug, ms = now()) => new Date(ms + tzOf(slug, ms) * 60000).getUTCHours();
  function recordSeats(slug, n) {
    const month = localDay(slug).slice(0, 7);
    store.prepare(`INSERT INTO seat_months (slug, month, peak, last, updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(slug, month) DO UPDATE SET peak = MAX(peak, excluded.peak), last = excluded.last, updated_at = excluded.updated_at`).run(slug, month, n, n, iso());
  }
  const seatsIn = (slug, month) => (store.prepare('SELECT peak FROM seat_months WHERE slug = ? AND month = ?').get(slug, month) || {}).peak;

  // ---------------- each company's price, history and extra lines ----------------
  function priceFor(r, month) {
    const p = store.prepare('SELECT * FROM inv_prices WHERE slug = ? AND from_month <= ? ORDER BY from_month DESC, id DESC LIMIT 1').get(r.slug, month);
    if (p) return { currency: p.currency, amount: p.amount, from_month: p.from_month, note: p.note };
    return { currency: 'usd', amount: r.custom_cents != null ? r.custom_cents : listCents, from_month: null, note: r.custom_note || null };
  }
  const prices = (slug) => store.prepare('SELECT id, from_month, currency, amount, note, set_by, set_at FROM inv_prices WHERE slug = ? ORDER BY from_month DESC, id DESC').all(slug);
  const extrasFor = (slug, month) => store.prepare(`SELECT * FROM inv_extras WHERE slug = ? AND active = 1 AND from_month <= ? AND (until_month IS NULL OR until_month >= ?) AND (once = 0 OR used_by IS NULL) ORDER BY id`).all(slug, month, month);
  const extras = (slug) => store.prepare('SELECT * FROM inv_extras WHERE slug = ? AND active = 1 ORDER BY id').all(slug);
  const emailsOf = (r) => { let a = []; try { a = JSON.parse(r.inv_emails || '[]'); } catch { a = []; } return Array.isArray(a) ? a : []; };
  const recipients = (r) => [...new Set([...emailsOf(r), r.owner_email].filter(Boolean).map((e) => String(e).toLowerCase()))];
  const daysToPay = (r) => (Number.isInteger(r.inv_days) ? r.inv_days : settings().days);

  // the days of a month the company is billed for: from billing_starts, to billing_ends, less whole days paused
  function billableDays(r, month) {
    const first = `${month}-01`, last = `${month}-${String(monthDays(month)).padStart(2, '0')}`;
    let from = first, to = last;
    if (r.billing_starts) { const s = localDay(r.slug, Date.parse(r.billing_starts)); if (s > from) from = s; }
    if (r.billing_ends) { const e = localDay(r.slug, Date.parse(r.billing_ends)); if (e < to) to = e; }
    if (from > to) return { days: 0, of: monthDays(month), from, to };
    // a month that's billable at all is billed whole, from the 1st: no part months for the start or end of billing
    from = first; to = last;
    // paused: from a 'paused' or 'closed' event to the next one that switched it back on: 'active', a demo made
    // real, or more trial days (both put a paused company back on its trial)
    const ON = ['active', 'demo.made_real', 'extended'];
    const evs = store.prepare("SELECT at, kind FROM company_events WHERE slug = ? AND kind IN ('paused','closed','active','demo.made_real','extended') ORDER BY id").all(r.slug)
      .map((e) => ({ ...e, kind: ON.includes(e.kind) ? 'active' : e.kind }));
    let paused = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      let state = false, activeThatDay = false;
      for (const e of evs) {
        const ed = localDay(r.slug, Date.parse(e.at));
        if (ed < d) state = e.kind !== 'active';
        else if (ed === d && e.kind === 'active') activeThatDay = true;
      }
      if (state && !activeThatDay) paused++;
    }
    return { days: daysBetween(from, to) + 1 - paused, of: monthDays(month), from, to, paused };
  }

  // the lines for a month (nothing is saved)
  function compute(r, month, { minPeople = 0 } = {}) {
    const price = priceFor(r, month), cur = price.currency;
    const span = billableDays(r, month);
    if (span.days <= 0) return null;
    // a number of people set by hand for this company is billed as it is, whoever is on it; otherwise the most
    // people on it at one time in the month
    const setPeople = Number(r.inv_people) > 0 ? Number(r.inv_people) : 0;
    const people = Math.max(minPeople, setPeople || (seatsIn(r.slug, month) ?? countSeats(r.slug)));
    const byLimit = !!setPeople;
    const today = localDay(r.slug), over = month < today.slice(0, 7);
    const lines = [];
    const part = span.days < span.of;
    const base = round(people * price.amount * (span.days / span.of), cur);
    lines.push({ label: `Staffwarden, ${monthLabel(month)}`, detail: `${byLimit ? 'People billed, as agreed' : over ? `The most people on it at one time in ${MONTHS[Number(month.slice(5, 7)) - 1]}` : `People on it on ${dayShort(today)}`}${part ? `, ${dayShort(span.from)}–${dayShort(span.to)} (${span.days} of ${span.of} days)` : ''}`, qty: people, unit: price.amount, amount: base, kind: 'base' });
    const ex = extrasFor(r.slug, month);
    let fixed = 0;
    for (const e of ex.filter((x) => x.kind === 'amount')) { lines.push({ label: e.label, detail: e.once ? 'One time' : e.until_month ? `Until ${monthLabel(e.until_month)}` : 'Every month', amount: round(e.value, cur), extra: e.id }); fixed += round(e.value, cur); }
    for (const e of ex.filter((x) => x.kind === 'percent')) {
      const on = e.applies === 'all' ? base + fixed : base;
      lines.push({ label: e.label, detail: `${e.value < 0 ? '' : '+'}${(e.value / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}% of ${e.applies === 'all' ? 'everything above' : 'Staffwarden'}${e.once ? ', one time' : e.until_month ? `, until ${monthLabel(e.until_month)}` : ''}`, amount: round(on * e.value / 10000, cur), extra: e.id });
    }
    const subtotal = lines.reduce((s, l) => s + l.amount, 0);
    const taxPct = Number(r.inv_tax_pct) || 0;
    const tax = round(subtotal * taxPct / 100, cur);
    return { month, currency: cur, lines, subtotal, tax_pct: taxPct, tax, total: subtotal + tax, seats: people, by_fixed: byLimit, span, price };
  }

  // ---------------- making an invoice ----------------
  function nextNumber(year) {
    const s = settings();
    const seq = (store.prepare('SELECT MAX(seq) AS m FROM invoices WHERE year = ?').get(year).m || 0) + 1;
    return { seq, number: `${s.prefix}-${year}-${String(seq).padStart(4, '0')}` };
  }
  function create(r, { period = null, kind, calc, by = 'Staffwarden', note = null, replaces = null }) {
    const issued = localDay(r.slug);
    const year = Number(issued.slice(0, 4));
    let id;
    store.exec('BEGIN IMMEDIATE');
    try {
      const { seq, number } = nextNumber(year);
      const token = crypto.randomBytes(24).toString('base64url');
      id = Number(store.prepare(`INSERT INTO invoices (number, year, seq, slug, company_name, period, kind, currency, issued_on, due_on, created_at, subtotal, tax_pct, tax, total, billed_to, emails, token, seats, note, created_by, replaces)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(number, year, seq, r.slug, r.name, period, kind, calc.currency, issued, addDays(issued, daysToPay(r)), iso(),
        calc.subtotal, calc.tax_pct, calc.tax, calc.total, r.inv_billed_to || r.name, JSON.stringify(recipients(r)), token, calc.seats ?? null, note, by, replaces).lastInsertRowid);
      calc.lines.forEach((l, i) => store.prepare('INSERT INTO invoice_lines (invoice_id, pos, label, detail, qty, unit, amount) VALUES (?,?,?,?,?,?,?)').run(id, i, l.label, l.detail || null, l.qty ?? null, l.unit ?? null, l.amount));
      for (const l of calc.lines) if (l.extra) store.prepare('UPDATE inv_extras SET used_by = ? WHERE id = ? AND once = 1').run(id, l.extra);
      if (replaces) store.prepare('UPDATE invoices SET replaced_by = ? WHERE id = ?').run(id, replaces);
      store.exec('COMMIT');
    } catch (e) { store.exec('ROLLBACK'); throw e; }
    const inv = get(id);
    event(r.slug, 'invoice.made', `${inv.number}, ${fmt(inv.total, inv.currency)}${period ? ` for ${monthLabel(period)}` : ''} by ${by}`);
    return inv;
  }
  const get = (id) => store.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
  const linesOf = (id) => store.prepare('SELECT label, detail, qty, unit, amount FROM invoice_lines WHERE invoice_id = ? ORDER BY pos').all(id);
  const paymentsOf = (id) => store.prepare('SELECT id, paid_on, amount, reference, recorded_by, created_at FROM invoice_payments WHERE invoice_id = ? ORDER BY id').all(id);
  const emailsSent = (id) => store.prepare('SELECT kind, at, to_addr, ok, error FROM invoice_emails WHERE invoice_id = ? ORDER BY id').all(id);
  const left = (inv) => Math.max(0, inv.total - inv.paid);
  const linkOf = (inv) => `${apexUrl}/invoice/${inv.token}`;

  // the monthly invoice for a month (or a final one up to today), made and sent; null when there's nothing to bill
  async function invoiceMonth(r, month, { kind = 'monthly', by = 'Staffwarden', send = true } = {}) {
    if (store.prepare("SELECT 1 FROM invoices WHERE slug = ? AND period = ? AND status != 'cancelled'").get(r.slug, month)) return null;
    const calc = compute(r, month);
    if (!calc || calc.total <= 0) return null;   // nothing to pay: no invoice, no reminders
    const inv = create(r, { period: month, kind, calc, by });
    if (send) await sendEmail(inv, 'invoice_new');
    return inv;
  }

  // ---------------- the PDF ----------------
  let owl = null;
  try { owl = PNG.decode(fs.readFileSync(path.join(webDir, 'icons', 'icon-192.png'))); } catch { owl = null; }
  function pdf(inv, lines = linesOf(inv.id), pays = paymentsOf(inv.id)) {
    const s = settings();
    const doc = new Pdf();
    const M = 48, R = PAGE_W - M, W = R - M, ink = '#1A1D1B', mute = '#5B625D', soft = '#F4F5F1', rule = '#DCDFD8', acc = '#4A3FC2';
    const money = (v) => fmt(v, inv.currency);
    const due = inv.status === 'cancelled' ? 0 : left(inv);
    // the top: who it's from, and what it is
    doc.rect(0, 0, PAGE_W, 6, { fill: acc });
    if (owl) doc.image(M, 40, 36, 36, owl);
    doc.text(M + 46, 56, 'Staffwarden', { size: 16, bold: true, color: ink });
    doc.text(M + 46, 71, s.business ? `by ${s.business}` : 'Time tracking, HR and payroll', { size: 9.5, color: mute, maxW: 230 });
    doc.text(R, 60, 'INVOICE', { size: 22, bold: true, color: ink, align: 'right' });
    if (inv.status !== 'open' || inv.paid > 0) {
      const tag = inv.status === 'cancelled' ? 'CANCELLED' : inv.status === 'paid' ? 'PAID' : 'PART PAID';
      const col = inv.status === 'cancelled' ? '#A3261B' : '#1B6E44';
      doc.text(R, 78, tag, { size: 10.5, bold: true, color: col, align: 'right' });
    }
    // the facts in one strip
    let y = 100;
    doc.rect(M, y, W, 52, { fill: soft });
    const facts = [['Invoice number', inv.number], ['Issued', dayLong(inv.issued_on)], ['Due', dayLong(inv.due_on)], [inv.status === 'paid' ? 'Paid' : 'Amount due', inv.status === 'paid' ? dayLong(inv.paid_on) : money(due)]];
    const fw = W / 4;
    facts.forEach(([k, v], i) => {
      const x = M + 14 + i * fw;
      doc.text(x, y + 20, k, { size: 8.5, color: mute });
      doc.text(x, y + 37, v, { size: i === 3 ? 12 : 10.5, bold: true, color: i === 3 ? acc : ink, maxW: fw - 20 });
    });
    // billed to | from, each in its own half; long lines wrap inside their half
    y += 80;
    const half = (W - 28) / 2;
    const party = (x, title, name, rest) => {
      let yy = y;
      doc.text(x, yy, title, { size: 8.5, bold: true, color: mute }); yy += 17;
      yy = doc.para(x, yy, name, { size: 11.5, color: ink, maxW: half, lead: 1.3 }) + 1;
      for (const t of rest.filter(Boolean)) yy = doc.para(x, yy, t, { size: 9.5, color: '#333833', maxW: half, lead: 1.4 });
      return yy;
    };
    const billed = String(inv.billed_to || '').trim();
    const emails = JSON.parse(inv.emails || '[]');
    const y1 = party(M, 'BILLED TO', inv.company_name, [billed && billed !== inv.company_name ? billed : '', ...emails.slice(0, 2)]);
    const y2 = party(M + half + 28, 'FROM', s.business || 'Staffwarden', [s.address, s.tax_no ? `Tax number ${s.tax_no}` : '', 'hello@staffwarden.com']);
    y = Math.max(y1, y2) + 18;
    // the lines
    const cQ = R - 190, cU = R - 100, dW = cQ - M - 70;
    doc.rect(M, y, W, 26, { fill: soft });
    doc.text(M + 12, y + 17, 'Description', { size: 8.5, bold: true, color: mute });
    doc.text(cQ, y + 17, 'People', { size: 8.5, bold: true, color: mute, align: 'right' });
    doc.text(cU, y + 17, 'Each', { size: 8.5, bold: true, color: mute, align: 'right' });
    doc.text(R - 12, y + 17, 'Amount', { size: 8.5, bold: true, color: mute, align: 'right' });
    y += 26;
    for (const l of lines) {
      if (y > 690) { doc.page(); y = 60; }
      y += 20;
      const top = y;
      y = doc.para(M + 12, y, l.label, { size: 10.5, color: ink, maxW: dW, lead: 1.3 }) - 2;
      if (l.detail) y = doc.para(M + 12, y + 2, l.detail, { size: 8.8, color: mute, maxW: dW, lead: 1.35 });
      if (l.qty != null) doc.text(cQ, top, String(l.qty), { size: 10.5, color: ink, align: 'right' });
      if (l.unit != null) doc.text(cU, top, money(l.unit), { size: 10.5, color: ink, align: 'right' });
      doc.text(R - 12, top, money(l.amount), { size: 10.5, bold: true, color: l.amount < 0 ? '#1B6E44' : ink, align: 'right' });
      y += 6; doc.line(M, y, R, y, { color: rule });
    }
    // the totals, on the right
    const tx = R - 240; y += 22;
    const row = (k, v, color = '#333833') => { doc.text(tx, y, k, { size: 10, color, maxW: 150 }); doc.text(R - 12, y, v, { size: 10, color, align: 'right' }); y += 18; };
    row('Subtotal', money(inv.subtotal));
    row(inv.tax_pct ? `Tax ${inv.tax_pct}%` : 'Tax', inv.tax_pct ? money(inv.tax) : 'None');
    for (const p of pays) row(`Paid ${dayShort(p.paid_on)}${p.reference ? `, ref ${p.reference}` : ''}`, `−${money(p.amount)}`, '#1B6E44');
    y += 4;
    doc.rect(tx - 12, y - 4, R - tx + 12, 40, { fill: inv.status === 'cancelled' ? '#F8DEDA' : '#E9E7FB' });
    doc.text(tx, y + 20, inv.status === 'cancelled' ? 'Cancelled' : inv.status === 'paid' ? 'Paid in full' : pays.length ? 'Left to pay' : 'Amount due', { size: 11, bold: true, color: ink });
    doc.text(R - 12, y + 22, money(due), { size: 17, bold: true, color: inv.status === 'cancelled' ? '#A3261B' : acc, align: 'right' });
    y += 52;
    if (inv.note) { y = doc.para(M, y + 4, inv.note, { size: 9.5, color: '#333833', maxW: W }) + 4; }
    // how to pay
    if (inv.status === 'open') {
      const rows = bankRows(bankFor(s, inv.currency), inv.number);
      const h = 40 + rows.length * 17 + 30;
      if (y + h > 790) { doc.page(); y = 60; }
      y += 8;
      doc.rect(M, y, 3, h, { fill: acc });
      doc.rect(M + 3, y, W - 3, h, { fill: soft });
      doc.text(M + 20, y + 24, 'How to pay', { size: 11.5, bold: true, color: ink });
      let yy = y + 44;
      for (const [k, v] of rows) { doc.text(M + 20, yy, k, { size: 9.5, color: mute }); doc.text(M + 140, yy, v, { size: 10, bold: true, color: ink, maxW: W - 160 }); yy += 17; }
      doc.para(M + 20, yy + 4, `Please use the invoice number as the transfer’s reference, so we can match your payment.${emailsThem(inv.slug) ? ' A receipt is emailed once it’s in.' : ''}`, { size: 8.8, color: '#333833', maxW: W - 40 });
    }
    doc.line(M, 806, R, 806, { color: rule });
    doc.text(M, 821, `${s.business || 'Staffwarden'} · hello@staffwarden.com`, { size: 8.5, color: mute });
    doc.text(R, 821, inv.number, { size: 8.5, color: mute, align: 'right' });
    return doc.toBuffer({ title: `Invoice ${inv.number}`, author: s.business || 'Staffwarden' });
  }
  const attachment = (inv) => ({ filename: `${inv.number}.pdf`, type: 'application/pdf', content: pdf(inv) });

  // ---------------- emails ----------------
  function mailData(inv) {
    const r = row(inv.slug) || {};
    const ls = linesOf(inv.id), base = ls[0];
    return {
      company: inv.company_name, number: inv.number, period: inv.period ? monthLabel(inv.period) : '', amount: fmt(inv.total, inv.currency), left: fmt(left(inv), inv.currency), part: inv.paid > 0,
      due: dayLong(inv.due_on), dueShort: dayShort(inv.due_on), link: linkOf(inv),
      summary: base && base.qty != null ? `${base.qty} ${base.qty === 1 ? 'person' : 'people'} at ${fmt(base.unit, inv.currency)} each${ls.length > 1 ? ', with extra lines' : ''}` : '',
      url: `${consoleUrl}/#/invoices?i=${inv.id}`, owner: r.owner_email,
    };
  }
  // Emails to the company itself go only when "Email invoices to them" is on, or when you press Email it / Send
  // again (force). Emails to you (to = a list) always go.
  const emailsThem = (slug) => { const c = row(slug); return !c || c.inv_send !== 0; };
  async function sendEmail(inv, kind, extra = {}, to = null, force = false) {
    const fresh = get(inv.id);
    if (!to && !force && !emailsThem(fresh.slug)) return { ok: true, skipped: true };
    const list = to || recipients(row(fresh.slug) || { inv_emails: fresh.emails });
    const attach = ['invoice_new', 'invoice_soon', 'invoice_due', 'invoice_late', 'invoice_paid', 'invoice_cancelled'].includes(kind) ? [attachment(fresh)] : [];
    const r = await mailer.send(kind, list, { ...mailData(fresh), ...extra }, fresh.slug, { attachments: attach });
    store.prepare('INSERT INTO invoice_emails (invoice_id, kind, at, to_addr, ok, error) VALUES (?,?,?,?,?,?)').run(fresh.id, kind, iso(), list.join(', '), r && r.ok ? 1 : 0, r && r.error ? r.error : null);
    return r;
  }

  // ---------------- payments, cancelling ----------------
  async function pay(id, b, who) {
    const inv = get(id);
    need(inv, 404, 'No such invoice');
    need(inv.status === 'open', 409, inv.status === 'paid' ? 'This invoice is already paid' : 'A cancelled invoice can’t be paid');
    const on = b.paid_on ? String(b.paid_on) : localDay(inv.slug);
    need(isDay(on) && on <= localDay(inv.slug, now() + DAY), 400, 'Give the day it was paid');
    const amount = b.amount == null || b.amount === '' ? left(inv) : parseMoney(b.amount, inv.currency);
    need(amount != null && amount > 0, 400, 'Give the amount received');
    need(amount <= left(inv), 400, `That’s more than the ${fmt(left(inv), inv.currency)} left on it`);
    const ref = String(b.reference || '').trim().slice(0, 80) || null;
    store.prepare('INSERT INTO invoice_payments (invoice_id, paid_on, amount, reference, recorded_by, created_at) VALUES (?,?,?,?,?,?)').run(id, on, amount, ref, who, iso());
    const paid = inv.paid + amount, full = paid >= inv.total;
    store.prepare('UPDATE invoices SET paid = ?, status = ?, paid_on = ? WHERE id = ?').run(paid, full ? 'paid' : 'open', full ? on : null, id);
    event(inv.slug, 'invoice.paid', `${inv.number}: ${fmt(amount, inv.currency)}${ref ? ` (ref ${ref})` : ''}${full ? ', paid in full' : `, ${fmt(inv.total - paid, inv.currency)} left`}, by ${who}`);
    // paused for not paying, and now nothing is late: on again
    const r = row(inv.slug);
    if (full && r && r.status === 'paused' && !r.closed_at && !lateOf(inv.slug).length) markActive(inv.slug, `Invoice ${inv.number} paid`);
    const fresh = get(id);
    const nextOn = (() => { const rr = row(inv.slug); if (!rr || !rr.manual_billing || rr.billing_ends) return null; const d = localDay(inv.slug); return dayLong(`${monthAdd(d.slice(0, 7), 1)}-01`); })();
    await sendEmail(fresh, 'invoice_paid', { part: !full, got: fmt(amount, inv.currency), paidOn: dayLong(on), next: full ? nextOn : null });
    return detail(id);
  }
  async function cancel(id, b, who) {
    const inv = get(id);
    need(inv, 404, 'No such invoice');
    need(inv.status === 'open', 409, inv.status === 'paid' ? 'A paid invoice can’t be cancelled. Add a credit line to the next invoice instead.' : 'This invoice is already cancelled');
    need(inv.paid === 0, 409, 'Part of this invoice is paid, so it can’t be cancelled. Record the rest, or add a credit line to the next invoice.');
    const reason = String(b.reason || '').trim().slice(0, 200);
    need(reason, 400, 'Say why it’s cancelled; they see this');
    store.prepare("UPDATE invoices SET status = 'cancelled', cancelled_at = ?, cancel_reason = ? WHERE id = ?").run(iso(), reason, id);
    store.prepare('UPDATE inv_extras SET used_by = NULL WHERE used_by = ?').run(id);   // one-time lines go on the next one again
    event(inv.slug, 'invoice.cancelled', `${inv.number}: ${reason}, by ${who}`);
    let made = null;
    if (b.remake && inv.period) {
      const r = row(inv.slug);
      const calc = compute(r, inv.period);
      need(calc, 409, 'There’s nothing to bill for that month now');
      made = create(r, { period: inv.period, kind: inv.kind === 'manual' ? 'monthly' : inv.kind, calc, by: who, replaces: id });
    }
    await sendEmail(get(id), 'invoice_cancelled', { reason, replacement: made ? made.number : null });
    if (made) await sendEmail(made, 'invoice_new');
    return { cancelled: detail(id), made: made ? detail(made.id) : null };
  }
  async function manual(r, b, who) {
    need(r.manual_billing, 409, 'Only a company paying by bank transfer can be invoiced here');
    const cur = priceFor(r, localDay(r.slug).slice(0, 7)).currency;
    const ls = Array.isArray(b.lines) ? b.lines.slice(0, 20) : [];
    need(ls.length, 400, 'Add at least one line');
    const lines = ls.map((l) => {
      const label = String(l.label || '').trim().slice(0, 120);
      const amount = parseMoney(l.amount, cur);
      need(label, 400, 'Every line needs a description');
      need(amount != null && amount !== 0, 400, `Give an amount for “${label}”`);
      return { label, detail: String(l.detail || '').trim().slice(0, 160) || null, amount };
    });
    const subtotal = lines.reduce((s, l) => s + l.amount, 0);
    need(subtotal > 0, 400, 'The invoice must come to more than zero');
    const taxPct = Number(r.inv_tax_pct) || 0, tax = round(subtotal * taxPct / 100, cur);
    const inv = create(r, { kind: 'manual', calc: { currency: cur, lines, subtotal, tax_pct: taxPct, tax, total: subtotal + tax, seats: null }, by: who, note: String(b.note || '').trim().slice(0, 300) || null });
    if (b.send !== false) await sendEmail(inv, 'invoice_new', {}, null, true);
    return detail(inv.id);
  }

  // ---------------- the subscription invoice for a month, made by hand ----------------
  // What New invoice › Subscription shows and makes: the company's monthly invoice for last month or this one,
  // worked out exactly as the 1st-of-the-month run does (their price, their people to bill or the most people
  // on it, the days billable from the end of the trial, extra lines, tax). Nothing to type.
  // made by hand, the month you pick is billed whole, even during the trial
  const forMonth = (r) => ({ ...r, billing_starts: null, billing_ends: null });
  // last month and this one, but never a month before they started paying (the month billing starts in, or
  // the month the trial ends in); this month comes first
  function monthChoices(r) {
    const m = localDay(r.slug).slice(0, 7);
    const startAt = r.billing_starts || r.trial_ends_at || r.created_at;
    const start = startAt ? localDay(r.slug, Date.parse(startAt)).slice(0, 7) : m;
    return [m, monthAdd(m, -1)].filter((x) => x === m || x >= start).map((x) => {
      const had = store.prepare("SELECT number FROM invoices WHERE slug = ? AND period = ? AND status != 'cancelled'").get(r.slug, x);
      return { month: x, label: monthLabel(x), this_month: x === m, invoiced: had ? had.number : null };
    });
  }
  function monthPreview(r, month) {
    need(r.manual_billing, 409, 'Only a company paying by bank transfer is invoiced here');
    const months = monthChoices(r);
    const pick = months.find((x) => x.month === month) || months.find((x) => !x.invoiced) || months[0];
    const calc = compute(forMonth(r), pick.month);
    const cur = calc ? calc.currency : priceFor(r, pick.month).currency;
    return {
      months, month: pick.month, label: pick.label, invoiced: pick.invoiced,
      lines: calc ? calc.lines.map((l) => ({ label: l.label, detail: [l.qty != null && l.unit != null ? `${l.qty} ${l.qty === 1 ? 'person' : 'people'} × ${fmt(l.unit, cur)}` : null, l.detail].filter(Boolean).join(' · '), amount_text: fmt(l.amount, cur) })) : [],
      subtotal_text: calc ? fmt(calc.subtotal, cur) : null, tax_text: calc && calc.tax_pct ? `${calc.tax_pct}%, ${fmt(calc.tax, cur)}` : null,
      total_text: calc ? fmt(calc.total, cur) : null, nothing: !calc || calc.total <= 0,
      why: calc && calc.total > 0 ? null
        : !calc ? `${r.name} was paused for all of ${pick.label}, and paused days aren’t billed`
        : calc.lines[0] && calc.lines[0].amount <= 0 ? (calc.seats ? 'Their price is 0' : 'No one to bill: set People to bill')
        : 'Their extra lines bring it to 0 or less',
      blockers: blockers(cur).filter((x) => !/email/i.test(x)), mail: mailer.configured, emails: recipients(r), send_default: r.inv_send !== 0,
    };
  }
  async function makeMonth(r, b, who) {
    const pv = monthPreview(r, String(b.month || ''));
    need(pv.month === String(b.month || ''), 400, 'Choose a month they were paying for');
    need(!pv.invoiced, 409, `${pv.label} is already invoiced: ${pv.invoiced}. Cancel that one first to make it again.`);
    need(!pv.nothing, 409, `There’s nothing to bill for ${pv.label}`);
    need(!pv.blockers.length, 409, pv.blockers.join('. '));
    const send = b.send !== false;
    need(!send || mailer.configured, 409, 'Sending email isn’t set up on the server yet. Untick “Email it now” to download it instead.');
    const use = forMonth(r);
    const inv = create(use, { period: pv.month, kind: 'monthly', calc: compute(use, pv.month), by: who });
    if (send) await sendEmail(inv, 'invoice_new', {}, null, true);
    event(r.slug, 'invoice.made', `${inv.number} for ${pv.label} (${fmt(inv.total, inv.currency)}) made by ${who}${send ? ', emailed' : ''}`);
    return detail(inv.id);
  }

  // ---------------- the daily round (called by the platform's sweep) ----------------
  const lateOf = (slug) => store.prepare("SELECT * FROM invoices WHERE slug = ? AND status = 'open' AND due_on < ?").all(slug, localDay(slug));
  async function sweep() {
    refreshFx();
    // transfer companies whose trial is over: paying from the end of the trial (also mends ones left "on trial")
    for (const r of store.prepare("SELECT * FROM companies WHERE status = 'trial' AND manual_billing = 1 AND demo = 0 AND comped = 0 AND trial_ends_at IS NOT NULL").all()) {
      if (Date.parse(r.trial_ends_at) > now()) continue;
      if (!r.billing_starts) setRow(r.slug, { billing_starts: r.trial_ends_at });
      markActive(r.slug, 'Trial over: paying by bank transfer');
    }
    // the most people this month, even when nobody joined or left
    for (const r of store.prepare("SELECT slug FROM companies WHERE status NOT IN ('deleted')").all()) { try { recordSeats(r.slug, countSeats(r.slug)); } catch { /* not running */ } }
    // billed in advance: each month's invoice on its 1st at 10:00 in the company's time zone (the month a trial
    // ends in, on the day it ends), for the whole month
    for (const r of store.prepare("SELECT * FROM companies WHERE manual_billing = 1 AND demo = 0 AND comped = 0 AND inv_auto = 1 AND status NOT IN ('deleted') AND billing_starts IS NOT NULL").all()) {
      try {
        const today = localDay(r.slug);
        if (today.slice(8, 10) === '01' && localHour(r.slug) < 10) continue;
        const month = today.slice(0, 7);
        if (localDay(r.slug, Date.parse(r.billing_starts)) > today) continue;
        if (r.billing_ends && localDay(r.slug, Date.parse(r.billing_ends)) < `${month}-01`) continue;
        if (store.prepare("SELECT 1 FROM invoices WHERE slug = ? AND period = ? AND status != 'cancelled'").get(r.slug, month)) continue;
        const cur = priceFor(r, month).currency;
        if (blockers(cur).length) continue;
        await invoiceMonth(r, month);
      } catch (e) { log.error('invoice', r.slug, e.message); }
    }
    // reminders: before, on and after the due day; then they stop
    // never a reminder for a company that was removed
    for (const inv of store.prepare("SELECT i.* FROM invoices i JOIN companies c ON c.slug = i.slug WHERE i.status = 'open' AND c.status != 'deleted' AND c.inv_send != 0").all()) {
      try {
        if (!mailer.configured) break;
        if (localHour(inv.slug) < 10) continue;
        const today = localDay(inv.slug);
        let sent = {}; try { sent = JSON.parse(inv.reminders || '{}'); } catch { sent = {}; }
        let due = null;
        for (const [k, off] of STAGES) if (addDays(inv.due_on, off) <= today && !sent[k]) due = k;
        if (!due) continue;
        // only the latest one due; the earlier ones are skipped (a missed day never sends two at once)
        for (const [k] of STAGES) { sent[k] = sent[k] || iso(); if (k === due) break; }
        store.prepare('UPDATE invoices SET reminders = ? WHERE id = ?').run(JSON.stringify(sent), inv.id);
        if (due === 'soon' && daysBetween(today, inv.due_on) !== 2) continue;   // too late for "in 2 days"
        const kind = due === 'soon' ? 'invoice_soon' : due === 'due' ? 'invoice_due' : 'invoice_late';
        await sendEmail(inv, kind, { daysLate: Math.max(1, daysBetween(inv.due_on, today)) });
        if (due === 'late1') for (const a of adminEmails) await sendEmail(inv, 'invoice_late_admin', {}, [a]);
        event(inv.slug, 'invoice.reminder', `${inv.number}: ${kind.replace('invoice_', '')}`);
      } catch (e) { log.error('invoice reminder', inv.number, e.message); }
    }
  }

  // ---------------- turning transfer on and off, closing ----------------
  function transferOn(r) {
    const f = { billing_ends: null };
    if (r.status !== 'trial' || !r.trial_ends_at || Date.parse(r.trial_ends_at) <= now()) f.billing_starts = iso();
    setRow(r.slug, f);
  }
  // back to a card, closed: a final invoice for this month up to today (and last month's, if it's still missing)
  async function finalInvoice(slug, why) {
    const r = row(slug);
    if (!r || !r.manual_billing || !r.billing_starts || r.demo || r.comped) return null;
    setRow(slug, { billing_ends: iso() });
    const fresh = row(slug);
    const month = localDay(slug).slice(0, 7);
    const cur = priceFor(fresh, month).currency;
    if (blockers(cur).length) { event(slug, 'invoice.final_waiting', `${why}: the final invoice waits until invoices can be sent`); return null; }
    const prev = monthAdd(month, -1);
    if (localDay(slug, Date.parse(fresh.billing_starts)) <= `${prev}-31`) await invoiceMonth(fresh, prev);
    return invoiceMonth(fresh, month, { kind: 'final' });
  }

  // ---------------- what the console and the owner see ----------------
  function out(inv) {
    const today = localDay(inv.slug);
    const late = inv.status === 'open' && inv.due_on < today ? daysBetween(inv.due_on, today) : 0;
    const fails = store.prepare('SELECT COUNT(*) AS n FROM invoice_emails WHERE invoice_id = ? AND ok = 0').get(inv.id).n;
    const emailed = !!store.prepare("SELECT 1 FROM invoice_emails WHERE invoice_id = ? AND kind = 'invoice_new' AND ok = 1").get(inv.id);
    return {
      emailed,
      id: inv.id, number: inv.number, slug: inv.slug, company: inv.company_name, period: inv.period, period_label: inv.period ? monthLabel(inv.period) : null, kind: inv.kind,
      currency: inv.currency, total: inv.total, paid: inv.paid, left: left(inv), status: inv.status, issued_on: inv.issued_on, due_on: inv.due_on, paid_on: inv.paid_on, seats: inv.seats,
      late_days: late, due_in: inv.status === 'open' ? daysBetween(today, inv.due_on) : null, part: inv.status === 'open' && inv.paid > 0,
      cancelled_at: inv.cancelled_at, cancel_reason: inv.cancel_reason, replaces: inv.replaces ? (get(inv.replaces) || {}).number : null, replaced_by: inv.replaced_by ? (get(inv.replaced_by) || {}).number : null,
      emails: JSON.parse(inv.emails || '[]'), send_failed: fails > 0, total_text: fmt(inv.total, inv.currency), left_text: fmt(left(inv), inv.currency),
    };
  }
  function detail(id) {
    const inv = get(id);
    need(inv, 404, 'No such invoice');
    return { ...out(inv), lines: linesOf(id).map((l) => ({ ...l, amount_text: fmt(l.amount, inv.currency), unit_text: l.unit != null ? fmt(l.unit, inv.currency) : null })), payments: paymentsOf(id).map((p) => ({ ...p, amount_text: fmt(p.amount, inv.currency) })), sent: emailsSent(id), billed_to: inv.billed_to, note: inv.note, link: linkOf(inv), subtotal: inv.subtotal, tax: inv.tax, tax_pct: inv.tax_pct, tax_text: fmt(inv.tax, inv.currency) };
  }
  function sums(rows) {
    const s = {};
    for (const r of rows) s[r.currency] = (s[r.currency] || 0) + r.v;
    return CURRENCIES.filter((c) => s[c]).map((c) => ({ currency: c, amount: s[c], text: fmt(s[c], c) }));
  }
  function list(q) {
    const where = [], args = [];
    const st = String(q.get('show') || 'all');
    if (st === 'waiting') where.push("status = 'open'");
    else if (st === 'late') { where.push("status = 'open'"); }
    else if (st === 'paid') where.push("status = 'paid'");
    else if (st === 'cancelled') where.push("status = 'cancelled'");
    const term = String(q.get('q') || '').trim().toLowerCase();
    if (term) { where.push('(LOWER(company_name) LIKE ? OR LOWER(number) LIKE ? OR slug LIKE ?)'); args.push(`%${term}%`, `%${term}%`, `%${term}%`); }
    if (q.get('slug')) { where.push('slug = ?'); args.push(String(q.get('slug'))); }
    let rows = store.prepare(`SELECT * FROM invoices ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC`).all(...args).map(out);
    if (st === 'late') rows = rows.filter((r) => r.late_days > 0);
    const all = store.prepare('SELECT * FROM invoices').all().map(out);
    const limit = Math.min(200, Math.max(10, Number(q.get('limit')) || 25));
    const open = all.filter((r) => r.status === 'open');
    const lateRows = open.filter((r) => r.late_days > 0);
    const since = iso(now() - 30 * DAY).slice(0, 10);
    const paidRecent = store.prepare('SELECT i.currency, p.amount AS v FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.paid_on >= ?').all(since);
    // next run: every transfer company's estimate for this month so far
    const companies = store.prepare("SELECT * FROM companies WHERE manual_billing = 1 AND demo = 0 AND comped = 0 AND status NOT IN ('deleted')").all();
    const est = []; let nextN = 0, nextOn = null;
    for (const r of companies) {
      const nx = nextFor(r);
      const c = r.billing_starts || r.status === 'trial' ? compute({ ...r, billing_starts: null }, nx.month) : null;
      if (c && r.inv_auto) { est.push({ currency: c.currency, v: c.total }); nextN++; }
      if (!nextOn || nx.on < nextOn) nextOn = nx.on;
    }
    const block = [...new Set(CURRENCIES.filter((c) => companies.some((r) => priceFor(r, localDay(r.slug).slice(0, 7)).currency === c)).flatMap((c) => blockers(c)))];
    return {
      rows: rows.slice(0, limit), more: Math.max(0, rows.length - limit), count: rows.length,
      counts: { all: all.length, waiting: open.length, late: lateRows.length, paid: all.filter((r) => r.status === 'paid').length, cancelled: all.filter((r) => r.status === 'cancelled').length },
      waiting: sums(open.map((r) => ({ currency: r.currency, v: r.left }))), late: sums(lateRows.map((r) => ({ currency: r.currency, v: r.left }))), late_rows: lateRows.sort((a, b) => b.late_days - a.late_days).slice(0, 3),
      paid_30: sums(paidRecent), paid_30_count: new Set(store.prepare('SELECT invoice_id FROM invoice_payments WHERE paid_on >= ?').all(since).map((x) => x.invoice_id)).size,
      next: { on: nextOn, invoices: nextN, about: sums(est) }, companies: companies.length, free: store.prepare("SELECT name FROM companies WHERE manual_billing = 1 AND comped = 1 AND status NOT IN ('deleted')").all().map((x) => x.name), blockers: block, mail: mailer.configured,
    };
  }
  // the next invoice the 1st-of-the-month run makes: this month's if it isn't made yet (on the day billing starts,
  // or today), else next month's on its 1st
  function nextFor(r) {
    const today = localDay(r.slug), m = today.slice(0, 7);
    const startAt = r.billing_starts || r.trial_ends_at || r.created_at;
    const start = startAt ? localDay(r.slug, Date.parse(startAt)) : today;
    const has = (x) => store.prepare("SELECT 1 FROM invoices WHERE slug = ? AND period = ? AND status != 'cancelled'").get(r.slug, x);
    if (start > today) return { month: start.slice(0, 7), on: start };
    if (!has(m)) return { month: m, on: today };
    return { month: monthAdd(m, 1), on: `${monthAdd(m, 1)}-01` };
  }
  function companyBilling(r) {
    const m = localDay(r.slug).slice(0, 7);
    const price = priceFor(r, m);
    const nx = nextFor(r);
    const preview = compute({ ...r, billing_starts: null }, nx.month);
    return {
      manual_billing: !!r.manual_billing, auto: !!r.inv_auto, send: r.inv_send !== 0, currency: price.currency, price: price.amount, price_text: fmt(price.amount, price.currency), price_from: price.from_month, list_cents: listCents, custom_cents: r.custom_cents,
      prices: prices(r.slug).map((p) => ({ ...p, amount_text: fmt(p.amount, p.currency), month_label: monthLabel(p.from_month) })),
      days: daysToPay(r), days_custom: Number.isInteger(r.inv_days), emails: emailsOf(r), owner_email: r.owner_email, billed_to: r.inv_billed_to || '', tax_pct: Number(r.inv_tax_pct) || 0,
      billing_starts: r.billing_starts, billing_ends: r.billing_ends, has_card: !!r.stripe_subscription,
      extras: extras(r.slug).map((e) => ({ id: e.id, label: e.label, kind: e.kind, value: e.value, applies: e.applies, once: !!e.once, from_month: e.from_month, until_month: e.until_month, used: !!e.used_by, text: e.kind === 'amount' ? fmt(e.value, price.currency) : `${e.value < 0 ? '−' : '+'}${Math.abs(e.value / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`, when: e.once ? 'Next invoice only' : e.until_month ? `Every invoice, until ${monthLabel(e.until_month)}` : 'Every invoice' })),
      seats_month: seatsIn(r.slug, m) ?? countSeats(r.slug), seats_last: seatsIn(r.slug, monthAdd(m, -1)) ?? null, month: m, month_label: monthLabel(m),
      next_on: nx.on, next_month: nx.month, next_label: monthLabel(nx.month), next_about: preview ? fmt(preview.total, preview.currency) : null, next_people: preview ? preview.seats : null, next_by_fixed: preview ? !!preview.by_fixed : false, people: r.inv_people || null, people_limit: r.people_limit || null,
      invoices: store.prepare('SELECT * FROM invoices WHERE slug = ? ORDER BY id DESC LIMIT 24').all(r.slug).map(out),
      paid_total: sums(store.prepare('SELECT i.currency, p.amount AS v FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.slug = ?').all(r.slug)),
      blockers: blockers(price.currency), fx: fx(),
    };
  }
  function saveCompany(r, b, who) {
    const f = {}, notes = [];
    if (b.currency != null || b.price != null) {
      const cur = String(b.currency || priceFor(r, localDay(r.slug).slice(0, 7)).currency).toLowerCase();
      need(CURRENCIES.includes(cur), 400, 'Choose USD or PKR');
      const amount = parseMoney(b.price, cur);
      need(amount != null && amount > 0 && amount <= (cur === 'pkr' ? 100000000 : 1000000), 400, 'Give a price for each person, a month');
      const thisMonth = localDay(r.slug).slice(0, 7);
      const from = b.from_month ? String(b.from_month) : thisMonth;
      need(isMonth(from) && from >= monthAdd(thisMonth, -1) && from <= monthAdd(thisMonth, 24), 400, 'The price starts this month, last month (not invoiced yet) or later');
      // invoices go out in advance: a month already invoiced keeps its price until that invoice is made again
      const had = store.prepare("SELECT MAX(period) AS p FROM invoices WHERE slug = ? AND period >= ? AND status != 'cancelled'").get(r.slug, from).p;
      need(!had, 409, `${monthLabel(from)}${had && had !== from ? ` to ${monthLabel(had)}` : ''} ${had && had !== from ? 'are' : 'is'} already invoiced. Cancel and make that invoice again after changing the price, or start the price from ${monthLabel(had ? monthAdd(had, 1) : thisMonth)}.`);
      const cur0 = priceFor(r, from);
      if (cur0.currency !== cur || cur0.amount !== amount) {
        store.prepare('INSERT INTO inv_prices (slug, from_month, currency, amount, note, set_by, set_at) VALUES (?,?,?,?,?,?,?)').run(r.slug, from, cur, amount, String(b.note || '').trim().slice(0, 200) || null, who, iso());
        notes.push(`price ${fmt(amount, cur)} a person a month from ${monthLabel(from)}`);
      }
    }
    if (b.days !== undefined) { if (b.days === null || b.days === '') f.inv_days = null; else { const d = Math.round(Number(b.days)); need(Number.isInteger(d) && d >= 0 && d <= 90, 400, 'Days to pay is 0 to 90'); f.inv_days = d; } }
    if (b.emails !== undefined) {
      const list = (Array.isArray(b.emails) ? b.emails : String(b.emails || '').split(/[,;\s]+/)).map((e) => String(e).trim().toLowerCase()).filter(Boolean);
      need(list.length <= 3, 400, 'Up to 3 addresses; the owner is always copied');
      for (const e of list) need(EMAIL_RE.test(e) && e.length <= 120, 400, `“${e}” isn’t an email address`);
      f.inv_emails = JSON.stringify([...new Set(list)]);
    }
    if (b.billed_to !== undefined) f.inv_billed_to = String(b.billed_to || '').trim().slice(0, 300) || null;
    if (b.tax_pct !== undefined) { const t = Number(b.tax_pct || 0); need(Number.isFinite(t) && t >= 0 && t <= 50, 400, 'Tax is 0 to 50%'); f.inv_tax_pct = Math.round(t * 100) / 100; }
    if (b.auto !== undefined) f.inv_auto = b.auto ? 1 : 0;
    if (b.send !== undefined) f.inv_send = b.send ? 1 : 0;
    if (b.people !== undefined) {
      const n = b.people === null || String(b.people).trim() === '' ? null : Number(String(b.people).trim());
      need(n === null || (Number.isInteger(n) && n >= 1 && n <= 100000), 400, 'People to bill is a whole number, or empty for everyone on it');
      f.inv_people = n;
    }
    if (Object.keys(f).length) { setRow(r.slug, f); notes.push(Object.keys(f).map((k) => k.replace('inv_', '')).join(', ')); }
    if (notes.length) event(r.slug, 'invoice.billing', `${notes.join('; ')} by ${who}`);
    return companyBilling(row(r.slug));
  }
  function addExtra(r, b, who) {
    const cur = priceFor(r, localDay(r.slug).slice(0, 7)).currency;
    const label = String(b.label || '').trim().slice(0, 120);
    need(label, 400, 'Describe the line; it’s printed on the invoice');
    const kind = b.kind === 'percent' ? 'percent' : 'amount';
    let value;
    if (kind === 'percent') { const p = Number(String(b.value ?? '').replace(/[%\s]/g, '')); need(Number.isFinite(p) && p !== 0 && p >= -100 && p <= 100, 400, 'A percentage is −100 to 100, like −10 for 10% off'); value = Math.round(p * 100); }
    else { value = parseMoney(b.value, cur); need(value != null && value !== 0, 400, 'Give an amount (negative for a credit)'); }
    const thisMonth = localDay(r.slug).slice(0, 7);
    const from = b.from_month && isMonth(String(b.from_month)) ? String(b.from_month) : monthAdd(thisMonth, -1);
    const until = b.until_month ? String(b.until_month) : null;
    need(!until || (isMonth(until) && until >= from), 400, 'The last month comes after the first');
    const id = Number(store.prepare('INSERT INTO inv_extras (slug, label, kind, value, applies, once, from_month, until_month, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(r.slug, label, kind, value, b.applies === 'all' ? 'all' : 'staffwarden', b.once ? 1 : 0, from, b.once ? null : until, who, iso()).lastInsertRowid);
    event(r.slug, 'invoice.extra', `Added “${label}” by ${who}`);
    return { id, billing: companyBilling(row(r.slug)) };
  }
  function removeExtra(r, id, who) {
    const e = store.prepare('SELECT * FROM inv_extras WHERE id = ? AND slug = ?').get(id, r.slug);
    need(e, 404, 'No such line');
    store.prepare('UPDATE inv_extras SET active = 0 WHERE id = ?').run(id);
    event(r.slug, 'invoice.extra', `Removed “${e.label}” by ${who}`);
    return companyBilling(row(r.slug));
  }

  // ---------------- the owner (Settings › Billing) ----------------
  function ownerInfo(slug) {
    const r = row(slug);
    if (!r || !r.manual_billing) return null;
    const c = companyBilling(r), s = settings();
    return {
      currency: c.currency, price_text: c.price_text, days: c.days, emails: c.emails, next_on: c.next_on, next_about: c.next_about, next_people: c.next_people, month_label: c.month_label,
      has_extras: c.extras.length > 0, bank: { ...(bankFor(s, c.currency) || {}) }, business: s.business,
      invoices: store.prepare("SELECT * FROM invoices WHERE slug = ? AND status != 'cancelled' ORDER BY id DESC LIMIT 24").all(slug).map((i) => { const o = out(i); return { id: o.id, number: o.number, period_label: o.period_label, total_text: o.total_text, left_text: o.left_text, status: o.status, part: o.part, due_on: o.due_on, paid_on: o.paid_on, late_days: o.late_days, due_in: o.due_in, seats: o.seats }; }),
    };
  }
  function ownerPdf(slug, id) {
    const inv = get(Number(id));
    need(inv && inv.slug === slug && inv.status !== 'cancelled', 404, 'No such invoice');
    return { raw: pdf(inv), type: 'application/pdf', headers: { 'Content-Disposition': `attachment; filename="${inv.number}.pdf"`, 'Cache-Control': 'private, no-store' } };
  }

  // ---------------- the link in the email: opens without signing in ----------------
  const H = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function publicPage(token) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
    const inv = store.prepare('SELECT * FROM invoices WHERE token = ?').get(token);
    if (!inv || Date.parse(`${inv.issued_on}T00:00:00Z`) < now() - 400 * DAY) return null;
    return inv;
  }
  function servePublic(req, res, pathname, SEC) {
    const m = /^\/invoice\/([A-Za-z0-9_-]+)(\.pdf)?$/.exec(pathname);
    const inv = m && publicPage(m[1]);
    if (!inv) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SEC }); res.end('This invoice link isn’t valid any more. Reply to the invoice email and we’ll send it again.'); return; }
    if (m[2]) { const b = pdf(inv); res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${inv.number}.pdf"`, 'Cache-Control': 'private, no-store', ...SEC }); res.end(b); return; }
    const o = detail(inv.id), s = settings();
    const state = o.status === 'cancelled' ? `<p class="iv-tag bad">Cancelled${o.replaced_by ? `, replaced by ${H(o.replaced_by)}` : ''}</p>` : o.status === 'paid' ? `<p class="iv-tag ok">Paid ${H(dayLong(o.paid_on))}</p>` : o.late_days ? `<p class="iv-tag warn">${o.late_days} ${o.late_days === 1 ? 'day' : 'days'} late</p>` : `<p class="iv-tag">Due ${H(dayLong(o.due_on))}</p>`;
    const rows = o.lines.map((l) => `<tr><td><b>${H(l.label)}</b>${l.detail ? `<span>${H(l.detail)}</span>` : ''}${l.qty != null ? `<span>${l.qty} × ${H(l.unit_text)}</span>` : ''}</td><td>${H(l.amount_text)}</td></tr>`).join('');
    const pays = o.payments.map((p) => `<tr class="iv-paid"><td>Paid ${H(dayLong(p.paid_on))}${p.reference ? `, ref ${H(p.reference)}` : ''}</td><td>−${H(p.amount_text)}</td></tr>`).join('');
    const bank = o.status === 'open' ? `<section class="iv-pay"><h2>How to pay</h2><dl>${bankRows(bankFor(s, inv.currency), o.number).map(([k, v]) => `<dt>${k}</dt><dd>${H(v)}</dd>`).join('')}</dl><p>Please put the invoice number in the transfer’s reference.</p></section>` : '';
    const css = 'body{margin:0;background:#EDEFEA;color:#1A1D1B;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}.iv{max-width:640px;margin:0 auto;padding:28px 16px 48px}.iv-card{background:#fff;border:1px solid #D6DAD2;border-radius:16px;padding:24px}.iv-top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.iv-brand{display:flex;align-items:center;gap:10px;font-weight:600}.iv-brand img{width:36px;height:36px;border-radius:9px}h1{margin:18px 0 2px;font-size:28px}.iv-sub{margin:0;color:#4B524D}.iv-tag{display:inline-block;margin:12px 0 0;padding:4px 12px;border-radius:99px;background:#E9E7FB;color:#3A30A8;font-weight:600;font-size:14px}.iv-tag.ok{background:#DDF1E5;color:#1B6E44}.iv-tag.warn{background:#FBE7CC;color:#8A4300}.iv-tag.bad{background:#F8DEDA;color:#A3261B}table{width:100%;border-collapse:collapse;margin:20px 0 8px}td{padding:12px 0;border-bottom:1px solid #E6E8E3;vertical-align:top}td:last-child{text-align:right;white-space:nowrap;padding-left:12px}td span{display:block;color:#4B524D;font-size:14px}.iv-paid td{color:#1B6E44}.iv-total{display:flex;justify-content:space-between;align-items:baseline;font-weight:700}.iv-total b{font-size:26px}.iv-pay{margin-top:20px;background:#F6F7F3;border:1px solid #D6DAD2;border-radius:12px;padding:16px 18px}.iv-pay h2{margin:0 0 10px;font-size:17px}dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:0}dt{color:#4B524D}dd{margin:0;overflow-wrap:anywhere}.iv-pay p{margin:12px 0 0;font-size:14px;color:#333833}.iv-btn{display:block;margin-top:20px;text-align:center;background:#4A3FC2;color:#fff;text-decoration:none;font-weight:600;padding:14px;border-radius:10px}.iv-foot{margin:16px 4px 0;font-size:13px;color:#4B524D}';
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Invoice ${H(o.number)} · Staffwarden</title><style>${css}</style></head><body><main class="iv"><div class="iv-card"><div class="iv-top"><span class="iv-brand"><img src="/icons/icon-192.png" alt="">Staffwarden</span><span class="iv-sub">${H(o.number)}</span></div><h1>${H(o.company)}</h1><p class="iv-sub">${o.period_label ? `For ${H(o.period_label)} · ` : ''}issued ${H(dayLong(o.issued_on))}</p>${state}<table>${rows}${o.tax_pct ? `<tr><td>Tax ${o.tax_pct}%</td><td>${H(fmt(o.tax, o.currency))}</td></tr>` : ''}${pays}</table><div class="iv-total"><span>${o.status === 'cancelled' ? 'Cancelled' : o.payments.length ? 'Left to pay' : 'To pay'}</span><b>${H(o.status === 'cancelled' ? fmt(0, o.currency) : o.left_text)}</b></div>${bank}<a class="iv-btn" href="/invoice/${H(inv.token)}.pdf">Download the PDF</a></div><p class="iv-foot">From ${H(s.business || 'Staffwarden')}. Questions? Reply to the invoice email, or write to hello@staffwarden.com.</p></main></body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', ...SEC, 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'" });
    res.end(html);
  }

  // a sample PDF and email, to check the details before anything real goes out
  async function sample(to) {
    const s = settings();
    const fake = { id: -1, number: `${s.prefix}-SAMPLE`, currency: 'pkr', total: 1760000, paid: 0, subtotal: 1760000, tax: 0, tax_pct: 0, status: 'open', issued_on: localDay('-'), due_on: addDays(localDay('-'), s.days), emails: '[]', billed_to: 'Example Company (Pvt) Ltd, Office 1, Islamabad', company_name: 'Example Company' };
    const buf = pdf(fake, [{ label: `Staffwarden, ${monthLabel(monthAdd(localDay('-').slice(0, 7), -1))}`, detail: 'The most people on it at one time in the month', qty: 16, unit: 110000, amount: 1760000 }], []);
    return mailer.send('invoice_sample', [to], { amount: fmt(1760000, 'pkr') }, null, { attachments: [{ filename: `${fake.number}.pdf`, type: 'application/pdf', content: buf }] });
  }

  // deleting an invoice for good: for a mistake or a test, not for a real bill (cancel those). Its lines,
  // payments and email record go with it; a one-time extra line it used is free for the next invoice, and
  // an invoice it replaced or was replaced by no longer points at it. When it was the year's newest, its
  // number is used again by the next invoice.
  function remove(id, who) {
    const inv = get(id);
    need(inv, 404, 'No such invoice');
    store.exec('BEGIN IMMEDIATE');
    try {
      for (const t of ['invoice_lines', 'invoice_payments', 'invoice_emails']) store.prepare(`DELETE FROM ${t} WHERE invoice_id = ?`).run(id);
      store.prepare('UPDATE inv_extras SET used_by = NULL WHERE used_by = ?').run(id);
      store.prepare('UPDATE invoices SET replaces = NULL WHERE replaces = ?').run(id);
      store.prepare('UPDATE invoices SET replaced_by = NULL WHERE replaced_by = ?').run(id);
      store.prepare('DELETE FROM invoices WHERE id = ?').run(id);
      store.exec('COMMIT');
    } catch (e) { store.exec('ROLLBACK'); throw e; }
    event(inv.slug, 'invoice.deleted', `${inv.number} (${fmt(inv.total, inv.currency)}, ${inv.status}) deleted for good by ${who}`);
    return { ok: true, number: inv.number };
  }

  // this company's next invoice, emailed with its real PDF to you alone: not saved, not numbered, nobody billed
  // this company's invoice as it would be made today, as a PDF to download: marked PREVIEW, not saved or numbered
  function previewFor(r) {
    const p = sampleOf(r);
    return { buf: p.buf, name: `${r.slug}-${p.month}-preview.pdf` };
  }
  async function testFor(r, to) {
    need(mailer.configured, 409, 'Sending email isn’t set up on the server yet, so nothing can be sent');
    const { buf, month, calc, notes } = sampleOf(r);
    const res = await mailer.send('invoice_test', [to], { company: r.name, month: monthLabel(month), amount: fmt(calc.total, calc.currency), real: r.inv_auto ? dayLong(nextFor(r).on) : null, to: recipients(r).join(', '), notes }, r.slug, { attachments: [{ filename: `${r.slug}-${month}-test.pdf`, type: 'application/pdf', content: buf }] });
    need(res && res.ok !== false, 502, `The email didn’t send: ${(res && res.error) || 'unknown error'}`);
    event(r.slug, 'invoice.test', `Test invoice for ${monthLabel(month)} (${fmt(calc.total, calc.currency)}) emailed to ${to}`);
    return { ok: true, to, month: monthLabel(month), amount: fmt(calc.total, calc.currency), notes };
  }
  function sampleOf(r) {
    // a test always shows an invoice: the next one the run makes (this month's if it isn't made yet, else next
    // month's), and nobody on it yet shows 1 person, said so in the email
    const notes = [];
    const month = nextFor(r).month;
    const use = { ...r, billing_starts: null, billing_ends: null };
    let calc = compute(use, month);
    if (calc && calc.seats === 0) { calc = compute(use, month, { minPeople: 1 }); notes.push('Nobody is on it yet, so this shows 1 person.'); }
    need(calc && calc.total > 0, 409, 'Their price is 0, so there’s nothing to show. Give them a price first.');
    const s = settings();
    const fake = { id: -1, slug: r.slug, number: 'PREVIEW', currency: calc.currency, total: calc.total, paid: 0, subtotal: calc.subtotal, tax: calc.tax, tax_pct: calc.tax_pct, status: 'open', issued_on: localDay(r.slug), due_on: addDays(localDay(r.slug), daysToPay(r)), emails: JSON.stringify(emailsOf(r)), billed_to: r.inv_billed_to || '', company_name: r.name, note: null };
    const buf = pdf(fake, calc.lines, []);
    return { buf, month, calc, notes };
  }

  return {
    fx, refreshFx, testFor, previewFor, remove, monthPreview, makeMonth,
    settings, saveSettings, blockers, recordSeats, seatsIn, sweep, transferOn, finalInvoice, invoiceMonth, compute, priceFor,
    list, detail, pay, cancel, manual, companyBilling, saveCompany, addExtra, removeExtra, ownerInfo, ownerPdf, servePublic, sample, sendEmail,
    pdfOf: (id) => { const inv = get(Number(id)); need(inv, 404, 'No such invoice'); return pdf(inv); }, get, localDay, fmt, monthLabel,
  };
}

module.exports = { createInvoicing, fmt, monthLabel };
