'use strict';
const { HttpError, need, str } = require('../lib/http');

module.exports = (ctx) => {
  const { db, cfg, route, clockNow, nowIso, emit, audit, publicUser, hashPassword, verifyPassword, newToken, tokenHash, verifyNobody, passwordProblem, clientIp, PAUSE_REASONS, T } = ctx;
  const bearer = (req) => (req.headers.authorization || '').slice(7);

  // Failed sign-ins are limited per address and email (10 in 15 minutes) and per address overall (30),
  // so guessing is slow. Someone else's wrong guesses from another address never lock a person out.
  const WINDOW = 15 * 60000;
  const fails = new Map(); // key -> { n, resetAt }
  const count = (key) => { const a = fails.get(key); return a && a.resetAt > clockNow() ? a.n : 0; };
  const bump = (key) => { let a = fails.get(key); if (!a || a.resetAt <= clockNow()) { a = { n: 0, resetAt: clockNow() + WINDOW }; fails.set(key, a); } a.n++; };
  setInterval(() => { for (const [k, a] of fails) if (a.resetAt <= clockNow()) fails.delete(k); }, 10 * 60000).unref();

  route('POST', '/api/auth/login', ({ req, body }) => {
    const email = str(body.email, 'email', 200).trim().toLowerCase();
    const ip = clientIp(req);
    // per address, per address and account, and per account whatever the address (so guessing spread
    // over many addresses still stops)
    need(count(`ip|${ip}`) < 30 && count(`pair|${ip}|${email}`) < 10 && count(`acct|${email}`) < 50, 429, 'Too many failed attempts. Try again in 15 minutes.');
    const password = str(body.password, 'password', 200);
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    // not a member of staff: maybe someone from a client, signing in to their portal
    const cu = u ? null : db.prepare('SELECT cu.*, cl.name AS client_name, cl.archived AS client_archived FROM client_users cu JOIN clients cl ON cl.id = cu.client_id WHERE cu.email = ?').get(email);
    if (cu) {
      if (!verifyPassword(password, cu.pw_salt, cu.pw_hash)) {
        bump(`ip|${ip}`); bump(`pair|${ip}|${email}`); bump(`acct|${email}`);
        audit(null, 'client.login_failed', null, `${email} from ${ip}`);
        throw new HttpError(401, 'Invalid email or password');
      }
      need(cu.active && !cu.client_archived, 403, 'This account has been turned off. Ask your contact at the agency.');
      fails.delete(`pair|${ip}|${email}`);
      const token = newToken();
      db.prepare("INSERT INTO client_sessions (token, client_user_id, last_used_at) VALUES (?, ?, datetime('now'))").run(tokenHash(token), cu.id);
      if (!cu.joined_at) db.prepare('UPDATE client_users SET joined_at = ? WHERE id = ?').run(ctx.nowIso(), cu.id);
      db.prepare('UPDATE client_users SET last_seen_at = ? WHERE id = ?').run(ctx.nowIso(), cu.id);
      audit(null, 'client.login', null, `${cu.name} (${cu.client_name}) from ${ip}`);
      return { token, user: ctx.publicClient(cu) };
    }
    const good = u ? verifyPassword(password, u.pw_salt, u.pw_hash) : verifyNobody(password);
    if (!good) {
      bump(`ip|${ip}`); bump(`pair|${ip}|${email}`); bump(`acct|${email}`);
      audit(null, 'login.failed', u ? u.id : null, `${email} from ${ip}`);
      throw new HttpError(401, 'Invalid email or password');
    }
    need(u.active, 403, 'This account has been deactivated. Ask your manager.');
    // a login made by a manager: its one-time password lasts 7 days, and only a browser (or an app that
    // can) lets the person choose their own before anything else
    if (u.must_change_pw) {
      need(!u.otp_expires_at || Date.parse(u.otp_expires_at) > ctx.now(), 401, 'This one-time password ran out. Ask your manager for a new one.');
      if (body.can_set_password !== true) throw new HttpError(403, `Choose your own password first: sign in at ${ctx.publicUrl || 'your company’s address'} in a browser, then come back here.`, { must_change: true });
    }
    fails.delete(`pair|${ip}|${email}`);
    const token = newToken();
    db.prepare("INSERT INTO sessions (token, user_id, last_used_at) VALUES (?, ?, datetime('now'))").run(tokenHash(token), u.id);
    // signing in is joining, however the password came about
    if (u.invited_at && !u.joined_at) { db.prepare('UPDATE users SET joined_at = ? WHERE id = ?').run(ctx.nowIso(), u.id); ctx.emit('users', u.id); }
    audit(u, 'login', u.id, `from ${ip}`);
    return { token, user: publicUser(u, req) };
  });

  route('POST', '/api/auth/logout', ({ req, user }) => {
    db.prepare(user && user.kind === 'client' ? 'DELETE FROM client_sessions WHERE token = ?' : 'DELETE FROM sessions WHERE token = ?').run(tokenHash(bearer(req)));
    return { ok: true };
  }, { client: true });

  // Sign out on every device (a lost laptop, a shared computer).
  route('POST', '/api/auth/logout-all', ({ user, req, body }) => {
    const keep = body && body.keep_this ? tokenHash(bearer(req)) : '';
    const n = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(user.id, keep).changes;
    audit(user, 'logout.all', user.id, `${n} session${n === 1 ? '' : 's'} ended`);
    return { ok: true, ended: n };
  });
  // the sidebar's "On the clock" pill: your own timer right now, and what you've worked today
  route('GET', '/api/me/clock', ({ user }) => {
    if (user.kind === 'client' || !user.tracks_time) return { tracks: false };
    const lv = ctx.calc.liveStates([user]).get(user.id) || { state: 'offline' };
    const m = ctx.calc.computeDay(user, ctx.calc.todayOf(user));
    return { tracks: true, state: lv.state, since: lv.since || null, first_start: m.first_start, worked_secs: m.worked_secs };
  });
  route('GET', '/api/me/sessions', ({ user, req }) => {
    const mine = tokenHash(bearer(req));
    return db.prepare('SELECT token, created_at, last_used_at FROM sessions WHERE user_id = ? ORDER BY COALESCE(last_used_at, created_at) DESC').all(user.id)
      .map((s) => ({ this_device: s.token === mine, created_at: s.created_at, last_used_at: s.last_used_at }));
  });

  route('GET', '/api/me', ({ req, user }) => (user.kind === 'client' ? ctx.publicClient(user) : publicUser(user, req)), { client: true });
  // a person arranges their own dashboard: which sections show and in what order (nobody else's changes)
  route('PUT', '/api/me/dash-layout', ({ user, body }) => {
    const page = String((body && body.page) || '');
    need(['team', 'me'].includes(page), 400, 'page must be team or me');
    const raw = body.sections;
    need(Array.isArray(raw) && raw.length <= 20, 400, 'sections must be a list');
    const seen = new Set(), sections = [];
    for (const it of raw) {
      need(Array.isArray(it) && typeof it[0] === 'string' && /^[a-z]{1,20}$/.test(it[0]), 400, 'each section is [name, shown]');
      if (seen.has(it[0])) continue; seen.add(it[0]); sections.push([it[0], it[1] !== false]);
    }
    let all = {}; try { all = user.dash_layout ? JSON.parse(user.dash_layout) : {}; } catch { all = {}; }
    if (sections.length) all[page] = sections; else delete all[page];
    db.prepare('UPDATE users SET dash_layout = ? WHERE id = ?').run(JSON.stringify(all), user.id);
    return { dash_layout: all };
  });
  // installers for the desktop app (public, so the sign-in page can offer them)
  // public: signed out it lists the build released to everyone; signed in, the newest this person is cleared for
  route('GET', '/api/downloads', ({ req }) => (ctx.downloadsFor ? ctx.downloadsFor(ctx.tryUser ? ctx.tryUser(req) : null) : ctx.listDownloads()));
  // what the asking computer is offered: signed in, it is the newest build its person may have (their channel, their company's staged releases)
  route('GET', '/api/app/latest', ({ req, query }) => { const u = ctx.tryUser ? ctx.tryUser(req) : null; const g = ctx.desktopGate ? ctx.desktopGate(u) : null; return ctx.latestApp(query.get('platform'), query.get('arch'), g ? g.cap : null); });
  // the person's own update channel: 'early' gets the newest app the moment it exists, 'stable' only builds their company has been given
  route('POST', '/api/me/update-channel', ({ user, body }) => {
    need(body && ['stable', 'early'].includes(body.channel), 400, 'Choose stable or early');
    db.prepare('UPDATE users SET update_channel = ? WHERE id = ?').run(body.channel === 'early' ? 'early' : null, user.id);
    audit(user, 'user.update_channel', user.id, body.channel);
    return { update_channel: body.channel };
  });

  // ?for=me: what applies to the person asking (their team's settings over the company's); the desktop app
  // asks this way. Without it, the company's settings (the Settings page).
  route('GET', '/api/settings', ({ user, query }) => mine(user, query.get('for') === 'me', user.kind === 'client' ? { org_name: cfg.orgName, company: ctx.companyPublic(), tz_name: cfg.tzName || null, tz_offset_min: ctx.calc.companyTz(), country: ctx.country(), date_format: cfg.dateFormat, time_format: cfg.timeFormat, number_format: cfg.numberFormat, week_start: cfg.weekStart, } : {
    org_name: cfg.orgName, company: ctx.companyPublic(), pay_currency: ctx.homeCurrency(), countries: require('../platform/countries').COUNTRIES.map((c) => ({ code: c.code, name: c.name })), holidays_this_year: db.prepare('SELECT COUNT(*) AS n FROM holidays WHERE day LIKE ?').get(`${T.localDay(ctx.clockNow(), ctx.calc.companyTz()).slice(0, 4)}-%`).n, country: ctx.country(), date_format: cfg.dateFormat, time_format: cfg.timeFormat, number_format: cfg.numberFormat, cal_feed: ctx.calendarConf ? ctx.calendarConf() : null, ts_approval: cfg.tsApproval || 'off', ts_approver: cfg.tsApprover || 'manager', ts_submit: cfg.tsSubmit !== false, ts_remind: cfg.tsRemind || 'mon10', ts_payroll_warn: cfg.tsPayrollWarn !== false, ts_from: cfg.tsFrom || null, ts_waiting: ctx.tsWaitingFor ? ctx.tsWaitingFor(user) : 0, week_start: cfg.weekStart, 
    idle_tell_lead: (() => { try { return !!JSON.parse((db.prepare("SELECT value FROM settings WHERE key = 'idle_rules'").get() || {}).value || '{}').tell_lead; } catch { return false; } })(),
    owner_name: (db.prepare("SELECT name FROM users WHERE role = 'owner' AND active = 1 ORDER BY id LIMIT 1").get() || {}).name || null,
    shots_per_10: ctx.tenant && !ctx.tenant.allows('screenshots') ? 0 : cfg.shotsPer10, shots_window: cfg.shotsWindow || 10,
    capture_interval_min: 10,   // activity is counted in 10-minute blocks; kept for older desktop apps
    shots_per_interval: 1,
    idle_limit_min: cfg.idleLimitMin,
    active_window_secs: cfg.activeWindowSecs,
    retention_days: cfg.retentionDays,
    tz_offset_min: ctx.calc.companyTz(),
    tz_name: cfg.tzName || null,
    day_start_min: T.dayStartMin(cfg.shiftStart, cfg.shiftEnd),
    shift_start: cfg.shiftStart,
    shift_end: cfg.shiftEnd,
    break_start: cfg.breakStart || null,
    break_end: cfg.breakEnd || null,
    grace_min: cfg.graceMin,
    work_days: cfg.workDays,
    weekly_target_min: cfg.weeklyTargetMin,
    leave_days_per_year: cfg.leaveDaysPerYear,
    paid_leave_per_month: cfg.paidLeavePerMonth,
    no_sandwich_leave: cfg.noSandwichLeave !== false,
    managers_approve_leave: cfg.managersApproveLeave !== false,
    geofence_mode: ['flag', 'block'].includes(cfg.geofenceMode) ? cfg.geofenceMode : 'off',
    geofence_grace_min: Number(cfg.geofenceGraceMin ?? 10),
    remote_days_per_month: Number(cfg.remoteDaysPerMonth ?? 4),
    no_signal_min: cfg.noSignalMin,
    stale_min: cfg.staleMin,
    employees_can_delete_shots: !!cfg.employeesCanDeleteShots,
    capture_screens: cfg.captureScreens === 'all' ? 'all' : 'active',
    blur_shots: !!cfg.blurShots,
    blackout_apps: ctx.extraBlackout(),
    blackout_categories: { passwords: true, ...ctx.companyBlackout() },
    blackout_full_front: false,
    app_tracking: false,        // which apps and sites are used is not tracked
    task_review_required: cfg.taskReviewRequired !== false,
    team_visibility: ['everyone', 'team', 'off'].includes(cfg.teamVisibility) ? cfg.teamVisibility : 'everyone',
    require_latest_app: ctx.desktopGate ? ctx.desktopGate().require : cfg.requireLatestApp !== false,
    pause_reasons: PAUSE_REASONS,
  }), { client: true });
  function mine(user, want, s) {
    if (!want || user.kind === 'client') return s;
    const e = ctx.effective(user);
    return { ...s, blur_shots: e.blur_shots, capture_screens: e.capture_screens, employees_can_delete_shots: e.employees_can_delete_shots,
      require_latest_app: ctx.desktopGate ? ctx.desktopGate(user).require : s.require_latest_app, idle_limit_min: e.idle_limit_min, active_window_secs: e.active_window_secs, blackout_categories: e.blackout_categories, mine: true };
  }

  route('GET', '/api/events', () => ({ sse: true }), { client: true });

  route('POST', '/api/me/consent', ({ user }) => {
    db.prepare('UPDATE users SET consented_at = ?, consent_version = ? WHERE id = ?').run(nowIso(), ctx.POLICY_VERSION, user.id);
    ctx.changes.acceptTerms(user);
    audit(user, 'policy.accepted', user.id);
    emit('users', user.id);
    return { ok: true };
  });

  route('POST', '/api/me/password', ({ user, body, req }) => {
    need(verifyPassword(str(body.current_password, 'current_password', 200), user.pw_salt, user.pw_hash), 403, 'Your current password is not correct');
    const next = str(body.new_password, 'new_password', 200);
    const bad = passwordProblem(next, user);
    need(!bad, 400, bad);
    need(next !== body.current_password, 400, 'Choose a password different from the current one');
    const { salt, hash } = hashPassword(next);
    if (user.kind === 'client') {
      db.prepare('UPDATE client_users SET pw_salt = ?, pw_hash = ? WHERE id = ?').run(salt, hash, user.id);
      db.prepare('DELETE FROM client_sessions WHERE client_user_id = ? AND token != ?').run(user.id, tokenHash(bearer(req)));
      return { ok: true };
    }
    db.prepare('UPDATE users SET pw_salt = ?, pw_hash = ?, must_change_pw = 0, otp_expires_at = NULL, joined_at = COALESCE(joined_at, ?) WHERE id = ?').run(salt, hash, ctx.nowIso(), user.id);
    // sign out every other device
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(user.id, tokenHash(bearer(req)));
    audit(user, 'password.changed', user.id);
    return { ok: true };
  }, { client: true });
};
