'use strict';
// How dates, times and numbers are written for a company (Settings, Country and formats). The website has
// the same rules in web/js/util.js. Companies made before these settings keep the original look
// (Nov 30, 2026 · 6:00 PM · 120,000 · weeks from Monday) until the owner changes it.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DATE = ['mdy', 'dmy', 'iso', 'dot'], TIME = ['12', '24'], NUM = ['comma', 'lakh', 'dot', 'space'], WEEK = ['mon', 'sun', 'sat'];
const ORIGINAL = { date: 'mdy', time: '12', num: 'comma', week: 'mon' };

// What a new company in each country starts with. Anything not listed uses `dmy`, 24-hour time and commas.
const BY_COUNTRY = {
  PK: { date: 'dmy', time: '12', num: 'comma', week: 'mon' },
  US: { date: 'mdy', time: '12', num: 'comma', week: 'sun' },
  CA: { date: 'mdy', time: '12', num: 'comma', week: 'sun' },
  PH: { date: 'mdy', time: '12', num: 'comma', week: 'sun' },
  GB: { date: 'dmy', time: '24', num: 'comma', week: 'mon' },
  IE: { date: 'dmy', time: '24', num: 'comma', week: 'mon' },
  AU: { date: 'dmy', time: '12', num: 'comma', week: 'mon' },
  AE: { date: 'dmy', time: '12', num: 'comma', week: 'mon' },
  SA: { date: 'dmy', time: '12', num: 'comma', week: 'sun' },
  QA: { date: 'dmy', time: '12', num: 'comma', week: 'sun' },
  EG: { date: 'dmy', time: '12', num: 'comma', week: 'sat' },
  IN: { date: 'dmy', time: '12', num: 'lakh', week: 'mon' },
  BD: { date: 'dmy', time: '12', num: 'lakh', week: 'sat' },
  DE: { date: 'dot', time: '24', num: 'dot', week: 'mon' },
  NL: { date: 'dmy', time: '24', num: 'dot', week: 'mon' },
  TR: { date: 'dot', time: '24', num: 'dot', week: 'mon' },
  ID: { date: 'dmy', time: '24', num: 'dot', week: 'mon' },
  ZA: { date: 'iso', time: '24', num: 'space', week: 'mon' },
  SG: { date: 'dmy', time: '12', num: 'comma', week: 'mon' },
  MY: { date: 'dmy', time: '12', num: 'comma', week: 'mon' },
  NG: { date: 'dmy', time: '12', num: 'comma', week: 'mon' },
  KE: { date: 'dmy', time: '12', num: 'comma', week: 'mon' },
};
const forCountry = (code) => BY_COUNTRY[String(code || '').toUpperCase()] || { date: 'dmy', time: '24', num: 'comma', week: 'mon' };
// The country a company is in when it was made before the setting existed: from its pay currency.
const CUR_COUNTRY = { PKR: 'PK', USD: 'US', GBP: 'GB', AED: 'AE', SAR: 'SA', QAR: 'QA', INR: 'IN', BDT: 'BD', PHP: 'PH', CAD: 'CA', AUD: 'AU', EUR: 'DE', TRY: 'TR', EGP: 'EG', NGN: 'NG', KES: 'KE', ZAR: 'ZA', MYR: 'MY', SGD: 'SG', IDR: 'ID' };

const parts = (day) => String(day).split('-').map(Number);
const p2 = (n) => String(n).padStart(2, '0');
const dowOf = (day) => new Date(day + 'T00:00:00Z').getUTCDay();
function make(f = ORIGINAL) {
  const date = DATE.includes(f.date) ? f.date : 'mdy', time = TIME.includes(f.time) ? f.time : '12', num = NUM.includes(f.num) ? f.num : 'comma', week = WEEK.includes(f.week) ? f.week : 'mon';
  // "Mon, Nov 30" / "Mon 30 Nov" / "Mon 30.11."
  const dayShort = (day) => { const [, m, d] = parts(day), w = DOW[dowOf(day)]; return date === 'mdy' ? `${w}, ${MON[m - 1]} ${d}` : date === 'dot' ? `${w} ${p2(d)}.${p2(m)}.` : `${w} ${d} ${MON[m - 1]}`; };
  // "Nov 30" / "30 Nov" / "30.11."
  const dayMD = (day) => { const [, m, d] = parts(day); return date === 'mdy' ? `${MON[m - 1]} ${d}` : date === 'dot' ? `${p2(d)}.${p2(m)}.` : `${d} ${MON[m - 1]}`; };
  // a date that may not be this year: "Nov 30, 2026" / "30 Nov 2026" / "2026-11-30" / "30.11.2026"
  const dateY = (day) => { if (!day) return ''; const [y, m, d] = parts(day); return date === 'mdy' ? `${MON[m - 1]} ${d}, ${y}` : date === 'iso' ? `${y}-${p2(m)}-${p2(d)}` : date === 'dot' ? `${p2(d)}.${p2(m)}.${y}` : `${d} ${MON[m - 1]} ${y}`; };
  // minutes of the day: "6:00 PM" / "18:00"
  const clockMin = (mins) => { mins = Math.round(mins); const h = Math.floor(mins / 60) % 24, m = mins % 60; return time === '24' ? `${p2(h)}:${p2(m)}` : `${h % 12 || 12}:${p2(m)} ${h < 12 ? 'AM' : 'PM'}`; };
  const clock = (hhmm) => { if (!hhmm) return ''; const [h, m] = String(hhmm).split(':').map(Number); return clockMin(h * 60 + m); };
  // the whole-number part grouped, and the decimal mark: "1,234,567.50" / "12,34,567.50" / "1.234.567,50" / "1 234 567,50"
  const number = (n, decimals = 0) => {
    const v = Math.abs(Number(n) || 0), s = decimals ? v.toFixed(decimals) : String(Math.round(v));
    let [i, d] = s.split('.');
    if (num === 'lakh' && i.length > 3) i = i.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + i.slice(-3);
    else i = i.replace(/\B(?=(\d{3})+(?!\d))/g, num === 'dot' ? '.' : num === 'space' ? ' ' : ',');
    return d ? `${i}${num === 'dot' || num === 'space' ? ',' : '.'}${d}` : i;
  };
  // the first day of the week that holds `day`
  const back = { mon: 1, sun: 0, sat: 6 }[week];
  const weekStart = (day) => { const [y, m, d] = parts(day); const off = (dowOf(day) - back + 7) % 7; const t = Date.UTC(y, m - 1, d) - off * 86400000; return new Date(t).toISOString().slice(0, 10); };
  return { date, time, num, week, dayShort, dayMD, dateY, clockMin, clock, number, weekStart, human: dayShort };
}
module.exports = { make, forCountry, ORIGINAL, DATE, TIME, NUM, WEEK, CUR_COUNTRY, BY_COUNTRY };
