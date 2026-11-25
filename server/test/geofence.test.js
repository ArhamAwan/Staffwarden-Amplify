'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeEnv, T0, MIN } = require('./helpers');

const OFFICE = '203.0.113.7', HOME = '198.51.100.20', CAFE = '198.51.100.99';
// Friday 2026-10-23 is T0; the next working days
const FRI = '2026-10-23', MON = '2026-10-26', TUE = '2026-10-27', SAT = '2026-10-24';

// a request as it would arrive from a given network (the test server trusts X-Forwarded-For from this computer)
function caller(env) {
  return async (method, url, { token, body, ip } = {}) => {
    const res = await fetch(env.base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}
async function setup({ mode = 'block', pin = false } = {}) {
  const env = await makeEnv();
  const call = caller(env), t = env.tokens;
  const mgr = await env.person('mona', 'Mona Manager', { role: 'manager' });
  const alice = await env.person('alice', 'Alice');
  const bob = await env.person('bob', 'Bob');
  const loc = await call('POST', '/api/geofence/locations', { token: t.owner, ip: OFFICE, body: { name: 'Head office', add_my_network: true, ...(pin ? { lat: 33.6844, lng: 73.0479, radius_m: 200 } : {}) } });
  assert.equal(loc.status, 200, JSON.stringify(loc.data));
  if (mode !== 'off') {
    assert.equal((await call('PUT', '/api/settings', { token: t.owner, body: { geofence_mode: mode } })).status, 200);
    // checking location is more than people agreed to: each agrees again before their timer starts
    for (const k of ['mona', 'alice', 'bob']) await env.ok('POST', '/api/me/consent', { token: t[k] });
    await env.ok('POST', '/api/me/consent', { token: t.owner });
  }
  const start = (who, ip) => call('POST', '/api/timer/start', { token: t[who], ip, body: {} });
  const ping = (who, ip) => call('POST', '/api/timer/ping', { token: t[who], ip, body: {} });
  const stop = (who, ip) => call('POST', '/api/timer/stop', { token: t[who], ip, body: {} });
  const status = async (who, ip) => (await call('GET', '/api/geofence/status', { token: t[who], ip })).data;
  const spans = (uid) => env.app.db.prepare('SELECT state, started_at, ended_at FROM loc_spans WHERE user_id = ? ORDER BY id').all(uid);
  const notes = async (who, kind) => (await env.ok('GET', '/api/notifications?limit=50', { token: t[who] })).items.filter((n) => n.kind === kind);
  return { env, call, t, mgr, alice, bob, loc: loc.data, start, ping, stop, status, spans, notes };
}

test('networks: an address is matched exactly, an IPv4 range by its prefix, IPv6 by its first half; this computer is never a network', async () => {
  const { env } = await setup({ mode: 'off' });
  const g = env.app.ctx.geofence;
  assert.equal(g.netOf('203.0.113.7'), '203.0.113.7');
  assert.equal(g.netOf('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(g.netOf('2001:db8:12:34:aaaa:bbbb:cccc:dddd'), '2001:db8:12:34::/64');
  assert.equal(g.netOf('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(g.netOf('127.0.0.1'), null); assert.equal(g.netOf('::1'), null); assert.equal(g.netOf('nonsense'), null); assert.equal(g.netOf('999.1.1.1'), null);
  assert.ok(g.netMatches('203.0.113.7', '203.0.113.7')); assert.ok(!g.netMatches('203.0.113.7', '203.0.113.8'));
  assert.ok(g.netMatches('203.0.113.0/24', '203.0.113.200')); assert.ok(!g.netMatches('203.0.113.0/24', '203.0.114.1'));
  assert.ok(g.netMatches('2001:db8:12:34::/64', '2001:db8:12:34:1:2:3:4')); assert.ok(!g.netMatches('2001:db8:12:34::/64', '2001:db8:12:35:1:2:3:4'));
  await env.close();
});

test('checking cannot be switched on until a location can actually find people; only the owner sets locations', async () => {
  const env = await makeEnv(), call = caller(env), t = env.tokens;
  await env.person('mona', 'Mona', { role: 'manager' }); await env.person('alice', 'Alice');
  assert.equal((await call('PUT', '/api/settings', { token: t.owner, body: { geofence_mode: 'block' } })).status, 409);
  // from this computer itself the server cannot tell the network: refused, never saved as "everyone is inside"
  assert.equal((await call('POST', '/api/geofence/locations', { token: t.owner, body: { name: 'HQ', add_my_network: true } })).status, 409);
  assert.equal((await call('POST', '/api/geofence/locations', { token: t.mona, ip: OFFICE, body: { name: 'HQ', add_my_network: true } })).status, 403);
  // a location with neither a network nor a pin is not enough either
  const bare = await call('POST', '/api/geofence/locations', { token: t.owner, ip: OFFICE, body: { name: 'HQ' } });
  assert.equal(bare.status, 200);
  assert.equal((await call('PUT', '/api/settings', { token: t.owner, body: { geofence_mode: 'flag' } })).status, 409);
  const n = await call('POST', `/api/geofence/locations/${bare.data.id}/networks`, { token: t.owner, body: { net: '203.0.113.0/24', label: 'Office fibre' } });
  assert.equal(n.status, 200); assert.equal(n.data.networks[0].net, '203.0.113.0/24');
  assert.equal((await call('POST', `/api/geofence/locations/${bare.data.id}/networks`, { token: t.owner, body: { net: 'not an address' } })).status, 400);
  assert.equal((await call('POST', `/api/geofence/locations/${bare.data.id}/networks`, { token: t.owner, body: { net: '127.0.0.1' } })).status, 400);
  assert.equal((await call('PUT', '/api/settings', { token: t.owner, body: { geofence_mode: 'flag' } })).status, 200);
  // with checking on, the last usable location cannot be removed or emptied
  assert.equal((await call('DELETE', `/api/geofence/locations/${bare.data.id}`, { token: t.owner })).status, 409);
  assert.equal((await call('DELETE', `/api/geofence/locations/${bare.data.id}/networks?net=${encodeURIComponent('203.0.113.0/24')}`, { token: t.owner })).status, 409);
  // an employee cannot read the locations list; a manager sees the names but not the network addresses
  assert.equal((await call('GET', '/api/geofence/locations', { token: t.alice })).status, 403);
  const seen = (await call('GET', '/api/geofence/locations', { token: t.mona })).data;
  assert.equal(seen.locations[0].name, 'HQ'); assert.equal(seen.locations[0].networks, undefined); assert.equal(seen.my_network, undefined);
  await env.close();
});

test('switching checking on is more than people agreed to: each is asked to agree again, and told what changed', async () => {
  const env = await makeEnv(), call = caller(env), t = env.tokens;
  await env.person('alice', 'Alice');
  await call('POST', '/api/geofence/locations', { token: t.owner, ip: OFFICE, body: { name: 'HQ', add_my_network: true } });
  await env.ok('PUT', '/api/settings', { token: t.owner, body: { geofence_mode: 'flag' } });
  const refused = await call('POST', '/api/timer/start', { token: t.alice, ip: OFFICE, body: {} });
  assert.equal(refused.status, 403, JSON.stringify(refused.data));
  const told = (await env.ok('GET', '/api/notifications?limit=20', { token: t.alice })).items.find((n) => n.kind === 'changed');
  assert.ok(told && /Your location/.test(told.body), JSON.stringify(told));
  await env.ok('POST', '/api/me/consent', { token: t.alice });
  assert.equal((await call('POST', '/api/timer/start', { token: t.alice, ip: OFFICE, body: {} })).status, 200);
  await env.close();
});

test('stop-the-timer mode: starts at the office, is refused elsewhere with what to do next, and a remote worker is never checked', async () => {
  const s = await setup({ mode: 'block' });
  const a = await s.start('alice', OFFICE);
  assert.equal(a.status, 200); assert.deepEqual(a.data.location, { state: 'inside', place: 'Head office' });
  await s.stop('alice', OFFICE);
  const no = await s.start('alice', HOME);
  assert.equal(no.status, 403);
  assert.match(no.data.error, /not at a work location/); assert.match(no.data.error, /Remote work/);
  assert.equal((await s.status('alice', HOME)).state, 'outside');
  assert.equal(s.env.app.db.prepare('SELECT COUNT(*) n FROM time_entries WHERE user_id = ?').get(s.alice.id).n, 1, 'no session was opened by the refused start');
  // bob works remotely all the time: a manager says so, bob is told, and he is never checked
  assert.equal((await s.call('PUT', '/api/geofence/remote-worker', { token: s.t.alice, body: { user_id: s.bob.id, remote: true } })).status, 403);
  assert.equal((await s.call('PUT', '/api/geofence/remote-worker', { token: s.t.mona, body: { user_id: s.mgr.id, remote: true } })).status, 403, 'not your own');
  assert.equal((await s.call('PUT', '/api/geofence/remote-worker', { token: s.t.mona, body: { user_id: s.bob.id, remote: true } })).status, 200);
  assert.ok((await s.notes('bob', 'changed')).some((n) => /you work remotely/.test(n.body)));
  const b = await s.start('bob', HOME);
  assert.equal(b.status, 200); assert.equal(b.data.location.state, 'remote_worker');
  assert.deepEqual(s.spans(s.bob.id), []);
  await s.env.close();
});

test('a remote request lets someone start while it waits; approving clears the mark, and the check is off that day only', async () => {
  const s = await setup({ mode: 'block' });
  const { call, t } = s;
  assert.equal((await call('POST', '/api/remote', { token: t.alice, body: { days: [FRI], reason: '' } })).status, 400, 'a reason is needed');
  assert.equal((await call('POST', '/api/remote', { token: t.alice, body: { days: ['2026-10-22'], reason: 'Car broke down' } })).status, 400, 'not in the past');
  assert.equal((await call('POST', '/api/remote', { token: t.alice, body: { days: [SAT], reason: 'Car broke down' } })).status, 400, 'a day off is nothing to ask for');
  const r = await call('POST', '/api/remote', { token: t.alice, body: { days: [FRI, SAT, MON], reason: 'Car broke down', place: 'Home' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.days, [FRI, MON], 'the Saturday is dropped'); assert.equal(r.data.status, 'pending'); assert.equal(r.data.includes_today, true);
  assert.equal((await call('POST', '/api/remote', { token: t.alice, body: { days: [MON], reason: 'Again' } })).status, 409, 'a day is only asked for once');
  assert.equal((await s.notes('mona', 'remote_request')).length, 1); assert.equal((await s.notes('owner', 'remote_request')).length, 1);
  // she can start from home straight away; the time is marked as waiting
  const st = await s.start('alice', HOME);
  assert.equal(st.status, 200); assert.equal(st.data.location.state, 'waiting');
  s.env.advance(30 * MIN); await s.ping('alice', HOME);
  assert.deepEqual(s.spans(s.alice.id).map((x) => x.state), ['held']);
  const mine = (await call('GET', '/api/remote', { token: t.mona })).data[0];
  assert.equal(mine.can_decide, true); assert.ok(mine.working_since);
  assert.equal((await s.status('alice', HOME)).waiting_secs, 1800);
  // nobody answers their own; another employee cannot even see it
  assert.equal((await call('POST', `/api/remote/${r.data.id}/decision`, { token: t.alice, body: { approve: true } })).status, 403);
  assert.equal((await call('POST', `/api/remote/${r.data.id}/decision`, { token: t.bob, body: { approve: true } })).status, 404);
  assert.deepEqual((await call('GET', '/api/remote', { token: t.bob })).data, []);
  const ok = await call('POST', `/api/remote/${r.data.id}/decision`, { token: t.mona, body: { approve: true } });
  assert.equal(ok.status, 200); assert.equal(ok.data.decided_by, 'Mona Manager');
  assert.equal((await call('POST', `/api/remote/${r.data.id}/decision`, { token: t.owner, body: { approve: false, note: 'too late' } })).status, 409, 'answered once');
  assert.deepEqual(s.spans(s.alice.id), [], 'nothing stays marked on an approved remote day');
  const now = await s.status('alice', HOME);
  assert.equal(now.state, 'remote_day'); assert.equal(now.by, 'Mona Manager');
  assert.ok((await s.notes('alice', 'remote_decision'))[0].title.includes('approved'));
  await s.stop('alice', HOME);
  // the check comes back by itself on a day that was not asked for
  s.env.set(T0 + 4 * 24 * 60 * MIN);   // Tuesday
  assert.equal((await s.status('alice', HOME)).day, TUE);
  assert.equal((await s.start('alice', HOME)).status, 403);
  s.env.set(T0 + 3 * 24 * 60 * MIN);   // Monday was approved
  assert.equal((await s.start('alice', HOME)).status, 200);
  await s.env.close();
});

test('declining needs a reason the person sees; time that was waiting becomes Outside, and in stop mode the next start is refused', async () => {
  const s = await setup({ mode: 'block' });
  const { call, t } = s;
  const r = (await call('POST', '/api/remote', { token: t.alice, body: { days: [FRI], reason: 'Waiting for a delivery' } })).data;
  await s.start('alice', HOME); s.env.advance(20 * MIN); await s.ping('alice', HOME);
  assert.equal((await call('POST', `/api/remote/${r.id}/decision`, { token: t.owner, body: { approve: false } })).status, 400);
  const no = await call('POST', `/api/remote/${r.id}/decision`, { token: t.owner, body: { approve: false, note: 'Client visit today, we need everyone in' } });
  assert.equal(no.status, 200); assert.equal(no.data.status, 'denied');
  assert.deepEqual(s.spans(s.alice.id).map((x) => x.state), ['outside']);
  assert.match((await s.notes('alice', 'remote_decision'))[0].body, /Client visit today/);
  s.env.advance(5 * MIN); await s.ping('alice', HOME);
  assert.equal((await s.status('alice', HOME)).outside_secs, 25 * 60);
  await s.stop('alice', HOME);
  assert.equal((await s.start('alice', HOME)).status, 403);
  await s.env.close();
});

test('mark-the-time mode: an outside start is allowed and marked, breaks are not counted as outside, managers are told once', async () => {
  const s = await setup({ mode: 'flag' });
  const st = await s.start('alice', HOME);
  assert.equal(st.status, 200); assert.equal(st.data.location.state, 'outside');
  assert.equal((await s.notes('mona', 'location_alert')).length, 1);
  s.env.advance(30 * MIN);
  await s.call('POST', '/api/timer/pause', { token: s.t.alice, ip: HOME, body: { reason: 'lunch' } });
  s.env.advance(15 * MIN);
  await s.call('POST', '/api/timer/resume', { token: s.t.alice, ip: HOME, body: {} });
  s.env.advance(15 * MIN); await s.ping('alice', HOME);
  assert.equal((await s.status('alice', HOME)).outside_secs, 45 * 60);
  await s.stop('alice', HOME);
  s.env.advance(60 * MIN);
  assert.equal((await s.status('alice', HOME)).outside_secs, 45 * 60, 'a stretch ends with its session');
  const row = (await s.call('GET', '/api/geofence/today', { token: s.t.mona })).data.find((p) => p.user_id === s.alice.id);
  assert.equal(row.outside_secs, 45 * 60); assert.equal(row.state, 'not_working');
  assert.equal((await s.call('GET', '/api/geofence/today', { token: s.t.alice })).status, 403);
  await s.env.close();
});

test('leaving mid-shift: a short trip leaves no mark; a longer one is marked from when it began, and ends on return', async () => {
  const s = await setup({ mode: 'block' });
  await s.start('alice', OFFICE);
  s.env.advance(60 * MIN); assert.equal((await s.ping('alice', OFFICE)).data.location.state, 'inside');
  // a walk to the shop: outside for 6 minutes, grace is 10
  s.env.advance(1 * MIN); const out1 = await s.ping('alice', CAFE);
  assert.equal(out1.data.location.state, 'outside'); assert.equal(out1.data.location.marks_in_secs, 600);
  s.env.advance(6 * MIN); await s.ping('alice', CAFE);
  s.env.advance(1 * MIN); await s.ping('alice', OFFICE);
  assert.deepEqual(s.spans(s.alice.id), []);
  // gone for longer
  s.env.advance(10 * MIN); await s.ping('alice', CAFE);
  const leftAt = s.env.clock.t;
  s.env.advance(11 * MIN); await s.ping('alice', CAFE);
  const sp = s.spans(s.alice.id);
  assert.equal(sp.length, 1); assert.equal(sp[0].state, 'outside'); assert.equal(Date.parse(sp[0].started_at), leftAt, 'marked from when she left');
  assert.equal((await s.notes('alice', 'location_outside')).length, 1); assert.equal((await s.notes('mona', 'location_alert')).length, 1);
  s.env.advance(4 * MIN); await s.ping('alice', CAFE);
  assert.equal((await s.notes('alice', 'location_outside')).length, 1, 'told once per stretch');
  s.env.advance(5 * MIN); await s.ping('alice', OFFICE);
  assert.ok(s.spans(s.alice.id)[0].ended_at);
  assert.equal((await s.status('alice', OFFICE)).outside_secs, 20 * 60);
  // the timer is still running: leaving never stops a session by surprise
  assert.equal((await s.ping('alice', OFFICE)).data.running, true);
  await s.env.close();
});

test('"I’m at the office" from a browser: inside the fence lets the timer start on any network; too far or too rough does not', async () => {
  const s = await setup({ mode: 'block', pin: true });
  const { call, t } = s;
  assert.equal((await s.start('alice', HOME)).status, 403);
  // about 1.1 km north of the pin
  const far = await call('POST', '/api/geofence/check', { token: t.alice, ip: HOME, body: { lat: 33.6944, lng: 73.0479, accuracy: 20 } });
  assert.equal(far.status, 200); assert.equal(far.data.inside, false); assert.ok(far.data.away_m > 800 && far.data.away_m < 1000, String(far.data.away_m));
  assert.equal((await call('POST', '/api/geofence/check', { token: t.alice, ip: HOME, body: { lat: 33.6844, lng: 73.0479, accuracy: 5000 } })).status, 409);
  assert.equal((await call('POST', '/api/geofence/check', { token: t.alice, ip: HOME, body: { accuracy: 10 } })).status, 400);
  // 250 m away with a 60 m uncertainty: within the 200 m fence once the uncertainty is allowed for
  const near = await call('POST', '/api/geofence/check', { token: t.alice, ip: HOME, body: { lat: 33.68665, lng: 73.0479, accuracy: 60 } });
  assert.equal(near.data.inside, true, JSON.stringify(near.data)); assert.equal(near.data.state, 'inside'); assert.equal(near.data.via, 'check');
  assert.equal((await s.start('alice', HOME)).status, 200);
  // where she was is not kept anywhere: only which location, and when
  const row = s.env.app.db.prepare('SELECT * FROM loc_passes WHERE user_id = ?').get(s.alice.id);
  assert.deepEqual(Object.keys(row).sort(), ['at', 'expires_at', 'id', 'location_id', 'user_id']);
  assert.ok(!JSON.stringify(s.env.app.db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 5').all()).includes('33.68'));
  // the check lasts a shift, not for ever
  await s.stop('alice', HOME);
  s.env.advance(17 * 60 * MIN);
  assert.equal((await s.status('alice', HOME)).state, 'outside');
  await s.env.close();
});

test('cancelling: the person cancels their own; someone who decides gives a reason; days already worked remotely stay', async () => {
  const s = await setup({ mode: 'block' });
  const { call, t } = s;
  const r = (await call('POST', '/api/remote', { token: t.alice, body: { days: [FRI, MON, TUE], reason: 'Building work at home' } })).data;
  await call('POST', `/api/remote/${r.id}/decision`, { token: t.owner, body: { approve: true } });
  assert.equal((await call('DELETE', `/api/remote/${r.id}`, { token: t.bob })).status, 404);
  assert.equal((await call('DELETE', `/api/remote/${r.id}`, { token: t.mona })).status, 400, 'a reason is needed');
  s.env.set(T0 + 3 * 24 * 60 * MIN);   // Monday: Friday has been worked remotely
  const c = await call('DELETE', `/api/remote/${r.id}?reason=${encodeURIComponent('Team day on Tuesday')}`, { token: t.mona });
  assert.equal(c.status, 200); assert.equal(c.data.status, 'approved'); assert.deepEqual(c.data.days, [FRI]);
  assert.equal((await s.status('alice', HOME)).state, 'outside');
  // her own waiting request is hers to cancel, no reason needed
  const r2 = (await call('POST', '/api/remote', { token: t.alice, body: { days: [TUE], reason: 'Plumber' } })).data;
  const c2 = await call('DELETE', `/api/remote/${r2.id}`, { token: t.alice });
  assert.equal(c2.data.status, 'cancelled'); assert.equal(c2.data.can_cancel, false);
  await s.env.close();
});

test('the monthly allowance is shown, never enforced silently; a manager records remote work for their people without approval; the owner’s own needs none', async () => {
  const s = await setup({ mode: 'block' });
  const { call, t } = s;
  await s.env.ok('PUT', '/api/settings', { token: t.owner, body: { remote_days_per_month: 2 } });
  const w = (await call('POST', '/api/remote/check', { token: t.alice, body: { days: [FRI, MON, TUE] } })).data;
  assert.equal(w.over_cap, true); assert.equal(w.months[0].asked, 3); assert.equal(w.months[0].cap, 2); assert.equal(w.checked_again, '2026-10-28'); assert.equal(w.problem, null);
  const r = await call('POST', '/api/remote', { token: t.alice, body: { days: [FRI, MON, TUE], reason: 'Visiting family' } });
  assert.equal(r.status, 200); assert.equal(r.data.over_cap, true);
  const rec = await call('POST', '/api/remote', { token: t.mona, body: { user_id: s.bob.id, days: [MON], reason: 'Client site visit', place: 'A client’s office' } });
  assert.equal(rec.status, 200); assert.equal(rec.data.status, 'approved'); assert.equal(rec.data.decided_by, 'Mona Manager');
  assert.equal((await call('POST', '/api/remote', { token: t.alice, body: { user_id: s.bob.id, days: [TUE], reason: 'For Bob' } })).status, 404, 'not for someone else');
  const own = await call('POST', '/api/remote', { token: t.owner, body: { days: [MON], reason: 'Travelling' } });
  assert.equal(own.data.status, 'approved');
  const mona = await call('POST', '/api/remote', { token: t.mona, body: { days: [MON], reason: 'Dentist nearby' } });
  assert.equal(mona.data.status, 'pending', 'a manager’s own goes to someone else');
  await s.env.close();
});

test('the week view shows the team who is remote, but a request that is still waiting only to the person and those who answer it', async () => {
  const s = await setup({ mode: 'block' });
  const { call, t } = s;
  const r = (await call('POST', '/api/remote', { token: t.alice, body: { days: [FRI], reason: 'Private reason' } })).data;
  const from = '2026-10-19';
  const bobSees = (await call('GET', `/api/remote/week?from=${from}`, { token: t.bob })).data;
  assert.deepEqual(bobSees.people.find((p) => p.user_id === s.alice.id).days, {});
  assert.ok(!JSON.stringify(bobSees).includes('Private reason'));
  assert.deepEqual((await call('GET', `/api/remote/week?from=${from}`, { token: t.alice })).data.people.find((p) => p.user_id === s.alice.id).days, { [FRI]: 'asked' });
  assert.deepEqual((await call('GET', `/api/remote/week?from=${from}`, { token: t.mona })).data.people.find((p) => p.user_id === s.alice.id).days, { [FRI]: 'asked' });
  await call('POST', `/api/remote/${r.id}/decision`, { token: t.mona, body: { approve: true } });
  assert.deepEqual((await call('GET', `/api/remote/week?from=${from}`, { token: t.bob })).data.people.find((p) => p.user_id === s.alice.id).days, { [FRI]: 'remote' });
  await s.env.close();
});

test('with checking off nothing is checked, nothing is marked and timers start anywhere; an address several people are outside from is offered to the owner', async () => {
  const s = await setup({ mode: 'off' });
  const a = await s.start('alice', HOME);
  assert.equal(a.status, 200); assert.equal(a.data.location.state, 'off');
  s.env.advance(30 * MIN); assert.equal((await s.ping('alice', HOME)).data.location.state, 'off');
  assert.deepEqual(s.spans(s.alice.id), []);
  await s.stop('alice', HOME);
  await s.env.ok('PUT', '/api/settings', { token: s.t.owner, body: { geofence_mode: 'flag' } });
  for (const k of ['mona', 'alice', 'bob']) await s.env.ok('POST', '/api/me/consent', { token: s.t[k] });
  // the office's address changed: three people are suddenly "outside" from the same new address
  for (const k of ['mona', 'alice', 'bob']) await s.start(k, '203.0.113.50');
  const l = (await s.call('GET', '/api/geofence/locations', { token: s.t.owner, ip: '203.0.113.50' })).data;
  assert.deepEqual(l.suggestions, [{ net: '203.0.113.50', people: 3 }]); assert.equal(l.my_network, '203.0.113.50'); assert.equal(l.my_network_known, false);
  await s.call('POST', `/api/geofence/locations/${s.loc.id}/networks`, { token: s.t.owner, ip: '203.0.113.50', body: { mine: true } });
  assert.equal((await s.ping('alice', '203.0.113.50')).data.location.state, 'inside');
  assert.ok(s.spans(s.alice.id)[0].ended_at, 'the mark ends once the address is known');
  await s.env.close();
});

test('a declined day cannot be asked for again by the person, so a request a day never becomes a way round the check', async () => {
  const s = await setup({ mode: 'block' });
  const { call, t } = s;
  const r = (await call('POST', '/api/remote', { token: t.alice, body: { days: [FRI], reason: 'Would rather stay home' } })).data;
  await call('POST', `/api/remote/${r.id}/decision`, { token: t.mona, body: { approve: false, note: 'Not today, we have the client in' } });
  const again = await call('POST', '/api/remote', { token: t.alice, body: { days: [FRI], reason: 'Please' } });
  assert.equal(again.status, 409); assert.match(again.data.error, /Mona Manager already declined/);
  assert.equal((await call('POST', '/api/remote/check', { token: t.alice, body: { days: [FRI] } })).data.refused[0].by, 'Mona Manager');
  assert.equal((await s.start('alice', HOME)).status, 403);
  // whoever decides can still record it for her if things change
  assert.equal((await call('POST', '/api/remote', { token: t.mona, body: { user_id: s.alice.id, days: [FRI], reason: 'Client cancelled' } })).data.status, 'approved');
  assert.equal((await s.start('alice', HOME)).status, 200);
  await s.env.close();
});

test('a manager cannot change the owner, another manager or themself to a remote worker; the owner can', async () => {
  const s = await setup({ mode: 'block' });
  const { call, t } = s, owner = s.env.app.db.prepare("SELECT id FROM users WHERE role = 'owner'").get().id;
  const other = await s.env.person('max', 'Max Manager', { role: 'manager' });
  assert.equal((await call('PUT', '/api/geofence/remote-worker', { token: t.mona, body: { user_id: owner, remote: true } })).status, 403);
  assert.equal((await call('PUT', '/api/geofence/remote-worker', { token: t.mona, body: { user_id: other.id, remote: true } })).status, 403);
  const rows = (await call('GET', '/api/geofence/today', { token: t.mona })).data;
  assert.equal(rows.find((p) => p.user_id === owner).can_change, false); assert.equal(rows.find((p) => p.user_id === s.alice.id).can_change, true); assert.equal(rows.find((p) => p.user_id === s.mgr.id).can_change, false);
  assert.equal((await call('PUT', '/api/geofence/remote-worker', { token: t.owner, body: { user_id: other.id, remote: true } })).status, 200);
  assert.equal((await call('PUT', '/api/geofence/remote-worker', { token: t.owner, body: { user_id: owner, remote: true } })).status, 200);
  await s.env.close();
});

test('night shifts: a remote day covers the whole shift that starts on it, past midnight; switching checking off ends what was being marked', async () => {
  const s = await setup({ mode: 'off' });
  const { call, t } = s;
  await s.env.ok('PUT', '/api/settings', { token: t.owner, body: { shift_start: '18:00', shift_end: '03:30', geofence_mode: 'block' } });
  for (const k of ['mona', 'alice', 'bob']) await s.env.ok('POST', '/api/me/consent', { token: t[k] });
  s.env.set(T0 + 10 * 60 * MIN);   // Friday 7:00 PM
  const r = (await call('POST', '/api/remote', { token: t.alice, body: { days: [FRI], reason: 'Working from home tonight' } })).data;
  assert.deepEqual(r.days, [FRI]);
  await call('POST', `/api/remote/${r.id}/decision`, { token: t.mona, body: { approve: true } });
  s.env.set(T0 + 17 * 60 * MIN);   // Saturday 2:00 AM: still Friday's shift
  assert.equal((await s.status('alice', HOME)).day, FRI);
  assert.equal((await s.start('alice', HOME)).data.location.state, 'remote_day');
  await s.stop('alice', HOME);
  // bob, with no remote work, is outside in flag mode; switching off ends the mark there and then
  await s.env.ok('PUT', '/api/settings', { token: t.owner, body: { geofence_mode: 'flag' } });
  await s.start('bob', HOME); s.env.advance(10 * MIN); await s.ping('bob', HOME);
  await s.env.ok('PUT', '/api/settings', { token: t.owner, body: { geofence_mode: 'off' } });
  s.env.advance(30 * MIN); assert.equal((await s.ping('bob', HOME)).data.location.state, 'off');
  assert.ok(s.spans(s.bob.id)[0].ended_at);
  await s.env.ok('PUT', '/api/settings', { token: t.owner, body: { geofence_mode: 'flag' } });
  assert.equal((await s.status('bob', HOME)).outside_secs, 10 * 60);
  await s.env.close();
});

test('an address that belongs to Cloudflare is never saved as an office network (the server is not seeing people’s own addresses)', async () => {
  const env = await makeEnv(), call = caller(env), t = env.tokens;
  const cf = '104.16.5.9';
  assert.equal((await call('POST', '/api/geofence/locations', { token: t.owner, ip: cf, body: { name: 'HQ', add_my_network: true } })).status, 409);
  const loc = (await call('POST', '/api/geofence/locations', { token: t.owner, ip: cf, body: { name: 'HQ' } })).data;
  assert.equal((await call('POST', `/api/geofence/locations/${loc.id}/networks`, { token: t.owner, ip: cf, body: { mine: true } })).status, 409);
  assert.equal((await call('POST', `/api/geofence/locations/${loc.id}/networks`, { token: t.owner, body: { net: '2606:4700:10::1' } })).status, 409);
  const seen = (await call('GET', '/api/geofence/locations', { token: t.owner, ip: cf })).data;
  assert.equal(seen.my_network, null); assert.equal(seen.network_hidden, true);
  await env.close();
});
