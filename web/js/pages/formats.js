// Settings › Country and formats: how dates, times and money look for the whole company, where its weeks
// start, and what the country changes (a person's details, company numbers, pay). The rules for writing
// are the same as server/lib/formats.js; the preview here uses the values being chosen, before saving.
import { html, raw, esc, setFormats, setHomeCurrency, currencyOptions, homeCurrency } from '../util.js';
import { put } from '../api.js';
import { S, actions, toast, errMsg } from '../ui.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const p2 = (n) => String(n).padStart(2, '0');
// a new choice of country starts from that country's way of writing
const BY = {
  PK: ['dmy', '12', 'comma', 'mon'], US: ['mdy', '12', 'comma', 'sun'], CA: ['mdy', '12', 'comma', 'sun'], PH: ['mdy', '12', 'comma', 'sun'],
  GB: ['dmy', '24', 'comma', 'mon'], IE: ['dmy', '24', 'comma', 'mon'], AU: ['dmy', '12', 'comma', 'mon'], AE: ['dmy', '12', 'comma', 'mon'],
  SA: ['dmy', '12', 'comma', 'sun'], QA: ['dmy', '12', 'comma', 'sun'], EG: ['dmy', '12', 'comma', 'sat'], IN: ['dmy', '12', 'lakh', 'mon'],
  BD: ['dmy', '12', 'lakh', 'sat'], DE: ['dot', '24', 'dot', 'mon'], NL: ['dmy', '24', 'dot', 'mon'], TR: ['dot', '24', 'dot', 'mon'],
  ID: ['dmy', '24', 'dot', 'mon'], ZA: ['iso', '24', 'space', 'mon'], SG: ['dmy', '12', 'comma', 'mon'], MY: ['dmy', '12', 'comma', 'mon'],
  NG: ['dmy', '12', 'comma', 'mon'], KE: ['dmy', '12', 'comma', 'mon'],
};
const defaultsOf = (c) => { const v = BY[c] || ['dmy', '24', 'comma', 'mon']; return { date: v[0], time: v[1], num: v[2], week: v[3] }; };
const CUR = { PK: 'PKR', US: 'USD', GB: 'GBP', AE: 'AED', SA: 'SAR', QA: 'QAR', IN: 'INR', BD: 'BDT', PH: 'PHP', CA: 'CAD', AU: 'AUD', DE: 'EUR', NL: 'EUR', IE: 'EUR', TR: 'TRY', EG: 'EGP', NG: 'NGN', KE: 'KES', ZA: 'ZAR', MY: 'MYR', SG: 'SGD', ID: 'IDR' };
const EU = ['DE', 'NL', 'IE'];
// what each country changes, shown under the formats
function changesOf(c) {
  const no = (what, many = false) => `${what} ${many ? 'aren’t' : 'isn’t'} worked out. Add it as a deduction on each person’s pay, or use the hours export with your payroll software.`;
  const T = {
    PK: { person: [['ID', 'CNIC'], ['Bank', 'Bank, account title, IBAN']], company: [['Tax number', 'NTN'], ['Registration', 'SECP number'], ['Pension', 'EOBI employer number']], pay: [['Income tax', 'Pakistan brackets, worked out'], ['Contributions', 'EOBI, if switched on in Payroll rules']] },
    US: { person: [['ID', 'Not asked'], ['Bank', 'Routing number, account number, checking or savings']], company: [['Tax number', 'EIN']], pay: [['Income tax', 'Not worked out']], idNote: 'Staffwarden never asks for Social Security numbers. Keep those with your payroll provider.', taxNote: no('Federal and state withholding') },
    GB: { person: [['ID', 'National Insurance number (optional)'], ['Bank', 'Sort code, account number']], company: [['Tax number', 'PAYE reference'], ['Registration', 'Companies House number']], pay: [['Income tax', 'Not worked out']], taxNote: no('PAYE and National Insurance', true) },
    AE: { person: [['ID', 'Emirates ID'], ['Bank', 'Bank, account name, IBAN']], company: [['Tax number', 'TRN'], ['Registration', 'Trade licence number']], pay: [['Income tax', 'None in the UAE']] },
    IN: { person: [['ID', 'PAN'], ['Bank', 'IFSC, account number']], company: [['Tax number', 'GSTIN'], ['Registration', 'PAN, TAN']], pay: [['Income tax', 'Not worked out']], idNote: 'Staffwarden doesn’t ask for Aadhaar numbers.', taxNote: no('TDS') },
  };
  const t = T[c] || (EU.includes(c)
    ? { person: [['ID', 'Tax ID (optional)'], ['Bank', 'IBAN, BIC']], company: [['Tax number', 'Tax or VAT number'], ['Registration', 'Company registration number']], pay: [['Income tax', 'Not worked out']], taxNote: no('Income tax and social contributions', true) }
    : { person: [['ID', 'ID number (optional)'], ['Bank', 'Account number or IBAN, SWIFT']], company: [['Tax number', 'Tax number'], ['Registration', 'Company registration number']], pay: [['Income tax', 'Not worked out']], taxNote: no('Income tax') });
  const cents = !['PKR', 'INR', 'BDT', 'IDR', 'NGN', 'KES', 'PHP', 'EGP'].includes(CUR[c] || 'USD');
  return { ...t, pay: [...t.pay, ['Money', cents ? 'Keeps cents' : 'Whole amounts']] };
}

// ---- writing, with the values being chosen (not the saved ones)
const DT = (f, day, long = false) => { const [y, m, d] = day.split('-').map(Number), w = DOW[new Date(day + 'T00:00:00Z').getUTCDay()];
  if (f.date === 'mdy') return long ? `${w}, ${MON[m - 1]} ${d}, ${y}` : `${MON[m - 1]} ${d}`;
  if (f.date === 'iso') return long ? `${w} ${y}-${p2(m)}-${p2(d)}` : `${y}-${p2(m)}-${p2(d)}`;
  if (f.date === 'dot') return long ? `${w} ${p2(d)}.${p2(m)}.${y}` : `${p2(d)}.${p2(m)}.`;
  return long ? `${w} ${d} ${MON[m - 1]} ${y}` : `${d} ${MON[m - 1]}`; };
const TM = (f, mins) => { const h = Math.floor(mins / 60) % 24, m = mins % 60; return f.time === '24' ? `${p2(h)}:${p2(m)}` : `${h % 12 || 12}:${p2(m)} ${h < 12 ? 'AM' : 'PM'}`; };
const NUM = (f, v, dec) => { let [i, d] = (dec ? v.toFixed(2) : String(Math.round(v))).split('.');
  if (f.num === 'lakh' && i.length > 3) i = i.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + i.slice(-3);
  else i = i.replace(/\B(?=(\d{3})+(?!\d))/g, f.num === 'dot' ? '.' : f.num === 'space' ? ' ' : ',');
  return d ? `${i}${f.num === 'dot' || f.num === 'space' ? ',' : '.'}${d}` : i; };
const SIGN = { USD: '$', EUR: '€', GBP: '£', CAD: 'CA$', AUD: 'A$', INR: '₹', PKR: 'Rs', BDT: 'Tk', PHP: '₱', MYR: 'RM', SGD: 'S$', IDR: 'Rp', TRY: '₺', EGP: 'E£', NGN: '₦', KES: 'KSh', ZAR: 'R' };
const MONEY = (f, v, cur) => { const cents = !['PKR', 'INR', 'BDT', 'IDR', 'NGN', 'KES', 'PHP', 'EGP'].includes(cur); const n = cents ? Math.round(v * 100) / 100 : Math.round(v); const t = NUM(f, n, cents && !Number.isInteger(n)); return cur === 'EUR' && (f.num === 'dot' || f.num === 'space') ? `${t} €` : `${SIGN[cur] || cur} ${t}`; };
const BASE = { PKR: 120000, INR: 65000, USD: 4200, GBP: 3100, EUR: 4100, AED: 9500 };
function preview(f, cur) {
  const base = BASE[cur] || 3000, cut = base / 22, net = base - cut;
  const back = { mon: 1, sun: 0, sat: 6 }[f.week];
  const week = [0, 1, 2, 3, 4, 5, 6].map((i) => (back + i) % 7);
  return html`<h3>How it looks</h3>
    <div class="fm-pc"><span class="k">Timesheets</span><div class="fm-ts"><b>${DT(f, '2026-11-30', true)}</b><span>${TM(f, 1080)} to ${TM(f, 210)}</span><b>9h 30m</b></div></div>
    <div class="fm-pc"><span class="k">Week</span><div class="fm-week">${week.map((d) => html`<span class="${d === 0 || d === 6 ? 'we' : ''}">${DOW[d]}</span>`)}</div></div>
    <div class="fm-pc"><span class="k">Payslip</span>
      <div class="fm-slip"><span>Base salary</span><span>${MONEY(f, base, cur)}</span></div>
      <div class="fm-slip"><span>Unpaid leave, 1 day</span><span class="neg">− ${MONEY(f, cut, cur)}</span></div>
      <div class="fm-slip tot"><span>Net pay</span><span>${MONEY(f, net, cur)}</span></div></div>
    <div class="fm-pc"><span class="k">Time off</span><span>${DT(f, '2026-11-30')} to ${DT(f, '2026-12-02')}, approved</span></div>`;
}
function changes(c) {
  const t = changesOf(c);
  const list = (rows) => html`<ul>${rows.map(([k, v]) => html`<li><span>${k}</span><b>${v}</b></li>`)}</ul>`;
  return html`<div class="fm-cc"><h4>A person’s details</h4>${list(t.person)}${t.idNote ? html`<p class="fm-ok">${t.idNote}</p>` : ''}<p class="fm-small">A person whose bank is in another country gets that country’s fields, on People and pay.</p></div>
    <div class="fm-cc"><h4>On payslips and documents</h4>${list(t.company)}<p class="fm-small">Fill them in under Your company.</p></div>
    <div class="fm-cc"><h4>Pay</h4>${list(t.pay)}${t.taxNote ? html`<p class="fm-note">${t.taxNote}</p>` : ''}</div>`;
}

const SEG = (name, cur, list, label) => html`<div class="seg-r fm-seg" role="radiogroup" aria-label="${label}">${list.map(([v, t]) => html`<label><input type="radio" name="${name}" value="${v}" ${String(cur) === String(v) ? raw('checked') : ''}><span>${t}</span></label>`)}</div>`;
const OPTS = {
  date: [['dmy', '30 Nov 2026'], ['mdy', 'Nov 30, 2026'], ['iso', '2026-11-30'], ['dot', '30.11.2026']],
  time: [['12', '6:00 PM'], ['24', '18:00']],
  num: [['comma', '1,234,567.50'], ['lakh', '12,34,567.50'], ['dot', '1.234.567,50'], ['space', '1 234 567,50']],
  week: [['mon', 'Monday'], ['sun', 'Sunday'], ['sat', 'Saturday']],
};
export function formatsBlock(s, row) {
  const c = s.country || 'OTHER', f = { date: s.date_format || 'mdy', time: s.time_format || '12', num: s.number_format || 'comma', week: s.week_start || 'mon' };
  const cur = s.pay_currency || homeCurrency();
  const holidays = s.holidays_this_year;
  return html`<section class="panel sset" id="set-formats" data-k="set-formats"><header><div><h2>Country and formats</h2><p>How dates, times and money look for everyone in the company, and which details Staffwarden asks for on people, payslips and documents.</p></div></header>
    <form class="body fm" data-submit="save-formats" data-fm novalidate>
      <div class="fm-cols"><div>
        ${row('Country', 'Sets everything below. Change any of it after.', html`<select id="fm-c" name="country">${(s.countries || []).map((x) => html`<option value="${x.code}" ${x.code === c ? raw('selected') : ''}>${x.name}</option>`)}</select>`, { id: 'fm-c' })}
        ${row('Currency', 'New pay setups start in this. Anyone can be paid in their own, on People and pay.', html`<select id="fm-cur" name="pay_currency">${raw(currencyOptions(cur))}</select>`, { id: 'fm-cur' })}
        ${row('Dates', 'On every page, PDF and email.', SEG('date_format', f.date, OPTS.date, 'Dates'))}
        ${row('Times', '', SEG('time_format', f.time, OPTS.time, 'Times'))}
        ${row('Numbers', 'Thousands, and the decimal mark.', SEG('number_format', f.num, OPTS.num, 'Numbers'))}
        ${row('Week starts on', 'Timesheets, reports, calendars and the leaderboard week.', SEG('week_start', f.week, OPTS.week, 'Week starts on'))}
        ${row('Public holidays', 'Nobody is marked absent on them.', html`<span class="fm-hol">${holidays ? `${holidays} this year` : 'None added yet'} <a href="#/timeoff">${holidays ? 'See them' : 'Add your holidays'}</a></span>`)}
      </div>
      <aside class="fm-prev" aria-live="polite" data-fm-prev>${preview(f, cur)}</aside></div>
      <h3 class="fm-h">What the country changes</h3>
      <div class="fm-chg" data-fm-chg>${changes(c)}</div>
      <p class="err" data-fm-err></p>
      <div class="fm-foot"><button class="btn primary" type="submit">Save</button></div>
    </form></section>`;
}
const read = (form) => { const fd = new FormData(form); return { country: fd.get('country'), cur: fd.get('pay_currency'), f: { date: fd.get('date_format'), time: fd.get('time_format'), num: fd.get('number_format'), week: fd.get('week_start') } }; };
// the preview follows every choice; a new country also picks its own formats and money (not saved yet)
document.addEventListener('change', (e) => {
  const form = e.target.closest && e.target.closest('form[data-fm]');
  if (!form) return;
  if (e.target.name === 'country') {
    const d = defaultsOf(e.target.value);
    for (const [k, v] of [['date_format', d.date], ['time_format', d.time], ['number_format', d.num], ['week_start', d.week]]) { const r = form.querySelector(`input[name="${k}"][value="${v}"]`); if (r) r.checked = true; }
    const cur = CUR[e.target.value]; if (cur) form.querySelector('[name="pay_currency"]').value = cur;
    form.querySelector('[data-fm-chg]').innerHTML = String(changes(e.target.value));
  }
  const v = read(form);
  form.querySelector('[data-fm-prev]').innerHTML = String(preview(v.f, v.cur));
});
actions['save-formats'] = async (form) => {
  const v = read(form), err = form.querySelector('[data-fm-err]'); err.textContent = '';
  const btn = form.querySelector('button[type="submit"]'); btn.disabled = true;
  try {
    const body = { country: v.country, date_format: v.f.date, time_format: v.f.time, number_format: v.f.num, week_start: v.f.week, pay_currency: v.cur };
    await put('/api/settings', body);
    Object.assign(S.settings, body);
    setFormats(S.settings); setHomeCurrency(v.cur);
    toast('Saved. Dates, times and money now look like this for everyone.');
    S.refresh();
  } catch (e) { err.textContent = errMsg(e); } finally { btn.disabled = false; }
};
export { esc };
