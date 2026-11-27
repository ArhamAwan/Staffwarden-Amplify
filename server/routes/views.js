'use strict';
const { need } = require('../lib/http');

module.exports = (ctx) => {
  const { db, cfg, route, calc, nowIso, clockNow, T, needManager, visibleUsers, targetUser, isManager } = ctx;
  // (ctx.notesFor / ctx.requestsFor come from routes/explain.js, loaded after this file; used at request time)

  // the company's work day (a night shift counts as the day it started)
  const companyToday = () => ctx.calc.companyToday();
  const dayParam = (query, fallback) => { const d = query.get('day'); if (d == null) return fallback; need(T.isDay(d), 400, 'day must look like 2026-10-24'); return d; };
  const rangeParams = (query) => {
    const from = query.get('from'), to = query.get('to');
    need(T.isDay(from) && T.isDay(to), 400, 'from and to must look like 2026-10-24');
    need(from <= to, 400, 'from must not be after to');
    need(T.daysBetween(from, to) <= 92, 400, 'Choose a range of 93 days or less');
    return { from, to };
  };
  // Who a manager's page covers: everyone they can see, one team, or one person.
  function members(user, query) {
    const who = query.get('user_id');
    if (who && who !== 'all') return [targetUser(user, who)];
    needManager(user);
    let list = visibleUsers(user, { tracking: true });
    const team = query.get('team_id');
    if (team) list = list.filter((u) => u.team_id === Number(team));
    return list;
  }

  // One person, one day: ribbon, every pause, activity, screenshots.
  route('GET', '/api/users/:id/day', ({ user, params, query }) => {
    const u = targetUser(user, params.id);
    const day = dayParam(query, calc.todayOf(u));
    const m = calc.computeDay(u, day, { detail: true });
    const att = calc.attendanceFor(u, day, m, calc.loadCalendar([u.id], day, day));
    const tz = calc.tzOn(u, day);
    const [ws, we] = T.dayWindow(day, calc.dayTz(u, day));
    const shots = ctx.shotRows([u.id], T.iso(ws), T.iso(we), 1500).map((r) => ({ ...r, has_thumb: !!r.has_thumb, tz_offset_min: tz }));
    const { segs, ...rest } = m;
    return {
      user: (({ special, ...h }) => ({ id: u.id, name: u.name, title: u.title || null, tz_offset_min: tz, tz_name: calc.zoneOf(u), day_start_min: calc.dayStart(u), ...h, special_hours: special }))(calc.hoursOn(u, day)),
      ...rest, segs, attendance: att, live: calc.liveStates([u]).get(u.id), shots_list: shots, generated_at: nowIso(),
      // what the person can explain (idle stretches) and what they already explained or asked for
      idles: db.prepare('SELECT id, started_at, ended_at FROM idle_periods WHERE user_id = ? AND started_at < ? AND COALESCE(ended_at, ?) > ? ORDER BY started_at').all(u.id, T.iso(we), nowIso(), T.iso(ws)),
      notes: ctx.notesFor(u.id, day), requests: ctx.requestsFor(u.id, day), mine: u.id === user.id,
    };
  });

  const attnCache = new Map();
  route('GET', '/api/dashboard/team', ({ user, query }) => {
    needManager(user);
    let list = visibleUsers(user, { tracking: true });
    const team = query.get('team_id');
    if (team) list = list.filter((u) => u.team_id === Number(team));
    const day = dayParam(query, companyToday());
    const d = calc.teamDashboard(list, day, user);
    // the latest few screenshots of the day, for the little preview on the dashboard
    // one query for everyone (each person's own day window is applied after), not one per person
    const names = new Map(list.map((u) => [u.id, u.name]));
    const win = new Map(list.map((u) => [u.id, T.dayWindow(day, calc.dayTz(u, day)).map((x) => T.iso(x))]));
    const shots = [];
    if (list.length) {
      const lo = [...win.values()].reduce((a, w) => (w[0] < a ? w[0] : a), '9999'), hi = [...win.values()].reduce((a, w) => (w[1] > a ? w[1] : a), '');
      for (let i = 0; i < list.length; i += 900) {
        const ids = list.slice(i, i + 900).map((u) => u.id);
        const rows = db.prepare(`SELECT id, user_id, taken_at, privacy FROM screenshots WHERE deleted = 0 AND taken_at >= ? AND taken_at < ? AND user_id IN (${ids.map(() => '?').join(',')}) ORDER BY taken_at DESC LIMIT 400`).all(lo, hi, ...ids);
        const per = new Map();
        for (const r of rows) { const w = win.get(r.user_id); if (r.taken_at < w[0] || r.taken_at >= w[1]) continue; const n = per.get(r.user_id) || 0; if (n >= 4) continue; per.set(r.user_id, n + 1); shots.push(r); }
      }
    }
    // the newest one from each person first, so the preview shows more than one face
    shots.sort((a, b) => (a.taken_at < b.taken_at ? 1 : -1));
    const seen = new Set(), first = shots.filter((s) => !seen.has(s.user_id) && seen.add(s.user_id));
    // the owner's dashboard shows who needs attention right now (in place of the boost card)
    // (worked out from everyone's full day, so it is reused for 20 seconds rather than redone on every refresh)
    if (user.role === 'owner' && ctx.attentionNow) {
      try {
        const ids = new Set(list.map((u) => u.id)), key = `${user.id}|${day}`, hit = attnCache.get(key);
        const all = hit && clockNow() - hit.at < 20000 ? hit.list : ctx.attentionNow(user, day);
        if (!hit || hit.list !== all) attnCache.set(key, { at: clockNow(), list: all });
        if (attnCache.size > 50) attnCache.delete(attnCache.keys().next().value);
        d.attention = all.filter((a) => ids.has(a.id));
      } catch (e) { console.error('attention', e); d.attention = null; }
    }
    d.recent_shots = [...first, ...shots.filter((s) => !first.includes(s))].slice(0, 4).sort((a, b) => (a.taken_at < b.taken_at ? 1 : -1)).map((s) => ({ id: s.id, user_id: s.user_id, user_name: names.get(s.user_id), taken_at: s.taken_at, privacy: s.privacy || null }));
    return d;
  });

  route('GET', '/api/dashboard/me', ({ user, query }) => calc.myDashboard(user, dayParam(query, calc.todayOf(user))));

  const grid = ({ user, query }) => {
    const { from, to } = rangeParams(query);
    return calc.grid(members(user, query), from, to);
  };
  route('GET', '/api/timesheets', grid);
  route('GET', '/api/attendance', grid);

  route('GET', '/api/reports', ({ user, query }) => {
    const { from, to } = rangeParams(query);
    const group = ['member', 'project', 'day'].includes(query.get('group')) ? query.get('group') : 'member';
    const list = members(user, query);
    need(isManager(user) || list.every((u) => u.id === user.id), 403, 'Not allowed');
    return { from, to, group, rows: calc.report(list, from, to, group) };
  });

  const csvCell = require('../lib/csv').cell;
  const csv = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  const hours = (s) => (s / 3600).toFixed(2);
  const hm = (iso, tz) => { if (!iso) return ''; const m = T.localMinOfDay(Date.parse(iso), tz); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

  route('GET', '/api/reports/export.csv', ({ user, query }) => {
    const { from, to } = rangeParams(query);
    const g = calc.grid(members(user, query), from, to);
    const rows = [['Date', 'Member', 'Status', 'First start', 'Last stop', 'Worked (h)', 'Breaks (min)', 'Idle (min)', 'Activity %', 'Screenshots', 'Late by (min)']];
    for (const r of g.rows) {
      for (const d of g.days) {
        const c = r.cells[d];
        if (!c.worked_secs && !c.break_secs && ['off', 'upcoming'].includes(c.status)) continue;
        rows.push([d, r.name, c.status, hm(c.first_in, r.tz_offset_min), hm(c.last_out, r.tz_offset_min), hours(c.worked_secs), Math.round(c.break_secs / 60), Math.round(c.idle_secs / 60), c.activity_pct ?? '', c.shots, c.late_by_min || '']);
      }
    }
    return { raw: Buffer.from(csv(rows)), type: 'text/csv; charset=utf-8', headers: { 'Content-Disposition': `attachment; filename="timesheets-${from}-to-${to}.csv"`, 'Cache-Control': 'no-store' } };
  });

  // The same hours as an Excel workbook: a sheet with one row a person (each day, the week, what was due,
  // ahead or behind, late and absent days, activity) and a sheet with every day, ready to sort and filter.
  route('GET', '/api/reports/export.xlsx', ({ user, query }) => {
    const X = require('../lib/xlsx');
    const { from, to } = rangeParams(query);
    const g = calc.grid(members(user, query), from, to);
    const h2 = (s) => Math.round((s / 3600) * 100) / 100;
    const days = g.days, title = `Timesheets, ${from} to ${to}`;
    const rows1 = [[{ v: title, s: 'title' }], [{ v: 'Hours as decimals (7.50 = 7 hours 30 minutes). Due is what the schedule expects for the whole period.', s: 'sub' }], []];
    const head1 = rows1.length;
    rows1.push([{ v: 'Person', s: 'head' }, ...days.map((d) => ({ v: d, s: 'headR' })), { v: 'Worked', s: 'headR' }, { v: 'Due', s: 'headR' }, { v: 'Ahead (+) or behind (−)', s: 'headR' }, { v: 'Breaks', s: 'headR' }, { v: 'Idle', s: 'headR' }, { v: 'Activity %', s: 'headR' }, { v: 'Late days', s: 'headR' }, { v: 'Absent days', s: 'headR' }]);
    for (const r of g.rows) {
      const t = r.totals;
      rows1.push([r.name, ...days.map((d) => ({ v: h2(r.cells[d].worked_secs), s: 'money' })), { v: h2(t.worked_secs), s: 'boldMoney' }, { v: h2(t.expected_secs || 0), s: 'money' }, { v: h2(t.worked_secs - (t.expected_secs || 0)), s: 'money' }, { v: h2(t.break_secs), s: 'money' }, { v: h2(t.idle_secs), s: 'money' }, { v: t.activity_pct ?? '', s: 'center' }, { v: t.days_late || 0, s: 'center' }, { v: t.days_absent || 0, s: 'center' }]);
    }
    const last1 = rows1.length - 1;
    const sumOf = (f) => g.rows.reduce((n, r) => n + f(r), 0);
    rows1.push([{ v: 'Everyone', s: 'total' }, ...days.map((d) => ({ v: h2(sumOf((r) => r.cells[d].worked_secs)), s: 'totalMoney' })), { v: h2(sumOf((r) => r.totals.worked_secs)), s: 'totalMoney' }, { v: h2(sumOf((r) => r.totals.expected_secs || 0)), s: 'totalMoney' }, { v: h2(sumOf((r) => r.totals.worked_secs - (r.totals.expected_secs || 0))), s: 'totalMoney' }, { v: h2(sumOf((r) => r.totals.break_secs)), s: 'totalMoney' }, { v: h2(sumOf((r) => r.totals.idle_secs)), s: 'totalMoney' }, { v: '', s: 'total' }, { v: sumOf((r) => r.totals.days_late || 0), s: 'totalC' }, { v: sumOf((r) => r.totals.days_absent || 0), s: 'totalC' }]);
    const rows2 = [[{ v: `Every day, ${from} to ${to}`, s: 'title' }], []];
    const head2 = rows2.length;
    rows2.push(['Date', 'Person', 'Status', 'First start', 'Last stop', 'Worked', 'Due', 'Breaks', 'Idle', 'Activity %', 'Screenshots', 'Late by (min)'].map((v, i) => ({ v, s: i > 4 ? 'headR' : 'head' })));
    for (const r of g.rows) for (const d of days) {
      const c = r.cells[d];
      if (!c.worked_secs && !c.break_secs && ['off', 'upcoming'].includes(c.status)) continue;
      rows2.push([d, r.name, c.status.replace('_', ' '), hm(c.first_in, r.tz_offset_min), hm(c.last_out, r.tz_offset_min), { v: h2(c.worked_secs), s: 'money' }, { v: h2(c.expected_secs || 0), s: 'money' }, { v: h2(c.break_secs), s: 'money' }, { v: h2(c.idle_secs), s: 'money' }, { v: c.activity_pct ?? '', s: 'center' }, { v: c.shots || 0, s: 'center' }, { v: c.late_by_min || '', s: 'center' }]);
    }
    const last2 = rows2.length - 1, nc = days.length + 8;
    const buf = X.workbook([
      { name: 'By person', cols: [24, ...days.map(() => 11), 10, 10, 14, 10, 10, 10, 10, 10], rows: rows1, freeze: head1 + 1, filter: { row: head1, last: last1, from: 0, to: nc }, heights: { 0: 26, [head1]: 34 }, landscape: true },
      { name: 'Every day', cols: [12, 24, 13, 11, 11, 10, 10, 10, 10, 11, 12, 12], rows: rows2, freeze: head2 + 1, filter: { row: head2, last: last2, from: 0, to: 11 }, heights: { 0: 26, [head2]: 24 } },
    ], { title });
    return { raw: buf, type: X.XLSX_TYPE, headers: { 'Content-Disposition': `attachment; filename="timesheets-${from}-to-${to}.xlsx"`, 'Cache-Control': 'no-store' } };
  });

  route('GET', '/api/audit', ({ user, query }) => {
    needManager(user);
    const limit = Math.min(500, Math.max(1, Number(query.get('limit')) || 100));
    // Paged newest first: ?before=<id> returns the entries older than that one. A manager only sees
    // entries about themselves or their people, so keep reading batches until the page is full.
    const visible = (r) => user.role === 'owner' || r.actor_id === user.id || (r.target_user_id != null && ctx.canSee(user, r.target_user_id));
    const step = db.prepare('SELECT * FROM audit WHERE id < ? ORDER BY id DESC LIMIT ?');
    const out = [];
    let cursor = Math.max(0, Number(query.get('before')) || 0) || Number.MAX_SAFE_INTEGER;
    while (out.length < limit) {
      const batch = step.all(cursor, 500);
      for (const r of batch) { if (visible(r)) { out.push(r); if (out.length >= limit) break; } }
      if (batch.length < 500) break;
      cursor = batch[batch.length - 1].id;
    }
    return out;
  });
};
