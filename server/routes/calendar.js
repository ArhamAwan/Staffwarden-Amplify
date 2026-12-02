'use strict';
const crypto = require('node:crypto');
const { need } = require('../lib/http');

// Calendar link (Settings › Integrations › Google Calendar, and Profile › Your calendar).
//
// Each person can have a private address for a calendar feed (iCalendar), which Google Calendar, Outlook and
// Apple Calendar subscribe to. It holds their schedule only: shifts, approved time off, public holidays,
// calls booked with clients and, if the company wants, task due dates. Nothing about work done (hours,
// activity, screenshots, pay) is ever in it. Managers can also have a team calendar of who is off.
// A new link turns the old one off; a person who is turned off gets nothing from theirs.
// Google checks a subscribed calendar every few hours, on its own schedule.
//
//   cal_feeds: one row per person per kind ('me' or 'team'): the secret in the address
module.exports = (ctx) => {
  const { db, cfg, route, calc, audit, nowIso, isManager, visibleUsers, saveSetting, T } = ctx;
  db.exec(`CREATE TABLE IF NOT EXISTS cal_feeds (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('me','team')),
    token TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_read_at TEXT,
    PRIMARY KEY (user_id, kind)
  )`);
  const DEF = { on: false, shifts: true, leave: true, calls: true, tasks: false, team: true };
  const conf = () => ({ ...DEF, ...(cfg.calFeed || {}) });
  const base = () => (ctx.publicUrl || '').replace(/\/+$/, '');
  const urlOf = (token) => `${base()}/api/cal/${token}.ics`;   // without a public address, the page adds its own

  // ---------- the person's own links ----------
  function mine(user) {
    const c = conf();
    const rows = db.prepare('SELECT kind, token, created_at, last_read_at FROM cal_feeds WHERE user_id = ?').all(user.id);
    const of = (k) => { const r = rows.find((x) => x.kind === k); return r ? { url: urlOf(r.token), made_at: r.created_at, last_read_at: r.last_read_at } : null; };
    return { on: c.on, what: { shifts: c.shifts, leave: c.leave, calls: c.calls, tasks: c.tasks }, me: c.on ? of('me') : null, team_on: c.on && c.team && isManager(user), team: c.on && c.team && isManager(user) ? of('team') : null, name: `Staffwarden: ${user.name.split(' ')[0]}` };
  }
  route('GET', '/api/me/calendar', ({ user }) => mine(user));
  route('POST', '/api/me/calendar', ({ user, body }) => {
    const c = conf();
    need(c.on, 409, 'The owner hasn’t turned on calendar links yet');
    const kind = body.kind === 'team' ? 'team' : 'me';
    need(kind === 'me' || (c.team && isManager(user)), 403, 'The team calendar is for managers');
    const token = crypto.randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO cal_feeds (user_id, kind, token, created_at) VALUES (?,?,?,?) ON CONFLICT(user_id, kind) DO UPDATE SET token = excluded.token, created_at = excluded.created_at, last_read_at = NULL').run(user.id, kind, token, nowIso());
    audit(user, 'calendar.link', user.id, kind === 'team' ? 'team calendar link made' : 'calendar link made');
    return mine(user);
  });
  route('DELETE', '/api/me/calendar', ({ user, query }) => {
    db.prepare('DELETE FROM cal_feeds WHERE user_id = ? AND kind = ?').run(user.id, query.get('kind') === 'team' ? 'team' : 'me');
    audit(user, 'calendar.unlinked', user.id, query.get('kind') === 'team' ? 'team' : 'me');
    return mine(user);
  });

  // ---------- the feed ----------
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`; };
  const dayVal = (day) => day.replace(/-/g, '');
  const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  // lines longer than 75 bytes are folded (RFC 5545)
  const fold = (line) => { const b = Buffer.from(line, 'utf8'); if (b.length <= 74) return line; const out = []; let cur = ''; for (const ch of line) { if (Buffer.byteLength(cur + ch) > (out.length ? 73 : 74)) { out.push(cur); cur = ''; } cur += ch; } out.push(cur); return out.join('\r\n '); };
  const host = () => { try { return new URL(base() || 'https://staffwarden.local').hostname; } catch { return 'staffwarden.local'; } };
  function event(e) {
    const L = ['BEGIN:VEVENT', `UID:${e.uid}@${host()}`, `DTSTAMP:${stamp(Date.now())}`];
    if (e.day) { L.push(`DTSTART;VALUE=DATE:${dayVal(e.day)}`, `DTEND;VALUE=DATE:${dayVal(T.addDays(e.endDay || e.day, 1))}`); }
    else L.push(`DTSTART:${stamp(e.start)}`, `DTEND:${stamp(e.end)}`);
    L.push(`SUMMARY:${esc(e.title)}`);
    if (e.desc) L.push(`DESCRIPTION:${esc(e.desc)}`);
    if (e.url) L.push(`URL:${e.url}`, `LOCATION:${esc(e.url)}`);
    L.push(`TRANSP:${e.free ? 'TRANSPARENT' : 'OPAQUE'}`, 'END:VEVENT');
    return L;
  }
  function calendar(name, events) {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Staffwarden//Calendar link//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(name)}`, 'X-WR-CALDESC:Your schedule from Staffwarden', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H', ...events.flat(), 'END:VCALENDAR'];
    return lines.map(fold).join('\r\n') + '\r\n';
  }
  const leaveWord = (k) => ({ sick: 'Sick leave', unpaid: 'Unpaid leave', paid: 'Time off', vacation: 'Annual leave', casual: 'Casual leave', emergency: 'Emergency leave' }[k] || 'Time off');

  function personEvents(u, from, to) {
    const c = conf(), out = [];
    const holidays = new Map(db.prepare('SELECT day, name FROM holidays WHERE day >= ? AND day <= ?').all(from, to).map((h) => [h.day, h.name]));
    const leave = db.prepare("SELECT * FROM leave_requests WHERE user_id = ? AND status = 'approved' AND end_day >= ? AND start_day <= ?").all(u.id, from, to);
    const off = new Set();
    for (const l of leave) for (const d of T.eachDay(l.start_day < from ? from : l.start_day, l.end_day > to ? to : l.end_day)) off.add(d);
    if (c.leave) {
      for (const l of leave) out.push(event({ uid: `leave-${l.id}`, day: l.start_day, endDay: l.end_day, title: leaveWord(l.kind) }));
      for (const [d, n] of holidays) out.push(event({ uid: `holiday-${d}`, day: d, title: `Public holiday: ${n}`, free: true }));
    }
    if (c.shifts && u.tracks_time) {
      const work = calc.workDaySet(u);
      for (const d of T.eachDay(from, to)) {
        if (!work.has(T.dow(d)) || off.has(d) || holidays.has(d)) continue;
        const h = calc.hoursOn(u, d), tz = calc.tzOn(u, d);
        const s = T.hhmm(h.shift_start), e = T.hhmm(h.shift_end);
        const start = Date.parse(`${d}T00:00:00Z`) - tz * 60000 + s * 60000, end = start + (((e - s) + 1440) % 1440 || 1440) * 60000;
        const brk = h.break_start && h.break_end ? `Break ${ctx.fmt().clock(h.break_start)} – ${ctx.fmt().clock(h.break_end)}` : '';
        out.push(event({ uid: `shift-${u.id}-${d}`, start, end, title: 'Shift', desc: [brk, 'From Staffwarden'].filter(Boolean).join('. ') }));
      }
    }
    if (c.calls) {
      const fromIso = new Date(Date.parse(`${from}T00:00:00Z`) - 86400000).toISOString(), toIso = new Date(Date.parse(`${to}T00:00:00Z`) + 2 * 86400000).toISOString();
      const rows = db.prepare(`SELECT m.*, p.name AS project FROM meetings m JOIN projects p ON p.id = m.project_id WHERE m.cancelled_at IS NULL AND m.starts_at >= ? AND m.starts_at < ?
        AND (p.access = 'everyone' OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ?) OR ?)`).all(fromIso, toIso, u.id, isManager(u) ? 1 : 0);
      for (const m of rows) out.push(event({ uid: `call-${m.id}`, start: Date.parse(m.starts_at), end: Date.parse(m.starts_at) + (m.minutes || 30) * 60000, title: `${m.title} · ${m.project}`, desc: 'A call booked with a client in Staffwarden', url: m.link || null }));
    }
    if (c.tasks) {
      for (const t of db.prepare("SELECT id, title, due_day FROM tasks WHERE assignee_id = ? AND due_day IS NOT NULL AND due_day >= ? AND due_day <= ? AND status NOT IN ('done')").all(u.id, from, to)) {
        out.push(event({ uid: `task-${t.id}`, day: t.due_day, title: `Due: ${t.title}`, free: true }));
      }
    }
    return out;
  }
  function teamEvents(manager, from, to) {
    const people = visibleUsers(manager).filter((u) => u.active && u.id !== manager.id);
    const ids = people.map((u) => u.id), names = new Map(people.map((u) => [u.id, u.name]));
    const out = [];
    if (ids.length) {
      for (let i = 0; i < ids.length; i += 500) {
        const part = ids.slice(i, i + 500);
        for (const l of db.prepare(`SELECT * FROM leave_requests WHERE status = 'approved' AND end_day >= ? AND start_day <= ? AND user_id IN (${part.map(() => '?').join(',')})`).all(from, to, ...part)) {
          out.push(event({ uid: `team-leave-${l.id}`, day: l.start_day, endDay: l.end_day, title: `${names.get(l.user_id)} off`, free: true }));
        }
      }
    }
    for (const h of db.prepare('SELECT day, name FROM holidays WHERE day >= ? AND day <= ?').all(from, to)) out.push(event({ uid: `team-holiday-${h.day}`, day: h.day, title: `Public holiday: ${h.name}`, free: true }));
    return out;
  }

  route('GET', '/api/cal/:token', ({ params }) => {
    const token = String(params.token || '').replace(/\.ics$/, '');
    const f = /^[A-Za-z0-9_-]{20,64}$/.test(token) ? db.prepare('SELECT * FROM cal_feeds WHERE token = ?').get(token) : null;
    const u = f && db.prepare('SELECT * FROM users WHERE id = ?').get(f.user_id);
    need(f && u && u.active && conf().on && (f.kind === 'me' || (conf().team && isManager(u))), 404, 'This calendar link no longer works');
    db.prepare('UPDATE cal_feeds SET last_read_at = ? WHERE user_id = ? AND kind = ?').run(nowIso(), f.user_id, f.kind);
    // two weeks back and three months ahead
    const today = calc.todayOf(u), from = T.addDays(today, -14), to = T.addDays(today, 92);
    const body = f.kind === 'team' ? calendar(`Staffwarden: who’s off`, teamEvents(u, from, to)) : calendar(`Staffwarden: ${u.name.split(' ')[0]}`, personEvents(u, from, to));
    return { raw: body, type: 'text/calendar; charset=utf-8', headers: { 'Cache-Control': 'private, max-age=900', 'Content-Disposition': 'inline; filename="staffwarden.ics"' } };
  }, { open: true });

  ctx.calendarConf = conf;
  ctx.saveCalendarConf = (v) => saveSetting('calFeed', { ...conf(), ...v });
};
