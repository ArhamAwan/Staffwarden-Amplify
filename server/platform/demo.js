'use strict';
// Sample data for a demo company: made-up people in two teams with the last two weeks of hours, breaks,
// activity, check-ins, tasks and time off, so the person being shown Staffwarden sees a company that's
// in use. Everything it adds is listed in the company's settings ('demoSample'), so it can be taken out
// again exactly: refreshing the samples, or turning the demo into a real account.
const crypto = require('node:crypto');
const T = require('../lib/time');

const MIN = 60000;
const PEOPLE = [
  { name: 'Emma Carter', team: 0, title: 'Operations lead', role: 'manager', start: -4, late: 0.05, base: 4200 },
  { name: 'Liam Brooks', team: 0, title: 'Coordinator', start: 6, late: 0.2, base: 3100 },
  { name: 'Olivia Grant', team: 0, title: 'Coordinator', start: -2, late: 0.08, base: 3100 },
  { name: 'Noah Bennett', team: 0, title: 'Analyst', start: 12, late: 0.35, base: 3400 },
  { name: 'Ava Morgan', team: 1, title: 'Support lead', start: -6, late: 0.04, base: 3800 },
  { name: 'Lucas Reed', team: 1, title: 'Support agent', start: 3, late: 0.15, base: 2700 },
  { name: 'Mia Hughes', team: 1, title: 'Support agent', start: 0, late: 0.1, base: 2700 },
  { name: 'Ethan Price', team: 1, title: 'Support agent', start: 9, late: 0.25, base: 2700 },
];
const TEAMS = ['Operations', 'Customer care'];
const PROJECTS = [
  { name: 'Client onboarding', key: 'ONB', color: '#8C78E8' },
  { name: 'Support queue', key: 'SUP', color: '#5BB8D3' },
];
const TASKS = [
  ['Prepare the welcome pack for the new client', 0, 'done'], ['Set up their accounts and access', 0, 'done'],
  ['Kick-off call notes', 0, 'in_review'], ['Draft the onboarding timeline', 0, 'in_progress'],
  ['Collect the signed paperwork', 0, 'todo'], ['Train their team leads', 0, 'todo'],
  ['Reply to the open tickets from the weekend', 1, 'done'], ['Update the help articles', 1, 'in_progress'],
  ['Weekly support report', 1, 'in_review'], ['Fix the refund template', 1, 'todo'], ['Tag last month’s tickets', 1, 'todo'],
];
const DID = [
  ['Closed out the morning tickets and updated two help articles', 'Weekly report and the refund template'],
  ['Onboarding call with the new client, sent the summary', 'Timeline draft and account set-up'],
  ['Cleared the backlog from yesterday', 'Pick up the escalations'],
  ['Reviewed the paperwork and chased two signatures', 'Training plan for their leads'],
];

// a seeded random, so a refresh looks different but every run is stable within itself
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

function seed(app, { now = Date.now() } = {}) {
  const { db, ctx } = app;
  const cfg = ctx.cfg;
  const r = rng(now % 1e9);
  const iso = (ms) => new Date(ms).toISOString();
  const tz = ctx.calc.companyTz(now);
  const at = (day, min) => T.dayStartMs(day, tz) + min * MIN;
  const shiftS = T.hhmm(cfg.shiftStart || '09:00'), shiftE = T.hhmm(cfg.shiftEnd || '18:00');
  const lunch = shiftS + Math.round((shiftE - shiftS) / 2) - 30;
  const workDays = String(cfg.workDays || '1,2,3,4,5').split(',').map(Number);
  const today = T.localDay(now, tz);
  const ownerId = (db.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get() || {}).id;
  const holidays = new Set(db.prepare('SELECT day FROM holidays').all().map((h) => h.day));
  const made = { users: [], teams: [], projects: [] };

  db.exec('BEGIN');
  try {
    for (const name of TEAMS) {
      const ex = db.prepare('SELECT id FROM teams WHERE name = ?').get(name);
      const id = ex ? ex.id : Number(db.prepare('INSERT INTO teams (name) VALUES (?)').run(name).lastInsertRowid);
      if (!ex) made.teams.push(id);
    }
    const teamId = (i) => db.prepare('SELECT id FROM teams WHERE name = ?').get(TEAMS[i]).id;
    const joined = iso(at(T.addDays(today, -16), shiftS));
    const people = PEOPLE.map((p) => {
      // a username, not an address: nothing is ever emailed to a sample person
      let username = `sample.${p.name.toLowerCase().replace(/[^a-z]+/g, '.')}`;
      for (let n = 2; db.prepare('SELECT 1 FROM users WHERE email = ?').get(username); n++) username = `sample.${p.name.toLowerCase().replace(/[^a-z]+/g, '.')}${n}`;
      const salt = crypto.randomBytes(16).toString('hex'), hash = crypto.randomBytes(32).toString('hex');   // no password opens it
      const id = Number(db.prepare(`INSERT INTO users (email, name, role, pw_salt, pw_hash, team_id, title, tracks_time, consented_at, consent_version, created_at, joined_at, last_seen_at)
        VALUES (?,?,?,?,?,?,?,1,?,?,?,?,?)`).run(username, p.name, p.role || 'employee', salt, hash, teamId(p.team), p.title, joined, ctx.POLICY_VERSION || 3, joined, joined, iso(now - 20 * MIN)).lastInsertRowid);
      made.users.push(id);
      if (p.role === 'manager') db.prepare('INSERT OR IGNORE INTO manager_teams (user_id, team_id) VALUES (?,?)').run(id, teamId(p.team));
      db.prepare('INSERT OR REPLACE INTO pay_setup (user_id, base, currency, tax_mode, updated_at) VALUES (?,?,?,?,?)').run(id, p.base * (cfg.payCurrency === 'PKR' ? 80 : 1), cfg.payCurrency || 'USD', cfg.payCurrency === 'PKR' ? 'pk' : 'none', joined);
      db.prepare('INSERT OR IGNORE INTO hr_records (user_id, contract, joined_on, updated_at) VALUES (?,?,?,?)').run(id, 'full_time', T.addDays(today, -200 - Math.floor(r() * 400)), joined);
      return { ...p, id };
    });

    // projects and tasks
    for (const pr of PROJECTS) {
      let name = pr.name;
      if (db.prepare('SELECT 1 FROM projects WHERE name = ?').get(name)) name = `${name} (sample)`;
      const id = Number(db.prepare("INSERT INTO projects (name, key, color, lead_id, status, access, created_at) VALUES (?,?,?,?, 'active', 'members', ?)").run(name, pr.key, pr.color, ownerId || null, joined).lastInsertRowid);
      made.projects.push(id);
      // each project is its own team's, so a client sees the people who work on it, not the whole company
      for (const p of people.filter((x) => x.team === PROJECTS.indexOf(pr))) db.prepare("INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?,?,'member')").run(id, p.id);
      if (ownerId) db.prepare("INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?,?,'lead')").run(id, ownerId);
      pr.id = id;
    }
    TASKS.forEach(([title, pi, status], i) => {
      const team = people.filter((p) => p.team === pi);
      const who = team[i % team.length];
      const due = T.addDays(today, status === 'done' ? -3 - (i % 4) : 1 + (i % 6));
      const pj = PROJECTS[pi];
      db.prepare('UPDATE projects SET task_seq = task_seq + 1 WHERE id = ?').run(pj.id);
      const num = db.prepare('SELECT task_seq FROM projects WHERE id = ?').get(pj.id).task_seq;
      db.prepare(`INSERT INTO tasks (title, project_id, assignee_id, created_by, status, priority, due_day, position, created_at, completed_at, submitted_at, number)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(title, pj.id, who.id, ownerId || who.id, status, i % 5 === 0 ? 'high' : 'normal', due, i,
        iso(now - (10 - (i % 7)) * 86400000), status === 'done' ? iso(now - (2 + (i % 3)) * 86400000) : null, status === 'in_review' ? iso(now - 5 * 3600000) : null, num);
    });

    // time off: one taken last week, two waiting for a decision
    const ins = db.prepare('INSERT INTO leave_requests (user_id, kind, start_day, end_day, note, status, decided_by, decided_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)');
    const lastWeek = T.addDays(T.mondayOf(today), -5);   // last Wednesday
    ins.run(people[2].id, 'vacation', lastWeek, lastWeek, 'Family event', 'approved', ownerId || null, iso(now - 9 * 86400000), iso(now - 12 * 86400000));
    const nextFri = T.addDays(T.mondayOf(today), 11);
    ins.run(people[5].id, 'vacation', nextFri, nextFri, 'Long weekend', 'pending', null, null, iso(now - 26 * 3600000));
    ins.run(people[1].id, 'sick', T.addDays(today, 2), T.addDays(today, 2), 'Doctor’s appointment', 'pending', null, null, iso(now - 3 * 3600000));
    const off = new Set([`${people[2].id}|${lastWeek}`]);

    // the last two weeks of work, up to now
    const insE = db.prepare("INSERT INTO time_entries (user_id, project_id, started_at, ended_at, source) VALUES (?,?,?,?, 'timer')");
    const insP = db.prepare("INSERT INTO pauses (entry_id, user_id, started_at, ended_at, reason) VALUES (?,?,?,?, 'break')");
    const insI = db.prepare('INSERT INTO idle_periods (entry_id, user_id, started_at, ended_at) VALUES (?,?,?,?)');
    const insA = db.prepare('INSERT OR IGNORE INTO activity_slots (user_id, entry_id, slot_start, tracked_secs, active_secs, top_app) VALUES (?,?,?,?,?,?)');
    const insC = db.prepare('INSERT OR IGNORE INTO checkins (user_id, day, did, next, mood, tracked_secs, created_at) VALUES (?,?,?,?,?,?,?)');
    for (let back = 14; back >= 0; back--) {
      const day = T.addDays(today, -back);
      if (!workDays.includes(T.dow(day)) || holidays.has(day)) continue;
      people.forEach((p, k) => {
        if (off.has(`${p.id}|${day}`)) return;
        if (back > 0 && r() < 0.03) return;   // now and then someone is simply away
        const late = r() < p.late ? 12 + Math.floor(r() * 25) : 0;
        const s = shiftS + p.start + late + Math.floor(r() * 6) - 3;
        const e = shiftE + Math.floor(r() * 40) - 15;
        const ls = lunch + Math.floor(r() * 30), le = ls + 45 + Math.floor(r() * 20);
        const segs = [[s, ls], [le, e]];
        let worked = 0;
        const project = PROJECTS[p.team].id;
        for (const [a, b] of segs) {
          let from = at(day, a), to = at(day, b);
          if (from >= now) continue;
          to = Math.min(to, now - (2 + k) * MIN);
          if (to - from < 10 * MIN) continue;
          const eid = Number(insE.run(p.id, project, iso(from), iso(to)).lastInsertRowid);
          // a short break in the longer stretch, and a little idle time
          if (to - from > 150 * MIN && r() < 0.6) { const bs = from + Math.floor((to - from) * (0.4 + r() * 0.2)); insP.run(eid, p.id, iso(bs), iso(bs + (10 + Math.floor(r() * 8)) * MIN)); }
          if (r() < 0.5) { const is = from + Math.floor((to - from) * r() * 0.8); insI.run(eid, p.id, iso(is), iso(is + (5 + Math.floor(r() * 9)) * MIN)); }
          for (let t = Math.ceil(from / (10 * MIN)) * 10 * MIN; t + 10 * MIN <= to; t += 10 * MIN) {
            const act = Math.round(600 * (0.55 + r() * 0.42));
            insA.run(p.id, eid, iso(t), 600, act, null);
          }
          worked += (to - from) / 1000;
        }
        if (worked && back > 0 && r() < 0.75) {
          const [did, next] = DID[(k + back) % DID.length];
          insC.run(p.id, day, did, next, ['smooth', 'smooth', 'busy', 'smooth', 'rough'][Math.floor(r() * 5)], Math.round(worked), iso(at(day, shiftE)));
        }
      });
    }
    const keep = { ...made, at: iso(now) };
    ctx.saveSetting('demoSample', keep);
    db.exec('COMMIT');
    return keep;
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* none open */ } throw e; }
}

// Takes out everything the samples added. What the person did themselves stays.
function purge(app) {
  const { db, ctx } = app;
  const s = ctx.cfg.demoSample;
  if (!s || !Array.isArray(s.users)) return false;
  const ids = s.users.map(Number).filter(Boolean);
  const pids = (s.projects || []).map(Number).filter(Boolean);
  const list = (a) => a.map(() => '?').join(',') || 'NULL';
  const run = () => {
    if (ids.length) {
      db.prepare(`UPDATE leave_requests SET decided_by = NULL WHERE decided_by IN (${list(ids)})`).run(...ids);
      db.prepare(`DELETE FROM notifications WHERE actor_id IN (${list(ids)})`).run(...ids);
      db.prepare(`DELETE FROM users WHERE id IN (${list(ids)})`).run(...ids);   // their hours, breaks, check-ins and the rest go with them
    }
    if (pids.length) {
      // anything the owner tracked on a sample project stays, just without the project
      db.prepare(`UPDATE time_entries SET project_id = NULL WHERE project_id IN (${list(pids)})`).run(...pids);
      db.prepare(`DELETE FROM tasks WHERE project_id IN (${list(pids)})`).run(...pids);
      db.prepare(`DELETE FROM projects WHERE id IN (${list(pids)})`).run(...pids);
    }
    for (const t of (s.teams || []).map(Number).filter(Boolean)) {
      if (!db.prepare('SELECT 1 FROM users WHERE team_id = ?').get(t)) db.prepare('DELETE FROM teams WHERE id = ?').run(t);
    }
  };
  db.exec('BEGIN');
  try { run(); db.exec('COMMIT'); } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* none open */ }
    if (e.errcode !== 787) throw e;
    // Something the person made points at a sample (a chat with one of them, say): take the samples out
    // anyway, then the rows left pointing at nothing.
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.exec('BEGIN');
      run();
      for (let i = 0; i < 5; i++) {
        const bad = db.prepare('PRAGMA foreign_key_check').all();
        if (!bad.length) break;
        for (const b of bad) db.prepare(`DELETE FROM "${b.table}" WHERE rowid = ?`).run(b.rowid);
      }
      db.exec('COMMIT');
    } catch (e2) { try { db.exec('ROLLBACK'); } catch { /* none open */ } throw e2; } finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
  ctx.saveSetting('demoSample', null);
  return true;
}

module.exports = { seed, purge, SAMPLE_PEOPLE: PEOPLE.length };
