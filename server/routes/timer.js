'use strict';
const { need, int, isoDate, optStr } = require('../lib/http');

// The timer is a small state machine per person:  stopped -> running <-> paused -> stopped.
// Every transition may carry the moment it really happened (`at`), because the desktop app queues
// events while offline. A reported moment is clamped into the legal window instead of rejected, so a
// slightly wrong laptop clock can never wedge a session.
module.exports = (ctx) => {
  const { db, cfg, route, calc, emit, audit, touch, needConsentNow, removeShots, nowIso, clockNow, T, PAUSE_REASONS, capabilities, isManager, timerRuled } = ctx;
  // A manual break or stop ("I'm pressing the button") is the only thing no_breaks/no_stop refuse; the app's
  // own automatic reasons (idle, away, quit, shutdown, shift_end) still work exactly as before, for everyone,
  // and the owner is never affected; a manager only when the company's apply_managers rule is on. Any reason on PAUSE_REASONS (break, lunch,
  // dinner, prayer, personal, other) is someone choosing to pause, not the app noticing idle/away.
  const MANUAL_PAUSE_REASONS = new Set(PAUSE_REASONS.map((r) => r.id));
  const manualBreakBlocked = (user, reason) => MANUAL_PAUSE_REASONS.has(reason) && timerRuled(user) && !!capabilities().no_breaks;
  const manualStopBlocked = (user, reason) => reason === 'manual' && timerRuled(user) && !!capabilities().no_stop;
  // 'idle' (older apps paused on idle) and 'away' (computer asleep, restarting or off) are set by the app itself.
  const REASONS = new Set([...PAUSE_REASONS.map((r) => r.id), 'idle', 'away', 'scheduled']);

  // "Tue 27 Oct, 6:00 PM to 8:00 PM (2h 0m)" in the person's own time zone
  const spanText = (u, startMs, endMs) => {
    const tz = calc.userTz(u), f = (ms) => { const d = new Date(ms + tz * 60000); return { day: d.toUTCString().slice(0, 11), t: ctx.changes.clock(`${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, '0')}`) }; };
    const a = f(startMs), b = f(endMs), mins = Math.round((endMs - startMs) / 60000);
    return `${a.day}, ${a.t} to ${b.t} (${Math.floor(mins / 60)}h ${mins % 60}m)`;
  };
  ctx.spanText = spanText;
  const openEntry = (userId) => db.prepare('SELECT * FROM time_entries WHERE user_id = ? AND ended_at IS NULL').get(userId);
  const openPause = (entryId) => db.prepare('SELECT * FROM pauses WHERE entry_id = ? AND ended_at IS NULL').get(entryId);
  const openIdle = (entryId) => db.prepare('SELECT * FROM idle_periods WHERE entry_id = ? AND ended_at IS NULL').get(entryId);
  // The earliest moment a new pause or stop may be dated: after the session start and the last pause.
  // (Idle is not a boundary: a pause dated before an idle stretch simply removes that stretch.)
  const lastEventMs = (entry) => {
    const p = db.prepare('SELECT MAX(COALESCE(ended_at, started_at)) AS t FROM pauses WHERE entry_id = ?').get(entry.id);
    return Math.max(Date.parse(entry.started_at), p && p.t ? Date.parse(p.t) : 0);
  };
  const lastIdleEndMs = (entry) => {
    const i = db.prepare('SELECT MAX(ended_at) AS t FROM idle_periods WHERE entry_id = ?').get(entry.id);
    return i && i.t ? Date.parse(i.t) : 0;
  };
  // Ends idle at `at`. Idle that began at or after `at` (now inside a pause or after the stop) is dropped,
  // and idle that ran past `at` is cut back to it.
  function closeIdle(entryId, at) {
    db.prepare('DELETE FROM idle_periods WHERE entry_id = ? AND started_at >= ?').run(entryId, at);
    db.prepare('UPDATE idle_periods SET ended_at = ? WHERE entry_id = ? AND (ended_at IS NULL OR ended_at > ?)').run(at, entryId, at);
  }
  // A laptop clock that is wrong would date every queued pause, resume and stop wrongly. The app sends the
  // moment it sent the request by its own clock (X-Sent-At); the difference to the server's clock is that
  // laptop's error, and it is taken off every time the app reports. Under a minute is network delay, ignored.
  function skewOf(req) {
    const h = req && req.headers && req.headers['x-sent-at'];
    const sent = h ? Date.parse(String(h)) : NaN;
    if (!Number.isFinite(sent)) return 0;
    const d = clockNow() - sent;
    return Math.abs(d) > 60000 && Math.abs(d) < 7 * 86400000 ? d : 0;
  }
  ctx.clockSkew = skewOf;
  // The reported moment, corrected for the laptop's clock, before it is fitted into the legal window.
  function reported(body, key, req) {
    if (body[key] == null) return null;
    return Date.parse(isoDate(body[key], key)) + skewOf(req);
  }
  function when(body, key, lo, req) {
    const now = clockNow();
    const r = reported(body, key, req);
    if (r == null) return now;
    return T.clamp(r, lo, now);
  }

  function closeEntry(entry, atMs, reason) {
    const at = T.iso(atMs);
    db.prepare('UPDATE pauses SET ended_at = ? WHERE entry_id = ? AND ended_at IS NULL').run(at, entry.id);
    closeIdle(entry.id, at);
    db.prepare('UPDATE time_entries SET ended_at = ?, stop_reason = ? WHERE id = ?').run(at, reason, entry.id);
    return at;
  }

  // Time before `at` is real; anything the client recorded after it (idle minutes, a break that already began)
  // must not leave screenshots or activity behind. Keeps the rule "nothing is captured while paused" true.
  function trimShots(userId, atMs, why) {
    const at = T.iso(atMs);
    const shots = db.prepare('SELECT id, file, thumb FROM screenshots WHERE user_id = ? AND deleted = 0 AND taken_at >= ?').all(userId, at);
    if (shots.length) { removeShots(shots); audit(null, 'screenshots.trimmed', userId, `${shots.length} removed: taken after ${at} ${why}`); }
    return shots.length;
  }
  function trimAfter(userId, atMs) {
    const at = T.iso(atMs);
    const n = trimShots(userId, atMs, 'while not working');
    const slotMs = 10 * 60000; // activity is counted in 10-minute blocks (older apps used shorter ones)
    db.prepare('DELETE FROM activity_slots WHERE user_id = ? AND slot_start >= ?').run(userId, at);
    const edge = db.prepare('SELECT id, slot_start, tracked_secs, active_secs FROM activity_slots WHERE user_id = ? AND slot_start >= ? AND slot_start < ?')
      .all(userId, T.iso(atMs - slotMs), at);
    for (const s of edge) {
      const keep = Math.max(0, Math.round((atMs - Date.parse(s.slot_start)) / 1000));
      const tracked = Math.min(s.tracked_secs, keep);
      db.prepare('UPDATE activity_slots SET tracked_secs = ?, active_secs = ? WHERE id = ?').run(tracked, Math.min(s.active_secs, tracked), s.id);
    }
    return n;
  }

  // A session the server closed as "lost" (no sign of life for a while, e.g. the internet was down) is
  // opened again when the same desktop app comes back to it within 12 hours: the app kept tracking offline
  // and its queued pauses, idle stretches and stop (each with the moment it really happened) then land on
  // the session as normal. Without this, everything worked during the outage was lost.
  const REVIVE_MS = 12 * 3600000;
  function reviveLost(user) {
    if (openEntry(user.id)) return false;
    const last = db.prepare('SELECT * FROM time_entries WHERE user_id = ? ORDER BY started_at DESC, id DESC LIMIT 1').get(user.id);
    if (!last || last.stop_reason !== 'lost' || !last.ended_at || clockNow() - Date.parse(last.ended_at) > REVIVE_MS) return false;
    db.prepare('UPDATE time_entries SET ended_at = NULL, stop_reason = NULL WHERE id = ?').run(last.id);
    // what the sweep force-closed at the same moment was still open: open it again too
    db.prepare('UPDATE pauses SET ended_at = NULL WHERE entry_id = ? AND ended_at = ?').run(last.id, last.ended_at);
    db.prepare('UPDATE idle_periods SET ended_at = NULL WHERE entry_id = ? AND ended_at = ?').run(last.id, last.ended_at);
    audit(null, 'timer.revived', user.id, `Session from ${last.started_at} carried on: the desktop app came back after the server closed it at ${last.ended_at}`);
    if (ctx.calc && ctx.calc.bump) ctx.calc.bump(user.id);
    emit('timer', user.id);
    return true;
  }
  ctx.reviveLost = reviveLost;

  const shape = (u) => {
    const e = openEntry(u.id);
    const p = e ? openPause(e.id) : null;
    const i = e && !p ? openIdle(e.id) : null;
    return {
      running: !!e && !p, paused: !!p, active: !!e, idle: !!i,
      shots_per_10: ctx.shotPolicy(u).per_10, shots_window: ctx.shotPolicy(u).window,
      entry: e ? { id: e.id, project_id: e.project_id, task_id: e.task_id, started_at: e.started_at } : null,
      pause: p ? { id: p.id, reason: p.reason, started_at: p.started_at } : null,
      server_time: nowIso(),
    };
  };

  route('GET', '/api/timer/current', ({ user }) => shape(user));

  // The timer only starts from the newest desktop app the server offers for that computer. A session that
  // is already running carries on; pausing, resuming and stopping always work.
  function needLatestApp(req, user) {
    if (cfg.requireLatestApp === false) return;
    const gate = ctx.desktopGate ? ctx.desktopGate(user) : null;
    if (gate && !gate.require) return;
    const m = /^(\d{1,4}\.\d{1,4}\.\d{1,4}) (darwin|win32|linux) (x64|arm64|ia32)$/.exec(String(req.headers['x-workhelm-app'] || ''));
    if (!m) return;
    const latest = ctx.latestApp(m[2], m[3], gate ? gate.cap : null);
    if (!latest.version || ctx.cmpVersion(latest.version, m[1]) <= 0) return;
    const self = ctx.cmpVersion(m[1], '0.9.4') >= 0;
    need(false, 426, `Update Staffwarden to ${latest.version} to start your timer. ${self ? 'Press Update in the app; it takes about a minute.' : 'Download it from the Staffwarden website and install it over this one.'}`);
  }

  route('POST', '/api/timer/start', ({ user, body, req }) => {
    needConsentNow(user);
    // A start the app made while offline arrives later with the moment it really happened. That time was
    // worked already: it is never refused for a task or project that changed meanwhile (done, deleted,
    // archived, moved), nor for an app that has since become too old. The session is kept without them.
    const offline = body.started_at != null;
    if (!offline) needLatestApp(req, user);
    const loc = ctx.geofence.onStart(user, req);   // in "stop the timer" mode, refuses a start away from a work location
    let projectId = null, taskId = null;
    if (body.project_id != null) {
      projectId = int(body.project_id, 'project_id', 1, 1e9);
      const proj = db.prepare('SELECT * FROM projects WHERE id = ? AND archived = 0').get(projectId);
      if (offline && !(proj && ctx.projectVisible(user, proj))) projectId = null;
      else need(proj && ctx.projectVisible(user, proj), 404, 'Project not found');
    }
    let task = null;
    if (body.task_id != null) {
      taskId = int(body.task_id, 'task_id', 1, 1e9);
      task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
      const fits = task && ctx.taskVisible(user, task) && (!projectId || !task.project_id || task.project_id === projectId);
      if (offline) {
        if (!fits) { task = null; taskId = null; }
      } else {
        need(task && ctx.taskVisible(user, task), 404, 'Task not found');
        need(task.status !== 'done', 409, 'That task is already done');
        if (projectId) need(!task.project_id || task.project_id === projectId, 404, 'Task not found in that project');
      }
      if (task) projectId = projectId || task.project_id || null;
    }
    const now = clockNow();
    // A start the app made while offline arrives later with the moment it really happened. It may go back
    // at most 12 hours, and never into time already tracked.
    let at = now;
    if (body.started_at != null) {
      const last = db.prepare('SELECT MAX(ended_at) AS t FROM time_entries WHERE user_id = ? AND ended_at IS NOT NULL').get(user.id);
      at = when(body, 'started_at', Math.max(now - 12 * 3600000, last && last.t ? Date.parse(last.t) : 0), req);
    }
    const prev = openEntry(user.id);
    if (prev) closeEntry(prev, Math.max(at, Date.parse(prev.started_at)), 'restarted');
    const startedAt = T.iso(at);
    const id = Number(db.prepare('INSERT INTO time_entries (user_id, project_id, task_id, task_title, started_at) VALUES (?,?,?,?,?)').run(user.id, projectId, taskId, task ? task.title : null, startedAt).lastInsertRowid);
    // Starting work on a task that was waiting moves it to In progress.
    if (task && task.status === 'todo' && ((ctx.isOnTask && ctx.isOnTask(task, user.id)) || task.assignee_id === user.id || (task.assignee_id == null && task.created_by === user.id))) ctx.changeTaskStatus(task, 'in_progress', user);
    if (!user.tracks_time) { db.prepare('UPDATE users SET tracks_time = 1 WHERE id = ?').run(user.id); audit(user, 'user.tracking_on', user.id, 'Started a timer'); }
    ctx.geofence.afterStart(user, id, loc, startedAt);
    touch(user.id);
    emit('timer', user.id);
    return { entry_id: id, started_at: startedAt, project_id: projectId, task_id: taskId, location: { state: loc.state, place: loc.place || null } };
  });

  route('POST', '/api/timer/pause', ({ user, body, req }) => {
    reviveLost(user);
    const e = openEntry(user.id);
    need(e, 409, 'Timer is not running');
    const reason = body.reason == null ? 'break' : body.reason;
    need(REASONS.has(reason), 400, 'Unknown pause reason');
    need(!manualBreakBlocked(user, reason), 403, 'Breaks are off for your account');
    // the break the app starts by itself at the scheduled time: only inside that time
    if (reason === 'scheduled') need(ctx.breakGrace && ctx.breakGrace.scheduledOk(user, when(body, 'at', clockNow(), req)), 403, 'It isn’t your break time');
    const existing = openPause(e.id);
    if (existing) { touch(user.id); return { pause_id: existing.id, started_at: existing.started_at, already: true }; } // retry-safe
    // A pause dated before the end of a break already recorded is that break sent again (the app
    // retried after its answer was lost, or a saved queue was replayed). Opening it again would turn the
    // work done since the resume into a break.
    const raw = reported(body, 'at', req);
    if (raw != null) {
      const done = db.prepare('SELECT id, started_at, ended_at FROM pauses WHERE entry_id = ? AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1').get(e.id);
      if (done && raw < Date.parse(done.ended_at)) { touch(user.id); return { pause_id: done.id, started_at: done.started_at, ended_at: done.ended_at, already: true }; }
    }
    const at = when(body, 'at', lastEventMs(e), req);
    const trimmed = at < clockNow() - 2000 ? trimAfter(user.id, at) : 0;
    closeIdle(e.id, T.iso(at));
    const id = Number(db.prepare('INSERT INTO pauses (entry_id, user_id, started_at, reason) VALUES (?,?,?,?)').run(e.id, user.id, T.iso(at), reason).lastInsertRowid);
    touch(user.id);
    emit('pause', user.id);
    return { pause_id: id, started_at: T.iso(at), reason, trimmed_screenshots: trimmed };
  });

  route('POST', '/api/timer/resume', ({ user, body, req }) => {
    reviveLost(user);
    const e = openEntry(user.id);
    need(e, 409, 'Timer is not running');
    const p = openPause(e.id);
    if (!p) { touch(user.id); return { already: true }; }
    const at = when(body, 'at', Date.parse(p.started_at), req);
    db.prepare('UPDATE pauses SET ended_at = ? WHERE id = ?').run(T.iso(at), p.id);
    touch(user.id);
    emit('pause', user.id);
    return { pause_id: p.id, ended_at: T.iso(at), break_secs: Math.round((at - Date.parse(p.started_at)) / 1000) };
  });

  // Idle while the timer keeps running: no keyboard or mouse for the idle limit. The time still counts as
  // worked, but it is shown as idle and no screenshots may exist inside it.
  route('POST', '/api/timer/idle', ({ user, body, req }) => {
    reviveLost(user);
    const e = openEntry(user.id);
    need(e, 409, 'Timer is not running');
    need(['start', 'end'].includes(body.state), 400, 'state must be start or end');
    const open = openIdle(e.id);
    if (body.state === 'start') {
      need(!openPause(e.id), 409, 'Timer is paused');
      if (open) { touch(user.id); return { idle_id: open.id, started_at: open.started_at, already: true }; }
      // idle dated before the end of the last idle stretch is that stretch sent again
      const raw = reported(body, 'at', req), lastEnd = lastIdleEndMs(e);
      if (raw != null && lastEnd && raw < lastEnd) { touch(user.id); return { already: true }; }
      const at = when(body, 'at', Math.max(lastEventMs(e), lastEnd), req);
      const trimmed = at < clockNow() - 2000 ? trimShots(user.id, at, 'while idle') : 0;
      const id = Number(db.prepare('INSERT INTO idle_periods (entry_id, user_id, started_at) VALUES (?,?,?)').run(e.id, user.id, T.iso(at)).lastInsertRowid);
      touch(user.id); emit('pause', user.id);
      return { idle_id: id, started_at: T.iso(at), trimmed_screenshots: trimmed };
    }
    if (!open) { touch(user.id); return { already: true }; }
    const at = when(body, 'at', Date.parse(open.started_at), req);
    db.prepare('UPDATE idle_periods SET ended_at = ? WHERE id = ?').run(T.iso(at), open.id);
    touch(user.id); emit('pause', user.id);
    return { idle_id: open.id, ended_at: T.iso(at), idle_secs: Math.round((at - Date.parse(open.started_at)) / 1000) };
  });

  route('POST', '/api/timer/stop', ({ user, body, req }) => {
    reviveLost(user);
    const e = openEntry(user.id);
    need(e, 409, 'Timer is not running');
    const p = openPause(e.id);
    const lo = Math.max(lastEventMs(e), p ? Date.parse(p.started_at) : 0);
    const at = when(body, 'ended_at', lo, req);
    if (at < clockNow() - 2000) trimAfter(user.id, at);
    const reason = ['manual', 'idle', 'quit', 'shutdown', 'shift_end'].includes(body.reason) ? body.reason : 'manual';
    need(!manualStopBlocked(user, reason), 403, 'You can’t stop the timer yourself; it ends at the end of your shift');
    if (body.note != null) db.prepare('UPDATE time_entries SET note = ? WHERE id = ?').run(optStr(body.note, 'note', 500), e.id);
    const endedAt = closeEntry(e, at, reason);
    touch(user.id);
    emit('timer', user.id);
    const day = T.localDay(at, calc.dayTz(user));
    const full = calc.computeDay(user, day, { detail: true });
    return { entry_id: e.id, ended_at: endedAt, summary: summaryOf(full) };
  });

  // What the employee sees after pressing Stop: the whole day, with every break.
  const summaryOf = (m) => ({
    day: m.day, worked_secs: m.worked_secs, break_secs: m.break_secs, idle_secs: m.idle_secs, break_count: m.break_count,
    first_start: m.first_start, last_end: m.last_end, sessions: m.sessions, activity_pct: m.activity_pct, shots: m.shots,
    breaks: m.breaks, entries: m.entries, by_project: m.by_project, tz_offset_min: m.tz_offset_min,
  });

  // Lightweight "still here" signal from the desktop app, also used to detect a timer that was closed elsewhere.
  route('POST', '/api/timer/ping', ({ user, req }) => {
    reviveLost(user);
    const s = shape(user);
    if (s.active) touch(user.id);
    s.location = ctx.geofence.onPing(user, req);   // inside or outside a work location, when the company checks
    return s;
  });

  // ---- manual time (managers) ----
  route('POST', '/api/time/manual', ({ user, body }) => {
    ctx.needManager(user);
    const uid = int(body.user_id, 'user_id', 1, 1e9);
    const t = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    need(t && ctx.canSee(user, uid), 404, 'User not found');
    // time added to your own day is decided by someone else (Time requests), unless you are the owner
    need(uid !== user.id || ctx.isRealOwner(user), 403, 'Ask another manager to add time to your own day (send a time request)');
    const start = Date.parse(isoDate(body.start, 'start')), end = Date.parse(isoDate(body.end, 'end'));
    need(end > start, 400, 'The end must be after the start');
    need(end - start <= 16 * 3600000, 400, 'A manual entry can be at most 16 hours');
    need(end <= clockNow() + 60000, 400, 'Manual time cannot be in the future');
    if (ctx.tsNeedUnlocked) ctx.tsNeedUnlocked(uid, start, end - 1);
    const note = optStr(body.note, 'note', 500);
    need(note, 400, 'Add a note explaining why this time is being added');
    const clash = db.prepare('SELECT 1 FROM time_entries WHERE user_id = ? AND started_at < ? AND COALESCE(ended_at, ?) > ?').get(uid, T.iso(end), T.iso(clockNow()), T.iso(start));
    need(!clash, 409, 'That overlaps time already tracked');
    let projectId = null;
    if (body.project_id != null) { projectId = int(body.project_id, 'project_id', 1, 1e9); const pr = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId); need(pr && (!ctx.projectVisible || ctx.projectVisible(user, pr)), 404, 'Project not found'); }
    const id = Number(db.prepare("INSERT INTO time_entries (user_id, project_id, started_at, ended_at, note, source, stop_reason, created_by) VALUES (?,?,?,?,?,'manual','manual',?)")
      .run(uid, projectId, T.iso(start), T.iso(end), note, user.id).lastInsertRowid);
    audit(user, 'time.manual_added', uid, `${T.iso(start)} to ${T.iso(end)}: ${note}`);
    ctx.changes.log(uid, user, { area: 'time', title: 'Time was added to your day', lines: [spanText(t, start, end)], reason: note, link: `#/timeline?day=${T.localDay(start, calc.dayTz(t))}` });
    emit('timer', uid);
    return { entry_id: id };
  });

  route('DELETE', '/api/time/entries/:id', ({ user, params, body, query }) => {
    ctx.needManager(user);
    const e = db.prepare('SELECT * FROM time_entries WHERE id = ?').get(Number(params.id));
    need(e && ctx.canSee(user, e.user_id), 404, 'Time entry not found');
    need(e.ended_at, 409, 'Stop the timer first');
    if (ctx.tsNeedUnlocked) ctx.tsNeedUnlocked(e.user_id, Date.parse(e.started_at), Date.parse(e.ended_at) - 1);
    const reason = optStr((body && body.reason) || query.get('reason'), 'reason', 500);
    need(reason, 400, 'Say why this time is being removed. The person is told.');
    db.prepare('DELETE FROM time_entries WHERE id = ?').run(e.id);
    audit(user, 'time.deleted', e.user_id, `${e.started_at} to ${e.ended_at} (${e.source}): ${reason}`);
    const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(e.user_id);
    ctx.changes.log(e.user_id, user, { area: 'time', title: 'Time was removed from your day', lines: [spanText(owner, Date.parse(e.started_at), Date.parse(e.ended_at))], reason, link: `#/timeline?day=${T.localDay(Date.parse(e.started_at), calc.dayTz(owner))}` });
    emit('timer', e.user_id);
    return { ok: true };
  });
};
