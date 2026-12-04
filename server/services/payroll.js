'use strict';
// Payroll: what one person is paid for one month, worked out from what Staffwarden already knows (their
// days, attendance, approved leave and tracked hours) and the rules HR chose. Every line says where it
// came from, so the person can check it and ask about it.
//
// Amounts are whole units of the person's currency. A line is { key, label, amount, source, kind,
// taxable, counted }: `counted: false` lines are shown for HR to decide by hand and do not change pay.
const T = require('../lib/time');

const STATUSES = ['draft', 'review', 'approved', 'paid'];
const ITEM_KINDS = { commission: 1, bonus: 1, allowance: 1, deduction: -1, correction: 0, expense: 1 };
const LOCKED = (s) => s === 'approved' || s === 'paid';

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = base && typeof base[k] === 'object' && base[k] && !Array.isArray(base[k]) ? merge(base[k], v) : v;
  return out;
}
// yearly tax on the brackets: [up to, fixed, % on the part above the previous bracket]
function yearlyTax(income, brackets) {
  let lo = 0;
  for (const [hi, fixed, pct] of brackets) {
    if (hi == null || income <= hi) return fixed + (pct / 100) * Math.max(0, income - lo);
    lo = hi;
  }
  return 0;
}
const monthDays = (period) => { const [y, m] = period.split('-').map(Number); const n = new Date(Date.UTC(y, m, 0)).getUTCDate(); return T.eachDay(`${period}-01`, `${period}-${String(n).padStart(2, '0')}`); };
const nextPeriod = (p) => { const [y, m] = p.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const periodName = (p) => new Date(p + '-01T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const M = require('../lib/money'), { roundFor } = M;

function createPayroll(ctx) {
  // "Oct 7, Oct 8" or "7 Oct, 8 Oct", as the company writes dates
  const dayList = (days) => { const f = ctx.fmt(); return days.length <= 4 ? days.map(f.dayMD).join(', ') : `${f.dayMD(days[0])} to ${f.dayMD(days[days.length - 1])}`; };
  const fmtMoney = (n, cur) => M.fmtMoney(n, cur, ctx.fmt ? ctx.fmt() : null);
  const { db, cfg } = ctx;
  const calc = () => ctx.calc;
  const rules = () => merge(ctx.defaults.payroll, cfg.payroll || {});
  const setupOf = (id) => {
    const r = db.prepare('SELECT * FROM pay_setup WHERE user_id = ?').get(id);
    if (!r) return null;
    const j = (s) => { try { return JSON.parse(s) || []; } catch { return []; } };
    return { ...r, allowances: j(r.allowances), deductions: j(r.deductions) };
  };
  const recordOf = (id) => db.prepare('SELECT * FROM hr_records WHERE user_id = ?').get(id) || null;
  const localJoin = (u, rec) => (rec && rec.joined_on) || (u.created_at ? T.localDay(Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(u.created_at) ? u.created_at : `${u.created_at.replace(' ', 'T')}Z`), calc().dayTz(u)) : null);

  // what has already been repaid on an advance, from approved and paid payslips (not this run)
  function repaid(advId, exceptRun) {
    let n = 0;
    for (const s of db.prepare(`SELECT p.lines FROM payslips p JOIN pay_runs r ON r.id = p.run_id WHERE r.status IN ('approved','paid') AND r.id != ?`).all(exceptRun || 0)) {
      for (const l of JSON.parse(s.lines)) if (l.key === `adv:${advId}`) n += -l.amount;
    }
    return n;
  }

  // the rule "pay a part first month with the next one": did this person join after the 1st of this month?
  function startsLate(u, rec, period) {
    if ((rules().first_month || 'same') !== 'next') return false;
    // paid by the hour: their approved hours are paid as they come, first month included
    const k = db.prepare('SELECT kind FROM pay_setup WHERE user_id = ?').get(u.id);
    if (k && k.kind === 'hourly') return false;
    const joined = localJoin(u, rec), days = monthDays(period);
    return !!joined && joined > days[0] && joined <= days[days.length - 1];
  }
  const prevPeriod = (p) => { const [y, m] = p.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

  // ---------- paid by the hour ----------
  // the rate an hour on a day: the latest dated on or before it (before any, the first one)
  function rateOn(uid, day, fallback) {
    const r = db.prepare("SELECT base FROM salary_history WHERE user_id = ? AND per = 'hour' AND effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1").get(uid, day)
      || db.prepare("SELECT base FROM salary_history WHERE user_id = ? AND per = 'hour' ORDER BY effective_from, id LIMIT 1").get(uid);
    return r ? r.base : fallback;
  }
  // what earlier approved or paid payslips already paid for each day ({ day: secs })
  function hoursPaid(uid, exceptRun) {
    const out = {};
    for (const s of db.prepare(`SELECT p.lines FROM payslips p JOIN pay_runs r ON r.id = p.run_id WHERE p.user_id = ? AND r.status IN ('approved','paid') AND r.id != ?`).all(uid, exceptRun || 0)) {
      for (const l of JSON.parse(s.lines)) if (l.days && /^hrs:/.test(l.key) && l.counted !== false) for (const [d, x] of Object.entries(l.days)) out[d] = (out[d] || 0) + x;
    }
    return out;
  }
  // tax already worked out this tax year (July to June) on approved and paid payslips before this month
  function ytdOf(uid, period, run) {
    const [y, m] = period.split('-').map(Number);
    const fyStart = m >= 7 ? `${y}-07` : `${y - 1}-07`;
    let taxable = 0, tax = 0, months = 0;
    for (const s of db.prepare(`SELECT p.tax, p.facts FROM payslips p JOIN pay_runs r ON r.id = p.run_id WHERE p.user_id = ? AND r.status IN ('approved','paid') AND r.period >= ? AND r.period < ? AND r.id != ?`).all(uid, fyStart, period, (run && run.id) || 0)) {
      const f = JSON.parse(s.facts || '{}'); taxable += Number(f.taxable) || 0; tax += s.tax || 0; months++;
    }
    return { taxable, tax, months };
  }
  const hm = (secs) => { const mm = Math.round(secs / 60); return `${Math.floor(mm / 60)}h ${String(mm % 60).padStart(2, '0')}m`; };
  // Approved hours not paid yet, at the rate on each day, rounded to the minute once a day: this month's (one
  // line per rate), days of earlier months approved after their payroll (one line per month), and changes to
  // days already paid (a reopened week approved again): an adjustment, up or down.
  function hourlyLines(u, setup, period, run, { from, to, rd, cur, inJob }) {
    const approved = ctx.hoursApprovedDays ? ctx.hoursApprovedDays(u.id) : {};
    const paid = hoursPaid(u.id, run && run.id);
    const groups = new Map();
    const put = (key, base, d, secs, rate) => {
      const g = groups.get(key) || { ...base, days: {}, secs: 0, amount: 0, first: d, last: d, rate };
      g.days[d] = (g.days[d] || 0) + secs; g.secs += secs; g.amount += (secs / 3600) * rate;
      if (d < g.first) g.first = d; if (d > g.last) g.last = d;
      groups.set(key, g);
    };
    let paidSecs = 0, daysWorked = 0;
    for (const d of Object.keys(approved).sort()) {
      if (d > to || !inJob(d)) continue;
      const a = Math.round((approved[d] || 0) / 60) * 60, p = paid[d] || 0, owe = a - p;
      if (d >= from && a > 0) { paidSecs += a; daysWorked++; }
      if (!owe) continue;
      const rate = rateOn(u.id, d, setup.base);
      if (p > 0) put('hrs:adj', { label: 'Adjustment' }, d, owe, rate);
      else if (d >= from) put(`hrs:${rate}`, { label: 'Hours' }, d, owe, rate);
      else put(`hrs:from:${d.slice(0, 7)}`, { label: `From ${periodName(d.slice(0, 7)).split(' ')[0]}` }, d, owe, rate);
    }
    // paid leave and public holidays, when they're paid: their average approved day over the 4 weeks before
    if (setup.hourly && (JSON.parse(setup.hourly || '{}') || {}).paid_leave) {
      const c = calc(), cal = c.loadCalendar([u.id], from, to);
      const back = Object.entries(approved).filter(([d, s]) => d < from && d >= T.addDays(from, -28) && s > 0);
      const avg = back.length ? back.reduce((n, [, s]) => n + s, 0) / back.length : 0;
      const off = monthDays(period).filter((d) => inJob(d) && c.workDaySet(u).has(T.dow(d)) && !(approved[d] > 0) && (cal.holidays.has(d) || (cal.leave.get(u.id) || []).some((l) => l.kind !== 'unpaid' && l.start_day <= d && d <= l.end_day)));
      for (const d of off) if (avg > 0 && !(paid[d] > 0)) put('hrs:leave', { label: 'Paid leave and holidays' }, d, Math.round(avg / 60) * 60, rateOn(u.id, d, setup.base));
    }
    const f = ctx.fmt();
    const lines = [...groups.entries()].map(([key, g]) => {
      const span = g.first === g.last ? f.dayMD(g.first) : `${f.dayMD(g.first)} to ${f.dayMD(g.last)}`;
      const rateTxt = `${fmtMoney(g.rate, cur)} an hour`;
      const source = key === 'hrs:adj' ? `${g.secs < 0 ? '−' : ''}${hm(Math.abs(g.secs))} changed after it was paid (${span}), × ${rateTxt}`
        : key.startsWith('hrs:from:') ? `${hm(g.secs)} approved after that month’s payroll (${span}), × ${rateTxt}`
          : key === 'hrs:leave' ? `${Object.keys(g.days).length} day${Object.keys(g.days).length === 1 ? '' : 's'} at their usual ${hm(g.secs / Object.keys(g.days).length)} (${span}), × ${rateTxt}`
            : `${hm(g.secs)} approved, ${span}, × ${rateTxt}`;
      return { key, label: g.label, amount: rd(g.amount), source, kind: key === 'hrs:adj' ? 'correction' : 'base', days: g.days, secs: g.secs, rate: g.rate, link: '#/hours?view=approve' };
    }).sort((a, b) => (a.key === 'hrs:adj') - (b.key === 'hrs:adj') || (a.key.startsWith('hrs:from') ? 0 : 1) - (b.key.startsWith('hrs:from') ? 0 : 1) || Object.keys(a.days)[0].localeCompare(Object.keys(b.days)[0]));
    return { lines, paid_secs: paidSecs, days_worked: daysWorked };
  }

  // ---------- one person, one month ----------
  function slipFor(u, period, run) {
    const R = rules(), c = calc();
    const setup = setupOf(u.id);
    if (!setup) return null;
    const rec = recordOf(u.id);
    const days = monthDays(period);
    const from = days[0], to = days[days.length - 1];
    // a raise counts for the month it's dated in (paid the month after, like the rest of that month's pay):
    // the latest salary dated on or before the last day of this month. Before any, the first one they had.
    const hist = db.prepare('SELECT base, currency FROM salary_history WHERE user_id = ? AND effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1').get(u.id, to)
      || db.prepare('SELECT base, currency FROM salary_history WHERE user_id = ? ORDER BY effective_from, id LIMIT 1').get(u.id);
    if (hist) { setup.base = hist.base; setup.currency = hist.currency; }
    const cur = setup.currency;
    const rd = (n) => roundFor(n, cur);   // to the cent for dollars, pounds, euros...; whole rupees
    const joined = localJoin(u, rec), leaving = rec && rec.leaving_on;
    const inJob = (d) => (!joined || d >= joined) && (!leaving || d <= leaving);
    const wd = c.workDaySet(u);
    const workdays = days.filter((d) => wd.has(T.dow(d)));
    const range = c.makeRange([u], from, to);
    const lines = [];
    const add = (l) => lines.push({ counted: true, taxable: true, ...l });

    const hourly = setup.kind === 'hourly';
    const absent = [], unpaid = [], late = [];
    let worked = 0, expected = 0, present = 0, dayRate = 0, employedWork = workdays.filter(inJob);
    if (hourly) {
      const h = hourlyLines(u, setup, period, run, { days, from, to, rd, cur, inJob });
      for (const l of h.lines) add(l);
      worked = h.paid_secs; present = h.days_worked;
    } else {
      // base, for the part of the month they worked here
      const basisDays = R.day_basis === '30' ? 30 : R.day_basis === 'calendar' ? days.length : workdays.length;
      dayRate = setup.base / Math.max(1, basisDays);
      const employedAll = days.filter(inJob);
      let base = setup.base, baseNote = `${periodName(period)}, full month`;
      if (employedAll.length < days.length) {
        const part = R.day_basis === 'working' ? employedWork.length : Math.min(basisDays, employedAll.length);
        base = rd(dayRate * part);
        const why = joined && joined > from ? `Joined ${ctx.fmt().dayMD(joined)}` : `Last day ${ctx.fmt().dayMD(leaving)}`;
        baseNote = R.day_basis === 'working' ? `${why}: ${part} of ${workdays.length} working days` : `${why}: ${part} of ${basisDays} days`;
      }
      add({ key: 'base', label: 'Base salary', amount: base, source: baseNote, kind: 'base' });
      for (const a of setup.allowances) if (a && a.amount) add({ key: `alw:${a.label}`, label: a.label, amount: rd(a.amount), source: 'Every month', kind: 'allowance', taxable: a.taxable !== false });

      // attendance
      let planned = 0, workedDayExp = 0, workedDays = 0;
      for (const d of days) {
        if (!inJob(d)) continue;
        const m = range.get(u, d), a = m.att;
        worked += m.worked_secs || 0;
        if (a.status !== 'upcoming') expected += a.expected_secs || 0;
        if (wd.has(T.dow(d)) && !a.holiday) planned += c.dailyTargetMin(u, d) * 60;
        if (a.status === 'present' || a.status === 'late') { present++; if (a.expected_secs) { workedDayExp += a.expected_secs; workedDays++; } }
        if (a.status === 'absent') absent.push(d);
        else if (a.status === 'late') late.push(d);
        if (a.leave_kind === 'unpaid' && wd.has(T.dow(d)) && !a.holiday) unpaid.push(d);
      }
      const rule = (mode, l) => { if (mode === 'off') return; add({ ...l, counted: mode !== 'show', source: l.source + (mode === 'show' ? '. Shown only: decide by hand' : '') }); };
      if (unpaid.length) rule(R.unpaid_leave === 'show' ? 'show' : 'deduct', { key: 'unpaid', label: 'Unpaid leave', amount: -rd(dayRate * unpaid.length), source: `${plural(unpaid.length, 'day')}: ${dayList(unpaid)}`, kind: 'attendance', link: `#/timeoff` });
      if (absent.length) rule(R.absent, { key: 'absent', label: 'Absent', amount: -rd(dayRate * absent.length), source: `${plural(absent.length, 'day')}: ${dayList(absent)}. No time tracked, no leave`, kind: 'attendance', link: '#/attendance' });
      if (late.length && R.late.mode !== 'off' && R.late.every > 0) {
        const units = Math.floor(late.length / R.late.every);
        if (units > 0) rule(R.late.mode === 'show' ? 'show' : 'deduct', { key: 'late', label: 'Late arrivals', amount: -rd(dayRate * units * R.late.days), source: `${plural(late.length, 'late start')}: ${dayList(late)}. Every ${R.late.every} = ${R.late.days === 1 ? 'a day' : R.late.days === 0.5 ? 'half a day' : R.late.days + ' days'}`, kind: 'attendance', link: '#/attendance' });
      }
      const otSecs = Math.max(0, worked - expected);
      if (R.overtime.mode !== 'off' && otSecs >= 1800 && planned > 0) {
        const hourly = setup.base / (planned / 3600), hours = Math.floor(otSecs / 1800) / 2;
        rule(R.overtime.mode === 'show' ? 'show' : 'deduct', { key: 'overtime', label: 'Overtime', amount: rd(hours * hourly * R.overtime.rate), source: `${hours} hours past the target, at ${R.overtime.rate}×`, kind: 'attendance' });
      }
      // short hours: on the days they did work, the hours that fell short of their target, over the month
      // (days with no work at all are already counted as absent above). A few hours a month are allowed.
      const S = R.short || { mode: 'off' };
      if (S.mode && S.mode !== 'off' && planned > 0 && workedDays) {
        const shortSecs = Math.max(0, workedDayExp - worked) - Math.max(0, Number(S.allow_hours) || 0) * 3600;
        if (shortSecs >= 1800) {
          const hourly = setup.base / (planned / 3600), hours = Math.floor(shortSecs / 1800) / 2;
          rule(S.mode === 'show' ? 'show' : 'deduct', { key: 'short', label: 'Short hours', amount: -rd(hours * hourly), source: `${hours} hours under the target on the ${plural(workedDays, 'day')} worked${S.allow_hours ? `, after ${S.allow_hours} hours allowed` : ''}`, kind: 'attendance', link: '#/timesheets' });
        }
      }
      // unused leave, when someone leaves this month
      if (leaving && leaving >= from && leaving <= to && R.leave_payout) {
        // paid days don't carry over from month to month, so only the leaving month's unused paid days are owed
        const left = Math.max(0, Number(cfg.paidLeavePerMonth ?? 1) - c.paidLeaveUsed(u, leaving.slice(0, 7)));
        if (left) add({ key: 'leave_payout', label: 'Unused leave paid out', amount: rd(dayRate * left), source: `${plural(left, 'paid day')} for this month, not taken`, kind: 'leaving' });
      }
      // their first, part month, carried into this one: its base and what attendance took off it
      // (not if that month was already run and paid with them on it)
      const paidBefore = (pp) => !!db.prepare("SELECT 1 FROM payslips s JOIN pay_runs r ON r.id = s.run_id WHERE r.period = ? AND s.user_id = ? AND r.status IN ('approved','paid')").get(pp, u.id);
      // and only when that month was run here: a month from before Staffwarden ran payroll was paid outside it
      const ranHere = (pp) => !!db.prepare('SELECT 1 FROM pay_runs WHERE period = ?').get(pp);
      if (startsLate(u, rec, prevPeriod(period)) && ranHere(prevPeriod(period)) && !paidBefore(prevPeriod(period))) {
        const pp = prevPeriod(period), first = slipFor(u, pp, null), mon = periodName(pp).split(' ')[0];
        if (first) for (const l of first.lines) if (l.kind === 'base' || l.kind === 'attendance' || /^alw:/.test(l.key)) {
          add({ ...l, key: `prev:${l.key}`, label: l.kind === 'base' ? `${mon}: first days` : `${mon}: ${l.label.toLowerCase()}`, source: l.kind === 'base' ? `${l.source}. Paid with this month` : l.source, carry: true });
        }
      }
    }
    // added by HR for this month
    for (const it of run ? db.prepare('SELECT * FROM pay_items WHERE run_id = ? AND user_id = ? ORDER BY id').all(run.id, u.id) : []) {
      const sign = ITEM_KINDS[it.kind];
      const amount = sign === 0 ? it.amount : sign * Math.abs(it.amount);
      add({ key: `item:${it.id}`, label: it.label, amount, source: it.reason, kind: it.kind, taxable: it.kind !== 'deduction', item: it.id });
    }
    // approved expenses
    for (const e of run ? db.prepare("SELECT * FROM expenses WHERE user_id = ? AND currency = ? AND status IN ('approved','paid') AND (run_id = ? OR run_id IS NULL) ORDER BY spent_on").all(u.id, cur, run.id) : []) {
      add({ key: `exp:${e.id}`, label: `Expense: ${e.note.slice(0, 60)}`, amount: e.amount, source: `${e.category[0].toUpperCase() + e.category.slice(1)}, ${ctx.fmt().dayMD(e.spent_on)}. Paid back, not taxed`, kind: 'expense', taxable: false, expense: e.id });
    }
    // advances being paid back
    for (const a of db.prepare("SELECT * FROM advances WHERE user_id = ? AND status = 'approved' ORDER BY id").all(u.id)) {
      const start = a.decided_at ? nextPeriod(T.localDay(Date.parse(a.decided_at), c.dayTz(u)).slice(0, 7)) : period;
      if (period < start) continue;
      const left = a.amount - repaid(a.id, run && run.id);
      if (left <= 0) continue;
      const inst = Math.min(left, Math.ceil(a.amount / a.months));
      const n = Math.round((a.amount - left) / Math.ceil(a.amount / a.months)) + 1;
      add({ key: `adv:${a.id}`, label: 'Advance repayment', amount: -inst, source: `${n} of ${a.months}. ${fmtMoney(left - inst, cur)} left after this`, kind: 'advance', taxable: false, left, step: `${n} of ${a.months}` });
    }
    for (const d of setup.deductions) if (d && d.amount) add({ key: `ded:${d.label}`, label: d.label, amount: -rd(Math.abs(d.amount)), source: 'Every month', kind: 'deduction', taxable: false });
    // contributions
    const employer = [];
    const contractor = rec && rec.contract === 'contractor';
    // someone paid by the hour: only when HR turned tax and EOBI on for them
    if (R.eobi.on && cur === 'PKR' && !contractor && (!hourly || setup.tax_mode === 'pk')) {
      add({ key: 'eobi', label: 'EOBI, your share', amount: -rd((R.eobi.min_wage * R.eobi.ee) / 100), source: `${R.eobi.ee}% of the Rs ${Number(R.eobi.min_wage).toLocaleString('en-US')} minimum wage`, kind: 'contribution', taxable: false });
      employer.push({ label: 'EOBI', amount: rd((R.eobi.min_wage * R.eobi.er) / 100), source: `${R.eobi.er}% of the minimum wage, paid by the company` });
    }
    // lines HR took off this month for this person: kept on the slip, not counted
    for (const w of run ? db.prepare('SELECT w.*, u.name by_name FROM pay_waivers w LEFT JOIN users u ON u.id = w.by_id WHERE w.run_id = ? AND w.user_id = ?').all(run.id, u.id) : []) {
      const l = lines.find((x) => x.key === w.line_key);
      if (l) Object.assign(l, { counted: false, removed: { reason: w.reason, by: w.by_name || 'HR', at: w.created_at } });
    }
    // income tax
    const counted = lines.filter((l) => l.counted);
    const taxable = counted.filter((l) => l.taxable).reduce((n, l) => n + l.amount, 0);
    // a first part month carried in is taxed as its own month, not as a bigger salary
    const carried = counted.filter((l) => l.taxable && l.carry).reduce((n, l) => n + l.amount, 0);
    let tax = 0;
    // the company switch first (off: nobody has tax taken), then each person's own setting
    const taxOn = R.tax.on !== false && setup.tax_mode === 'pk' && cur === 'PKR';
    const yt = (n) => yearlyTax(Math.max(0, n), R.tax.brackets);
    // Tax on the year the person is expected to earn: their regular pay (salary and monthly allowances) for 12
    // months, then this month's extras (a bonus, overtime, commission) or cuts (absence) added on once at the
    // rate they really fall in. So a bonus month isn't taxed as if every month had the bonus.
    const regular = setup.base + setup.allowances.filter((a) => a && a.amount && a.taxable !== false).reduce((n, a) => n + rd(a.amount), 0);
    const monthTax = (n) => {
      if (n <= 0) return 0;
      const yr = regular * 12, extra = n - regular;
      return Math.max(0, rd(yt(yr) / 12 + (yt(yr + extra) - yt(yr))));
    };
    // Hourly pay changes month to month, so it isn't taxed as if every month were like this one: the tax for
    // the year so far (July to this month) on what was really paid, less the tax already taken.
    let ytd = null;
    if (taxOn && hourly) {
      ytd = ytdOf(u.id, period, run);
      const n = ytd.months + 1, income = ytd.taxable + taxable;
      tax = Math.max(0, rd(yt((income / n) * 12) * (n / 12) - ytd.tax));
    } else if (taxOn) tax = monthTax(taxable - carried) + (carried > 0 ? rd(yt(carried * 12) / 12) : 0);
    const sumGross = () => lines.filter((l) => l.counted && l.amount > 0).reduce((n, l) => n + l.amount, 0);
    const sumDed = () => -lines.filter((l) => l.counted && l.amount < 0).reduce((n, l) => n + l.amount, 0);
    // Pay never goes below nothing: an advance repayment only takes what the month can cover, and the rest
    // is taken in the months after (what is left is worked out from the payslips already paid).
    let short = sumDed() + tax - sumGross();
    for (const l of [...lines].reverse()) {
      if (short <= 0) break;
      if (l.kind !== 'advance' || !l.counted) continue;
      const cut = Math.min(short, -l.amount);
      l.amount += cut; short -= cut;
      l.source = l.amount === 0 ? `Nothing taken this month: the pay didn’t cover it. ${fmtMoney(l.left, cur)} left, taken in the months after` : `${l.step}. Only ${fmtMoney(-l.amount, cur)} this month, so pay doesn’t go below nothing. ${fmtMoney(l.left + l.amount, cur)} left, taken in the months after`;
      l.capped = true;
    }
    const gross = rd(sumGross());
    const deductions = rd(sumDed());
    const yrNote = taxable - carried === regular ? `${fmtMoney(regular, cur)} × 12 = ${fmtMoney(regular * 12, cur)} a year, on the brackets` : `${fmtMoney(regular, cur)} regular pay × 12, and this month’s ${taxable - carried > regular ? 'extra' : 'cut'} of ${fmtMoney(Math.abs(taxable - carried - regular), cur)} taxed once, on the brackets`;
    const facts = {
      workdays: workdays.length, employed_days: employedWork.length, present, absent: absent.length, late: late.length, unpaid: unpaid.length,
      worked_secs: worked, expected_secs: expected, taxable, hourly, tax_note: taxOn && hourly ? `Pay so far this tax year (${fmtMoney(ytd.taxable + taxable, cur)} over ${ytd.months + 1} month${ytd.months ? 's' : ''}), on the brackets, less ${fmtMoney(ytd.tax, cur)} already taken` : taxOn ? (carried ? `This month and the first days, each on the brackets: ${fmtMoney(taxable - carried, cur)} and ${fmtMoney(carried, cur)}` : yrNote) : 'No tax taken: ' + (R.tax.on === false ? 'income tax is off for the company' : cur !== 'PKR' ? 'paid in dollars' : 'set to none'),
      joined, leaving, bank: !!(rec && rec.iban), contract: rec ? rec.contract : null,
      owed: Math.max(0, deductions + tax - gross), advance_held: lines.some((l) => l.capped),
      // approved expenses in another currency than their pay can't go on this slip: HR pays them by hand
      other_expenses: run ? db.prepare("SELECT currency, SUM(amount) AS amount, COUNT(*) AS n FROM expenses WHERE user_id = ? AND currency != ? AND status = 'approved' AND run_id IS NULL GROUP BY currency").all(u.id, cur) : [],
    };
    for (const l of lines) l.amount = rd(l.amount);
    return { currency: cur, lines, gross, deductions, tax, net: Math.max(0, rd(gross - deductions - tax)), owed: Math.max(0, rd(deductions + tax - gross)), employer, facts };
  }

  // works out every slip of a run again (not once it is approved)
  function compute(run) {
    const people = db.prepare('SELECT * FROM users WHERE (active = 1 OR id IN (SELECT user_id FROM hr_records WHERE leaving_on >= ?)) AND COALESCE((SELECT employed FROM hr_records WHERE user_id = users.id), CASE WHEN users.is_dev = 1 AND users.tracks_time = 0 THEN 0 ELSE 1 END) = 1').all(`${run.period}-01`);
    const now = ctx.nowIso();
    const keep = new Set();
    for (const u of people) {
      const rec = recordOf(u.id), joined = localJoin(u, rec);
      if (joined && joined > monthDays(run.period).slice(-1)[0]) continue;
      // joined part-way through: those days are paid with their first full month, unless they also leave in it
      // left off this month by HR, from the month's list
      if (db.prepare("SELECT 1 FROM pay_waivers WHERE run_id = ? AND user_id = ? AND line_key = '*'").get(run.id, u.id)) continue;
      if (startsLate(u, rec, run.period) && !(rec && rec.leaving_on && rec.leaving_on <= monthDays(run.period).slice(-1)[0])) continue;
      if (rec && rec.leaving_on && rec.leaving_on < `${run.period}-01`) continue;
      const s = slipFor(u, run.period, run);
      if (!s) continue;
      keep.add(u.id);
      db.prepare(`INSERT INTO payslips (run_id, user_id, currency, lines, gross, deductions, tax, net, employer, facts, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(run_id, user_id) DO UPDATE SET currency = excluded.currency, lines = excluded.lines, gross = excluded.gross, deductions = excluded.deductions, tax = excluded.tax, net = excluded.net, employer = excluded.employer, facts = excluded.facts, updated_at = excluded.updated_at`)
        .run(run.id, u.id, s.currency, JSON.stringify(s.lines), s.gross, s.deductions, s.tax, s.net, JSON.stringify(s.employer), JSON.stringify(s.facts), now);
      // approved expenses go with this run
      for (const l of s.lines) if (l.expense) db.prepare('UPDATE expenses SET run_id = ? WHERE id = ?').run(run.id, l.expense);
    }
    for (const r of db.prepare('SELECT id, user_id FROM payslips WHERE run_id = ?').all(run.id)) if (!keep.has(r.user_id)) db.prepare('DELETE FROM payslips WHERE id = ?').run(r.id);
  }

  // the most someone may ask for as an advance: a month's salary, or for someone paid by the hour, their last
  // approved month's take-home (nothing yet: no advance)
  function advanceMax(uid) {
    const s = setupOf(uid);
    if (!s) return 0;
    if (s.kind !== 'hourly') return s.base;
    const last = db.prepare("SELECT p.net FROM payslips p JOIN pay_runs r ON r.id = p.run_id WHERE p.user_id = ? AND r.status IN ('approved','paid') ORDER BY r.period DESC LIMIT 1").get(uid);
    return last ? Math.floor(last.net) : 0;
  }
  return { advanceMax, rateOn, hoursPaid, rules, slipFor, compute, startsLate, setupOf, recordOf, yearlyTax, monthDays, periodName, fmtMoney, merge, LOCKED, STATUSES, ITEM_KINDS, nextPeriod, localJoin };
}

module.exports = { createPayroll, yearlyTax, merge };
