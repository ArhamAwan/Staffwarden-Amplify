'use strict';
const { need, int, str, optStr } = require('../lib/http');

// Work locations and remote work.
//
// A company can ask that timers run at a work location. "At a work location" is decided from two things
// only, and neither is ever stored as a place: the network the request arrives from (the office's own
// internet address, which needs no permission on anyone's computer), or an "I'm here" check from a browser
// that measured the distance to the location's pin. Staffwarden keeps inside or outside and for how long,
// never where someone was.
//
// Nobody is checked on a day they have approved remote work, and people who work remotely all the time are
// never checked. A remote request that is still waiting lets the person start; that time is marked
// "waiting" until someone answers.
module.exports = (ctx) => {
  const { db, cfg, route, calc, emit, audit, nowIso, clockNow, canSee, isManager, isHR, needOwner, visibleUsers, clientIp, T } = ctx;

  // ---------- networks ----------
  // An IPv6 address written out in full (eight groups), or null when it isn't one.
  function expand6(ip) {
    let s = String(ip).toLowerCase().split('%')[0];
    if (!/^[0-9a-f:.]+$/.test(s) || !s.includes(':')) return null;
    const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
    if (v4) { if (v4.slice(1).some((n) => Number(n) > 255)) return null; s = s.slice(0, v4.index) + ((Number(v4[1]) << 8) | Number(v4[2])).toString(16) + ':' + ((Number(v4[3]) << 8) | Number(v4[4])).toString(16); }
    const halves = s.split('::');
    if (halves.length > 2) return null;
    const head = halves[0] ? halves[0].split(':') : [], tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    const gap = halves.length === 2 ? 8 - head.length - tail.length : 0;
    if (gap < 0 || (halves.length === 1 && head.length !== 8)) return null;
    const all = [...head, ...Array(gap).fill('0'), ...tail];
    if (all.length !== 8 || all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
    return all.map((g) => g.replace(/^0+(?=.)/, ''));
  }
  const v4parts = (ip) => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip)); if (!m) return null; const p = m.slice(1).map(Number); return p.every((n) => n <= 255) ? p : null; };
  const v4num = (p) => ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
  // The network an address belongs to, as it is saved: the address itself for IPv4, and the first half
  // (the part an internet provider gives one site) for IPv6. Null for this computer itself, which would
  // mean the server cannot see where requests really come from.
  function netOf(ip) {
    let s = String(ip || '').trim().toLowerCase();
    if (s.startsWith('::ffff:') && v4parts(s.slice(7))) s = s.slice(7);
    const p = v4parts(s);
    if (p) return p[0] === 127 || p[0] === 0 ? null : p.join('.');
    const g = expand6(s);
    if (!g) return null;
    if (g.slice(0, 7).every((x) => x === '0') && (g[7] === '1' || g[7] === '0')) return null;
    return `${g.slice(0, 4).join(':')}::/64`;
  }
  // A network typed by the owner: an address, or an IPv4 range like 203.0.113.0/24.
  function parseNet(v) {
    const s = str(v, 'network', 60).toLowerCase();
    const cidr = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(s);
    if (cidr) {
      const p = v4parts(cidr[1]), bits = Number(cidr[2]);
      need(p && bits >= 16 && bits <= 32, 400, 'A range must look like 203.0.113.0/24, from /16 to /32');
      const mask = bits === 32 ? 0xffffffff : (~((1 << (32 - bits)) - 1)) >>> 0, base = (v4num(p) & mask) >>> 0;
      need(p[0] !== 127 && p[0] !== 0, 400, 'That address is this computer itself');
      return bits === 32 ? p.join('.') : `${[base >>> 24, (base >>> 16) & 255, (base >>> 8) & 255, base & 255].join('.')}/${bits}`;
    }
    const n = netOf(s.replace(/\/64$/, '').replace(/::$/, '::0'));
    need(n, 400, 'That is not a network address. It looks like 203.0.113.7');
    return n;
  }
  function netMatches(saved, ip) {
    const mine = netOf(ip);
    if (!mine) return false;
    if (saved === mine) return true;
    const cidr = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(saved), p = v4parts(mine);
    if (!cidr || !p) return false;
    const bits = Number(cidr[2]), mask = (~((1 << (32 - bits)) - 1)) >>> 0;
    return ((v4num(p) & mask) >>> 0) === ((v4num(v4parts(cidr[1])) & mask) >>> 0);
  }

  // If the web server in front of Staffwarden isn't set up to pass on the visitor's own address, every request
  // seems to come from Cloudflare. Saving one of those as "the office" would make people inside or outside at
  // random, so they are never offered or accepted as an office network.
  const CF4 = ['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22'];
  const CF6 = ['2400:cb00:', '2606:4700:', '2803:f800:', '2405:b500:', '2405:8100:', '2a06:98c0:', '2c0f:f248:'];
  const viaCdn = (net) => !!net && (net.includes(':') ? CF6.some((p) => net.startsWith(p)) : CF4.some((c) => netMatches(c, net.split('/')[0])));
  const CDN_TEXT = 'Staffwarden is seeing Cloudflare’s address here, not yours, so it can’t tell which network this is. Ask whoever runs the server to pass on visitors’ addresses (deploy/domain.sh does it).';

  // ---------- settings and locations ----------
  const mode = () => (['flag', 'block'].includes(cfg.geofenceMode) ? cfg.geofenceMode : 'off');
  const graceMin = () => Math.max(0, Number(cfg.geofenceGraceMin ?? 10));
  const cap = () => Math.max(0, Number(cfg.remoteDaysPerMonth ?? 4));   // 0: no limit
  const nets = (l) => { try { const v = JSON.parse(l.networks || '[]'); return Array.isArray(v) ? v.filter((n) => n && typeof n.net === 'string') : []; } catch { return []; } };
  const locations = () => db.prepare('SELECT * FROM work_locations ORDER BY id').all();
  const hasPin = (l) => l.lat != null && l.lng != null;
  // a location people can actually be found at: it has an office network, or a pin to measure from
  const usable = (l) => nets(l).length > 0 || hasPin(l);
  const nameOf = (id) => (id ? (db.prepare('SELECT name FROM users WHERE id = ?').get(id) || {}).name || null : null);
  const metres = (aLat, aLng, bLat, bLng) => {
    const R = 6371000, r = (d) => d * Math.PI / 180, dLat = r(bLat - aLat), dLng = r(bLng - aLng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  };
  const locOut = (l, full) => ({ id: l.id, name: l.name, address: l.address || null, radius_m: l.radius_m, has_pin: hasPin(l), has_network: nets(l).length > 0,
    ...(full ? { lat: l.lat, lng: l.lng, networks: nets(l).map((n) => ({ net: n.net, label: n.label || null, added_at: n.added_at || null })) } : {}) });

  // ---------- where someone is, right now ----------
  const today = (u) => calc.todayOf(u);
  const dayOfEntry = (u, e) => T.localDay(Date.parse(e.started_at), calc.dayTz(u));
  const remoteDay = (uid, day, status) => db.prepare(`SELECT r.* FROM remote_days d JOIN remote_requests r ON r.id = d.request_id
    WHERE d.user_id = ? AND d.day = ? AND r.status = ? ORDER BY r.id DESC LIMIT 1`).get(uid, day, status);
  const livePass = (uid) => db.prepare('SELECT p.*, l.name FROM loc_passes p JOIN work_locations l ON l.id = p.location_id WHERE p.user_id = ? AND p.expires_at > ? ORDER BY p.id DESC LIMIT 1').get(uid, nowIso());
  // off: nobody is checked. remote_worker, remote_day: this person isn't checked. inside, outside: checked.
  // waiting: outside, with a remote request for today that nobody has answered yet.
  function locate(user, ip) {
    if (mode() === 'off') return { state: 'off' };
    if (user.work_mode === 'remote') return { state: 'remote_worker' };
    const day = today(user);
    const ok = remoteDay(user.id, day, 'approved');
    if (ok) return { state: 'remote_day', by: nameOf(ok.decided_by), request_id: ok.id };
    for (const l of locations()) if (nets(l).some((n) => netMatches(n.net, ip))) return { state: 'inside', place: l.name, via: 'network' };
    const pass = livePass(user.id);
    if (pass) return { state: 'inside', place: pass.name, via: 'check' };
    const wait = remoteDay(user.id, day, 'pending');
    if (wait) return { state: 'waiting', request_id: wait.id };
    return { state: 'outside' };
  }
  // what each person's computer last said, for the people who manage them; kept in memory only
  const lastSeen = new Map();   // user id -> { state, place, at }
  const firstOut = new Map();   // user id -> when they were first seen outside in this stretch
  // an address several different people are outside from is probably the office's new address
  const outNets = new Map();    // net -> Map(user id -> when)
  function remember(user, loc, ip) {
    lastSeen.set(user.id, { state: loc.state, place: loc.place || null, via: loc.via || null, at: clockNow() });
    if (loc.state !== 'outside' && loc.state !== 'waiting') return;
    const net = netOf(ip);
    if (!net) return;
    if (!outNets.has(net)) outNets.set(net, new Map());
    outNets.get(net).set(user.id, clockNow());
    if (outNets.size > 2000) outNets.delete(outNets.keys().next().value);
  }
  function suggestions() {
    const cut = clockNow() - 24 * 3600000, out = [];
    for (const [net, who] of outNets) {
      for (const [id, at] of who) if (at < cut) who.delete(id);
      if (!who.size) { outNets.delete(net); continue; }
      if (who.size >= 3) out.push({ net, people: who.size });
    }
    return out.sort((a, b) => b.people - a.people).slice(0, 3);
  }

  const openEntry = (uid) => db.prepare('SELECT * FROM time_entries WHERE user_id = ? AND ended_at IS NULL').get(uid);
  const openSpan = (entryId) => db.prepare('SELECT * FROM loc_spans WHERE entry_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1').get(entryId);
  const managersOf = (uid) => ctx.managersOf(uid);
  const blockedText = () => `You’re not at a work location, so the timer can’t start here. Working from somewhere else today? Open Staffwarden in your browser, go to Remote work and send a request: you can start as soon as it’s sent.${locations().some(hasPin) ? ' At the office on a different network? Press “I’m at the office” on that page.' : ''}`;

  // Called before a timer starts. In "stop the timer" mode an outside start is refused, with what to do next.
  function onStart(user, req) {
    const ip = clientIp(req), loc = locate(user, ip);
    remember(user, loc, ip);
    need(!(loc.state === 'outside' && mode() === 'block'), 403, blockedText());
    return loc;
  }
  // Called once the session exists: time that starts outside (or while a request waits) is marked from its first second.
  function afterStart(user, entryId, loc, startedAt) {
    firstOut.delete(user.id);
    if (!loc || (loc.state !== 'outside' && loc.state !== 'waiting')) return;
    const state = loc.state === 'waiting' ? 'held' : 'outside';
    db.prepare('INSERT INTO loc_spans (entry_id, user_id, state, started_at, told) VALUES (?,?,?,?,1)').run(entryId, user.id, state, startedAt);
    if (state === 'outside') ctx.notify.notify(managersOf(user.id), { kind: 'location_alert', title: `${user.name} started working outside a work location`, body: 'The time is marked Outside on their day.', link: '#/remote', actor: user });
    emit('geofence', user.id);
  }
  // Called on every "still here" from the desktop app while a session is open.
  function onPing(user, req) {
    if (mode() === 'off') return { state: 'off', place: null };
    const ip = clientIp(req), loc = locate(user, ip);
    remember(user, loc, ip);
    const e = openEntry(user.id);
    if (!e) { firstOut.delete(user.id); return brief(loc); }
    const now = clockNow();
    const paused = db.prepare('SELECT 1 FROM pauses WHERE entry_id = ? AND ended_at IS NULL').get(e.id);
    const want = loc.state === 'outside' ? 'outside' : loc.state === 'waiting' ? 'held' : null;
    const open = openSpan(e.id);
    if (open && open.state !== want) { db.prepare('UPDATE loc_spans SET ended_at = ? WHERE id = ?').run(T.iso(Math.max(now, Date.parse(open.started_at))), open.id); emit('geofence', user.id); }
    if (!want || paused) { if (!want) firstOut.delete(user.id); return brief(loc); }
    if (open && open.state === want) return brief(loc);
    if (want === 'held') {
      db.prepare('INSERT INTO loc_spans (entry_id, user_id, state, started_at, told) VALUES (?,?,?,?,1)').run(e.id, user.id, 'held', T.iso(now));
      firstOut.delete(user.id); emit('geofence', user.id);
      return brief(loc);
    }
    // outside: a short trip (within the grace time) leaves no mark; a longer one is marked from when it began
    const first = firstOut.get(user.id) ?? now;
    firstOut.set(user.id, first);
    const left = first + graceMin() * 60000 - now;
    if (left > 0) return { ...brief(loc), marks_in_secs: Math.ceil(left / 1000) };
    const from = Math.max(first, Date.parse(e.started_at));
    db.prepare('INSERT INTO loc_spans (entry_id, user_id, state, started_at, told) VALUES (?,?,?,?,1)').run(e.id, user.id, 'outside', T.iso(from));
    ctx.notify.notify(user.id, { kind: 'location_outside', title: 'You’ve left your work location', body: 'Your time is being marked Outside. Back soon? It stops by itself when you return. Working elsewhere for the rest of today? Send a remote work request.', link: '#/remote' });
    // a session with several trips out tells the managers about the first one only
    if (db.prepare("SELECT COUNT(*) n FROM loc_spans WHERE entry_id = ? AND state = 'outside'").get(e.id).n === 1) ctx.notify.notify(managersOf(user.id), { kind: 'location_alert', title: `${user.name} left their work location`, body: `Outside for more than ${graceMin()} minutes with the timer running. The time is marked Outside.`, link: '#/remote', actor: user });
    emit('geofence', user.id);
    return brief(loc);
  }
  const brief = (loc) => ({ state: loc.state, place: loc.place || null });
  // Where someone is for a check-in, whether or not the timer's location checking is on: remote workers and
  // approved remote days anywhere, else a work location's network or a live "I'm at the office". 'none' when
  // the company has no usable location set up (then a check-in can't be tied to one).
  function where(user, ip) {
    if (user.work_mode === 'remote') return { state: 'remote_worker' };
    const ok = remoteDay(user.id, today(user), 'approved');
    if (ok) return { state: 'remote_day', by: nameOf(ok.decided_by) };
    const ls = locations().filter(usable);
    if (!ls.length) return { state: 'none' };
    for (const l of ls) if (nets(l).some((n) => netMatches(n.net, ip))) return { state: 'inside', place: l.name, via: 'network' };
    const pass = livePass(user.id);
    if (pass) return { state: 'inside', place: pass.name, via: 'check' };
    return { state: 'outside', place: ls[0].name, pin: ls.some(hasPin), waiting: !!remoteDay(user.id, today(user), 'pending') };
  }
  ctx.geofence = { onStart, afterStart, onPing, locate: (u, req) => locate(u, clientIp(req)), where: (u, req) => where(u, clientIp(req)), netOf, netMatches };

  // Seconds of a marked stretch that were actually worked (breaks inside it don't count).
  function spanSecs(s, e) {
    const now = clockNow(), end = Math.min(s.ended_at ? Date.parse(s.ended_at) : now, e.ended_at ? Date.parse(e.ended_at) : now), start = Date.parse(s.started_at);
    if (end <= start) return 0;
    let ms = end - start;
    for (const p of db.prepare("SELECT started_at, ended_at FROM pauses WHERE entry_id = ? AND reason NOT IN ('away', 'idle')").all(e.id)) {
      const a = Math.max(start, Date.parse(p.started_at)), b = Math.min(end, p.ended_at ? Date.parse(p.ended_at) : now);
      if (b > a) ms -= b - a;
    }
    return Math.max(0, Math.round(ms / 1000));
  }
  // What was marked on one person's work day.
  function marked(u, day) {
    const [from, to] = T.dayWindow(day, calc.dayTz(u, day));
    const rows = db.prepare(`SELECT s.*, e.started_at AS e_start, e.ended_at AS e_end FROM loc_spans s JOIN time_entries e ON e.id = s.entry_id
      WHERE s.user_id = ? AND e.started_at >= ? AND e.started_at < ?`).all(u.id, T.iso(from), T.iso(to));
    let outside = 0, held = 0;
    for (const s of rows) { const secs = spanSecs(s, { id: s.entry_id, ended_at: s.e_end }); if (s.state === 'held') held += secs; else outside += secs; }
    return { outside_secs: outside, waiting_secs: held };
  }
  // The stretches on these days stop being marked (remote work was approved) or become Outside (it wasn't).
  function settle(u, days, to) {
    const set = new Set(days);
    const rows = db.prepare(`SELECT s.id, s.state, e.started_at FROM loc_spans s JOIN time_entries e ON e.id = s.entry_id WHERE s.user_id = ? AND e.started_at >= ?`)
      .all(u.id, T.iso(clockNow() - 62 * 86400000));
    for (const s of rows) {
      if (!set.has(T.localDay(Date.parse(s.started_at), calc.dayTz(u)))) continue;
      if (to === 'clear') db.prepare('DELETE FROM loc_spans WHERE id = ?').run(s.id);
      else if (s.state === 'held') db.prepare("UPDATE loc_spans SET state = 'outside' WHERE id = ?").run(s.id);
    }
  }

  // ---------- my own status ----------
  function statusOf(user, req) {
    const loc = locate(user, clientIp(req));
    const e = openEntry(user.id), day = today(user);
    return { mode: mode(), grace_min: graceMin(), ...loc, working: !!e, ...marked(user, day), day,
      can_check: locations().some(hasPin), places: locations().filter(usable).map((l) => ({ id: l.id, name: l.name, has_pin: hasPin(l) })),
      remote_worker: user.work_mode === 'remote', cap: cap() };
  }
  route('GET', '/api/geofence/status', ({ user, req }) => statusOf(user, req));

  // "I'm at the office": the browser measured where it is; only the answer (inside which location, or not) is kept.
  const CHECK_HOURS = 16;
  route('POST', '/api/geofence/check', ({ user, body, req }) => {
    need(mode() !== 'off', 409, 'Locations aren’t being checked');
    const lat = Number(body.lat), lng = Number(body.lng), acc = Number(body.accuracy);
    need(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180, 400, 'No location came with that. Allow location for Staffwarden in your browser and try again.');
    need(Number.isFinite(acc) && acc >= 0, 400, 'No location came with that. Allow location for Staffwarden in your browser and try again.');
    need(acc <= 1000, 409, `Your device only knows where it is to within ${Math.round(acc / 100) / 10} km, which is too rough to tell. Turn on Wi-Fi (it helps even without connecting), or try from your phone.`);
    const pins = locations().filter(hasPin);
    need(pins.length, 409, 'No work location has a pin yet, so this check isn’t available');
    let best = null;
    for (const l of pins) { const d = metres(lat, lng, l.lat, l.lng); if (!best || d - l.radius_m < best.d - best.l.radius_m) best = { l, d }; }
    // the device's own uncertainty counts in the person's favour, up to 150 m
    const inside = best.d <= best.l.radius_m + Math.min(acc, 150);
    if (!inside) {
      audit(user, 'geofence.check_outside', user.id, `Not at ${best.l.name}`);
      return { inside: false, place: best.l.name, away_m: Math.max(0, Math.round((best.d - best.l.radius_m) / 10) * 10), ...statusOf(user, req) };
    }
    db.prepare('DELETE FROM loc_passes WHERE user_id = ?').run(user.id);
    db.prepare('INSERT INTO loc_passes (user_id, location_id, at, expires_at) VALUES (?,?,?,?)').run(user.id, best.l.id, nowIso(), T.iso(clockNow() + CHECK_HOURS * 3600000));
    audit(user, 'geofence.check_inside', user.id, `At ${best.l.name}`);
    firstOut.delete(user.id);
    emit('geofence', user.id);
    return { inside: true, place: best.l.name, ...statusOf(user, req) };
  });

  // ---------- the company's locations (the owner sets them; managers can look) ----------
  route('GET', '/api/geofence/locations', ({ user, req }) => {
    need(isManager(user), 403, 'Not allowed');
    const own = user.role === 'owner', seen = netOf(clientIp(req)), mine = viaCdn(seen) ? null : seen;
    const locs = locations();
    return { mode: mode(), grace_min: graceMin(), cap: cap(), locations: locs.map((l) => locOut(l, own)),
      ...(own ? { my_network: mine, my_network_known: !!mine && locs.some((l) => nets(l).some((n) => netMatches(n.net, clientIp(req)))),
        network_hidden: viaCdn(seen),
        suggestions: suggestions().filter((s) => !viaCdn(s.net) && !locs.some((l) => nets(l).some((n) => n.net === s.net))) } : {}) };
  });
  const coord = (v, name, max) => { if (v == null || v === '') return null; const n = Number(v); need(Number.isFinite(n) && Math.abs(n) <= max, 400, `${name} must be a number between -${max} and ${max}`); return Math.round(n * 1e6) / 1e6; };
  function readLoc(body, cur = {}) {
    const name = body.name !== undefined ? str(body.name, 'A name for the location', 60) : cur.name;
    const address = body.address !== undefined ? optStr(body.address, 'address', 200) : cur.address || null;
    const lat = body.lat !== undefined ? coord(body.lat, 'Latitude', 90) : cur.lat ?? null, lng = body.lng !== undefined ? coord(body.lng, 'Longitude', 180) : cur.lng ?? null;
    need((lat == null) === (lng == null), 400, 'Give the pin both a latitude and a longitude, or neither');
    const radius = body.radius_m !== undefined ? int(Number(body.radius_m), 'radius_m', 50, 2000) : cur.radius_m ?? 200;
    return { name, address, lat, lng, radius };
  }
  const myNet = (req) => { const n = netOf(clientIp(req)); need(n, 409, 'Staffwarden can’t see which network you’re on from here. Type the office’s address instead.'); need(!viaCdn(n), 409, CDN_TEXT); return n; };
  route('POST', '/api/geofence/locations', ({ user, body, req }) => {
    needOwner(user);
    need(locations().length < 50, 409, 'That is the most locations a company can have');
    const v = readLoc(body);
    need(!locations().some((l) => l.name.toLowerCase() === v.name.toLowerCase()), 409, 'There is already a location with that name');
    const list = body.add_my_network ? [{ net: myNet(req), label: 'Added from the office', added_at: nowIso() }] : [];
    const id = Number(db.prepare('INSERT INTO work_locations (name, address, lat, lng, radius_m, networks, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(v.name, v.address, v.lat, v.lng, v.radius, JSON.stringify(list), nowIso()).lastInsertRowid);
    audit(user, 'geofence.location_added', null, v.name);
    emit('geofence');
    return locOut(db.prepare('SELECT * FROM work_locations WHERE id = ?').get(id), true);
  });
  const oneLoc = (id) => { const l = db.prepare('SELECT * FROM work_locations WHERE id = ?').get(Number(id)); need(l, 404, 'Location not found'); return l; };
  // with checking on, there must always be somewhere people can be found
  const stillUsable = (after) => need(mode() === 'off' || after.some(usable), 409, 'Location checking is on, so at least one location needs an office network or a pin. Turn checking off first, or add another.');
  route('PATCH', '/api/geofence/locations/:id', ({ user, params, body }) => {
    needOwner(user);
    const l = oneLoc(params.id), v = readLoc(body, l);
    need(!locations().some((x) => x.id !== l.id && x.name.toLowerCase() === v.name.toLowerCase()), 409, 'There is already a location with that name');
    stillUsable(locations().map((x) => (x.id === l.id ? { ...x, lat: v.lat, lng: v.lng } : x)));
    db.prepare('UPDATE work_locations SET name = ?, address = ?, lat = ?, lng = ?, radius_m = ? WHERE id = ?').run(v.name, v.address, v.lat, v.lng, v.radius, l.id);
    audit(user, 'geofence.location_changed', null, `${v.name}: ${v.radius} m${v.lat != null ? ', pin set' : ', no pin'}`);
    emit('geofence');
    return locOut(oneLoc(l.id), true);
  });
  route('DELETE', '/api/geofence/locations/:id', ({ user, params }) => {
    needOwner(user);
    const l = oneLoc(params.id);
    stillUsable(locations().filter((x) => x.id !== l.id));
    db.prepare('DELETE FROM work_locations WHERE id = ?').run(l.id);
    db.prepare('DELETE FROM loc_passes WHERE location_id = ?').run(l.id);
    audit(user, 'geofence.location_removed', null, l.name);
    emit('geofence');
    return { ok: true };
  });
  route('POST', '/api/geofence/locations/:id/networks', ({ user, params, body, req }) => {
    needOwner(user);
    const l = oneLoc(params.id), list = nets(l);
    const net = body.mine ? myNet(req) : parseNet(body.net);
    need(!viaCdn(net), 409, CDN_TEXT);
    need(list.length < 20, 409, 'A location can have up to 20 networks');
    need(!list.some((n) => n.net === net), 409, 'That network is already on this location');
    list.push({ net, label: optStr(body.label, 'label', 60) || (body.mine ? 'Added from the office' : null), added_at: nowIso() });
    db.prepare('UPDATE work_locations SET networks = ? WHERE id = ?').run(JSON.stringify(list), l.id);
    audit(user, 'geofence.network_added', null, `${l.name}: ${net}`);
    emit('geofence');
    return locOut(oneLoc(l.id), true);
  });
  route('DELETE', '/api/geofence/locations/:id/networks', ({ user, params, query }) => {
    needOwner(user);
    const l = oneLoc(params.id), net = String(query.get('net') || ''), list = nets(l);
    need(list.some((n) => n.net === net), 404, 'That network isn’t on this location');
    const left = list.filter((n) => n.net !== net);
    stillUsable(locations().map((x) => (x.id === l.id ? { ...x, networks: JSON.stringify(left) } : x)));
    db.prepare('UPDATE work_locations SET networks = ? WHERE id = ?').run(JSON.stringify(left), l.id);
    audit(user, 'geofence.network_removed', null, `${l.name}: ${net}`);
    emit('geofence');
    return locOut(oneLoc(l.id), true);
  });
  // turning checking on needs somewhere to check against (routes/admin.js asks before saving the setting)
  ctx.geofenceReady = () => locations().some(usable);
  // checking was switched off: whatever is being marked right now ends here
  ctx.geofenceStopped = () => { db.prepare('UPDATE loc_spans SET ended_at = ? WHERE ended_at IS NULL').run(nowIso()); firstOut.clear(); lastSeen.clear(); outNets.clear(); emit('geofence'); };

  // ---------- who is checked today (for the people who manage them) ----------
  route('GET', '/api/geofence/today', ({ user }) => {
    need(isManager(user), 403, 'Not allowed');
    const stale = clockNow() - 3 * 60000;
    return visibleUsers(user).filter((u) => u.active && u.kind !== 'client').map((u) => {
      const day = today(u), e = openEntry(u.id), seen = lastSeen.get(u.id);
      const ok = remoteDay(u.id, day, 'approved'), wait = ok ? null : remoteDay(u.id, day, 'pending');
      const state = mode() === 'off' ? 'off' : u.work_mode === 'remote' ? 'remote_worker' : ok ? 'remote_day' : wait ? 'waiting'
        : e && seen && seen.at >= stale && (seen.state === 'inside' || seen.state === 'outside') ? seen.state : e ? 'unknown' : 'not_working';
      const mayChange = u.id !== user.id ? (user.role === 'owner' ? (u.role !== 'owner' && !u.is_dev) || ctx.isRealOwner(user) : u.role === 'employee' && !u.is_dev) : ctx.isRealOwner(user);
      return { user_id: u.id, name: u.name, team_id: u.team_id || null, role: u.role, remote_worker: u.work_mode === 'remote', can_change: mayChange, state, working: !!e,
        place: state === 'inside' && seen ? seen.place : null, via: state === 'inside' && seen ? seen.via : null, by: ok ? nameOf(ok.decided_by) : null, ...marked(u, day) };
    });
  });
  // someone who works remotely all the time is never checked
  route('PUT', '/api/geofence/remote-worker', ({ user, body }) => {
    need(isManager(user), 403, 'Not allowed');
    const t = db.prepare('SELECT * FROM users WHERE id = ?').get(int(body.user_id, 'user_id', 1, 1e9));
    need(t && canSee(user, t.id), 404, 'User not found');
    need(t.id !== user.id || ctx.isRealOwner(user), 403, 'Someone else decides whether you work remotely');
    // the same people a manager may not change elsewhere: the owner, other managers, and a developer account
    need(t.role !== 'owner' || ctx.isRealOwner(user), 403, 'Only the owner can change the owner');
    need(user.role === 'owner' || t.role === 'employee', 403, 'Only the owner can change managers');
    need(!t.is_dev || ctx.isRealOwner(user), 403, 'Only the owner can change a developer account');
    const remote = !!body.remote;
    if ((t.work_mode === 'remote') === remote) return { ok: true, remote_worker: remote };
    // they are told what changed for them, like any other change to how they are tracked
    ctx.changes.track([t], user, () => db.prepare('UPDATE users SET work_mode = ? WHERE id = ?').run(remote ? 'remote' : 'office', t.id));
    audit(user, remote ? 'geofence.remote_worker_on' : 'geofence.remote_worker_off', t.id, remote ? 'Works remotely: location is never checked' : 'Works from a work location again');
    emit('geofence', t.id);
    return { ok: true, remote_worker: remote };
  });

  // ---------- remote work requests ----------
  const owners = () => db.prepare("SELECT id FROM users WHERE active = 1 AND role = 'owner'").all().map((o) => o.id);
  // may this person answer that person's request? The owner, their managers, and HR. Nobody answers their own.
  const canDecide = (user, targetId) => (targetId === user.id ? ctx.isRealOwner(user) : user.role === 'owner' || (user.role === 'manager' && canSee(user, targetId)) || isHR(user));
  const deciders = (targetId) => [...new Set([...owners(), ...managersOf(targetId), ...db.prepare('SELECT id FROM users WHERE active = 1 AND hr = 1').all().map((h) => h.id)])].filter((id) => id !== targetId);
  const daysOf = (id) => db.prepare('SELECT day FROM remote_days WHERE request_id = ? ORDER BY day').all(id).map((d) => d.day);
  const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthName = (m) => MON[Number(m.slice(5, 7)) - 1];
  // remote days a person has in a month: approved, and (when asked) still waiting
  const usedIn = (uid, month, { pending = false, except = null } = {}) => db.prepare(`SELECT COUNT(*) n FROM remote_days d JOIN remote_requests r ON r.id = d.request_id
    WHERE d.user_id = ? AND d.day LIKE ? AND r.status IN (${pending ? "'approved','pending'" : "'approved'"}) AND r.id != ?`).get(uid, `${month}-%`, except ?? 0).n;
  const span = (days) => {
    if (days.length === 1) return ctx.fmt().human(days[0]);
    const run = days.every((d, i) => i === 0 || T.daysBetween(days[i - 1], d) === 1);
    return run ? `${ctx.fmt().human(days[0])} to ${ctx.fmt().human(days[days.length - 1])}` : days.map((d) => ctx.fmt().human(d)).join(', ');
  };
  function out(r, viewer) {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(r.user_id), days = daysOf(r.id), day = u ? today(u) : null;
    const months = [...new Set(days.map((d) => d.slice(0, 7)))].map((m) => {
      const asked = days.filter((d) => d.startsWith(m)).length, others = usedIn(r.user_id, m, { pending: true, except: r.id });
      return { month: m, name: monthName(m), asked, others, cap: cap(), over: cap() > 0 && asked + others > cap() };
    });
    const e = u && r.status === 'pending' ? openEntry(u.id) : null;
    const held = e ? db.prepare("SELECT started_at FROM loc_spans WHERE entry_id = ? AND state = 'held' ORDER BY id LIMIT 1").get(e.id) : null;
    return { id: r.id, user_id: r.user_id, user_name: u ? u.name : 'Someone', days, place: r.place || null, reason: r.reason, status: r.status,
      decided_by: nameOf(r.decided_by), decided_by_id: r.decided_by || null, decided_at: r.decided_at, decision_note: r.decision_note || null, created_at: r.created_at,
      cancelled_by: nameOf(r.cancelled_by), cancelled_by_id: r.cancelled_by || null, cancelled_at: r.cancelled_at || null, cancel_note: r.cancel_note || null,
      months, over_cap: months.some((m) => m.over), includes_today: !!day && days.includes(day), working_since: held ? held.started_at : null,
      can_decide: !!viewer && r.status === 'pending' && canDecide(viewer, r.user_id),
      can_cancel: !!viewer && ['pending', 'approved'].includes(r.status) && !!day && days.some((d) => d >= day) && (r.user_id === viewer.id || canDecide(viewer, r.user_id)) };
  }
  // everyone a person may see requests of: their own; a manager's people; all for HR and the owner
  const reach = (user) => (isHR(user) ? db.prepare('SELECT * FROM users ORDER BY name').all() : isManager(user) ? visibleUsers(user, { includeInactive: true }) : [user]);

  route('GET', '/api/remote', ({ user, query }) => {
    const ids = reach(user).map((u) => u.id);
    const where = [`user_id IN (${ids.map(() => '?').join(',')})`], args = [...ids];
    if (query.get('status')) { where.push('status = ?'); args.push(query.get('status')); }
    return db.prepare(`SELECT * FROM remote_requests WHERE ${where.join(' AND ')} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 500`).all(...args).map((r) => out(r, user));
  });

  // who is remote on which days, for the team to see: days only, never the reasons
  route('GET', '/api/remote/week', ({ user, query }) => {
    const from = T.isDay(query.get('from')) ? query.get('from') : ctx.fmt().weekStart(today(user)), to = T.addDays(from, 6);
    let people;
    if (isHR(user) || isManager(user)) people = reach(user).filter((u) => u.active);
    else if (cfg.teamVisibility === 'off') people = [user];
    else if (cfg.teamVisibility === 'team') people = db.prepare('SELECT * FROM users WHERE active = 1 AND (id = ? OR (team_id IS NOT NULL AND team_id = ?)) ORDER BY name').all(user.id, user.team_id);
    else people = db.prepare('SELECT * FROM users WHERE active = 1 ORDER BY name').all();
    people = people.filter((u) => u.kind !== 'client');
    const rows = people.length ? db.prepare(`SELECT d.user_id, d.day, r.status FROM remote_days d JOIN remote_requests r ON r.id = d.request_id
      WHERE d.day >= ? AND d.day <= ? AND r.status IN ('approved','pending') AND d.user_id IN (${people.map(() => '?').join(',')})`).all(from, to, ...people.map((u) => u.id)) : [];
    const mine = new Set(reach(user).map((u) => u.id));
    return { from, to, days: T.eachDay(from, to), today: today(user), people: people.map((u) => {
      const wd = calc.workDaySet(u);
      return { user_id: u.id, name: u.name, remote_worker: u.work_mode === 'remote', work_days: [...wd],
        // a request that is still waiting is only shown to the person and to those who can answer it
        days: Object.fromEntries(rows.filter((x) => x.user_id === u.id && (x.status === 'approved' || mine.has(u.id))).map((x) => [x.day, x.status === 'approved' ? 'remote' : 'asked'])) };
    }) };
  });

  function whoFor(user, id) {
    if (id == null || Number(id) === user.id) return user;
    const t = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
    need(t && t.active && (canSee(user, t.id) || isHR(user)) && canDecide(user, t.id), 404, 'User not found');
    return t;
  }
  // what a request would mean, before it is sent
  function weigh(target, body, exceptId = null) {
    need(Array.isArray(body.days) && body.days.length > 0, 400, 'Pick at least one day');
    need(body.days.length <= 31, 400, 'A request can cover up to 31 days');
    const first = today(target), last = T.addDays(first, 60);
    const asked = [...new Set(body.days)].sort();
    for (const d of asked) need(T.isDay(d), 400, 'Days must look like 2026-11-25');
    need(asked[0] >= first, 400, 'Remote work can only be asked for today or later');
    need(asked[asked.length - 1] <= last, 400, 'Remote work can be asked for up to 60 days ahead');
    const wd = calc.workDaySet(target);
    const hol = new Set(db.prepare('SELECT day FROM holidays WHERE day >= ? AND day <= ?').all(asked[0], asked[asked.length - 1]).map((h) => h.day));
    const days = asked.filter((d) => wd.has(T.dow(d)) && !hol.has(d)), skipped = asked.filter((d) => !days.includes(d));
    const taken = days.filter((d) => db.prepare(`SELECT 1 FROM remote_days x JOIN remote_requests r ON r.id = x.request_id WHERE x.user_id = ? AND x.day = ? AND r.status IN ('pending','approved') AND r.id != ?`).get(target.id, d, exceptId ?? 0));
    // a day someone already said no to is not asked for again (otherwise a request a day would start the timer anyway)
    const refused = days.map((d) => db.prepare(`SELECT r.decided_by FROM remote_days x JOIN remote_requests r ON r.id = x.request_id WHERE x.user_id = ? AND x.day = ? AND r.status = 'denied' ORDER BY r.id DESC LIMIT 1`).get(target.id, d)).map((r, i) => (r ? { day: days[i], by: nameOf(r.decided_by) } : null)).filter(Boolean);
    const months = [...new Set(days.map((d) => d.slice(0, 7)))].map((m) => {
      const n = days.filter((d) => d.startsWith(m)).length, used = usedIn(target.id, m, { pending: true, except: exceptId });
      return { month: m, name: monthName(m), asked: n, used, cap: cap(), over: cap() > 0 && n + used > cap() };
    });
    const next = (() => { let d = T.addDays(days[days.length - 1] || first, 1); for (let i = 0; i < 14 && !(wd.has(T.dow(d)) && !db.prepare('SELECT 1 FROM holidays WHERE day = ?').get(d)); i++) d = T.addDays(d, 1); return d; })();
    return { days, skipped, taken, months, over_cap: months.some((m) => m.over), cap: cap(), checked_again: next, includes_today: days.includes(first), today: first,
      refused,
      problem: !days.length ? 'Those are all days off, so there is nothing to ask for.' : taken.length ? `There is already a remote work request for ${span(taken)}.` : null };
  }
  route('POST', '/api/remote/check', ({ user, body }) => weigh(whoFor(user, body.user_id), body));

  route('POST', '/api/remote', ({ user, body }) => {
    const target = whoFor(user, body.user_id);
    need(target.work_mode !== 'remote', 409, target.id === user.id ? 'You work remotely already, so your location is never checked. There is nothing to ask for.' : `${target.name} works remotely already`);
    const w = weigh(target, body);
    need(!w.problem, w.taken.length ? 409 : 400, w.problem || '');
    need(target.id !== user.id || !w.refused.length || ctx.isRealOwner(user), 409, w.refused.length ? `${w.refused[0].by || 'Someone'} already declined remote work for ${span(w.refused.map((x) => x.day))}. Talk to them if something has changed; they can record it for you.` : '');
    const reason = optStr(body.reason, 'reason', 500);
    need(reason && reason.length >= 3, 400, 'Give a reason, so the person deciding knows why');
    const place = optStr(body.place, 'place', 60);
    // The owner's own, and a request someone who decides records for another person, needs no approval.
    const auto = target.id !== user.id ? canDecide(user, target.id) : ctx.isRealOwner(user);
    const id = Number(db.prepare('INSERT INTO remote_requests (user_id, place, reason, status, decided_by, decided_at, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)')
      .run(target.id, place, reason, auto ? 'approved' : 'pending', auto ? user.id : null, auto ? nowIso() : null, nowIso(), user.id).lastInsertRowid);
    const ins = db.prepare('INSERT INTO remote_days (request_id, user_id, day) VALUES (?,?,?)');
    for (const d of w.days) ins.run(id, target.id, d);
    if (auto) settle(target, w.days, 'clear');
    audit(user, auto ? 'remote.recorded' : 'remote.requested', target.id, `${span(w.days)}${place ? `, ${place}` : ''}`);
    const what = `${span(w.days)}${place ? `, from ${place.toLowerCase()}` : ''}: ${reason.slice(0, 120)}`;
    if (!auto) ctx.notify.notify(deciders(target.id).filter((x) => x !== user.id), { kind: 'remote_request', title: `${target.name} asked to work remotely`, body: what, link: '#/remote', actor: user });
    else if (target.id !== user.id) ctx.notify.notify(target.id, { kind: 'remote_decision', title: `${user.name} recorded remote work for you`, body: `${span(w.days)}. Your location isn’t checked on ${w.days.length === 1 ? 'that day' : 'those days'}.`, link: '#/remote', actor: user });
    emit('remote', target.id);
    return out(db.prepare('SELECT * FROM remote_requests WHERE id = ?').get(id), user);
  });

  const oneReq = (user, id) => {
    const r = db.prepare('SELECT * FROM remote_requests WHERE id = ?').get(Number(id));
    need(r && (r.user_id === user.id || canSee(user, r.user_id) || isHR(user)), 404, 'Request not found');
    return r;
  };
  route('POST', '/api/remote/:id/decision', ({ user, params, body }) => {
    const r = oneReq(user, params.id);
    need(canDecide(user, r.user_id), 403, r.user_id === user.id ? 'Someone else answers your own request' : 'Only their manager, HR or the owner answers this request');
    need(r.status === 'pending', 409, `That request has already been ${r.status === 'denied' ? 'declined' : r.status}${r.decided_by ? ` by ${nameOf(r.decided_by)}` : ''}`);
    const approve = !!body.approve, note = optStr(body.note, 'note', 500);
    need(approve || (note && note.length >= 3), 400, 'Say why you’re declining. They see it, so they know what to do next.');
    const t = db.prepare('SELECT * FROM users WHERE id = ?').get(r.user_id), days = daysOf(r.id);
    db.prepare('UPDATE remote_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?').run(approve ? 'approved' : 'denied', user.id, nowIso(), note, r.id);
    settle(t, days, approve ? 'clear' : 'outside');
    audit(user, approve ? 'remote.approved' : 'remote.declined', r.user_id, `${span(days)}${note ? `: ${note}` : ''}`);
    ctx.notify.notify(r.user_id, { kind: 'remote_decision', title: `${user.name} ${approve ? 'approved' : 'declined'} your remote work`,
      body: approve ? `${span(days)}. Your location isn’t checked on ${days.length === 1 ? 'that day' : 'those days'}.` : `${span(days)}: ${note}`, link: '#/remote', actor: user });
    ctx.notify.notify(deciders(r.user_id).filter((x) => x !== user.id), { kind: 'remote_decision', title: `${user.name} ${approve ? 'approved' : 'declined'} ${t.name}’s remote work`, body: span(days), link: '#/remote', actor: user });
    emit('remote', r.user_id); emit('geofence', r.user_id);
    return out(db.prepare('SELECT * FROM remote_requests WHERE id = ?').get(r.id), user);
  });
  // Cancelling takes away today and the days still to come; days already worked remotely stay as they were.
  route('DELETE', '/api/remote/:id', ({ user, params, body, query }) => {
    const r = oneReq(user, params.id);
    const own = r.user_id === user.id;
    need(own || canDecide(user, r.user_id), 403, 'Only they, their manager, HR or the owner can cancel this');
    need(['pending', 'approved'].includes(r.status), 409, 'That request is already closed');
    const t = db.prepare('SELECT * FROM users WHERE id = ?').get(r.user_id), day = today(t), days = daysOf(r.id);
    const gone = days.filter((d) => d >= day), kept = days.filter((d) => d < day);
    need(gone.length, 409, 'Those days have passed, so there is nothing left to cancel');
    const reason = optStr((body && body.reason) || query.get('reason'), 'reason', 500);
    need(own || (reason && reason.length >= 3), 400, 'Say why. They see it.');
    if (r.status === 'pending' || !kept.length) db.prepare("UPDATE remote_requests SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, cancel_note = ? WHERE id = ?").run(user.id, nowIso(), reason, r.id);
    else {
      db.prepare('UPDATE remote_requests SET cancelled_by = ?, cancelled_at = ?, cancel_note = ? WHERE id = ?').run(user.id, nowIso(), reason, r.id);
      db.prepare('DELETE FROM remote_days WHERE request_id = ? AND day >= ?').run(r.id, day);
    }
    if (r.status === 'pending') settle(t, gone, 'outside');
    audit(user, 'remote.cancelled', r.user_id, `${span(gone)}${reason ? `: ${reason}` : ''}`);
    if (!own) ctx.notify.notify(r.user_id, { kind: 'remote_decision', title: `${user.name} cancelled your remote work`, body: `${span(gone)}: ${reason}`, link: '#/remote', actor: user });
    else if (r.status === 'approved') ctx.notify.notify(deciders(r.user_id), { kind: 'remote_decision', title: `${t.name} cancelled their remote work`, body: span(gone), link: '#/remote', actor: user });
    emit('remote', r.user_id); emit('geofence', r.user_id);
    return out(db.prepare('SELECT * FROM remote_requests WHERE id = ?').get(r.id), user);
  });
};
