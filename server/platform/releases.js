'use strict';
// Staged releases: every update to the website or the desktop app is a row here, and a release only reaches a
// company once you choose it. A company has a release when it is not paused and either the release is for
// everyone, the company is in the release's chosen list, or the company is on the "early access" channel.
// New companies start on "stable only" by default, so a feature you are still rolling out never reaches a
// company you didn't pick — this one or any signed up later.
//
// Web features are gated by the tenant checking `releasedFeatures(slug)`. Desktop versions are gated through
// the update check: a company not on the current desktop release is never forced onto it and isn't nudged.

const DAY = 86400000;

function mountReleases({ on, consoleUser, store, iso, now, need, row, slugs, event, log }) {
  const get = (k, d) => { const r = store.prepare('SELECT value FROM kv WHERE key = ?').get(k); if (!r) return d; try { return JSON.parse(r.value); } catch { return d; } };
  const put = (k, v) => store.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));
  const list = () => store.prepare('SELECT * FROM releases ORDER BY kind, id DESC').all().map((r) => ({ ...r, companies: JSON.parse(r.companies || '[]'), paused: !!r.paused }));
  const byKey = (key) => { const r = store.prepare('SELECT * FROM releases WHERE key = ?').get(key); return r ? { ...r, companies: JSON.parse(r.companies || '[]'), paused: !!r.paused } : null; };
  const channelOf = (slug) => { const r = row(slug); return r && r.channel === 'early' ? 'early' : 'stable'; };
  const rlog = (key, who, what) => store.prepare('INSERT INTO release_log (release_key, at, who, what) VALUES (?,?,?,?)').run(key, iso(), who, what);

  // Does this company have this release right now?
  function has(rel, slug) {
    if (!rel || rel.paused) return false;
    if (rel.audience === 'everyone') return true;
    if (channelOf(slug) === 'early') return true;
    return rel.audience === 'chosen' && rel.companies.includes(slug);
  }
  const releasedFeatures = (slug) => list().filter((r) => r.kind === 'web' && has(r, slug)).map((r) => r.key);
  // the desktop version this company is cleared for: the newest desktop release it has (null = none chosen yet)
  function desktopReleaseFor(slug) {
    const ds = list().filter((r) => r.kind === 'desktop' && has(r, slug) && r.version);
    return ds.length ? ds.map((r) => r.version).sort(cmp).pop() : null;
  }
  function cmp(a, b) { const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); } return 0; }

  // called when a company is created, to set its starting channel from "new companies start on"
  const startingChannel = () => (get('releases.new_default', 'stable') === 'all' ? 'early' : 'stable');

  function out(rel) {
    const n = slugs().length;
    const reach = rel.audience === 'everyone' ? n : rel.audience === 'chosen' ? rel.companies.length : 0;
    const early = slugs().filter((s) => channelOf(s) === 'early').length;
    return { ...rel, reach: Math.min(n, reach + (rel.audience === 'everyone' ? 0 : early)), company_count: n };
  }

  on('GET', '/api/console/releases', ({ req }) => {
    consoleUser(req);
    return { releases: list().map(out), new_default: get('releases.new_default', 'stable'), company_count: slugs().length };
  });
  on('POST', '/api/console/releases/new-default', ({ req, body }) => {
    const who = consoleUser(req);
    const v = body.value === 'all' ? 'all' : 'stable';
    put('releases.new_default', v); rlog('*', who, `new companies start on ${v === 'all' ? 'everything released so far' : 'stable only'}`);
    return { new_default: v };
  });
  // create or update a release row (title, kind, version, audience, companies, pause)
  on('POST', '/api/console/releases/:key', ({ req, params, body }) => {
    const who = consoleUser(req);
    const key = String(params.key).replace(/[^\w.-]/g, '').slice(0, 48); need(key, 400, 'A release key is required');
    const ex = byKey(key);
    const kind = body.kind === 'desktop' ? 'desktop' : (ex ? ex.kind : 'web');
    const audience = ['nobody', 'chosen', 'everyone'].includes(body.audience) ? body.audience : (ex ? ex.audience : 'nobody');
    let companies = ex ? ex.companies : [];
    if (Array.isArray(body.companies)) { const known = new Set(slugs()); companies = [...new Set(body.companies.filter((s) => known.has(s)))]; }
    const title = String(body.title || (ex && ex.title) || key).slice(0, 120);
    const note = body.note === undefined ? (ex ? ex.note : null) : String(body.note || '').slice(0, 300) || null;
    const version = body.version === undefined ? (ex ? ex.version : null) : String(body.version || '').replace(/[^\d.]/g, '').slice(0, 20) || null;
    const paused = body.paused === undefined ? (ex ? (ex.paused ? 1 : 0) : 0) : (body.paused ? 1 : 0);
    if (ex) store.prepare('UPDATE releases SET title=?, note=?, kind=?, version=?, audience=?, companies=?, paused=?, released_at=COALESCE(released_at, CASE WHEN ?!=? THEN ? ELSE NULL END) WHERE key=?')
      .run(title, note, kind, version, audience, JSON.stringify(companies), paused, audience, 'nobody', iso(), key);
    else store.prepare('INSERT INTO releases (key, title, note, kind, version, audience, companies, paused, created_at, released_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(key, title, note, kind, version, audience, JSON.stringify(companies), paused, iso(), audience === 'nobody' ? null : iso());
    const changes = [];
    if (!ex) changes.push('created');
    else {
      if (ex.audience !== audience) changes.push(`to ${audience}`);
      if (JSON.stringify(ex.companies) !== JSON.stringify(companies)) changes.push(`companies ${companies.length}`);
      if (!!ex.paused !== !!paused) changes.push(paused ? 'paused' : 'resumed');
    }
    if (changes.length) { event('*', 'release.changed', `${key}: ${changes.join(', ')} by ${who}`); rlog(key, who, changes.join(', ')); }
    return out(byKey(key));
  });
  on('GET', '/api/console/releases/:key', ({ req, params }) => {
    consoleUser(req);
    const rel = byKey(params.key); need(rel, 404, 'No such release');
    const n = new Map(store.prepare("SELECT slug, name FROM companies WHERE status != 'deleted'").all().map((r) => [r.slug, r.name]));
    return { ...out(rel), history: store.prepare('SELECT at, who, what FROM release_log WHERE release_key = ? ORDER BY id DESC LIMIT 30').all(rel.key), names: Object.fromEntries(n), has: slugs().filter((s) => has(rel, s)) };
  });
  // a company's own channel and which releases it has
  on('POST', '/api/console/companies/:slug/channel', ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = row(params.slug); need(r && r.status !== 'deleted', 404, 'No such company');
    const ch = body.channel === 'early' ? 'early' : 'stable';
    store.prepare('UPDATE companies SET channel = ? WHERE slug = ?').run(ch, r.slug);
    event(r.slug, 'channel', `${ch} by ${who}`);
    return { channel: ch, releases: list().filter((x) => has(x, r.slug)).map((x) => x.key) };
  });

  // whether staged desktop releases are in use at all, and the version this company is cleared for
  function desktopState(slug) {
    const staged = list().some((r) => r.kind === 'desktop');
    return { staged, cleared: desktopReleaseFor(slug), channel: channelOf(slug), stable: stableDesktop() };
  }
  // the newest desktop build released to everyone (what the public download buttons offer)
  function stableDesktop() {
    const ds = list().filter((r) => r.kind === 'desktop' && !r.paused && r.audience === 'everyone' && r.version);
    return ds.length ? ds.map((r) => r.version).sort(cmp).pop() : null;
  }
  // A new desktop build was published: it goes to early access only (a row with audience 'nobody'), until
  // it is promoted to everyone. The first time, the build it replaced is recorded as the one everyone has.
  function recordBuild(version, previous, who) {
    if (!version) return;
    const first = !list().some((r) => r.kind === 'desktop');
    const add = (v, audience) => {
      const key = `desktop-${v}`;
      if (byKey(key)) return;
      store.prepare('INSERT INTO releases (key, title, note, kind, version, audience, companies, paused, created_at, released_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(key, `Desktop ${v}`, null, 'desktop', v, audience, '[]', 0, iso(), audience === 'nobody' ? null : iso());
      rlog(key, who || 'publish', audience === 'everyone' ? 'recorded as the stable build everyone has' : 'published: early access only');
    };
    if (first && previous && cmp(previous, version) < 0) add(previous, 'everyone');
    add(version, 'nobody');
  }
  // Features that ship in the code but start on early access only: their row is made the first time the
  // service starts with them, for nobody but early-access companies; promote one from the Releases page.
  for (const f of FEATURES) {
    if (byKey(f.key)) continue;
    store.prepare('INSERT INTO releases (key, title, note, kind, version, audience, companies, paused, created_at, released_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(f.key, f.title, f.note, 'web', null, 'nobody', '[]', 0, iso(), null);
    rlog(f.key, 'system', 'added: early access only');
  }
  return { list, has, releasedFeatures, desktopReleaseFor, desktopState, startingChannel, cmp, stableDesktop, recordBuild };
}
const FEATURES = [
  { key: 'new-look', title: 'The new look', note: 'The whole website in the look of the new front page: graphite, one purple, dot-matrix numbers, and motion when pages open. Dark only. The old look stays for every company this is not released to.' },
  { key: 'break-grace', title: 'Break grace period', note: 'A break taken at the scheduled break time gets 15 minutes after it ends. The app reminds the person during those minutes, then puts the timer back on work by itself. Needs desktop app 0.9.56.' },
  { key: 'any-time-tracking', title: 'Track whenever the laptop is on', note: 'Turns on two new Company rules: "Track whenever the laptop is on" and "Screenshots while idle". Until a company has this release, both rules sit in the console but do nothing for its staff. Needs desktop app 0.9.77.' },
];

module.exports = { FEATURES, mountReleases, DAY };
