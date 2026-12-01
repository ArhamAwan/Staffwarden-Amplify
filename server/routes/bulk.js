'use strict';
const { need, int, str, optStr } = require('../lib/http');
const { readSheet, serialDay, serialClock } = require('../lib/sheetread');
const X = require('../lib/xlsx');

// Many people at once (People):
//   - Add from a spreadsheet: read an Excel or CSV file, match its columns, check every row, then add the
//     new people (invited now or later) and update the ones already here (only what differs). Nothing is
//     saved until the last step, and a row with a problem is skipped, never half-saved.
//   - Change many: hours, pay, team and other settings for everyone ticked, with a preview first.
// Pay and HR columns (pay, currency, start date, contract, phone) are only read for the owner and HR.
module.exports = (ctx) => {
  const { db, cfg, route, calc, emit, audit, nowIso, canSee, isHR, managedTeamIds, needManager, T } = ctx;
  // someone added from a spreadsheet to be invited later: no email has gone out yet
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'invite_pending')) db.exec('ALTER TABLE users ADD COLUMN invite_pending INTEGER NOT NULL DEFAULT 0');

  // ---------- the columns ----------
  const FIELDS = [
    ['name', 'Name', ['name', 'full name', 'employee', 'employee name', 'person', 'staff name', 'staff']],
    ['email', 'Email', ['email', 'e mail', 'work email', 'email address', 'mail', 'official email']],
    ['role', 'Role', ['role', 'access', 'access level']],
    ['team', 'Team', ['team', 'department', 'dept', 'group', 'division', 'team name']],
    ['title', 'Job title', ['title', 'job title', 'position', 'designation', 'job', 'role title']],
    ['tz', 'Time zone', ['time zone', 'timezone', 'tz', 'zone']],
    ['shift', 'Hours (start – end)', ['shift', 'shift hours', 'timing', 'timings', 'working hours', 'shift time', 'schedule']],
    ['shift_start', 'Shift start', ['shift start', 'start time', 'starts', 'shift starts', 'from', 'in time']],
    ['shift_end', 'Shift end', ['shift end', 'end time', 'ends', 'shift ends', 'to', 'out time']],
    ['work_days', 'Work days', ['work days', 'working days', 'days', 'workdays', 'days worked']],
    ['weekly_hours', 'Weekly hours', ['weekly hours', 'hours a week', 'hours per week', 'weekly target', 'target hours']],
    ['start_date', 'Start date', ['start date', 'joined', 'joining date', 'join date', 'date joined', 'hire date', 'joined on', 'date of joining', 'doj']],
    ['pay', 'Monthly pay', ['monthly pay', 'salary', 'pay', 'base salary', 'basic salary', 'monthly salary', 'base pay', 'gross salary', 'basic pay']],
    ['currency', 'Currency', ['currency', 'cur', 'pay currency', 'salary currency']],
    ['contract', 'Contract', ['contract', 'contract type', 'employment type', 'employment']],
    ['phone', 'Phone', ['phone', 'mobile', 'phone number', 'cell', 'contact number', 'mobile number', 'contact']],
  ];
  const LABEL = Object.fromEntries(FIELDS.map(([k, l]) => [k, l]));
  const HR_FIELDS = new Set(['pay', 'currency', 'start_date', 'contract', 'phone']);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function guess(headers) {
    const used = new Set(), out = headers.map(() => '');
    for (const pass of [0, 1]) {
      headers.forEach((h, i) => {
        if (out[i]) return;
        const n = norm(h);
        if (!n) return;
        const hit = FIELDS.find(([k, , al]) => !used.has(k) && (pass === 0 ? al.includes(n) : al.some((a) => a.length > 3 && (n.includes(a) || a.includes(n)))));
        if (hit) { out[i] = hit[0]; used.add(hit[0]); }
      });
    }
    return out;
  }

  // ---------- reading values ----------
  const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  function clockOf(v) {
    const s = String(v || '').trim().toLowerCase().replace(/\./g, ':');
    if (!s) return null;
    if (/^0?\.\d+$|^0(\.\d+)?$/.test(s.replace(':', '.')) && Number(s.replace(':', '.')) < 1) return serialClock(Number(s.replace(':', '.')));
    const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/.exec(s.replace(/\s+/g, ' '));
    if (!m) return undefined;
    let h = Number(m[1]); const mi = Number(m[2] || 0);
    if (m[3]) { if (h < 1 || h > 12) return undefined; h = (h % 12) + (m[3][0] === 'p' ? 12 : 0); }
    else if (!m[2] && h <= 12) return { ambiguous: h };      // "9": morning or evening?
    if (h > 23 || mi > 59) return undefined;
    return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
  }
  const SPLIT = /\s*(?:–|—|-|to|till|until)\s*/i;
  function daysOf(v) {
    const s = String(v || '').trim().toLowerCase();
    if (!s) return null;
    if (/^[0-6](\s*,\s*[0-6])*$/.test(s)) return [...new Set(s.split(',').map((x) => Number(x.trim())))].sort().join(',');
    if (/^(weekdays|mon(day)?\s*(-|–|to)\s*fri(day)?)$/.test(s)) return '1,2,3,4,5';
    const idx = (w) => DOW.indexOf(w.slice(0, 3));
    const out = new Set();
    for (const part of s.split(/\s*[,/&+]\s*|\s+and\s+/)) {
      const r = part.split(SPLIT);
      if (r.length === 2 && idx(r[0]) >= 0 && idx(r[1]) >= 0) { for (let d = idx(r[0]), k = 0; k < 7; d = (d + 1) % 7, k++) { out.add(d); if (d === idx(r[1])) break; } }
      else if (idx(part) >= 0 && part.length >= 2) out.add(idx(part));
      else return undefined;
    }
    return out.size ? [...out].sort().join(',') : undefined;
  }
  const daysText = (w) => { if (!w) return ''; const a = String(w).split(',').map(Number); const N = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; const run = a.length > 2 && a.every((d, i) => i === 0 || d === a[i - 1] + 1); return run ? `${N[a[0]]} – ${N[a[a.length - 1]]}` : a.map((d) => N[d]).join(', '); };
  const ABBR = { pkt: 'Asia/Karachi', est: 'America/New_York', edt: 'America/New_York', et: 'America/New_York', cst: 'America/Chicago', ct: 'America/Chicago', mst: 'America/Denver', pst: 'America/Los_Angeles', pt: 'America/Los_Angeles', gst: 'Asia/Dubai', ist: 'Asia/Kolkata', bst: 'Europe/London', gmt: 'Europe/London', uk: 'Europe/London', cet: 'Europe/Berlin', ast: 'Asia/Riyadh', aest: 'Australia/Sydney', sgt: 'Asia/Singapore', pht: 'Asia/Manila', utc: 'UTC' };
  function zoneOf(v) {
    const s = String(v || '').trim();
    if (!s) return null;
    if (T.validZone(s)) return s;
    if (ABBR[s.toLowerCase()]) return ABBR[s.toLowerCase()];
    return undefined;
  }
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  function dateOf(v) {
    const s = String(v || '').trim();
    if (!s) return null;
    if (/^\d{4,5}(\.\d+)?$/.test(s) && Number(s) > 20000 && Number(s) < 80000) return serialDay(Number(s));
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
    const ok = (y, mo, d) => { const x = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return T.isDay(x) && Number(x.slice(8)) === Number(d) ? x : undefined; };
    if (m) return ok(m[1], m[2], m[3]);
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
    if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; const mdy = cfg.dateFormat === 'mdy'; return mdy ? ok(y, m[1], m[2]) : ok(y, m[2], m[1]); }
    m = /^(\d{1,2})\s+([a-z]{3,})\.?,?\s+(\d{4})$/i.exec(s) || null;
    if (m && MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) >= 0) return ok(m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, m[1]);
    m = /^([a-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s);
    if (m && MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) >= 0) return ok(m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, m[2]);
    return undefined;
  }
  const SYMBOL = { $: 'USD', '£': 'GBP', '€': 'EUR', '₹': 'INR', 'rs': 'PKR', 'rs.': 'PKR', 'pkr': 'PKR' };
  // how much a month looks too much in a strong currency (a column of PKR typed as USD)
  const STRONG = new Set(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'SGD', 'AED', 'SAR', 'QAR', 'MYR', 'CHF', 'NZD']);
  function payOf(v) {
    let s = String(v || '').trim();
    if (!s) return { amount: null };
    let cur = null;
    const code = /\b([A-Z]{3})\b/.exec(s.toUpperCase());
    if (code && require('../lib/money').validCurrency(code[1])) { cur = code[1]; s = s.replace(new RegExp(code[1], 'i'), ''); }
    for (const [sym, c] of Object.entries(SYMBOL)) if (s.toLowerCase().startsWith(sym)) { cur = cur || c; s = s.slice(sym.length); }
    s = s.replace(/[\s,']/g, '');
    if (!/^\d+(\.\d+)?$/.test(s)) return { amount: undefined };
    return { amount: Number(s), currency: cur };
  }
  const ROLE = { employee: 'employee', staff: 'employee', member: 'employee', agent: 'employee', worker: 'employee', manager: 'manager', admin: 'manager', 'team lead': 'manager', lead: 'manager', supervisor: 'manager' };
  const CONTRACT = { 'full time': 'full_time', fulltime: 'full_time', permanent: 'full_time', 'part time': 'part_time', parttime: 'part_time', probation: 'probation', contract: 'contractor', contractor: 'contractor', freelance: 'contractor', freelancer: 'contractor', intern: 'intern', internship: 'intern' };

  // ---------- checking every row ----------
  const teamsByName = () => new Map(db.prepare('SELECT id, name FROM teams').all().map((t) => [t.name.toLowerCase(), t]));
  function checkAll(user, rows, map) {
    need(Array.isArray(rows) && rows.length >= 1 && rows.length <= 2000, 400, 'Add 1 to 2,000 people at a time');
    need(Array.isArray(map), 400, 'map must be a list of fields');
    const col = {};
    map.forEach((f, i) => { if (f && LABEL[f] && col[f] == null) col[f] = i; });
    need(col.email != null, 400, 'Pick the column with each person’s email');
    need(col.name != null, 400, 'Pick the column with each person’s name');
    const hrCols = Object.keys(col).filter((k) => HR_FIELDS.has(k));
    need(!hrCols.length || isHR(user), 403, `Only the owner and HR can import ${hrCols.map((k) => LABEL[k].toLowerCase()).join(', ')}. Choose “Don’t import” for ${hrCols.length === 1 ? 'that column' : 'those columns'}, or ask HR.`);
    const teams = teamsByName(), scope = managedTeamIds(user);
    const seen = new Map(), newTeams = new Set();
    const home = ctx.homeCurrency();
    const out = rows.map((r, i) => {
      const cell = (k) => (col[k] == null ? '' : String((r || [])[col[k]] ?? '').trim());
      const why = [], v = {};
      v.name = cell('name').replace(/\s+/g, ' ');
      v.email = cell('email').toLowerCase();
      if (!v.name && !v.email) return null;     // an empty line
      if (v.name.length < 2) why.push('The name is missing');
      if (v.name.length > 100) why.push('The name is too long');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v.email)) why.push(v.email ? 'Email is missing “.com” or similar' : 'The email is missing');
      else if (seen.has(v.email)) why.push(`Same email as row ${seen.get(v.email)}`);
      else seen.set(v.email, i + 2);
      const existing = v.email ? db.prepare('SELECT * FROM users WHERE email = ?').get(v.email) : null;
      if (existing && existing.role === 'owner') why.push('That’s the owner: leave this row out');
      else if (existing && !canSee(user, existing.id)) why.push('That email belongs to someone outside your teams');
      if (cell('role')) { v.role = ROLE[norm(cell('role'))]; if (!v.role) why.push('Role must be Employee or Manager'); else if (v.role === 'manager' && user.role !== 'owner') why.push('Only the owner can add managers'); }
      if (cell('team')) {
        const t = teams.get(cell('team').toLowerCase());
        if (t) { v.team_id = t.id; v.team = t.name; if (scope !== null && !scope.includes(t.id)) why.push(`You can only add people to your own teams, not ${t.name}`); }
        else if (user.role !== 'owner') why.push(`There’s no team called ${cell('team')}. Ask the owner to make it first.`);
        else { v.team = cell('team').slice(0, 60); v.team_new = true; newTeams.add(v.team); }
      } else if (scope !== null && !existing) why.push('Choose a team for each person');
      if (cell('title')) v.title = cell('title').slice(0, 100);
      if (cell('tz')) { v.tz_name = zoneOf(cell('tz')); if (v.tz_name === undefined) why.push(`“${cell('tz')}” isn’t a time zone. Write one like Asia/Karachi`); }
      let ss = col.shift_start != null ? clockOf(cell('shift_start')) : null, se = col.shift_end != null ? clockOf(cell('shift_end')) : null;
      if (cell('shift')) { const p = cell('shift').split(SPLIT); if (p.length === 2) { ss = clockOf(p[0]); se = clockOf(p[1]); } else ss = se = undefined; }
      const amb = (x) => x && typeof x === 'object';
      if (amb(ss) || amb(se)) { const a = amb(ss) ? ss.ambiguous : ss, b = amb(se) ? se.ambiguous : se; why.push(`Is ${a} – ${b} morning to evening? Write it like 09:00 – 17:00`); }
      else if (ss === undefined || se === undefined) why.push('The hours don’t read as times. Write them like 09:00 – 17:00 or 9am – 5pm');
      else if ((ss || se) && !(ss && se)) why.push('Give the hours a start and an end');
      else if (ss && ss === se) why.push('The shift ends when it starts');
      else if (ss) { v.shift_start = ss; v.shift_end = se; }
      if (cell('work_days')) { v.work_days = daysOf(cell('work_days')); if (v.work_days === undefined) why.push(`“${cell('work_days')}” isn’t a list of days. Write it like Mon – Fri`); }
      if (cell('weekly_hours')) { const h = Number(cell('weekly_hours').replace(/[^\d.]/g, '')); if (!(h > 0 && h <= 100)) why.push('Weekly hours must be 1 to 100'); else v.weekly_target_min = Math.round(h * 60); }
      if (cell('start_date')) { v.joined_on = dateOf(cell('start_date')); if (v.joined_on === undefined) why.push(`“${cell('start_date')}” isn’t a date`); }
      if (cell('pay')) {
        const p = payOf(cell('pay'));
        if (p.amount === undefined) why.push('The pay isn’t a number');
        else if (p.amount != null) {
          v.currency = (cell('currency') || p.currency || (existing && (db.prepare('SELECT currency FROM pay_setup WHERE user_id = ?').get(existing.id) || {}).currency) || home).toUpperCase();
          if (!require('../lib/money').validCurrency(v.currency)) why.push(`${v.currency} isn’t a currency on the list`);
          else if (STRONG.has(v.currency) && p.amount > 60000) why.push(`${v.currency} ${p.amount.toLocaleString('en-US')} a month looks wrong. Check the currency`);
          else v.pay = p.amount;
        }
      } else if (cell('currency')) why.push('A currency was given but no pay');
      if (cell('contract')) { v.contract = CONTRACT[norm(cell('contract'))]; if (!v.contract) why.push('Contract must be full time, part time, probation, contractor or intern'); }
      if (cell('phone')) v.phone = cell('phone').slice(0, 40);
      // what would change for someone already here
      const changes = [];
      if (existing && !why.length) {
        const ch = (field, from, to) => { if (to !== undefined && to !== null && String(from ?? '') !== String(to)) changes.push({ field, from: from ?? '', to }); };
        ch('Name', existing.name, v.name);
        if (v.role) ch('Role', existing.role, v.role);
        if (v.team) ch('Team', existing.team_id ? (db.prepare('SELECT name FROM teams WHERE id = ?').get(existing.team_id) || {}).name : '', v.team);
        ch('Job title', existing.title, v.title);
        ch('Time zone', existing.tz_name, v.tz_name);
        if (v.shift_start) ch('Hours', existing.shift_start ? `${existing.shift_start} – ${existing.shift_end}` : '', `${v.shift_start} – ${v.shift_end}`);
        if (v.work_days) ch('Days', daysText(existing.work_days), daysText(v.work_days));
        if (v.weekly_target_min) ch('Weekly hours', existing.weekly_target_min != null ? existing.weekly_target_min / 60 : '', v.weekly_target_min / 60);
        if (v.pay != null) { const ps = db.prepare('SELECT base, currency FROM pay_setup WHERE user_id = ?').get(existing.id); ch('Pay', ps ? `${ps.base.toLocaleString('en-US')} ${ps.currency}` : '', `${v.pay.toLocaleString('en-US')} ${v.currency}`); }
        const rec = db.prepare('SELECT * FROM hr_records WHERE user_id = ?').get(existing.id) || {};
        ch('Start date', rec.joined_on, v.joined_on); ch('Contract', rec.contract, v.contract); ch('Phone', rec.phone, v.phone);
      }
      return { n: i + 2, kind: why.length ? 'bad' : existing ? (changes.length ? 'update' : 'same') : 'new', existing_id: existing ? existing.id : null, ...v, hours: v.shift_start ? `${v.shift_start} – ${v.shift_end}` : '', days: daysText(v.work_days), why, changes };
    }).filter(Boolean);
    const counts = { new: 0, update: 0, same: 0, bad: 0 };
    for (const r of out) counts[r.kind]++;
    return { rows: out, counts, new_teams: [...newTeams], mail: !!ctx.mail };
  }

  route('POST', '/api/people/import/read', ({ user, body }) => {
    needManager(user);
    const buf = Buffer.from(String(body.data_base64 || ''), 'base64');
    need(buf.length > 0, 400, 'Choose a file');
    need(buf.length <= 5 * 1024 * 1024, 400, 'Files can be up to 5 MB');
    let rows;
    try { rows = readSheet(buf, String(body.name || '')); } catch (e) { need(false, 400, e.message || 'That file can’t be read. Save it as .xlsx or .csv and try again.'); }
    need(rows.length >= 2, 400, 'The sheet needs a row of column names and at least one person');
    // the first row with two or more filled cells is the column names
    const at = rows.findIndex((r) => r.filter((c) => c).length >= 2);
    need(at >= 0, 400, 'No column names found in the first rows');
    const headers = rows[at].map((h, i) => h || `Column ${i + 1}`);
    const data = rows.slice(at + 1).filter((r) => r.some((c) => c)).map((r) => headers.map((_, i) => r[i] || ''));
    need(data.length <= 2000, 400, 'Keep it to 2,000 people at a time');
    const map = guess(headers);
    const sample = (i) => [...new Set(data.map((r) => r[i]).filter(Boolean))].slice(0, 3);
    return { name: String(body.name || 'sheet').slice(0, 120), headers, rows: data, map, samples: headers.map((_, i) => sample(i)), fields: FIELDS.map(([k, l]) => ({ key: k, label: l, hr: HR_FIELDS.has(k) })), can_pay: isHR(user) };
  });
  route('POST', '/api/people/import/check', ({ user, body }) => { needManager(user); return checkAll(user, body.rows, body.map); });

  route('POST', '/api/people/import/commit', async ({ user, body }) => {
    needManager(user);
    const res = checkAll(user, body.rows, body.map);
    const invite = body.invite === 'now' && ctx.mail ? 'now' : 'later';
    const createTeams = body.create_teams !== false;
    ctx.needRoom(res.rows.filter((r) => r.kind === 'new' && !(r.team_new && !createTeams)).length);
    const added = [], updated = [], skipped = res.rows.filter((r) => r.kind === 'bad').map((r) => ({ n: r.n, email: r.email, why: r.why }));
    db.exec('BEGIN');
    try {
      const teamIds = new Map();
      for (const name of res.new_teams) {
        if (!createTeams) continue;
        const id = Number(db.prepare('INSERT INTO teams (name) VALUES (?)').run(name).lastInsertRowid);
        teamIds.set(name, id);
        audit(user, 'team.created', null, `${name} (from a spreadsheet)`);
      }
      const teamOf = (r) => (r.team_new ? teamIds.get(r.team) ?? null : r.team_id ?? null);
      for (const r of res.rows) {
        if (r.kind === 'bad' || r.kind === 'same') continue;
        if (r.team_new && !createTeams) { skipped.push({ n: r.n, email: r.email, why: [`The team ${r.team} wasn’t made`] }); continue; }
        if (r.kind === 'new') {
          const role = r.role || 'employee';
          const { salt, hash } = ctx.hashPassword(ctx.newToken());
          const id = Number(db.prepare(`INSERT INTO users (email, name, role, pw_salt, pw_hash, team_id, title, tracks_time, tz_name, shift_start, shift_end, work_days, weekly_target_min, invited_at, invite_pending, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(r.email, r.name, role, salt, hash, teamOf(r), r.title || null, role === 'employee' ? 1 : 0, r.tz_name || null, r.shift_start || null, r.shift_end || null, r.work_days || null, r.weekly_target_min ?? null, nowIso(), invite === 'now' ? 0 : 1, nowIso()).lastInsertRowid);
          audit(user, 'user.created', id, `${r.name} (${role}, from a spreadsheet)`);
          const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
          hrBits(user, u, r);
          added.push({ id, name: r.name, email: r.email });
        } else {
          const u = db.prepare('SELECT * FROM users WHERE id = ?').get(r.existing_id);
          const set = {};
          if (r.name && r.name !== u.name) set.name = r.name;
          if (r.role && r.role !== u.role) set.role = r.role;
          const tid = teamOf(r); if (r.team && tid !== u.team_id) set.team_id = tid;
          if (r.title && r.title !== u.title) set.title = r.title;
          if (r.tz_name && r.tz_name !== u.tz_name) { set.tz_name = r.tz_name; set.tz_offset_min = null; }
          if (r.shift_start) { set.shift_start = r.shift_start; set.shift_end = r.shift_end; }
          if (r.work_days) set.work_days = r.work_days;
          if (r.weekly_target_min) set.weekly_target_min = r.weekly_target_min;
          const keys = Object.keys(set);
          if (keys.length) ctx.changes.track([u], user, () => db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => set[k]), u.id));
          hrBits(user, db.prepare('SELECT * FROM users WHERE id = ?').get(u.id), r);
          audit(user, 'user.updated', u.id, `from a spreadsheet: ${r.changes.map((c) => c.field).join(', ')}`);
          updated.push({ id: u.id, name: u.name, changes: r.changes });
        }
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    // invitations go out after everything is saved; one that fails leaves its link to pass on
    const links = [];
    let sent = 0;
    if (invite === 'now') {
      for (const a of added) {
        try { const r = await ctx.sendInvite(a.id, user); if (r && r.sent) sent++; else links.push({ name: a.name, email: a.email, link: r && r.link }); }
        catch (e) { links.push({ name: a.name, email: a.email, link: null, error: e.message }); }
      }
    }
    emit('users');
    return { added: added.length, updated: updated.length, invited: sent, invite, links, skipped, updated_people: updated.slice(0, 50), new_teams: createTeams ? res.new_teams : [] };
  });
  // the record and pay parts of a row (owner and HR only, checked above)
  function hrBits(user, u, r) {
    const rec = {};
    if (r.joined_on) rec.joined_on = r.joined_on;
    if (r.contract) rec.contract = r.contract;
    if (r.phone) rec.phone = r.phone;
    if (Object.keys(rec).length && ctx.hrSaveRecord) ctx.hrSaveRecord(user, u, rec);
    if (r.pay != null && ctx.hrSavePay) {
      const cur = db.prepare('SELECT base, currency FROM pay_setup WHERE user_id = ?').get(u.id);
      if (!cur || cur.base !== r.pay || cur.currency !== r.currency) ctx.hrSavePay(user, u, { base: r.pay, currency: r.currency, effective_from: r.joined_on && r.joined_on > calc.companyToday() ? r.joined_on : undefined, note: 'From a spreadsheet' });
    }
  }

  // ---------- the template, and who is here already, as Excel ----------
  function sheetOf(user, people) {
    const pay = isHR(user);
    const heads = FIELDS.filter(([k]) => k !== 'shift' && (pay || !HR_FIELDS.has(k))).map(([k, l]) => [k, l]);
    const teams = new Map(db.prepare('SELECT id, name FROM teams').all().map((t) => [t.id, t.name]));
    const rows = people.map((u) => {
      const rec = db.prepare('SELECT * FROM hr_records WHERE user_id = ?').get(u.id) || {};
      const ps = pay ? db.prepare('SELECT base, currency FROM pay_setup WHERE user_id = ?').get(u.id) : null;
      const val = { name: u.name, email: u.email, role: u.role === 'manager' ? 'Manager' : 'Employee', team: teams.get(u.team_id) || '', title: u.title || '', tz: u.tz_name || '', shift_start: u.shift_start || '', shift_end: u.shift_end || '', work_days: daysText(u.work_days), weekly_hours: u.weekly_target_min != null ? u.weekly_target_min / 60 : '', start_date: rec.joined_on || '', pay: ps ? ps.base : '', currency: ps ? ps.currency : '', contract: (rec.contract || '').replace('_', ' '), phone: rec.phone || '' };
      return heads.map(([k]) => val[k]);
    });
    return X.workbook([{ name: 'People', cols: heads.map(([k]) => (k === 'email' ? 30 : k === 'name' || k === 'title' ? 22 : 14)), rows: [heads.map(([, l]) => ({ v: l, s: 'head' })), ...rows], freeze: 1 }], { title: 'People' });
  }
  const xlsxOut = (buf, name) => ({ raw: buf, type: X.XLSX_TYPE, headers: { 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' } });
  route('GET', '/api/people/import/template.xlsx', ({ user }) => {
    needManager(user);
    const team = (db.prepare('SELECT name FROM teams ORDER BY id LIMIT 1').get() || {}).name || 'Support';
    const example = { id: 0, name: 'Ava Price', email: 'ava.price@example.com', role: 'employee', team_id: null, title: 'Support agent', tz_name: cfg.tzName || 'Asia/Karachi', shift_start: cfg.shiftStart, shift_end: cfg.shiftEnd, work_days: cfg.workDays, weekly_target_min: cfg.weeklyTargetMin };
    const buf = sheetOf(user, [example]);
    void team;
    return xlsxOut(buf, 'people-template.xlsx');
  });
  route('GET', '/api/people/export.xlsx', ({ user }) => {
    needManager(user);
    const people = ctx.visibleUsers(user).filter((u) => u.role !== 'owner' && u.active);
    return xlsxOut(sheetOf(user, people), 'people.xlsx');
  });

  // ---------- changing many people at once ----------
  route('POST', '/api/users/bulk', ({ user, body }) => {
    needManager(user);
    const ids = Array.isArray(body.user_ids) ? [...new Set(body.user_ids.map((x) => int(x, 'user_ids', 1, 1e9)))] : [];
    need(ids.length >= 1 && ids.length <= 2000, 400, 'Pick who to change');
    const people = ids.map((id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id));
    need(people.every((u) => u && canSee(user, u.id)), 404, 'Someone in the list isn’t one of your people');
    need(people.every((u) => u.role !== 'owner'), 400, 'The owner can’t be changed here');
    need(user.role === 'owner' || people.every((u) => u.role === 'employee'), 403, 'Only the owner can change managers');
    const c = body.change && typeof body.change === 'object' ? body.change : {};
    const kind = c.kind;
    const lines = [];
    let apply = null, warn = '';
    const teamName = (id) => (id ? (db.prepare('SELECT name FROM teams WHERE id = ?').get(id) || {}).name || '' : 'No team');
    if (kind === 'team') {
      const tid = c.team_id == null ? null : int(c.team_id, 'team_id', 1, 1e9);
      need(tid === null || db.prepare('SELECT 1 FROM teams WHERE id = ?').get(tid), 404, 'Team not found');
      const scope = managedTeamIds(user);
      need(scope === null || (tid !== null && scope.includes(tid)), 403, 'You can only move people into your own teams');
      for (const u of people) if (u.team_id !== tid) lines.push({ user_id: u.id, name: u.name, from: teamName(u.team_id), to: teamName(tid) });
      apply = (u) => ({ team_id: tid });
    } else if (kind === 'hours') {
      const ss = c.shift_start, se = c.shift_end;
      need(T.validHhmm(ss) && T.validHhmm(se) && ss !== se, 400, 'Give the hours a start and an end, like 09:00 and 17:00');
      need(c.work_days == null || /^[0-6](,[0-6])*$/.test(c.work_days), 400, 'work_days must be a list like 1,2,3,4,5');
      const text = (u) => `${u.shift_start || cfg.shiftStart} – ${u.shift_end || cfg.shiftEnd}, ${daysText(u.work_days || cfg.workDays)}`;
      const nextText = (u) => `${ss} – ${se}, ${daysText(c.work_days || u.work_days || cfg.workDays)}`;
      for (const u of people) if (text(u) !== nextText(u)) lines.push({ user_id: u.id, name: u.name, from: text(u), to: nextText(u) });
      apply = () => ({ shift_start: ss, shift_end: se, ...(c.work_days ? { work_days: c.work_days } : {}), day_hours: null });
      const day = calc.companyToday();
      const onLeave = db.prepare(`SELECT COUNT(DISTINCT user_id) AS n FROM leave_requests WHERE status = 'approved' AND end_day >= ? AND user_id IN (${ids.map(() => '?').join(',')})`).get(day, ...ids);
      if (onLeave && onLeave.n) warn = `${plural(onLeave.n, 'of them has', 'of them have')} time off coming up. It stays booked.`;
    } else if (kind === 'weekly') {
      const m = int(c.weekly_target_min, 'weekly_target_min', 0, 6000);
      for (const u of people) { const was = u.weekly_target_min ?? cfg.weeklyTargetMin; if (was !== m) lines.push({ user_id: u.id, name: u.name, from: `${was / 60}h`, to: `${m / 60}h` }); }
      apply = () => ({ weekly_target_min: m });
    } else if (kind === 'tz') {
      need(c.tz_name === null || T.validZone(c.tz_name), 400, 'Choose a time zone');
      for (const u of people) if ((u.tz_name || null) !== c.tz_name) lines.push({ user_id: u.id, name: u.name, from: u.tz_name || 'The company’s', to: c.tz_name || 'The company’s' });
      apply = () => ({ tz_name: c.tz_name, tz_offset_min: null });
    } else if (kind === 'title') {
      const t = optStr(c.title, 'title', 100);
      for (const u of people) if ((u.title || null) !== t) lines.push({ user_id: u.id, name: u.name, from: u.title || '–', to: t || '–' });
      apply = () => ({ title: t });
    } else if (kind === 'role') {
      need(user.role === 'owner', 403, 'Only the owner can change roles');
      need(['employee', 'manager'].includes(c.role), 400, 'role must be employee or manager');
      for (const u of people) if (u.role !== c.role) lines.push({ user_id: u.id, name: u.name, from: u.role === 'manager' ? 'Manager' : 'Employee', to: c.role === 'manager' ? 'Manager' : 'Employee' });
      apply = () => ({ role: c.role });
    } else if (kind === 'tracking') {
      need(user.role === 'owner', 403, 'Only the owner changes screenshots and tracking');
      need(typeof c.tracks_time === 'boolean', 400, 'tracks_time must be true or false');
      for (const u of people) if (!!u.tracks_time !== c.tracks_time) lines.push({ user_id: u.id, name: u.name, from: u.tracks_time ? 'Tracks time' : 'Doesn’t track', to: c.tracks_time ? 'Tracks time' : 'Doesn’t track' });
      apply = () => ({ tracks_time: c.tracks_time ? 1 : 0 });
    } else if (kind === 'pay') {
      need(isHR(user), 403, 'Only the owner and HR change pay');
      need(['pct', 'add', 'set'].includes(c.mode), 400, 'mode must be pct, add or set');
      const val = Number(c.value);
      need(Number.isFinite(val) && (c.mode === 'pct' ? val > -50 && val <= 200 : c.mode === 'add' ? Math.abs(val) <= 10000000 : val > 0 && val <= 100000000), 400, c.mode === 'pct' ? 'A raise is -50% to 200%' : 'Type an amount');
      const round = [0, 1, 10, 100, 500, 1000].includes(Number(c.round)) ? Number(c.round) : 0;
      const from = c.effective_from ? String(c.effective_from) : calc.companyToday();
      need(T.isDay(from), 400, 'effective_from must be a date');
      const P = ctx.payroll;
      // rounding never turns a raise into a cut, or a cut into a raise
      const nextOf = (base) => { let n = c.mode === 'pct' ? base * (1 + val / 100) : c.mode === 'add' ? base + val : val; n = Math.round(n * 100) / 100; if (round) { const r = Math.round(n / round) * round; n = c.mode !== 'set' && val > 0 && r < n ? Math.ceil(n / round) * round : c.mode !== 'set' && val < 0 && r > n ? Math.floor(n / round) * round : r; } return Math.max(0, Math.round(n * 100) / 100); };
      let without = 0;
      for (const u of people) {
        const ps = db.prepare('SELECT base, currency FROM pay_setup WHERE user_id = ?').get(u.id);
        if (!ps) { without++; continue; }
        if (u.id === user.id && !(user.role === 'owner' && !user.dev_owner)) continue;
        const n = nextOf(ps.base);
        if (n !== ps.base) lines.push({ user_id: u.id, name: u.name, from: P.fmtMoney ? P.fmtMoney(ps.base, ps.currency) : `${ps.base} ${ps.currency}`, to: P.fmtMoney ? P.fmtMoney(n, ps.currency) : `${n} ${ps.currency}`, cur: ps.currency, from_n: ps.base, to_n: n });
      }
      if (without) warn = `${plural(without, 'person has', 'people have')} no pay set yet and ${without === 1 ? 'is' : 'are'} left out.`;
      const note = optStr(c.note, 'note', 200) || 'Changed for several people';
      if (!body.preview) {
        db.exec('BEGIN');
        try {
          for (const l of lines) ctx.hrSavePay(user, db.prepare('SELECT * FROM users WHERE id = ?').get(l.user_id), { base: l.to_n, effective_from: from, note });
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        audit(user, 'hr.pay_bulk', null, `${lines.length} people: ${c.mode} ${val} from ${from}`);
      }
      const totals = {};
      for (const l of lines) { const t = totals[l.cur] || (totals[l.cur] = { from: 0, to: 0 }); t.from += l.from_n; t.to += l.to_n; }
      return { preview: !!body.preview, changed: lines.length, unchanged: people.length - lines.length, lines: lines.map(({ from_n, to_n, cur, ...l }) => l), totals, warn };
    } else need(false, 400, 'Choose what to change');
    if (!body.preview && lines.length) {
      const changing = people.filter((u) => lines.some((l) => l.user_id === u.id));
      db.exec('BEGIN');
      try {
        ctx.changes.track(changing, user, () => {
          for (const u of changing) {
            const set = apply(u), keys = Object.keys(set);
            db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => set[k]), u.id);
          }
        });
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      audit(user, 'user.bulk_changed', null, `${kind} for ${lines.length} people`);
      emit('users');
    }
    return { preview: !!body.preview, changed: lines.length, unchanged: people.length - lines.length, lines, warn };
  });
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
};
