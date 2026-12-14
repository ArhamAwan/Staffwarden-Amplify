'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { need, str, int, isoDate, HttpError } = require('../lib/http');

const isImage = (buf) => (buf[0] === 0xff && buf[1] === 0xd8) || buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

module.exports = (ctx) => {
  const { db, cfg, route, emit, audit, touch, needConsent, canSee, isManager, visibleUsers, targetUser, removeShots, shotDir, calc, clockNow, T, MAX_BODY } = ctx;
  const nowIso = () => new Date(clockNow()).toISOString();
  // A laptop whose clock is wrong dates its blocks and screenshots wrongly: move them by its error (see
  // timer.js). Blocks move by whole 10 minutes so they stay on the block grid.
  const skew = (req) => (ctx.clockSkew ? ctx.clockSkew(req) : 0);
  const fixSlot = (iso, req) => { const d = skew(req); return d ? T.iso(Date.parse(iso) + Math.round(d / 600000) * 600000) : iso; };
  const fixAt = (iso, req) => { const d = skew(req); return d ? T.iso(Date.parse(iso) + d) : iso; };

  // --- activity: counts only (seconds of input), never key contents ---
  route('POST', '/api/activity', ({ user, body, req }) => {
    needConsent(user);
    if (ctx.reviveLost) ctx.reviveLost(user);
    const slot = fixSlot(isoDate(body.slot_start, 'slot_start'), req);
    calc.touchedAt(user, Date.parse(slot));
    const tracked = int(body.tracked_secs, 'tracked_secs', 0, 3600);
    const active = int(body.active_secs, 'active_secs', 0, 3600);
    need(active <= tracked, 400, 'active_secs cannot exceed tracked_secs');
    need(tracked <= 10 * 60 + 60, 400, 'tracked_secs is longer than a 10-minute block');
    const entryId = body.entry_id == null ? null : int(body.entry_id, 'entry_id', 1, 1e9);
    if (entryId) need(db.prepare('SELECT 1 FROM time_entries WHERE id = ? AND user_id = ?').get(entryId, user.id), 404, 'Time entry not found');
    db.prepare(`INSERT INTO activity_slots (user_id, entry_id, slot_start, tracked_secs, active_secs)
                VALUES (?,?,?,?,?)
                ON CONFLICT(user_id, slot_start) DO UPDATE SET
                  tracked_secs = excluded.tracked_secs, active_secs = excluded.active_secs, entry_id = COALESCE(excluded.entry_id, entry_id)`)
      .run(user.id, entryId, slot, tracked, active);
    // (Older desktop apps may still send `apps`: which apps and sites were used is not tracked, so it is ignored.)
    touch(user.id);
    emit('activity', user.id);
    return { ok: true };
  });

  // --- screenshots ---
  route('POST', '/api/screenshots', ({ user, body, req }) => {
    needConsent(user);
    if (ctx.reviveLost) ctx.reviveLost(user);
    const takenAt = fixAt(isoDate(body.taken_at, 'taken_at'), req);
    // with a corrected time, the block is the 10 minutes the corrected moment falls in
    const slot = skew(req) ? T.iso(Math.floor(Date.parse(takenAt) / 600000) * 600000) : isoDate(body.slot_start, 'slot_start');
    calc.touchedAt(user, Date.parse(takenAt));
    need(Date.parse(takenAt) <= clockNow() + 120000, 400, 'taken_at is in the future');
    const b64 = str(body.image_base64, 'image_base64', MAX_BODY);
    const buf = Buffer.from(b64, 'base64');
    need(buf.length > 0, 400, 'image is empty');
    need(isImage(buf), 400, 'image must be PNG or JPEG');

    // The rule that matters most: no screenshot may exist for a moment the timer was not running.
    const entry = db.prepare('SELECT id FROM time_entries WHERE user_id = ? AND started_at <= ? AND (ended_at IS NULL OR ended_at >= ?)').get(user.id, takenAt, takenAt);
    need(entry, 409, 'The timer was not running when this screenshot was taken');
    const paused = db.prepare('SELECT 1 FROM pauses WHERE entry_id = ? AND started_at <= ? AND (ended_at IS NULL OR ended_at > ?)').get(entry.id, takenAt, takenAt);
    need(!paused, 409, 'The timer was paused when this screenshot was taken');
    const idle = db.prepare('SELECT started_at FROM idle_periods WHERE entry_id = ? AND started_at <= ? AND (ended_at IS NULL OR ended_at > ?)').get(entry.id, takenAt, takenAt);
    // A company can let screenshots carry on for a while after the keyboard and mouse go quiet (people on calls).
    // The person has been shown that and agreed to it; past that stretch, idle means no screenshot, as for everyone.
    const idleFor = ctx.idleShotsFor ? ctx.idleShotsFor(user) : 0;
    const idleOk = !!idle && idleFor > 0 && Date.parse(takenAt) - Date.parse(idle.started_at) <= (idleFor + 1) * 60000;
    need(!idle || idleOk, 409, 'The person was idle when this screenshot was taken');
    need(ctx.shotPolicy(user).per_10 > 0, 403, 'Screenshots are turned off for you');
    const privacy = body.privacy == null ? null : body.privacy;
    need(privacy === null || privacy === 'partial' || privacy === 'full', 400, 'privacy must be partial or full');

    const png = buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const stem = `${user.id}-${crypto.randomBytes(8).toString('hex')}`;
    const file = `${stem}${png ? '.png' : '.jpg'}`;
    ctx.shotWrite(file, buf);
    let thumb = null;
    if (typeof body.thumb_base64 === 'string' && body.thumb_base64) {
      const tb = Buffer.from(body.thumb_base64, 'base64');
      if (tb.length && tb.length < 400 * 1024 && isImage(tb)) { thumb = `${stem}_t.jpg`; ctx.shotWrite(thumb, tb); }
    }
    const id = Number(db.prepare('INSERT INTO screenshots (user_id, slot_start, taken_at, file, thumb, entry_id, privacy) VALUES (?,?,?,?,?,?,?)')
      .run(user.id, slot, takenAt, file, thumb, entry.id, privacy).lastInsertRowid);
    touch(user.id);
    emit('screenshot', user.id);
    return { id };
  });

  const shotRows = (userIds, startI, endI, limit) => {
    if (!userIds.length) return [];
    return db.prepare(`SELECT s.id, s.user_id, u.name AS user_name, u.team_id, s.slot_start, s.taken_at, s.thumb IS NOT NULL AS has_thumb, s.entry_id, s.privacy,
        (SELECT p.name FROM time_entries e JOIN projects p ON p.id = e.project_id WHERE e.id = s.entry_id) AS project,
        (SELECT e.project_id FROM time_entries e WHERE e.id = s.entry_id) AS project_id,
        (SELECT t.title FROM time_entries e JOIN tasks t ON t.id = e.task_id WHERE e.id = s.entry_id) AS task,
        (SELECT n.text FROM notes n WHERE n.user_id = s.user_id AND n.kind = 'shot' AND n.ref = CAST(s.id AS TEXT)) AS note,
        (SELECT ROUND(100.0 * a.active_secs / NULLIF(a.tracked_secs,0)) FROM activity_slots a WHERE a.user_id = s.user_id AND a.slot_start <= s.taken_at AND a.slot_start > strftime('%Y-%m-%dT%H:%M:%fZ', s.taken_at, '-10 minutes') ORDER BY a.slot_start DESC LIMIT 1) AS activity
      FROM screenshots s JOIN users u ON u.id = s.user_id
      WHERE s.deleted = 0 AND s.taken_at >= ? AND s.taken_at < ? AND s.user_id IN (${userIds.map(() => '?').join(',')})
      ORDER BY s.taken_at DESC LIMIT ?`).all(startI, endI, ...userIds, limit).reverse();
  };

  ctx.shotRows = shotRows;

  // Filters a manager can narrow the day by: a team, a project, and how much keyboard and mouse there was
  // in the 10 minutes around each screenshot (low: under 30%, mid: 30 to 60%, high: over 60%).
  const ACT = { low: (a) => a != null && a < 30, mid: (a) => a != null && a >= 30 && a <= 60, high: (a) => a != null && a > 60 };
  function shotsFor(user, query) {
    const day = query.get('day');
    need(T.isDay(day), 400, 'day=YYYY-MM-DD is required');
    const who = query.get('user_id');
    let users;
    if (who === 'all') { need(isManager(user), 403, 'Not allowed'); users = visibleUsers(user, { tracking: true }); }
    else { if (ctx.hideShotsFrom(user) && (who == null || Number(who) === user.id)) return []; users = [targetUser(user, who)]; }
    const team = Number(query.get('team_id')) || null, project = Number(query.get('project_id')) || null, act = ACT[query.get('act')] || null;
    if (team) users = users.filter((u) => u.team_id === team);
    // only these people (a page of the list): ids the manager may see anyway
    const only = String(query.get('users') || '').split(',').map(Number).filter((n) => n > 0);
    if (only.length) { const want = new Set(only); users = users.filter((u) => want.has(u.id)); }
    const viewsOf = db.prepare('SELECT COUNT(*) n FROM shot_views WHERE shot_id = ?');
    const out = [];
    for (const u of users) {
      const tz = calc.tzOn(u, day), mine = u.id === user.id;
      // the calendar date where they are, midnight to midnight, even on a night shift (hours and pay keep the
      // work day; screenshots go by the date they were taken)
      const [ws, we] = T.dayWindow(day, tz);
      for (const r of shotRows([u.id], T.iso(ws), T.iso(we), 1500)) {
        if (project && r.project_id !== project) continue;
        if (act && !act(r.activity)) continue;
        out.push({ ...r, has_thumb: !!r.has_thumb, tz_offset_min: tz, ...(mine ? { viewers: viewsOf.get(r.id).n } : {}) });
      }
    }
    return out;
  }
  route('GET', '/api/screenshots', ({ user, query }) => shotsFor(user, query).sort((a, b) => (a.taken_at < b.taken_at ? -1 : 1)).slice(-2000));
  // The day's people with screenshots that match, without the screenshots: a big company's page asks for
  // this first, then for one page of people's pictures at a time.
  route('GET', '/api/screenshots/people', ({ user, query }) => {
    const by = new Map();
    for (const r of shotsFor(user, query)) {
      const p = by.get(r.user_id) || { user_id: r.user_id, name: r.user_name, count: 0, act_sum: 0, act_n: 0 };
      p.count++; if (r.activity != null) { p.act_sum += r.activity; p.act_n++; }
      by.set(r.user_id, p);
    }
    return [...by.values()].map(({ act_sum, act_n, ...p }) => ({ ...p, activity: act_n ? Math.round(act_sum / act_n) : null })).sort((a, b) => a.name.localeCompare(b.name));
  });

  function loadShot(user, id) {
    const s = db.prepare('SELECT * FROM screenshots WHERE id = ? AND deleted = 0').get(Number(id));
    need(s, 404, 'Not found');
    need(s.user_id === user.id ? !ctx.hideShotsFrom(user) : canSee(user, s.user_id), 403, 'Not allowed');
    return s;
  }
  // A screenshot file never changes, so the browser may keep its thumbnail (a deleted one is no longer listed).
  const IMMUTABLE = { 'Cache-Control': 'private, max-age=604800, immutable' };
  function sendFile(file) {
    need(fs.existsSync(path.join(shotDir, file)), 404, 'Image missing');
    let raw;
    try { raw = ctx.shotRead(file); } catch { throw new HttpError(500, 'This screenshot could not be opened'); }
    return { raw, type: file.endsWith('.png') ? 'image/png' : 'image/jpeg' };
  }
  // Many thumbnails in one answer, so a page of screenshots costs one round trip instead of dozens
  // (over a slow or far-away connection the waiting, not the size, is what makes them slow).
  // Binary: 4 bytes giving the length of a JSON index, the index [{id, type, offset, length}], then the images.
  // Thumbnails someone may not see, or that are gone, are simply left out.
  route('GET', '/api/screenshots/thumbs', ({ user, query }) => {
    const ids = [...new Set(String(query.get('ids') || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 40);
    need(ids.length, 400, 'ids=1,2,3 is required');
    const parts = [], index = [];
    let offset = 0;
    for (const id of ids) {
      const s = db.prepare('SELECT * FROM screenshots WHERE id = ? AND deleted = 0').get(id);
      if (!s || !(s.user_id === user.id ? !ctx.hideShotsFrom(user) : canSee(user, s.user_id))) continue;
      const f = s.thumb || s.file;
      let buf;
      try { buf = ctx.shotRead(f); } catch { continue; }
      index.push({ id, type: f.endsWith('.png') ? 'image/png' : 'image/jpeg', offset, length: buf.length });
      parts.push(buf); offset += buf.length;
    }
    const head = Buffer.from(JSON.stringify(index));
    const len = Buffer.alloc(4); len.writeUInt32BE(head.length, 0);
    return { raw: Buffer.concat([len, head, ...parts]), type: 'application/octet-stream', headers: { 'Cache-Control': 'private, max-age=86400' } };
  });
  // Opening someone else's screenshot full size is recorded; the person in it sees who looked and when.
  route('GET', '/api/screenshots/:id/image', ({ user, params }) => {
    const s = loadShot(user, params.id);
    if (s.user_id !== user.id) {
      db.prepare(`INSERT INTO shot_views (shot_id, viewer_id, first_at, last_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(shot_id, viewer_id) DO UPDATE SET last_at = excluded.last_at, times = times + 1`).run(s.id, user.id, nowIso(), nowIso());
    }
    return sendFile(s.file);
  });
  route('GET', '/api/screenshots/:id/views', ({ user, params }) => {
    const s = loadShot(user, params.id);
    need(s.user_id === user.id || user.role === 'owner', 403, 'Only the person in the screenshot can see who viewed it');
    return db.prepare('SELECT u.name, v.first_at, v.last_at, v.times FROM shot_views v JOIN users u ON u.id = v.viewer_id WHERE v.shot_id = ? ORDER BY v.last_at DESC').all(s.id);
  });
  route('GET', '/api/screenshots/:id/thumb', ({ user, params }) => { const s = loadShot(user, params.id); return { ...sendFile(s.thumb || s.file), headers: IMMUTABLE }; });
  route('GET', '/api/screenshots/:id', ({ user, params }) => {
    const s = loadShot(user, params.id);
    const [row] = shotRows([s.user_id], s.taken_at, T.iso(Date.parse(s.taken_at) + 1000), 5).filter((r) => r.id === s.id);
    return { ...row, has_thumb: !!row.has_thumb, tz_offset_min: calc.userTz(db.prepare('SELECT * FROM users WHERE id = ?').get(s.user_id), Date.parse(s.taken_at)) };
  });

  route('DELETE', '/api/screenshots/:id', ({ user, params }) => {
    const s = loadShot(user, params.id);
    if (s.user_id === user.id && !isManager(user)) need(ctx.effective(user).employees_can_delete_shots, 403, 'Your company has turned off deleting your own screenshots. Ask your manager.');
    // someone else's screenshot is removed only by the owner (a manager can delete only their own)
    if (s.user_id !== user.id) need(user.role === 'owner', 403, 'Only the owner can delete someone else’s screenshots');
    removeShots([s]);
    audit(user, 'screenshot.deleted', s.user_id, `Taken ${s.taken_at}`);
    if (s.user_id !== user.id) {
      const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(s.user_id);
      const at = Date.parse(s.taken_at);
      ctx.changes.log(s.user_id, user, { area: 'screenshots', title: 'One of your screenshots was deleted', lines: [`Taken ${ctx.spanText(owner, at, at).replace(/ to .*$/, '')}`], link: '#/screenshots' });
    }
    emit('screenshot', s.user_id);
    return { ok: true };
  });
};
