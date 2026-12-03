'use strict';
// Break grace: a break taken at the scheduled break time (the company's, a team's or the person's own) has
// 15 minutes after the break ends to come back. The desktop app reminds them during those 15 minutes and,
// at the end of them, puts the timer back on work by itself. This server side is the backstop for an app
// that was asleep or offline at that moment: it ends the break at the same moment the app would have, and
// leaves a note in the person's bell. Staff only (a manager's own timer is never moved), and only where the
// feature is released: companies on early access, or a person who chose early access in their own app.
// A *scheduled* break (reason 'scheduled': the app puts the timer on break by itself at the break time, for a
// company with "No break button" on) always ends this way, wherever the company is: there's no button to end it.
const FEATURE = 'break-grace';
const GRACE_MIN = Math.min(60, Math.max(1, Number(process.env.BREAK_GRACE_MIN) || 15));   // 15; shorter only for testing
const EARLY_MIN = 10;      // a break started up to 10 minutes before the scheduled one still counts as it

function createBreakGrace(ctx) {
  const { db, T } = ctx;
  const enabled = (u) => {
    if (!u || u.role !== 'employee' || !ctx.tenant || !ctx.tenant.releasedFeatures) return false;
    return u.update_channel === 'early' || ctx.tenant.releasedFeatures().includes(FEATURE);
  };
  // The scheduled break a pause belongs to, when it began during it (or just before): when the break ends
  // and when the grace runs out. null for any other pause.
  function windowFor(u, startMs, earlyMin = EARLY_MIN) {
    const calc = ctx.calc;
    const day = T.localDay(startMs, calc.dayTz(u, T.localDay(startMs, calc.dayTz(u))));   // the work day it falls in (a night shift's too)
    const b = calc.breakOf(u, day);
    if (!b) return null;
    const [bs, be] = b;
    const tz = calc.userTz(u, startMs);
    const local = new Date(startMs + tz * 60000);
    const m = local.getUTCHours() * 60 + local.getUTCMinutes();
    const len = (be - bs + 1440) % 1440;
    const into = (m - bs + 1440) % 1440, early = (bs - m + 1440) % 1440;
    if (!(into < len || early <= earlyMin)) return null;
    const toEnd = into < len ? len - into : early + len;      // whole minutes from the pause's minute to the break's end
    const minuteStart = startMs - (local.getUTCSeconds() * 1000 + local.getUTCMilliseconds());
    const endMs = minuteStart + toEnd * 60000;
    return { breakStart: bs, breakEnd: be, endMs, deadlineMs: endMs + GRACE_MIN * 60000 };
  }
  // A scheduled break must always end, even one that doesn't line up with today's break time (it was changed
  // while the person was on break). Same rule as the app: the next break end, when that's within the break's
  // length plus an hour; otherwise after the break's length.
  function schedFallback(u, startMs) {
    const calc = ctx.calc;
    const day = T.localDay(startMs, calc.dayTz(u, T.localDay(startMs, calc.dayTz(u))));
    const b = calc.breakOf(u, day);
    const tz = calc.userTz(u, startMs);
    const local = new Date(startMs + tz * 60000);
    const m = local.getUTCHours() * 60 + local.getUTCMinutes();
    const minuteStart = startMs - (local.getUTCSeconds() * 1000 + local.getUTCMilliseconds());
    const [bs, be] = b || [m, (m + 30) % 1440];
    const len = (be - bs + 1440) % 1440 || 30;
    const toEnd = (be - m + 1440) % 1440;
    const endMs = toEnd > 0 && toEnd <= len + 60 ? minuteStart + toEnd * 60000 : startMs + len * 60000;
    const endLocal = new Date(endMs + tz * 60000);
    return { breakStart: bs, breakEnd: endLocal.getUTCHours() * 60 + endLocal.getUTCMinutes(), endMs, deadlineMs: endMs + GRACE_MIN * 60000 };
  }
  const clock = (min) => (ctx.changes && ctx.changes.clock ? ctx.changes.clock(`${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`) : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`);

  // what the desktop app is told (in /api/me): whether the rule applies to this person, and how long
  const scheduled = (u) => !!u && (ctx.timerRuled ? ctx.timerRuled(u) : u.role === 'employee') && !!(ctx.capabilities && ctx.capabilities().no_breaks);
  const forUser = (u) => (enabled(u) || scheduled(u) ? { minutes: GRACE_MIN, early_min: EARLY_MIN, manual: enabled(u), scheduled: scheduled(u) } : null);

  // every minute: end a break the app didn't (it was asleep or offline), a couple of minutes after it would have
  const MANUAL = new Set((ctx.PAUSE_REASONS || []).map((r) => r.id));
  function sweep() {
    const now = ctx.clockNow();
    let n = 0;
    const rows = db.prepare(`SELECT p.id, p.entry_id, p.user_id, p.started_at, p.reason FROM pauses p
      JOIN time_entries e ON e.id = p.entry_id AND e.ended_at IS NULL WHERE p.ended_at IS NULL`).all();
    for (const p of rows) {
      const sched = p.reason === 'scheduled';
      if (!MANUAL.has(p.reason) && !sched) continue;
      const u = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(p.user_id);
      if (!u || u.role !== 'employee' || (!sched && !enabled(u))) continue;
      const w = windowFor(u, Date.parse(p.started_at), sched ? 2 : EARLY_MIN) || (sched ? schedFallback(u, Date.parse(p.started_at)) : null);
      if (!w || now < w.deadlineMs + 2 * 60000 || w.deadlineMs <= Date.parse(p.started_at)) continue;
      const r = db.prepare('UPDATE pauses SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(T.iso(w.deadlineMs), p.id);
      if (!r.changes) continue;
      n++;
      if (ctx.calc) ctx.calc.touchedAt(u, w.deadlineMs);
      ctx.emit('pause', u.id);
      ctx.audit(u, 'break.auto_ended', u.id, `Break ended at ${clock(w.breakEnd)}; back on work ${GRACE_MIN} minutes later`);
      if (ctx.notify) ctx.notify.notify(u.id, { kind: 'break_over', title: 'Your timer is back on work', body: `Your break ended at ${clock(w.breakEnd)}. ${GRACE_MIN} minutes later your timer went back to work by itself.`, dedupe: `break_over:${p.id}` });
    }
    return n;
  }
  // A scheduled break may only begin inside the person's scheduled break (or the 2 minutes before it), so
  // the reason can't be used to take extra breaks where breaks are off.
  const scheduledOk = (u, atMs) => !!windowFor(u, atMs, 2);
  return { FEATURE, GRACE_MIN, EARLY_MIN, enabled, windowFor, forUser, sweep, scheduledOk };
}

module.exports = { createBreakGrace, FEATURE, GRACE_MIN };
