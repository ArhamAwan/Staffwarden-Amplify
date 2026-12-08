'use strict';
// Staffwarden as a service: every company gets its own address (northwind.staffwarden.com) and its own
// database, and runs the same app the single-company install runs. This file is the front door: it reads
// the address each request was made to and hands the request to that company's app. The plain address
// (staffwarden.com) is the public website, sign-up and "find your company"; admin.<domain> is your console.
//
// A company's app never sees another company's data: each one is a separate app with its own database
// file, folders, sign-ins and live connections. The platform keeps only accounts and billing.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createApp } = require('../app');
const { hashPassword, verifyPassword, newToken, tokenHash, passwordProblem } = require('../auth');
const { HttpError, need, str, readLimited, closeAfter } = require('../lib/http');
const { openStore } = require('./store');
const { createMailer, money, shortDay } = require('./mail');
const { createStripe } = require('./stripe');
const P = require('./plans');
const { createInvoicing } = require('./invoicing');
const { COUNTRIES, byCode } = require('./countries');
const { LISTS } = require('../lib/holidays');
const T = require('../lib/time');

const DAY = 86400000;
const RESERVED = new Set(['www', 'admin', 'api', 'app', 'apps', 'help', 'mail', 'email', 'smtp', 'status', 'support', 'docs', 'blog', 'staffwarden', 'billing', 'signup', 'signin', 'login', 'static', 'assets', 'cdn', 'dl', 'download', 'downloads', 'console', 'dashboard', 'about', 'root', 'test', 'dev', 'staging', 'ns1', 'ns2', 'ftp', 'webmail', 'portal', 'secure', 'account', 'accounts', 'my', 'team', 'teams', 'demo', 'owner', 'security', 'legal', 'privacy', 'terms']);
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30})[a-z0-9]$/;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const code6 = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webp': 'image/webp', '.webm': 'video/webm', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.jpg': 'image/jpeg', '.xml': 'application/xml; charset=utf-8' };
const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' };
const PAGE_CSP = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

function createPlatform(opts) {
  const now = opts.now || Date.now;
  const iso = (t = now()) => new Date(t).toISOString();
  const webDir = opts.webDir || path.join(__dirname, '..', '..', 'web');
  // the console's code as deployed: its pages ask for files with this in the address, so a browser that
  // kept an old copy is handed the new one; the console reloads itself on the next page change once it differs
  const WEB_BUILD = (() => {
    const h = require('node:crypto').createHash('sha1');
    const walk = (dir) => { let names = []; try { names = fs.readdirSync(dir).sort(); } catch { return; }
      for (const n of names) { const f = path.join(dir, n); const st = fs.statSync(f); if (st.isDirectory()) { if (n !== 'vendor' && n !== 'fonts') walk(f); } else if (/\.(js|css|html)$/.test(n)) { h.update(path.relative(webDir, f)); h.update(fs.readFileSync(f)); } } };
    walk(webDir);
    return h.digest('hex').slice(0, 12);
  })();
  const root = opts.dataDir;
  const companiesDir = path.join(root, 'companies');
  const platformDir = path.join(root, 'platform');
  fs.mkdirSync(companiesDir, { recursive: true }); fs.mkdirSync(platformDir, { recursive: true });
  const store = openStore(path.join(platformDir, 'platform.db'));
  const base = String(opts.baseDomain || '').toLowerCase().replace(/^\.+|\.+$/g, '');
  const scheme = opts.scheme || 'https';
  const portPart = opts.publicPort ? `:${opts.publicPort}` : '';
  const apexUrl = `${scheme}://${base}${portPart}`;
  const urlOf = (slug) => `${scheme}://${slug}.${base}${portPart}`;
  const hostOf = (slug) => `${slug}.${base}`;
  const adminEmails = new Set(String(opts.adminEmails || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  const mailer = opts.mailer || createMailer({ smtpConfig: opts.smtp, base: apexUrl, store, now });
  const stripe = createStripe({ secretKey: opts.stripe && opts.stripe.secretKey, webhookSecret: opts.stripe && opts.stripe.webhookSecret, fetchImpl: opts.fetchImpl || fetch, now });
  const prices = (opts.stripe && opts.stripe.prices) || {};   // { 'business:year': 'price_...' }
  const priceId = (plan, interval) => prices[`${plan}:${interval}`] || null;
  const planOfPrice = (id) => { for (const [k, v] of Object.entries(prices)) if (v === id) { const [plan, interval] = k.split(':'); return { plan, interval }; } return null; };
  const log = opts.log || console;

  const row = (slug) => store.prepare('SELECT * FROM companies WHERE slug = ?').get(slug);
  const event = (slug, kind, detail = null) => store.prepare('INSERT INTO company_events (slug, at, kind, detail) VALUES (?,?,?,?)').run(slug, iso(), kind, detail == null ? null : String(detail).slice(0, 400));
  const setRow = (slug, fields) => {
    const keys = Object.keys(fields);
    if (!keys.length) return;
    store.prepare(`UPDATE companies SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE slug = ?`).run(...keys.map((k) => fields[k]), slug);
  };
  // what one person costs a company for a period, in cents: its own price (set in the console) for its plan,
  // or the plan's list price
  const eachCents = (r, plan = r.plan, interval = r.interval) => (r.custom_cents != null && plan === r.plan ? r.custom_cents * (interval === 'year' ? 12 : 1) : P.seatCents(plan, interval));
  // a Stripe price: the configured one for the list price, else made on the spot (a custom price, or no price
  // configured for the one plan). A subscription's item names the product it already has.
  const lineFor = (r, plan, interval, quantity) => {
    const id = !(r.custom_cents != null && plan === r.plan) && priceId(plan, interval);
    return id ? { price: id, quantity } : { price_data: { currency: 'usd', unit_amount: eachCents(r, plan, interval), recurring: { interval }, product_data: { name: P.PLANS[plan].name === 'Staffwarden' ? 'Staffwarden' : `Staffwarden ${P.PLANS[plan].name}` } }, quantity };
  };
  async function itemPrice(r, plan, interval) {
    const id = !(r.custom_cents != null && plan === r.plan) && priceId(plan, interval);
    if (id) return { price: id };
    const it = await stripe.call('GET', `/subscription_items/${r.stripe_item}`);
    return { price_data: { currency: 'usd', unit_amount: eachCents(r, plan, interval), recurring: { interval }, product: it.price && it.price.product } };
  }
  const reminders = (r) => { try { return JSON.parse(r.reminders || '{}') || {}; } catch { return {}; } };
  const remind = (slug, key) => { const r = row(slug); const m = reminders(r); m[key] = iso(); setRow(slug, { reminders: JSON.stringify(m) }); };

  // ---------------- each company's app ----------------
  const tenants = new Map(); // slug -> app
  const dlDir = opts.dlDir || path.join(root, 'downloads');
  const appOpts = opts.appOpts || {};
  const shotKeys = (appOpts && appOpts.shotKeys) || (() => { const k = require('../lib/shotcrypt').loadMasterKey(process.env, { dataDir: root, production: process.env.NODE_ENV === 'production' }); return { current: k.id, masters: { [k.id]: k.key }, fingerprint: k.fingerprint }; })();

  // what a company's own app may do right now, given its account
  const paused = (r) => r.status === 'paused' || r.status === 'closed' || r.status === 'deleted';
  // a paused or closed company keeps what its plan had when it stopped: picking a bigger plan without paying
  // (or starting a checkout and leaving) unlocks nothing until the payment comes through
  const lower = (a, b) => (P.RANK.indexOf(a) <= P.RANK.indexOf(b) ? a : b);
  const effectivePlan = (r) => (r.status === 'trial' || r.comped ? 'standard' : paused(r) && P.validPlan(r.paused_plan) ? lower(r.plan, r.paused_plan) : r.plan);
  const allows = (r, feature) => P.planHas(effectivePlan(r), feature);
  const ALWAYS_GET = [/^\/api\/tasks\/summary$/, /^\/api\/client-inbox$/, /^\/api\/screenshots(\/|$)/];
  const SOFT_EMPTY = [/^\/api\/projects$/, /^\/api\/tasks$/];
  // no new hours while paused: not by the timer, and not added by hand or by approving a time request
  const TRACK_WRITE = [/^\/api\/timer\/(start|resume)$/, /^\/api\/activity$/, /^\/api\/screenshots$/, /^\/api\/time\/manual$/, /^\/api\/time-requests\/\d+\/decide$/];

  // while paused (or closed) the account is read-only: people can look, sign in and out, export, and sort out
  // billing, but nothing new is added until it's paid. These few changes still go through.
  const PAUSED_OK = [/^\/api\/auth\//, /^\/api\/billing\//, /^\/api\/account(\/|$)/, /^\/api\/push\//, /^\/api\/errors$/,
    /^\/api\/me\/(password|theme|notify-prefs|boost-prefs|consent|notify-test|devices\/\d+)$/, /^\/api\/(portal\/)?notifications\/read$/,
    /^\/api\/chat\/threads\/\d+\/(read|typing)$/, /^\/api\/announcements\/\d+\/(seen|confirm)$/, /^\/api\/timer\/(stop|pause|ping|idle)$/];
  const PAUSED_DELETE_OK = [/^\/api\/screenshots\/\d+$/];   // anyone can still delete their own screenshots
  function hooksFor(slug) {
    let seatTimer = null;
    const hooks = {
      slug,
      host: () => hostOf(slug),
      url: () => urlOf(slug),
      apex: () => apexUrl,
      row: () => row(slug),
      allows: (feature) => allows(row(slug), feature),
      capabilities: () => require('./capabilities').read((row(slug) || {}).capabilities),
      peopleLimit: () => { const v = (row(slug) || {}).people_limit; return Number.isInteger(v) && v > 0 ? v : null; },
      releasedFeatures: () => releases.releasedFeatures(slug),
      desktopRelease: () => releases.desktopState(slug),
      recordBuild: (v, prev, who) => releases.recordBuild(v, prev, who),
      paused: () => paused(row(slug)),
      // installers are shared by every company on the server: only the operator's own company publishes them
      releases: () => !!defaultSlug && slug === defaultSlug,
      gate(pathname, method, user) {
        const r = row(slug);
        if (!r) return { status: 404, message: 'This company is no longer on Staffwarden' };
        // a closed account: only the owner can still sign in, to look and take the data away
        if (r.status === 'closed' && user && !(user.role === 'owner' && !user.dev_owner && user.kind !== 'client')) return { status: 403, message: `${r.name}’s Staffwarden account is closed.`, extra: { closed: true, company: r.name } };
        if (method === 'POST' && TRACK_WRITE.some((re) => re.test(pathname)) && paused(r)) {
          return { status: 403, message: r.status === 'closed' ? `${r.name}’s Staffwarden account is closed, so tracking is off.` : `Tracking is paused at ${r.name}. The account needs attention, and the owner already knows.`, extra: { paused: true } };
        }
        if (method !== 'GET' && method !== 'HEAD' && paused(r) && !PAUSED_OK.some((re) => re.test(pathname)) && !(method === 'DELETE' && PAUSED_DELETE_OK.some((re) => re.test(pathname)))) {
          const owner = user && user.role === 'owner' && !user.dev_owner && user.kind !== 'client';
          return { status: 403, message: owner ? 'Your account is paused, so Staffwarden is read-only. Choose a plan and add a card in Settings › Billing to carry on.' : user && user.kind === 'client' ? 'The client portal is read-only right now. Ask your contact at the agency.' : `Staffwarden is read-only at ${r.name} for now. The owner already knows and is sorting it out.`, extra: { paused: true, read_only: true } };
        }
        const f = P.featureOf(pathname);
        if (f && !allows(r, f) && !(method === 'GET' && ALWAYS_GET.some((re) => re.test(pathname)))) {
          // the desktop app asks for projects and tasks to offer while tracking: on a plan without them, none
          if (method === 'GET' && SOFT_EMPTY.some((re) => re.test(pathname))) return { soft: [] };
          if (user && user.kind === 'client') return { status: 403, message: 'The client portal isn’t available right now. Ask your contact at the agency.' };
          return { status: 403, message: `${P.PLANS[P.FEATURES[f]].name} plan feature: ${r.name} is on ${P.PLANS[r.plan].name}. The owner can change plans in Settings › Billing.`, extra: { plan_feature: f } };
        }
        return null;
      },
      publicInfo(u) {
        const r = row(slug);
        if (!r) return null;
        const t = now();
        const out = { slug, name: r.name, address: hostOf(slug), url: urlOf(slug), status: r.status, paused: paused(r), plan: effectivePlan(r), features: P.featuresOf(effectivePlan(r)), demo: !!r.demo, demo_ends_at: r.demo ? r.trial_ends_at : null };
        if (u && u.role === 'owner' && !u.dev_owner) {
          Object.assign(out, {
            billing: true, chosen_plan: r.plan, interval: r.interval, comped: !!r.comped,
            trial_ends_at: r.trial_ends_at, trial_days_left: r.status === 'trial' && r.trial_ends_at ? Math.max(0, Math.ceil((Date.parse(r.trial_ends_at) - t) / DAY)) : null,
            has_card: !!r.stripe_subscription, cards: r.manual_billing ? false : stripe.ready, manual_billing: !!r.manual_billing, grace_ends_at: r.grace_ends_at, closing_at: r.closing_at, delete_after: r.delete_after,
          });
        }
        return out;
      },
      onUsersChanged() { clearTimeout(seatTimer); seatTimer = setTimeout(() => { syncSeats(slug).catch((e) => log.error('seats', slug, e.message)); }, opts.seatDelayMs ?? 1500); if (seatTimer.unref) seatTimer.unref(); },
      takeHandoff(code) { return takeHandoff(slug, code); },
      // billing and the account, for the owner's Settings › Billing and Company
      billing: () => billingInfo(slug),
      invoicePdf: (id) => invc.ownerPdf(slug, id),
      checkout: (plan, interval) => checkout(slug, plan, interval),
      portal: () => portal(slug),
      previewChange: (plan, interval) => changePlan(slug, plan, interval, true),
      changePlan: (plan, interval) => changePlan(slug, plan, interval, false),
      retry: () => retryPayment(slug),
      close: () => closeCompany(slug),
      reopen: () => reopenCompany(slug),
      ownerChanged: (email, name) => { setRow(slug, { owner_email: email, owner_name: name }); event(slug, 'owner.changed', `${name} <${email}>`); },
      renamed: (name) => { setRow(slug, { name }); event(slug, 'renamed', name); },
    };
    return hooks;
  }
  // email a company's own app sends (invites, password resets, handing over ownership)
  const tenantMail = (slug) => (kind, to, data) => {
    const r = row(slug);
    return mailer.send(kind, to, { ...data, company: (r && r.name) || data.company, host: hostOf(slug), url: urlOf(slug) }, slug);
  };

  function loadTenant(r) {
    if (tenants.has(r.slug)) return tenants.get(r.slug);
    const dir = r.data_dir || path.join(companiesDir, r.slug);
    const app = createApp({ ...appOpts, shotKeys, dataDir: dir, dbFile: path.join(dir, 'tracker.db'), webDir, dlDir, now, tenant: hooksFor(r.slug), mail: tenantMail(r.slug), publicUrl: urlOf(r.slug), downloadsUrl: apexUrl });
    tenants.set(r.slug, app);
    return app;
  }
  const tenantApp = (slug) => { const r = row(slug); if (!r || r.status === 'deleted') return null; return loadTenant(r); };

  // the company that ran on this server before it became a service: kept where it is, free, never paused
  let defaultSlug = null;
  if (opts.defaultTenant && opts.defaultTenant.slug) {
    const d = opts.defaultTenant;
    defaultSlug = d.slug;
    if (!row(d.slug)) {
      store.prepare(`INSERT INTO companies (slug, name, country, owner_email, owner_name, data_dir, status, plan, interval, comped, created_at) VALUES (?,?,?,?,?,?,'active','standard','month',1,?)`)
        .run(d.slug, d.name || d.slug, d.country || 'PK', d.ownerEmail || '', d.ownerName || '', d.dataDir, iso());
      event(d.slug, 'created', 'The company that was on this server first');
    }
    const app = tenantApp(d.slug);
    const owner = app && app.db.prepare("SELECT email, name FROM users WHERE role = 'owner' AND active = 1 ORDER BY id LIMIT 1").get();
    if (owner && !row(d.slug).owner_email) setRow(d.slug, { owner_email: owner.email, owner_name: owner.name });
    // its name as the company itself saved it
    if (app && app.ctx.cfg.orgName && row(d.slug).name !== app.ctx.cfg.orgName) setRow(d.slug, { name: app.ctx.cfg.orgName });
  }
  for (const r of store.prepare("SELECT * FROM companies WHERE status != 'deleted'").all()) loadTenant(r);

  // ---------------- seats ----------------
  // everyone active but the owner; someone invited who hasn't joined only until they sign in or track time
  const countSeats = (slug) => { const app = tenantApp(slug); return app ? app.db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE active = 1 AND role != 'owner' AND NOT (invited_at IS NOT NULL AND joined_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id) AND NOT EXISTS (SELECT 1 FROM time_entries e WHERE e.user_id = u.id))`).get().n : 0; };
  // invoices for companies paying by bank transfer
  const invc = createInvoicing({ store, now, iso, row, setRow, event, mailer, tenantApp, countSeats, urlOf, apexUrl, consoleUrl: `${scheme}://admin.${base}${portPart}`, adminEmails: [...adminEmails], markActive, listCents: P.seatCents(P.DEFAULT_PLAN, 'month'), webDir, log, liveFx: opts.liveFx ?? process.env.NODE_ENV === 'production' });
  async function syncSeats(slug) {
    const r = row(slug);
    if (!r) return;
    const n = countSeats(slug);
    try { invc.recordSeats(slug, n); } catch (e) { log.error('seat months', slug, e.message); }
    // the most people each month: what a company paying by bank transfer is invoiced for, so archiving
    // people the day before the invoice and bringing them back after saves nothing
    const month = iso().slice(0, 7);
    const peak = r.seats_peak_month === month ? { seats_peak: Math.max(r.seats_peak || 0, n) } : { seats_peak: n, seats_peak_month: month, seats_peak_last: r.seats_peak_month ? r.seats_peak || 0 : 0 };
    if (n !== r.seats || peak.seats_peak !== r.seats_peak || peak.seats_peak_month) setRow(slug, { seats: n, ...peak });
    // On a card: someone added is charged now for the time left in the period (as the Terms say), not at
    // renewal, so adding people and closing before the renewal doesn't skip paying for them. Someone removed
    // isn't refunded; the bill shrinks at the renewal (the sweep sets it then).
    if (stripe.ready && r.stripe_subscription && r.stripe_item && (r.status === 'active' || r.status === 'trial' || r.status === 'past_due') && (n > (r.billed_seats || 0) || (r.status === 'trial' && n !== r.billed_seats)) && !r.closing_at) {
      await stripe.call('POST', `/subscription_items/${r.stripe_item}`, { quantity: Math.max(1, n), proration_behavior: r.status === 'trial' ? 'none' : 'always_invoice' });
      setRow(slug, { billed_seats: n });
      event(slug, 'seats', `${n} people`);
    }
  }

  // ---------------- signing in from another address ----------------
  // The sign-up page lives on the plain address; the new owner continues signed in on the company's own
  // address. A one-time code, good for two minutes, carries them over (never a password or a session).
  const handoffs = new Map();
  function makeHandoff(slug, userId) { const code = newToken(); handoffs.set(sha(code), { slug, userId, exp: now() + 120000 }); return code; }
  function takeHandoff(slug, code) {
    const k = sha(code || ''), h = handoffs.get(k);
    handoffs.delete(k);
    if (!h || h.slug !== slug || h.exp < now()) return null;
    return h.userId;
  }

  // ---------------- rate limits ----------------
  const hits = new Map();
  function limit(key, max, windowMs) {
    const t = now(); let a = hits.get(key);
    if (!a || a.reset < t) { a = { n: 0, reset: t + windowMs }; hits.set(key, a); }
    a.n++;
    need(a.n <= max * (opts.limitScale || 1), 429, 'Too many tries. Wait a few minutes and try again.');
  }
  setInterval(() => { const t = now(); for (const [k, a] of hits) if (a.reset < t) hits.delete(k); for (const [k, h] of handoffs) if (h.exp < t) handoffs.delete(k); }, 10 * 60000).unref();
  // the visitor's address, by the same rules as a company's app: the Worker's address only with its
  // secret, otherwise what Caddy passes on (Caddy sets X-Forwarded-For itself, see deploy/service.sh)
  const PROXY_SECRET = String(opts.proxySecret || (opts.appOpts && opts.appOpts.proxySecret) || '');
  function ipOf(req) {
    const direct = (req.socket && req.socket.remoteAddress) || '';
    const local = direct === '127.0.0.1' || direct === '::1' || direct === '::ffff:127.0.0.1';
    if (local && PROXY_SECRET.length >= 24) {
      const got = Buffer.from(String(req.headers['x-workhelm-proxy'] || '')), want = Buffer.from(PROXY_SECRET);
      if (got.length === want.length && require('node:crypto').timingSafeEqual(got, want)) { const ip = String(req.headers['x-workhelm-client-ip'] || '').trim(); if (/^[0-9a-f.:]{3,45}$/i.test(ip)) return ip; }
    }
    return (local ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '') || direct;
  }

  // ---------------- companies people belong to ----------------
  function companiesOf(email) {
    const e = String(email || '').trim().toLowerCase();
    const out = [];
    for (const r of store.prepare("SELECT slug, name, status FROM companies WHERE status NOT IN ('deleted') ORDER BY name").all()) {
      const app = tenantApp(r.slug);
      if (!app) continue;
      // only places the person actually joined: an invite someone else sent doesn't list (or reset) anything
      const staff = app.db.prepare('SELECT 1 FROM users WHERE email = ? AND active = 1 AND NOT (invited_at IS NOT NULL AND joined_at IS NULL)').get(e);
      const client = !staff && app.db.prepare('SELECT 1 FROM client_users cu JOIN clients c ON c.id = cu.client_id WHERE cu.email = ? AND cu.active = 1 AND c.archived = 0').get(e);
      if (!staff && !client) continue;
      const last = staff ? (app.db.prepare('SELECT MAX(s.last_used_at) AS t FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = ?').get(e) || {}).t : null;
      out.push({ slug: r.slug, name: r.name, address: hostOf(r.slug), url: urlOf(r.slug), kind: staff ? 'staff' : 'client', _t: last || '' });
    }
    // the one used most recently first; when someone last signed in stays private
    return out.sort((a, b) => (a._t < b._t ? 1 : a._t > b._t ? -1 : 0)).map(({ _t, ...c }) => c);
  }

  // ---------------- sign-up ----------------
  function validSlug(slug) {
    if (!SLUG_RE.test(slug) || slug.includes('--')) return 'Use 3 to 32 letters, numbers and dashes, starting and ending with a letter or number';
    if (RESERVED.has(slug)) return 'That address is reserved. Try another';
    if (row(slug) || fs.existsSync(path.join(companiesDir, slug))) return 'That address is taken. Try another';
    return null;
  }
  const slugify = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-(inc|llc|ltd|limited|pvt|private|co|company|corp)$/g, '').slice(0, 32).replace(/-+$/g, '');
  function suggestSlug(name) {
    let s = slugify(name);
    if (s.length < 3) s = `${s}team`.slice(0, 32);
    if (!validSlug(s)) return s;
    for (let i = 2; i < 50; i++) { const t = `${s.slice(0, 28)}-${i}`; if (!validSlug(t)) return t; }
    return '';
  }
  const signupOf = (token) => store.prepare('SELECT * FROM signups WHERE token = ?').get(sha(token || ''));

  async function sendCode(s, name) {
    const code = code6();
    store.prepare('UPDATE signups SET code_hash = ?, code_sent_at = ?, code_expires_at = ?, tries = 0 WHERE id = ?').run(sha(`${code}|${s.id}`), iso(), iso(now() + 15 * 60000), s.id);
    const r = await mailer.send('code', s.email, { name, code: `${code.slice(0, 3)} ${code.slice(3)}` });
    return { code, mailed: r.sent };
  }

  function createCompany({ slug, name, country, size, owner, trialDays = P.TRIAL_DAYS, plan = P.DEFAULT_PLAN, tz = null }) {
    const c = byCode(country) || byCode('OTHER');
    const t = now();
    store.prepare(`INSERT INTO companies (slug, name, country, size, owner_email, owner_name, status, plan, interval, trial_ends_at, created_at) VALUES (?,?,?,?,?,?,'trial',?,?,?,?)`)
      .run(slug, name, c.code, size || null, owner.email, owner.name, P.PLANS[plan] ? plan : P.DEFAULT_PLAN, P.offers(plan, 'year') && !P.offers(plan, 'month') ? 'year' : 'month', iso(t + trialDays * DAY), iso(t));
    try { store.prepare('UPDATE companies SET channel = ? WHERE slug = ?').run(releases.startingChannel(), slug); } catch { /* channel column */ }
    event(slug, 'created', `${owner.name} <${owner.email}>, ${c.name}`);
    const app = loadTenant(row(slug));
    const ctx = app.ctx;
    ctx.saveSetting('orgName', name);
    if (tz && T.validZone(tz)) ctx.saveSetting('tzName', tz); else if (T.validZone(c.tz)) ctx.saveSetting('tzName', c.tz);
    ctx.saveSetting('payCurrency', require('../lib/money').validCurrency(c.currency) ? c.currency : 'USD');
    // the country's way of writing dates, times and numbers, and where its weeks start
    { const f = require('../lib/formats').forCountry(c.code); ctx.saveSetting('country', c.code); ctx.saveSetting('dateFormat', f.date); ctx.saveSetting('timeFormat', f.time); ctx.saveSetting('numberFormat', f.num); ctx.saveSetting('weekStart', f.week); }
    if (c.code !== 'PK') ctx.saveSetting('payroll', { ...(ctx.cfg.payroll || {}), tax: { ...(ctx.defaults.payroll.tax), on: false }, eobi: { ...(ctx.defaults.payroll.eobi), on: false } });
    const ownerId = Number(app.db.prepare('INSERT INTO users (email, name, role, pw_salt, pw_hash, tracks_time, created_at, joined_at) VALUES (?,?,?,?,?,0,?,?)')
      .run(owner.email, owner.name, 'owner', owner.salt, owner.hash, iso(t), iso(t)).lastInsertRowid);
    // the country's public holidays from today on, as days off
    const list = c.holidays && LISTS[c.holidays];
    if (list) {
      const today = T.localDay(t, ctx.calc.companyTz());
      for (const [day, hname] of list.days) if (day >= today) app.db.prepare('INSERT OR IGNORE INTO holidays (day, name) VALUES (?,?)').run(day, hname);
    }
    ctx.audit({ id: ownerId, name: owner.name }, 'company.created', ownerId, `${name} at ${hostOf(slug)}`);
    return { app, ownerId };
  }

  // ---------------- billing ----------------
  const yearValue = (r, plan, interval) => eachCents(r, plan, interval) * (interval === 'month' ? 12 : 1);
  function billingInfo(slug) {
    const r = row(slug);
    const t = now();
    const seats = countSeats(slug);
    if (seats !== r.seats) setRow(slug, { seats });
    const each = eachCents(r);
    const pays = store.prepare('SELECT at, amount_cents, currency, status, description, seats, period_start, period_end, receipt_url, pdf_url, next_try_at, failure FROM payments WHERE slug = ? ORDER BY at DESC LIMIT 24').all(slug);
    const failed = pays.find((p) => p.status === 'failed');
    let next = null;
    if (r.comped || r.demo) next = null;
    else if (r.status === 'trial') next = { at: r.trial_ends_at, amount_cents: Math.max(1, seats) * each, seats: Math.max(1, seats) };
    else if (r.status === 'active' && r.paid_through && !r.closing_at) next = { at: r.paid_through, amount_cents: Math.max(1, seats) * eachCents(r, r.pending_plan || r.plan, r.pending_interval || r.interval), seats: Math.max(1, seats) };
    return {
      slug, name: r.name, address: hostOf(slug), status: r.status, plan: r.plan, interval: r.interval, pending_plan: r.pending_plan, pending_interval: r.pending_interval,
      comped: !!r.comped, manual_billing: !!r.manual_billing, seats, owner_email: r.owner_email,
      free: (() => { const app = tenantApp(slug); if (!app) return {}; return { invited: app.db.prepare("SELECT COUNT(*) AS n FROM users WHERE active = 1 AND invited_at IS NOT NULL AND joined_at IS NULL").get().n, archived: app.db.prepare("SELECT COUNT(*) AS n FROM users WHERE active = 0").get().n, clients: app.db.prepare('SELECT COUNT(*) AS n FROM client_users WHERE active = 1').get().n }; })(),
      keep_days: P.KEEP_DAYS,
      trial_ends_at: r.trial_ends_at, trial_days: P.TRIAL_DAYS,
      trial_day: r.trial_ends_at ? Math.min(P.TRIAL_DAYS, Math.max(0, P.TRIAL_DAYS - Math.ceil((Date.parse(r.trial_ends_at) - t) / DAY))) : null,
      trial_days_left: r.status === 'trial' && r.trial_ends_at ? Math.max(0, Math.ceil((Date.parse(r.trial_ends_at) - t) / DAY)) : null,
      grace_ends_at: r.grace_ends_at, grace_days: P.GRACE_DAYS, paused_at: r.paused_at, closing_at: r.closing_at, closed_at: r.closed_at, delete_after: r.delete_after, paid_through: r.paid_through,
      card: r.card_last4 ? { brand: r.card_brand, last4: r.card_last4, exp: r.card_exp } : null, has_subscription: !!r.stripe_subscription,
      owed: r.status === 'past_due' && failed ? { amount_cents: failed.amount_cents, currency: failed.currency, at: failed.at, next_try_at: failed.next_try_at, failure: failed.failure } : null,
      next, payments: pays, stripe_ready: stripe.ready, invoicing: r.manual_billing ? invc.ownerInfo(slug) : null,
      each_cents: Math.round(eachCents(r) / (r.interval === 'year' ? 12 : 1)), custom: r.custom_cents != null, legacy: !P.ORDER.includes(r.plan),
      plans: [...new Set([...P.ORDER, r.plan, ...(r.pending_plan ? [r.pending_plan] : [])])].filter((k) => P.PLANS[k]).map((k) => ({ id: k, name: P.PLANS[k].name, blurb: P.PLANS[k].blurb, year_cents: P.offers(k, 'year') ? eachCents(r, k, 'year') : null, month_cents: P.offers(k, 'month') ? eachCents(r, k, 'month') : null, features: P.featuresOf(k) })),
    };
  }

  async function ensureCustomer(r) {
    if (r.stripe_customer) return r.stripe_customer;
    const c = await stripe.call('POST', '/customers', { email: r.owner_email, name: r.name, metadata: { slug: r.slug } }, `cust-${r.slug}`);
    setRow(r.slug, { stripe_customer: c.id });
    return c.id;
  }
  async function checkout(slug, plan, interval) {
    need(P.validPlan(plan) && P.validInterval(interval), 400, 'Choose a plan');
    const r = row(slug);
    need(P.ORDER.includes(plan) || plan === r.plan, 400, 'That plan isn’t offered any more');
    need(P.offers(plan, interval) || plan === r.plan && interval === r.interval, 400, 'That plan is paid monthly');
    need(!r.comped, 400, 'This company is free: nothing to pay');
    need(!r.stripe_subscription || ['canceled', 'incomplete_expired'].includes(r.stripe_status), 400, 'You already pay with a card. Use Change plan or Update card.');
    need(stripe.ready, 503, 'Card payments aren’t switched on yet. Write to us and we’ll set you up by bank transfer.');
    setRow(slug, { plan, interval });
    const customer = await ensureCustomer(row(slug));
    const seats = Math.max(1, countSeats(slug));
    const trialEnd = r.status === 'trial' && r.trial_ends_at ? Math.floor(Date.parse(r.trial_ends_at) / 1000) : 0;
    const s = await stripe.call('POST', '/checkout/sessions', {
      mode: 'subscription', customer, client_reference_id: slug,
      line_items: [lineFor(row(slug), plan, interval, seats)],
      subscription_data: { metadata: { slug }, ...(trialEnd > now() / 1000 + 2 * 86400 ? { trial_end: trialEnd } : {}) },
      metadata: { slug }, payment_method_collection: 'always', allow_promotion_codes: 'true',
      success_url: `${urlOf(slug)}/#/settings?tab=billing&done=1`, cancel_url: `${urlOf(slug)}/#/settings?tab=billing`,
    });
    event(slug, 'checkout.started', `${P.PLANS[plan].name}, ${interval}ly, ${seats} people`);
    return { url: s.url };
  }
  async function portal(slug) {
    const r = row(slug);
    need(stripe.ready, 503, 'Card payments aren’t switched on yet.');
    need(r.stripe_customer, 400, 'Add a card first');
    const s = await stripe.call('POST', '/billing_portal/sessions', { customer: r.stripe_customer, return_url: `${urlOf(slug)}/#/settings?tab=billing` });
    return { url: s.url };
  }
  async function changePlan(slug, plan, interval, preview) {
    need(P.validPlan(plan) && P.validInterval(interval), 400, 'Choose a plan');
    const r = row(slug);
    need(P.ORDER.includes(plan) || plan === r.plan, 400, 'That plan isn’t offered any more');
    need(P.offers(plan, interval) || plan === r.plan && interval === r.interval, 400, 'That plan is paid monthly');
    need(!r.comped, 400, 'This company is free: there’s no plan to change');
    const seats = Math.max(1, countSeats(slug));
    const up = yearValue(r, plan, interval) > yearValue(r, r.plan, r.interval) || (plan === r.plan && interval === 'year' && r.interval === 'month');
    const same = plan === r.plan && interval === r.interval;
    if (same) return { same: true };
    // no card yet (trial or paused without a subscription): the choice is simply saved for checkout
    if (!r.stripe_subscription) {
      if (!preview) { setRow(slug, { plan, interval, pending_plan: null, pending_interval: null }); event(slug, 'plan.chosen', `${P.PLANS[plan].name}, ${interval}ly`); }
      return { when: 'now', charge_cents: 0, new_cents: seats * eachCents(r, plan, interval), seats, no_card: true };
    }
    // moving down waits for the renewal, so nothing paid for is lost
    if (!up) {
      if (!preview) { setRow(slug, { pending_plan: plan, pending_interval: interval }); event(slug, 'plan.scheduled', `${P.PLANS[plan].name}, ${interval}ly from ${r.paid_through || 'renewal'}`); }
      return { when: 'renewal', at: r.paid_through, charge_cents: 0, new_cents: seats * eachCents(r, plan, interval), seats };
    }
    const items = { 0: { id: r.stripe_item, ...(await itemPrice(r, plan, interval)), quantity: seats } };
    if (preview) {
      let charge = null;
      try {
        const inv = await stripe.call('POST', '/invoices/create_preview', { customer: r.stripe_customer, subscription: r.stripe_subscription, subscription_details: { items, proration_behavior: 'always_invoice' } });
        charge = inv.amount_due;
      } catch (e) {
        // an estimate when Stripe can't preview: the difference for the time left
        const left = r.paid_through ? Math.max(0, (Date.parse(r.paid_through) - now()) / ((r.interval === 'month' ? 30 : 365) * DAY)) : 1;
        charge = Math.round(seats * Math.max(0, eachCents(r, plan, r.interval) - eachCents(r)) * Math.min(1, left));
      }
      return { when: 'now', charge_cents: charge, new_cents: seats * eachCents(r, plan, interval), seats, renews_at: r.paid_through };
    }
    await stripe.call('POST', `/subscriptions/${r.stripe_subscription}`, { items, proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete', metadata: { slug } });
    setRow(slug, { plan, interval, pending_plan: null, pending_interval: null, billed_seats: seats });
    event(slug, 'plan.changed', `${P.PLANS[plan].name}, ${interval}ly`);
    return { when: 'now', done: true };
  }
  async function retryPayment(slug) {
    const r = row(slug);
    need(stripe.ready && r.stripe_customer, 400, 'There’s no card payment to try again');
    const list = await stripe.call('GET', '/invoices', { customer: r.stripe_customer, status: 'open', limit: 1 });
    need(list.data && list.data.length, 400, 'Nothing is owed right now');
    try { await stripe.call('POST', `/invoices/${list.data[0].id}/pay`, {}); }
    catch (e) { throw new HttpError(402, `The card was declined again${e.message ? `: ${e.message}` : ''}. Update the card and try once more.`); }
    return { ok: true };
  }
  async function closeCompany(slug) {
    const r = row(slug);
    const t = now();
    if (r.stripe_subscription && ['active', 'past_due', 'trialing'].includes(r.stripe_status) && r.status !== 'trial') {
      await stripe.call('POST', `/subscriptions/${r.stripe_subscription}`, { cancel_at_period_end: 'true' });
      const at = r.paid_through || iso(t);
      setRow(slug, { closing_at: at, delete_after: iso(Date.parse(at) + P.KEEP_DAYS * DAY) });
      event(slug, 'closing', `at ${at}`);
      await mailer.send('closing', r.owner_email, { name: r.owner_name || '', company: r.name, url: urlOf(slug), closesAt: at, deleteAfter: iso(Date.parse(at) + P.KEEP_DAYS * DAY) }, slug);
      return { closes_at: at, now: false };
    }
    // a trial (or a card subscription still in its trial), or already paused: it closes now
    if (r.stripe_subscription && stripe.ready) { try { await stripe.call('DELETE', `/subscriptions/${r.stripe_subscription}`); } catch (e) { log.error('cancel', slug, e.message); } }
    markClosed(slug, 'Closed by the owner');
    return { closes_at: iso(t), now: true };
  }
  async function reopenCompany(slug) {
    const r = row(slug);
    need(r.closing_at && !r.closed_at, 400, 'Nothing to undo');
    if (r.stripe_subscription) await stripe.call('POST', `/subscriptions/${r.stripe_subscription}`, { cancel_at_period_end: 'false' });
    setRow(slug, { closing_at: null, delete_after: null });
    event(slug, 'reopened');
    return { ok: true };
  }
  function stopTracking(slug, why) {
    const app = tenantApp(slug);
    if (!app) return;
    const at = iso();
    const running = app.db.prepare('SELECT id, user_id FROM time_entries WHERE ended_at IS NULL').all();
    for (const e of running) {
      app.db.prepare('UPDATE pauses SET ended_at = ? WHERE entry_id = ? AND ended_at IS NULL').run(at, e.id);
      app.db.prepare('UPDATE idle_periods SET ended_at = ? WHERE entry_id = ? AND ended_at IS NULL').run(at, e.id);
      app.db.prepare("UPDATE time_entries SET ended_at = ?, stop_reason = 'paused' WHERE id = ?").run(at, e.id);
      app.ctx.audit(null, 'timer.stopped', e.user_id, why);
      app.ctx.emit('timer', e.user_id);
    }
    app.ctx.emitAll('me');
  }
  function markPaused(slug, why) {
    const r = row(slug);
    if (paused(r) || r.comped) return;
    setRow(slug, { status: 'paused', paused_at: iso(), delete_after: iso(now() + P.KEEP_DAYS * DAY), grace_ends_at: null, paused_plan: r.plan });
    event(slug, 'paused', why);
    stopTracking(slug, why);
  }
  function markClosed(slug, why) {
    const t = now();
    setRow(slug, { status: 'closed', closed_at: iso(t), closing_at: null, delete_after: iso(t + P.KEEP_DAYS * DAY), paused_plan: row(slug).plan });
    event(slug, 'closed', why);
    invc.finalInvoice(slug, why).catch((e) => log.error('final invoice', slug, e.message));
    stopTracking(slug, why);
    const app = tenantApp(slug);
    if (app) { app.db.prepare('DELETE FROM sessions').run(); app.db.prepare('DELETE FROM client_sessions').run(); app.ctx.emitAll('me'); }
  }
  function markActive(slug, why) {
    const r = row(slug);
    const was = r.status;
    setRow(slug, { status: 'active', grace_ends_at: null, paused_at: null, delete_after: r.closing_at ? r.delete_after : null, closed_at: null, reminders: '{}' });
    if (was !== 'active') { event(slug, 'active', why); const app = tenantApp(slug); if (app) app.ctx.emitAll('me'); }
  }

  // ---------------- Stripe's news ----------------
  async function syncSubscription(subId) {
    const s = await stripe.call('GET', `/subscriptions/${subId}`, { 'expand[0]': 'default_payment_method' });
    const slug = (s.metadata && s.metadata.slug) || (store.prepare('SELECT slug FROM companies WHERE stripe_subscription = ? OR stripe_customer = ?').get(s.id, s.customer) || {}).slug;
    if (!slug || !row(slug)) return null;
    const item = s.items && s.items.data && s.items.data[0];
    const pp = item && item.price ? planOfPrice(item.price.id) : null;
    const pm = s.default_payment_method && s.default_payment_method.card ? s.default_payment_method.card : null;
    const end = s.current_period_end || (item && item.current_period_end);
    setRow(slug, {
      stripe_subscription: s.id, stripe_customer: s.customer, stripe_status: s.status, stripe_item: item ? item.id : null,
      billed_seats: item ? item.quantity : null, paid_through: end ? iso(end * 1000) : null,
      closing_at: s.cancel_at_period_end && end ? iso(end * 1000) : null,
      ...(pp ? { plan: pp.plan, interval: pp.interval } : {}),
      ...(pm ? { card_brand: pm.brand, card_last4: pm.last4, card_exp: `${String(pm.exp_month).padStart(2, '0')}/${String(pm.exp_year).slice(-2)}` } : {}),
    });
    if (s.cancel_at_period_end && end) setRow(slug, { delete_after: iso(end * 1000 + P.KEEP_DAYS * DAY) });
    return { slug, s };
  }
  // An event counts as handled only once everything it changes is done: if anything fails, Stripe is
  // answered with an error and sends it again, and the retry does the work instead of being skipped.
  const inFlight = new Set();
  async function onStripeEvent(ev) {
    if (store.prepare('SELECT 1 FROM stripe_events WHERE id = ?').get(ev.id) || inFlight.has(ev.id)) return { duplicate: true };
    inFlight.add(ev.id);
    try {
      const out = await handleStripeEvent(ev);
      store.prepare('INSERT OR IGNORE INTO stripe_events (id, type, at) VALUES (?,?,?)').run(ev.id, ev.type, iso());
      return out;
    } finally { inFlight.delete(ev.id); }
  }
  async function handleStripeEvent(ev) {
    const o = ev.data && ev.data.object;
    if (!o) return {};
    if (ev.type === 'checkout.session.completed' && o.subscription) {
      const r = await syncSubscription(o.subscription);
      if (r) { event(r.slug, 'card.added', `${r.s.status}`); if (r.s.status === 'active') markActive(r.slug, 'Paid at checkout'); }
    } else if (ev.type === 'customer.subscription.updated' || ev.type === 'customer.subscription.created') {
      const r = await syncSubscription(o.id);
      if (r && r.s.status === 'active' && row(r.slug).status === 'paused') markActive(r.slug, 'Subscription active');
    } else if (ev.type === 'customer.subscription.deleted') {
      const slug = (store.prepare('SELECT slug FROM companies WHERE stripe_subscription = ?').get(o.id) || {}).slug;
      if (slug) {
        const r = row(slug);
        setRow(slug, { stripe_status: 'canceled' });
        if (r.closing_at) markClosed(slug, 'Closed at the end of what was paid');
        else markPaused(slug, 'The subscription ended');
      }
    } else if (ev.type === 'invoice.paid' || ev.type === 'invoice.payment_failed') {
      const slug = (o.subscription_details && o.subscription_details.metadata && o.subscription_details.metadata.slug) || (store.prepare('SELECT slug FROM companies WHERE stripe_customer = ?').get(o.customer) || {}).slug;
      if (!slug || !row(slug)) return {};
      const r = row(slug);
      const line = o.lines && o.lines.data && o.lines.data[0];
      const desc = line ? String(line.description || '').slice(0, 200) : `${P.PLANS[r.plan].name}`;
      const paid = ev.type === 'invoice.paid';
      if (paid && !o.amount_paid && o.billing_reason === 'subscription_create') { if (o.subscription) await syncSubscription(o.subscription); return {}; } // the free part of a trial: nothing was charged
      // Stripe's events can arrive out of order: a failure for an invoice already recorded as paid is old news
      const before = store.prepare('SELECT status FROM payments WHERE stripe_invoice = ?').get(o.id);
      if (!paid && before && before.status === 'paid') return { ok: true, stale: true };
      store.prepare(`INSERT INTO payments (slug, at, amount_cents, currency, status, description, seats, period_start, period_end, stripe_invoice, receipt_url, pdf_url, next_try_at, failure)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(stripe_invoice) DO UPDATE SET status = excluded.status, at = excluded.at, next_try_at = excluded.next_try_at, failure = excluded.failure, receipt_url = excluded.receipt_url, pdf_url = excluded.pdf_url`)
        .run(slug, iso((o.status_transitions && o.status_transitions.paid_at ? o.status_transitions.paid_at * 1000 : now())), paid ? o.amount_paid : o.amount_due, o.currency || 'usd', paid ? 'paid' : 'failed', desc, line ? line.quantity : null,
          line && line.period ? iso(line.period.start * 1000) : null, line && line.period ? iso(line.period.end * 1000) : null, o.id, o.hosted_invoice_url || null, o.invoice_pdf || null,
          !paid && o.next_payment_attempt ? iso(o.next_payment_attempt * 1000) : null, !paid ? String((o.last_finalization_error && o.last_finalization_error.message) || '').slice(0, 200) || null : null);
      if (o.subscription) await syncSubscription(o.subscription);
      const card = row(slug).card_last4 ? `${(row(slug).card_brand || 'card').replace(/^\w/, (c) => c.toUpperCase())} ending ${row(slug).card_last4}` : null;
      if (paid) {
        // a paid invoice turns the account back on only while there is a live subscription to keep paying
        // for it (or none at all: billed by hand), and never reopens an account the owner closed
        const now2 = row(slug);
        const live = !now2.stripe_subscription || ['active', 'trialing', 'past_due'].includes(now2.stripe_status);
        if (live && !now2.closed_at && now2.status !== 'closed') markActive(slug, 'Payment received');
        else event(slug, 'payment', 'Paid an invoice of a subscription that has ended: the account stays as it is');
        await mailer.send('receipt', r.owner_email, { company: r.name, amount: o.amount_paid, currency: o.currency || 'usd', description: desc, card, pdf: o.invoice_pdf || o.hosted_invoice_url || null, url: urlOf(slug) }, slug);
      } else {
        const fresh = row(slug);
        const graceEnds = fresh.grace_ends_at || iso(now() + P.GRACE_DAYS * DAY);
        if (fresh.status === 'active' || fresh.status === 'trial') { setRow(slug, { status: 'past_due', grace_ends_at: graceEnds }); event(slug, 'past_due', desc); }
        if (!reminders(fresh)[`fail:${o.id}`]) {
          remind(slug, `fail:${o.id}`);
          await mailer.send('payment_failed', r.owner_email, { name: r.owner_name || '', company: r.name, amount: o.amount_due, currency: o.currency || 'usd', card, graceEnds, url: urlOf(slug) }, slug);
        }
      }
    }
    return { ok: true };
  }

  // ---------------- removing a company ----------------
  // Its folder is moved aside at once (nothing can reach it any more) and erased for good REMOVED_DAYS later,
  // a last chance to undo a mistake. Backups that hold it age out on their own (14 days nightly, 30 before
  // updates and offsite).
  const REMOVED_DAYS = 30;
  const removedDir = path.join(root, 'removed');
  function removeCompany(r, why) {
    const app = tenants.get(r.slug);
    if (app) { app.stop(); try { app.db.close(); } catch { /* closed */ } tenants.delete(r.slug); }
    const dir = r.data_dir || path.join(companiesDir, r.slug);
    fs.mkdirSync(removedDir, { recursive: true });
    let to = path.join(removedDir, `${r.slug}-${iso().slice(0, 10)}`);
    for (let i = 2; fs.existsSync(to); i++) to = path.join(removedDir, `${r.slug}-${iso().slice(0, 10)}-${i}`);
    if (fs.existsSync(dir) && path.resolve(dir) !== path.resolve(root)) fs.renameSync(dir, to);
    setRow(r.slug, { status: 'deleted' });
    event(r.slug, 'removed', why);
  }
  function eraseRemoved() {
    let names = [];
    try { names = fs.readdirSync(removedDir); } catch { return; }
    for (const n of names) {
      const m = /-(\d{4}-\d{2}-\d{2})(?:-\d+)?$/.exec(n);
      if (!m || Date.parse(`${m[1]}T00:00:00Z`) > now() - REMOVED_DAYS * DAY) continue;
      try { fs.rmSync(path.join(removedDir, n), { recursive: true, force: true }); if (log.info) log.info('erased', n); } catch (e) { log.error('erase', n, e.message); }
    }
  }

  // ---------------- the daily round: trials, grace, reminders, moves down a plan ----------------
  async function sweep() {
    const t = now();
    for (const r of store.prepare("SELECT * FROM companies WHERE status NOT IN ('deleted') AND comped = 0").all()) {
      const rem = reminders(r);
      const owner = { name: r.owner_name || '', company: r.name, url: urlOf(r.slug) };
      try {
        if (r.demo && r.status === 'trial' && r.trial_ends_at) {
          // a demo is never billed: it pauses at its end date, and you decide what happens next
          if (Date.parse(r.trial_ends_at) <= t) { markPaused(r.slug, 'The demo ended'); event(r.slug, 'demo.ended', ''); }
        } else if (r.status === 'trial' && r.trial_ends_at) {
          const left = Date.parse(r.trial_ends_at) - t;
          if (left <= 3 * DAY && left > 0 && !rem.trial_ending) {
            remind(r.slug, 'trial_ending');
            const app = tenantApp(r.slug);
            const secs = app ? (app.db.prepare("SELECT COALESCE(SUM((julianday(COALESCE(ended_at, ?)) - julianday(started_at)) * 86400), 0) AS s FROM time_entries").get(iso(t)) || {}).s : 0;
            const seats = Math.max(1, countSeats(r.slug));
            const tp = r.manual_billing ? invc.priceFor(r, invc.localDay(r.slug).slice(0, 7)) : null;   // paying by transfer: their own price, invoiced monthly
            await mailer.send('trial_ending', r.owner_email, { ...owner, cards: r.manual_billing ? false : stripe.ready, trialEnds: r.trial_ends_at, hours: secs > 3600 ? Math.round(secs / 3600).toLocaleString('en-US') : null, planName: `${P.PLANS[r.plan].name}`, seats, price: tp ? `${invc.fmt(seats * tp.amount, tp.currency)} a month (${invc.fmt(tp.amount, tp.currency)} a person), invoiced on the 1st for the month before` : `${money(seats * P.seatCents(r.plan, r.interval))} a ${r.interval}` }, r.slug);
          }
          // Without card payments set up, nobody could have paid: the trial isn't cut off. The console
          // admins are told once, and they bill by invoice, make it free, or decide what happens next.
          if (left <= 0 && !r.stripe_subscription && !r.manual_billing && !stripe.ready) {
            if (!rem.trial_over_admin) {
              remind(r.slug, 'trial_over_admin');
              for (const a of adminEmails) mailer.send('trial_over_admin', a, { company: r.name, owner: r.owner_email, url: `${scheme}://admin.${base}${portPart}/#/c/${r.slug}` }).catch(() => {});
            }
          } else if (left <= 0 && !r.stripe_subscription && !r.manual_billing) {
            markPaused(r.slug, 'The free trial ended');
            await mailer.send('trial_ended', r.owner_email, { ...owner, deleteAfter: row(r.slug).delete_after }, r.slug);
          }
        }
        if (r.status === 'past_due' && r.grace_ends_at && Date.parse(r.grace_ends_at) <= t) {
          markPaused(r.slug, 'Payment still failing after the grace days');
          await mailer.send('grace_over', r.owner_email, { ...owner, deleteAfter: row(r.slug).delete_after }, r.slug);
        }
        if ((r.status === 'paused' || r.status === 'closed') && r.delete_after && Date.parse(r.delete_after) <= t && r.slug !== defaultSlug) {
          // the keep date has passed: the company is removed, as the emails said it would be
          removeCompany(r, 'Its keep date passed');
          continue;
        }
        if ((r.status === 'paused' || r.status === 'closed') && r.delete_after && !r.demo) {
          const left = Date.parse(r.delete_after) - t;
          for (const days of [30, 7]) {
            if (left <= days * DAY && left > 0 && !rem[`del${days}`] && !(days === 30 && left <= 7 * DAY)) {
              remind(r.slug, `del${days}`);
              await mailer.send('deletion_warning', r.owner_email, { ...owner, closed: r.status === 'closed', since: r.closed_at || r.paused_at || r.trial_ends_at, deleteAfter: r.delete_after, days }, r.slug);
            }
          }
        }
        if (r.pending_plan && r.stripe_subscription && r.stripe_item && r.paid_through && Date.parse(r.paid_through) - t <= 2 * DAY) {
          const n = Math.max(1, countSeats(r.slug));
          await stripe.call('POST', `/subscriptions/${r.stripe_subscription}`, { items: { 0: { id: r.stripe_item, ...(await itemPrice(r, r.pending_plan, r.pending_interval)), quantity: n } }, proration_behavior: 'none' });
          setRow(r.slug, { plan: r.pending_plan, interval: r.pending_interval, pending_plan: null, pending_interval: null, billed_seats: n });
          event(r.slug, 'plan.changed', `${P.PLANS[r.pending_plan].name} at renewal`);
        }
        // people removed during the period come off at the renewal: the new bill counts who is there then
        else if (stripe.ready && r.stripe_subscription && r.stripe_item && r.status === 'active' && !r.closing_at && r.paid_through && Date.parse(r.paid_through) - t <= 2 * DAY) {
          const n = countSeats(r.slug);
          if (n < (r.billed_seats || 0)) {
            await stripe.call('POST', `/subscription_items/${r.stripe_item}`, { quantity: Math.max(1, n), proration_behavior: 'none' });
            setRow(r.slug, { billed_seats: n });
            event(r.slug, 'seats', `${n} people from the renewal`);
          }
        }
      } catch (e) { log.error('sweep', r.slug, e.message); }
    }
    try { await invc.sweep(); } catch (e) { log.error('invoices', e.message); }
    eraseRemoved();
    // when each company was last used (for your console)
    for (const [slug, app] of tenants) {
      try { const t2 = (app.db.prepare('SELECT MAX(last_used_at) AS t FROM sessions').get() || {}).t; if (t2) setRow(slug, { last_used_at: `${t2.replace(' ', 'T')}Z` }); } catch { /* empty */ }
    }
  }
  const sweeper = setInterval(() => { sweep().catch((e) => log.error('sweep', e)); }, opts.sweepMs || 10 * 60000);
  sweeper.unref();

  // ---------------- your console ----------------
  function consoleUser(req) {
    const h = req.headers.authorization || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    const s = tok && store.prepare('SELECT * FROM console_sessions WHERE token = ?').get(sha(tok));
    need(s && Date.parse(s.created_at) > now() - 12 * 3600000 && adminEmails.has(s.email), 401, 'Sign in to the console');
    return s.email;
  }
  function companyStats(r) {
    const app = tenantApp(r.slug);
    if (!app) return { people: 0, tracked_today: 0 };
    const today = T.localDay(now(), app.ctx.calc.companyTz());
    return {
      people: countSeats(r.slug),
      people_counted: app.ctx.peopleCount ? app.ctx.peopleCount() : 0,
      tracked_today: app.db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM time_entries WHERE started_at >= ?').get(iso(now() - DAY)).n,
      day: today,
    };
  }
  // when anyone at the company last used it (their own sign-ins, read live)
  const lastUsed = (r) => {
    const app = tenants.get(r.slug);
    if (!app) return r.last_used_at || null;
    try { const t = (app.db.prepare('SELECT MAX(last_used_at) AS t FROM sessions').get() || {}).t; return t ? `${String(t).replace(' ', 'T')}${/Z|[+-]\d\d:?\d\d$/.test(t) ? '' : 'Z'}` : r.last_used_at || null; } catch { return r.last_used_at || null; }
  };
  // a company that never paid anything (a trial, a test, a pilot that didn't go ahead) can be removed any
  // time; one that has paid only once it is past its keep date. Either way its folder is moved aside, not erased.
  const neverPaid = (r) => !r.stripe_subscription && !store.prepare("SELECT 1 FROM payments WHERE slug = ? AND status IN ('paid','succeeded') LIMIT 1").get(r.slug)
    && !store.prepare('SELECT 1 FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.slug = ? LIMIT 1').get(r.slug);
  const removable = (r) => r.status !== 'deleted' && r.slug !== defaultSlug && !r.comped && (neverPaid(r) || (paused(r) && r.delete_after && Date.parse(r.delete_after) <= now()));
  // a bank-transfer company is billed for the people set by hand on its invoicing, else everyone on it
  const billSeats = (r) => (Number(r.inv_people) > 0 ? Number(r.inv_people) : r.seats || 0);
  const companyOut = (r) => {
    const each = eachCents(r);
    const monthly = r.comped ? 0 : Math.round((r.seats || 0) * (r.interval === 'year' ? each / 12 : each));
    const late = store.prepare("SELECT at FROM payments WHERE slug = ? AND status = 'failed' ORDER BY at DESC LIMIT 1").get(r.slug);
    return { inv_people: r.manual_billing && Number(r.inv_people) > 0 ? Number(r.inv_people) : null, people_limit: Number.isInteger(r.people_limit) && r.people_limit > 0 ? r.people_limit : null, channel: r.channel === 'early' ? 'early' : 'stable', slug: r.slug, name: r.name, address: hostOf(r.slug), url: urlOf(r.slug), country: (byCode(r.country) || {}).name || r.country, owner_email: r.owner_email, owner_name: r.owner_name, status: r.status, plan: r.plan, interval: r.interval, seats: r.seats, seats_peak: (() => { const m = invc.localDay(r.slug).slice(0, 7); return Math.max(invc.seatsIn(r.slug, m) || 0, r.seats || 0); })(), seats_peak_last: (() => { const d = invc.localDay(r.slug); const pm = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7); return invc.seatsIn(r.slug, pm) || 0; })(), invoice_price: r.manual_billing ? (() => { const pr = invc.priceFor(r, invc.localDay(r.slug).slice(0, 7)); return { currency: pr.currency, amount: pr.amount, text: invc.fmt(pr.amount, pr.currency), monthly: Math.round(billSeats(r) * pr.amount), monthly_text: invc.fmt(Math.round(billSeats(r) * pr.amount), pr.currency) }; })() : null, monthly_cents: ['active', 'past_due'].includes(r.status) && !r.comped && !(r.manual_billing && invc.priceFor(r, invc.localDay(r.slug).slice(0, 7)).currency !== 'usd') ? (r.manual_billing ? Math.round(billSeats(r) * invc.priceFor(r, invc.localDay(r.slug).slice(0, 7)).amount) : monthly) : 0, after_trial_cents: r.status === 'trial' ? monthly : 0, comped: !!r.comped, manual_billing: !!r.manual_billing, each_cents: Math.round(each / (r.interval === 'year' ? 12 : 1)), custom_cents: r.custom_cents, custom_note: r.custom_note, list_cents: P.seatCents(P.DEFAULT_PLAN, 'month'), legacy: !P.ORDER.includes(r.plan), plan_name: (P.PLANS[r.plan] || {}).name || r.plan, pending_plan: r.pending_plan, trial_ends_at: r.trial_ends_at, grace_ends_at: r.grace_ends_at, paused_at: r.paused_at, closing_at: r.closing_at, delete_after: r.delete_after, created_at: r.created_at, last_used_at: lastUsed(r), trial_days: P.TRIAL_DAYS, failed_at: late ? late.at : null, due_for_deletion: !!(r.delete_after && Date.parse(r.delete_after) <= now() && paused(r)), removable: removable(r), never_paid: neverPaid(r), demo: !!r.demo, demo_left: r.demo && r.status === 'trial' && r.trial_ends_at ? Math.max(0, Math.ceil((Date.parse(r.trial_ends_at) - now()) / DAY)) : null, demo_samples: !!(r.demo && (() => { const a = tenantApp(r.slug); return a && a.ctx.cfg.demoSample; })()), owner_waiting: r.demo ? (() => { const a = tenantApp(r.slug); const o = a && a.db.prepare("SELECT must_change_pw FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get(); return !!(o && o.must_change_pw); })() : false };
  };

  // ---------------- the plain address and the console: their API ----------------
  const api = [];
  const on = (method, pattern, handler, o = {}) => { const keys = []; const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`); api.push({ method, re, keys, handler, raw: !!o.raw }); };

  on('GET', '/api/platform/config', () => ({ base_domain: base, apex: apexUrl, trial_days: P.TRIAL_DAYS, countries: COUNTRIES.map((c) => ({ code: c.code, name: c.name, tz: c.tz, money: c.money, currency: c.currency, holidays: !!c.holidays })), plans: P.ORDER.map((k) => ({ id: k, name: P.PLANS[k].name, blurb: P.PLANS[k].blurb, year_cents: P.seatCents(k, 'year'), month_cents: P.seatCents(k, 'month') })), mail: mailer.configured, payments: stripe.ready, signup: signupMode }));
  on('GET', '/api/platform/legacy', () => ({ url: defaultSlug ? urlOf(defaultSlug) : null }));

  // Without a mail server the code is shown on screen, for trying Staffwarden out on a laptop. On a live
  // server (NODE_ENV=production) sign-up waits until mail works: the code proves the email is yours.
  const showCodes = opts.showCodes ?? process.env.NODE_ENV !== 'production';
  // 'approval': companies ask for access and an admin approves them (the default); 'open': anyone signs up
  const signupMode = (opts.signupMode || process.env.SIGNUP_MODE || 'approval') === 'open' ? 'open' : 'approval';
  const needMail = () => need(mailer.configured || showCodes, 503, 'Sign-up opens once this server can send email');
  const codeOut = (sent) => (mailer.configured || !showCodes ? {} : { dev_code: sent.code });
  on('POST', '/api/platform/signup/start', async ({ req, body }) => {
    need(signupMode === 'open', 403, 'Staffwarden opens to companies by request. Ask for access instead.');
    limit(`su:${ipOf(req)}`, 8, 3600000);
    needMail();
    need(body.agree === true, 400, 'Agree to the Terms and the Privacy Policy to sign up');
    const name = str(body.name, 'name', 100).trim();
    need(name.length >= 2, 400, 'Type your name');
    const email = str(body.email, 'email', 200).trim().toLowerCase();
    need(/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email), 400, 'That doesn’t look like an email address');
    limit(`sue:${email}`, 5, 3600000);
    const password = str(body.password, 'password', 200);
    const bad = passwordProblem(password, { email, name });
    need(!bad, 400, bad);
    const { salt, hash } = hashPassword(password);
    const token = newToken();
    const id = Number(store.prepare('INSERT INTO signups (token, email, name, pw_salt, pw_hash, created_at, terms_at) VALUES (?,?,?,?,?,?,?)').run(sha(token), email, name, salt, hash, iso(), iso()).lastInsertRowid);
    const sent = await sendCode({ id, email }, name);
    return { token, email, ...codeOut(sent) };
  });
  on('POST', '/api/platform/signup/resend', async ({ req, body }) => {
    limit(`sur:${ipOf(req)}`, 10, 3600000);
    const s = signupOf(body.token);
    need(s && !s.slug, 404, 'Start again: that sign-up ran out');
    need(!s.code_sent_at || now() - Date.parse(s.code_sent_at) > 45000, 429, 'Wait a moment before asking for another code');
    needMail();
    const sent = await sendCode(s, s.name);
    return { ok: true, ...codeOut(sent) };
  });
  on('POST', '/api/platform/signup/verify', ({ body }) => {
    const s = signupOf(body.token);
    need(s && !s.slug, 404, 'Start again: that sign-up ran out');
    if (s.verified_at) return { ok: true };
    // a new code resets the per-code count, so the sign-up as a whole also stops after 20 wrong codes
    need((s.wrong_total || 0) < 20, 404, 'Start again: that sign-up had too many wrong codes');
    need(s.tries < 6, 429, 'Too many wrong codes. Ask for a new one.');
    const code = String(body.code || '').replace(/\D/g, '');
    need(code.length === 6, 400, 'The code has 6 digits');
    need(s.code_expires_at && Date.parse(s.code_expires_at) > now(), 400, 'That code ran out. Ask for a new one.');
    if (sha(`${code}|${s.id}`) !== s.code_hash) { store.prepare('UPDATE signups SET tries = tries + 1, wrong_total = wrong_total + 1 WHERE id = ?').run(s.id); throw new HttpError(400, 'That code isn’t right. Check the email and try again.'); }
    store.prepare('UPDATE signups SET verified_at = ? WHERE id = ?').run(iso(), s.id);
    return { ok: true };
  });
  on('GET', '/api/platform/signup/address', ({ query }) => {
    const want = String(query.get('slug') || '').trim().toLowerCase();
    if (want) { const why = validSlug(want); return { slug: want, free: !why, why }; }
    const s = suggestSlug(query.get('name') || '');
    return { slug: s, free: !!s && !validSlug(s), why: s ? validSlug(s) : 'Type a name' };
  });
  on('POST', '/api/platform/signup/company', ({ body }) => {
    need(signupMode === 'open', 403, 'Staffwarden opens to companies by request. Ask for access instead.');
    const s = signupOf(body.token);
    need(s && s.verified_at, 400, 'Check your email first');
    need(!s.slug, 409, 'Your company is already set up');
    const name = str(body.company, 'company', 80).trim();
    need(name.length >= 2, 400, 'Type the company’s name');
    const slug = str(body.slug, 'slug', 40).trim().toLowerCase();
    const why = validSlug(slug);
    need(!why, 400, why);
    need(byCode(body.country), 400, 'Choose a country');
    const size = ['1-10', '11-50', '51-200', '200+'].includes(body.size) ? body.size : null;
    const { ownerId } = createCompany({ slug, name, country: body.country, size, owner: { email: s.email, name: s.name, salt: s.pw_salt, hash: s.pw_hash } });
    store.prepare('UPDATE signups SET slug = ? WHERE id = ?').run(slug, s.id);
    mailer.send('welcome', s.email, { name: s.name, company: name, host: hostOf(slug), url: urlOf(slug), trialEnds: row(slug).trial_ends_at }, slug).catch(() => {});
    return { slug, url: urlOf(slug), address: hostOf(slug), handoff: makeHandoff(slug, ownerId), trial_ends_at: row(slug).trial_ends_at };
  });

  // ---------------- asking for access (the approval sign-up) ----------------
  // A company asks, confirms its email with a code, and waits. Nothing is created until a console admin
  // approves it; the approval emails a one-time setup link, and setup creates the company.
  const SIZES = { '1-10': '1–10 people', '11-50': '11–50 people', '51-200': '51–200 people', '200+': 'More than 200' };
  const requestOf = (token) => store.prepare('SELECT * FROM access_requests WHERE token = ?').get(sha(token || ''));
  const requestOut = (r) => ({ status: r.status, name: r.name, email: r.email, company: r.company, size: r.size, size_text: SIZES[r.size] || null, country: r.country, created_at: r.created_at, verified_at: r.verified_at });
  async function sendRequestCode(r) {
    const code = code6();
    store.prepare('UPDATE access_requests SET code_hash = ?, code_sent_at = ?, code_expires_at = ?, tries = 0 WHERE id = ?').run(sha(`${code}|r${r.id}`), iso(), iso(now() + 15 * 60000), r.id);
    const m = await mailer.send('code', r.email, { name: r.name, code: `${code.slice(0, 3)} ${code.slice(3)}` });
    return { code, mailed: m.sent };
  }
  const consoleUrl = `${scheme}://admin.${base}${portPart}/#/requests`;
  on('POST', '/api/platform/request/start', async ({ req, body }) => {
    need(signupMode === 'approval', 404, 'Start a free trial instead');
    limit(`rq:${ipOf(req)}`, 8, 3600000);
    needMail();
    need(body.agree === true, 400, 'Agree to the Terms and the Privacy Policy to ask for access');
    const name = str(body.name, 'name', 100).trim();
    need(name.length >= 2, 400, 'Type your name');
    const email = str(body.email, 'email', 200).trim().toLowerCase();
    need(/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email), 400, 'That doesn’t look like an email address');
    limit(`rqe:${email}`, 5, 3600000);
    const company = str(body.company, 'company', 80).trim();
    need(company.length >= 2, 400, 'Type the company’s name');
    need(byCode(body.country), 400, 'Choose a country');
    const size = SIZES[body.size] ? body.size : null;
    const note = String(body.note || '').trim().slice(0, 600) || null;
    // one open request per email; a declined one can ask again after 30 days
    const open = store.prepare("SELECT 1 FROM access_requests WHERE email = ? AND status IN ('waiting','approved')").get(email);
    need(!open, 409, 'This email already has a request in. We’ll email you when it’s approved.');
    const no = store.prepare("SELECT decided_at FROM access_requests WHERE email = ? AND status = 'declined' ORDER BY id DESC LIMIT 1").get(email);
    need(!no || Date.parse(no.decided_at) < now() - 30 * DAY, 409, 'We couldn’t approve this email recently. You can ask again 30 days after that.');
    const token = newToken();
    const id = Number(store.prepare('INSERT INTO access_requests (token, email, name, company, size, country, note, created_at, terms_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(sha(token), email, name, company, size, body.country, note, iso(), iso()).lastInsertRowid);
    const sent = await sendRequestCode({ id, email, name });
    return { token, email, ...codeOut(sent) };
  });
  on('POST', '/api/platform/request/resend', async ({ req, body }) => {
    limit(`rqr:${ipOf(req)}`, 10, 3600000);
    const r = requestOf(body.token);
    need(r && r.status === 'unconfirmed', 404, 'Start again: that request ran out');
    need(!r.code_sent_at || now() - Date.parse(r.code_sent_at) > 45000, 429, 'Wait a moment before asking for another code');
    needMail();
    const sent = await sendRequestCode(r);
    return { ok: true, ...codeOut(sent) };
  });
  on('POST', '/api/platform/request/verify', ({ body }) => {
    const r = requestOf(body.token);
    need(r && ['unconfirmed', 'waiting', 'approved', 'done'].includes(r.status), 404, 'Start again: that request ran out');
    if (r.status !== 'unconfirmed') return requestOut(r);
    need(r.wrong_total < 20, 404, 'Start again: that request had too many wrong codes');
    need(r.tries < 6, 429, 'Too many wrong codes. Ask for a new one.');
    const code = String(body.code || '').replace(/\D/g, '');
    need(code.length === 6, 400, 'The code has 6 digits');
    need(r.code_expires_at && Date.parse(r.code_expires_at) > now(), 400, 'That code ran out. Ask for a new one.');
    if (sha(`${code}|r${r.id}`) !== r.code_hash) { store.prepare('UPDATE access_requests SET tries = tries + 1, wrong_total = wrong_total + 1 WHERE id = ?').run(r.id); throw new HttpError(400, 'That code isn’t right. Check the email and try again.'); }
    // a second request from the same email that got confirmed in the meantime wins; this one steps aside
    need(!store.prepare("SELECT 1 FROM access_requests WHERE email = ? AND status IN ('waiting','approved') AND id != ?").get(r.email, r.id), 409, 'This email already has a request in. We’ll email you when it’s approved.');
    store.prepare("UPDATE access_requests SET status = 'waiting', verified_at = ?, code_hash = NULL WHERE id = ?").run(iso(), r.id);
    const c = byCode(r.country);
    for (const a of adminEmails) mailer.send('access_request', a, { company: r.company, name: r.name, email: r.email, size: SIZES[r.size], country: c ? c.name : r.country, note: r.note, url: consoleUrl }).catch(() => {});
    return requestOut({ ...r, status: 'waiting', verified_at: iso() });
  });
  on('POST', '/api/platform/request/status', ({ body }) => {
    const r = requestOf(body.token);
    need(r, 404, 'We couldn’t find that request');
    return requestOut(r);
  });
  on('POST', '/api/platform/request/withdraw', ({ body }) => {
    const r = requestOf(body.token);
    need(r && ['unconfirmed', 'waiting'].includes(r.status), 400, 'This request can’t be withdrawn now');
    store.prepare("UPDATE access_requests SET status = 'withdrawn', decided_at = ? WHERE id = ?").run(iso(), r.id);
    return { ok: true };
  });

  // the setup link from the approval email: it works once, for 7 days
  const setupOf = (t) => {
    const r = store.prepare("SELECT * FROM access_requests WHERE setup_hash = ? AND status = 'approved'").get(sha(t || ''));
    need(r, 404, 'This setup link was already used, or it was cancelled. Ask us for a new one.');
    need(Date.parse(r.setup_expires_at) > now(), 410, 'This setup link ran out. Reply to the approval email and we’ll send a new one.');
    return r;
  };
  on('POST', '/api/platform/setup/check', ({ req, body }) => {
    limit(`sc:${ipOf(req)}`, 60, 15 * 60000);
    const r = setupOf(body.t);
    const c = byCode(r.country) || byCode('OTHER');
    return { company: r.company, name: r.name, email: r.email, country: c.code, country_name: c.name, money: c.money, holidays: !!c.holidays, tz: c.tz, trial_days: r.trial_days || P.TRIAL_DAYS, slug: suggestSlug(r.company) };
  });
  on('POST', '/api/platform/setup', ({ req, body }) => {
    limit(`su2:${ipOf(req)}`, 20, 15 * 60000);
    const r = setupOf(body.t);
    const slug = str(body.slug, 'slug', 40).trim().toLowerCase();
    const why = validSlug(slug);
    need(!why, 400, why);
    const password = str(body.password, 'password', 200);
    const bad = passwordProblem(password, { email: r.email, name: r.name });
    need(!bad, 400, bad);
    const tz = body.tz && T.validZone(String(body.tz)) ? String(body.tz) : null;
    // claim the link first, so two clicks can't make two companies
    const claimed = store.prepare("UPDATE access_requests SET status = 'done', setup_hash = NULL, slug = ? WHERE id = ? AND status = 'approved'").run(slug, r.id);
    need(claimed.changes === 1, 404, 'This setup link was already used.');
    const { salt, hash } = hashPassword(password);
    let made;
    try { made = createCompany({ slug, name: r.company, country: r.country, size: r.size, owner: { email: r.email, name: r.name, salt, hash }, trialDays: r.trial_days || P.TRIAL_DAYS, plan: r.plan || 'business', tz }); }
    catch (e) { store.prepare("UPDATE access_requests SET status = 'approved', setup_hash = ?, slug = NULL WHERE id = ?").run(r.setup_hash, r.id); throw e; }
    event(slug, 'approved', `Asked ${r.created_at.slice(0, 10)}, approved by ${r.decided_by || 'an admin'}`);
    mailer.send('welcome', r.email, { name: r.name, company: r.company, host: hostOf(slug), url: urlOf(slug), trialEnds: row(slug).trial_ends_at }, slug).catch(() => {});
    return { slug, url: urlOf(slug), address: hostOf(slug), handoff: makeHandoff(slug, made.ownerId), trial_ends_at: row(slug).trial_ends_at };
  });

  on('POST', '/api/platform/find', ({ req, body }) => {
    limit(`find:${ipOf(req)}`, 20, 15 * 60000);
    const email = str(body.email, 'email', 200).trim().toLowerCase();
    need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 400, 'That doesn’t look like an email address');
    return { companies: companiesOf(email) };
  });
  on('POST', '/api/platform/forgot', async ({ req, body }) => {
    limit(`fg:${ipOf(req)}`, 10, 15 * 60000);
    const email = str(body.email, 'email', 200).trim().toLowerCase();
    for (const c of companiesOf(email)) { const app = tenantApp(c.slug); if (app && app.ctx.requestReset) await app.ctx.requestReset(email).catch(() => {}); }
    return { ok: true };
  });

  on('POST', '/api/platform/stripe/webhook', async ({ req, rawBody }) => {
    need(stripe.verify(rawBody, req.headers['stripe-signature']), 400, 'Bad signature');
    let ev; try { ev = JSON.parse(rawBody); } catch { throw new HttpError(400, 'Bad JSON'); }
    return onStripeEvent(ev);
  }, { raw: true });

  const capabilities = require('./capabilities').mountCapabilities({ on, consoleUser, store, iso, need, row, setRow, event, tenantApp });
  const releases = require('./releases').mountReleases({ on, consoleUser, store, iso, now, need, row, event, log, slugs: () => store.prepare("SELECT slug FROM companies WHERE status != 'deleted'").all().map((r) => r.slug) });
  // console: encryption of screenshots, and later releases
  const encryption = require('./encryption').mountEncryption({
    on, consoleUser, store, iso, need, HttpError, log, keys: shotKeys, opts: { passMs: opts.encryptPassMs },
    slugs: () => store.prepare("SELECT slug FROM companies WHERE status != 'deleted'").all().map((r) => r.slug),
    tenantApp,
  });
  // console
  on('POST', '/api/console/code', async ({ req, body }) => {
    limit(`cc:${ipOf(req)}`, 6, 15 * 60000);
    const email = String(body.email || '').trim().toLowerCase();
    if (adminEmails.has(email)) {
      const code = code6();
      store.prepare('INSERT INTO console_codes (email, code_hash, expires_at, tries) VALUES (?,?,?,0) ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0').run(email, sha(`${code}|${email}`), iso(now() + 10 * 60000));
      // not awaited: the answer comes back just as fast for an address that isn't an admin
      Promise.resolve().then(() => mailer.send('console_code', email, { code: `${code.slice(0, 3)} ${code.slice(3)}` })).catch(() => {});
    }
    return { ok: true };
  });
  on('POST', '/api/console/login', ({ req, body }) => {
    limit(`cl:${ipOf(req)}`, 10, 15 * 60000);
    const email = String(body.email || '').trim().toLowerCase();
    limit(`cle:${email}`, 15, 3600000);   // per address too, so guesses from many places still add up
    const c = store.prepare('SELECT * FROM console_codes WHERE email = ?').get(email);
    need(c && Date.parse(c.expires_at) > now() && c.tries < 5 && adminEmails.has(email), 400, 'That code isn’t right or ran out');
    if (sha(`${String(body.code || '').replace(/\D/g, '')}|${email}`) !== c.code_hash) { store.prepare('UPDATE console_codes SET tries = tries + 1 WHERE email = ?').run(email); throw new HttpError(400, 'That code isn’t right or ran out'); }
    store.prepare('DELETE FROM console_codes WHERE email = ?').run(email);
    const token = newToken();
    store.prepare('INSERT INTO console_sessions (token, email, created_at) VALUES (?,?,?)').run(sha(token), email, iso());
    return { token, email };
  });
  on('POST', '/api/console/logout', ({ req }) => {
    const h = req.headers.authorization || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (tok) store.prepare('DELETE FROM console_sessions WHERE token = ?').run(sha(tok));
    return { ok: true };
  });
  // ---------------- access requests, in the console ----------------
  const requestRow = (r) => {
    const c = byCode(r.country);
    const domain = r.email.split('@')[1] || '';
    const personal = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol|proton|protonmail|gmx|mail|yandex|zoho)\./i.test(domain);
    return { id: r.id, status: r.status, name: r.name, email: r.email, company: r.company, size: r.size, size_text: SIZES[r.size] || null, country: r.country, country_name: c ? c.name : r.country,
      note: r.note, created_at: r.created_at, verified_at: r.verified_at, decided_at: r.decided_at, decided_by: r.decided_by, trial_days: r.trial_days, plan: r.plan, message: r.message,
      setup_expires_at: r.status === 'approved' ? r.setup_expires_at : null, slug: r.slug, domain, personal_email: personal, thin_note: !r.note || r.note.trim().length < 12 };
  };
  const reqById = (id) => { const r = store.prepare('SELECT * FROM access_requests WHERE id = ?').get(Number(id)); need(r && r.status !== 'unconfirmed', 404, 'No such request'); return r; };
  on('GET', '/api/console/requests', ({ req }) => {
    consoleUser(req);
    const rows = store.prepare("SELECT * FROM access_requests WHERE status != 'unconfirmed' ORDER BY (status = 'waiting') DESC, COALESCE(verified_at, created_at) DESC LIMIT 300").all();
    return { requests: rows.map(requestRow), plans: P.ORDER.map((k) => ({ id: k, name: P.PLANS[k].name })), trial_days: P.TRIAL_DAYS, mail: mailer.configured };
  });
  on('POST', '/api/console/requests/:id/approve', async ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = reqById(params.id);
    need(r.status === 'waiting', 400, 'Only a waiting request can be approved');
    const days = Math.round(Number(body.trial_days || P.TRIAL_DAYS));
    need(days >= 1 && days <= 60, 400, 'Give a trial of 1 to 60 days');
    const plan = P.PLANS[body.plan] ? body.plan : P.DEFAULT_PLAN;
    const message = String(body.message || '').trim().slice(0, 500) || null;
    const t = newToken();
    store.prepare("UPDATE access_requests SET status = 'approved', decided_at = ?, decided_by = ?, trial_days = ?, plan = ?, message = ?, setup_hash = ?, setup_expires_at = ? WHERE id = ?")
      .run(iso(), who, days, plan, message, sha(t), iso(now() + 7 * DAY), r.id);
    const link = `${apexUrl}/setup#t=${t}`;
    const m = await mailer.send('access_approved', r.email, { name: r.name, company: r.company, trialDays: days, message, link });
    // without a mail server the link is shown here, once, to pass on by hand
    return { ...requestRow(reqById(r.id)), mailed: !!m.sent, ...(m.sent ? {} : { link }) };
  });
  on('POST', '/api/console/requests/:id/decline', async ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = reqById(params.id);
    need(r.status === 'waiting', 400, 'Only a waiting request can be declined');
    const message = String(body.message || '').trim().slice(0, 500) || null;
    store.prepare("UPDATE access_requests SET status = 'declined', decided_at = ?, decided_by = ?, message = ? WHERE id = ?").run(iso(), who, message, r.id);
    if (body.tell !== false) mailer.send('access_declined', r.email, { name: r.name, company: r.company, message }).catch(() => {});
    return requestRow(reqById(r.id));
  });
  // undo: an approval's setup link stops working; a decline goes back to waiting
  on('POST', '/api/console/requests/:id/reopen', ({ req, params }) => {
    consoleUser(req);
    const r = reqById(params.id);
    need(['approved', 'declined'].includes(r.status), 400, 'This request can’t be moved back');
    store.prepare("UPDATE access_requests SET status = 'waiting', decided_at = NULL, decided_by = NULL, setup_hash = NULL, setup_expires_at = NULL WHERE id = ?").run(r.id);
    return requestRow(reqById(r.id));
  });
  // a new setup link for an approval whose link ran out
  on('POST', '/api/console/requests/:id/resend', async ({ req, params }) => {
    consoleUser(req);
    const r = reqById(params.id);
    need(r.status === 'approved', 400, 'Only an approved request has a setup link');
    const t = newToken();
    store.prepare('UPDATE access_requests SET setup_hash = ?, setup_expires_at = ? WHERE id = ?').run(sha(t), iso(now() + 7 * DAY), r.id);
    const link = `${apexUrl}/setup#t=${t}`;
    const m = await mailer.send('access_approved', r.email, { name: r.name, company: r.company, trialDays: r.trial_days || P.TRIAL_DAYS, message: r.message, link });
    return { ...requestRow(reqById(r.id)), mailed: !!m.sent, ...(m.sent ? {} : { link }) };
  });

  on('GET', '/api/console/overview', ({ req }) => {
    consoleUser(req);
    const rows = store.prepare("SELECT * FROM companies WHERE status != 'deleted' ORDER BY created_at DESC").all();
    for (const r of rows) { const n = countSeats(r.slug); if (n !== r.seats) { setRow(r.slug, { seats: n }); r.seats = n; } }
    const list = rows.map(companyOut);
    const paying = list.filter((c) => ['active', 'past_due'].includes(c.status) && !c.comped);
    const monthAgo = iso(now() - 30 * DAY);
    const before = store.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM payments WHERE status = 'paid' AND at < ? AND at >= ?").get(monthAgo, iso(now() - 60 * DAY)).s;
    const last = store.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM payments WHERE status = 'paid' AND at >= ?").get(monthAgo).s;
    return {
      mrr_cents: paying.reduce((a, c) => a + c.monthly_cents, 0), paid_30d_cents: last, paid_prev_30d_cents: before,
      paying: paying.length, trials: list.filter((c) => c.status === 'trial' && !c.demo).length, demos: list.filter((c) => c.demo).length, trials_ending_week: list.filter((c) => c.status === 'trial' && !c.demo && c.trial_ends_at && Date.parse(c.trial_ends_at) - now() < 7 * DAY).length,
      people: paying.reduce((a, c) => a + (c.seats || 0), 0), attention: list.filter((c) => c.status === 'past_due' || c.due_for_deletion).length,
      invoices_late: (() => { try { return invc.list(new URLSearchParams('show=late&limit=10')).counts.late; } catch { return 0; } })(), transfer_companies: list.filter((c) => c.manual_billing && !c.demo && !c.comped).map((c) => ({ slug: c.slug, name: c.name })), transfer_free: list.filter((c) => c.manual_billing && c.comped).map((c) => c.name),
      companies: list, mail: mailer.configured, payments: stripe.ready, signup: signupMode,
      requests_waiting: store.prepare("SELECT COUNT(*) AS n FROM access_requests WHERE status = 'waiting'").get().n,
      months: (() => {
        const out = [], d = new Date(now());
        for (let i = 5; i >= 0; i--) {
          const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)), n = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
          out.push({ month: m.toISOString().slice(0, 7),
            paid_cents: store.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM payments WHERE status = 'paid' AND at >= ? AND at < ?").get(m.toISOString(), n.toISOString()).s,
            signups: store.prepare('SELECT COUNT(*) AS n FROM companies WHERE created_at >= ? AND created_at < ?').get(m.toISOString(), n.toISOString()).n });
        }
        return out;
      })(),
    };
  });
  on('GET', '/api/console/companies/:slug', ({ req, params }) => {
    consoleUser(req);
    const r = row(params.slug);
    need(r && r.status !== 'deleted', 404, 'No such company');
    return {
      ...companyOut(r), ...companyStats(r),
      payments: store.prepare('SELECT at, amount_cents, currency, status, description, seats FROM payments WHERE slug = ? ORDER BY at DESC LIMIT 36').all(r.slug),
      events: store.prepare('SELECT at, kind, detail FROM company_events WHERE slug = ? ORDER BY id DESC LIMIT 40').all(r.slug),
      paid_total_cents: store.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM payments WHERE slug = ? AND status = 'paid'").get(r.slug).s,
      mail: store.prepare('SELECT at, kind, to_addr, ok, error FROM mail_log WHERE slug = ? ORDER BY id DESC LIMIT 12').all(r.slug),
    };
  });
  // a company on its trial that pays by bank transfer starts paying now: the trial ends today and invoicing
  // counts from now (the first invoice covers today to the end of the month)
  on('POST', '/api/console/companies/:slug/end-trial', ({ req, params }) => {
    const who = consoleUser(req);
    const r = row(params.slug);
    need(r && r.status !== 'deleted', 404, 'No such company');
    need(r.status === 'trial' && !r.demo, 409, 'Only a company on its trial');
    need(r.manual_billing, 409, 'Turn on bank transfer first; a card company starts paying through checkout');
    setRow(r.slug, { trial_ends_at: iso(), billing_starts: iso(), billing_ends: null });
    markActive(r.slug, `Trial ended by ${who}: paying by bank transfer from today`);
    return companyOut(row(r.slug));
  });
  on('POST', '/api/console/companies/:slug/extend', ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = row(params.slug);
    need(r && r.status !== 'deleted', 404, 'No such company');
    const days = Math.round(Number(body.days));
    need(days >= 1 && days <= 60, 400, 'Give 1 to 60 days');
    if (r.status === 'past_due') setRow(r.slug, { grace_ends_at: iso(Math.max(now(), Date.parse(r.grace_ends_at || iso())) + days * DAY) });
    else if (r.status === 'trial' || (r.status === 'paused' && !r.stripe_subscription)) {
      const from = r.status === 'trial' ? Math.max(now(), Date.parse(r.trial_ends_at || iso())) : now();
      setRow(r.slug, { status: 'trial', trial_ends_at: iso(from + days * DAY), paused_at: null, delete_after: null, reminders: '{}' });
      const app = tenantApp(r.slug); if (app) app.ctx.emitAll('me');
      // a demo's one-time password lasts as long as the demo
      if (r.demo && app) app.db.prepare("UPDATE users SET otp_expires_at = ? WHERE role = 'owner' AND must_change_pw = 1").run(iso(from + days * DAY));
    } else throw new HttpError(400, 'Only a trial, a paused trial or a late payment can be given more days');
    event(r.slug, 'extended', `${days} days by ${who}`);
    return companyOut(row(r.slug));
  });
  // The most people a company can have: what it bought (say 12). Everyone switched on counts, invited or
  // not, but not the owner. Lowering it below who's there switches nobody off; it only stops adding more.
  on('POST', '/api/console/companies/:slug/people-limit', ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = row(params.slug);
    need(r && r.status !== 'deleted', 404, 'No such company');
    let v = body.limit;
    if (v === null || v === '' || v === undefined) v = null;
    else { v = Number(v); need(Number.isInteger(v) && v >= 1 && v <= 100000, 400, 'Give a whole number of people, 1 or more, or leave it empty for no limit'); }
    if (v !== (r.people_limit ?? null)) {
      setRow(r.slug, { people_limit: v });
      event(r.slug, 'people_limit', v == null ? `No limit, by ${who}` : `${v} ${v === 1 ? 'person' : 'people'}, by ${who}`);
      const app = tenantApp(r.slug); if (app) app.ctx.emitAll('me');
    }
    const fresh = row(r.slug);
    return { ...companyOut(fresh), ...companyStats(fresh) };
  });

  // The apps and websites a company paints solid black in every screenshot (on top of the built-in private
  // windows). Same list the owner edits in their own Settings; the console can set it too, per company. The
  // app honours it on the computer before anything is sent. Matched by name against the window's app and title.
  on('GET', '/api/console/companies/:slug/blackout', ({ req, params }) => {
    consoleUser(req);
    const r = row(params.slug); need(r && r.status !== 'deleted', 404, 'No such company');
    const app = tenantApp(r.slug);
    const apps = app ? (app.ctx.cfg.blackoutApps || []).filter((a) => String(a).toLowerCase() !== 'whatsapp') : [];
    return { apps };
  });
  on('POST', '/api/console/companies/:slug/blackout', ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = row(params.slug); need(r && r.status !== 'deleted', 404, 'No such company');
    const app = tenantApp(r.slug); need(app, 409, 'That company is not running');
    need(Array.isArray(body.apps), 400, 'apps must be a list');
    const clean = [...new Set(body.apps.map((x) => String(x).trim()).filter(Boolean))].slice(0, 20);
    need(clean.every((x) => x.length <= 40), 400, 'Each name must be 40 characters or fewer');
    app.ctx.saveSetting('blackoutApps', clean);
    event(r.slug, 'blackout', `Blacked-out apps set to ${clean.length ? clean.join(', ') : 'none'} by ${who}`);
    app.ctx.emitAll('me');
    return { apps: clean };
  });
  // A company's own price a person a month, or back to the list price. One on an older plan that goes back
  // to the list price moves to the one plan: at once without a card, at its renewal with one. A card
  // subscription gets the new price from its next bill; nothing already paid is charged again.
  on('POST', '/api/console/companies/:slug/price', async ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = row(params.slug);
    need(r && r.status !== 'deleted', 404, 'No such company');
    let cents = null;
    if (body.price != null && String(body.price).trim() !== '') {
      const d = Number(String(body.price).replace(/[$,\s]/g, ''));
      need(Number.isFinite(d) && d >= 0.5 && d <= 100, 400, 'A price is $0.50 to $100 a person a month');
      cents = Math.round(d * 100);
    }
    const note = cents == null ? null : String(body.note || '').trim().slice(0, 200) || null;
    const f = { custom_cents: cents, custom_note: note };
    const toList = cents == null && !P.ORDER.includes(r.plan);
    if (toList && !r.stripe_subscription) Object.assign(f, { plan: P.DEFAULT_PLAN, interval: P.DEFAULT_INTERVAL, pending_plan: null, pending_interval: null });
    if (toList && r.stripe_subscription) Object.assign(f, { pending_plan: P.DEFAULT_PLAN, pending_interval: P.DEFAULT_INTERVAL });
    setRow(r.slug, f);
    const fresh = row(r.slug);
    if (stripe.ready && fresh.stripe_subscription && fresh.stripe_item && !toList) {
      await stripe.call('POST', `/subscription_items/${fresh.stripe_item}`, { ...(await itemPrice(fresh, fresh.plan, fresh.interval)), proration_behavior: 'none' });
    }
    event(r.slug, 'price', `${cents == null ? 'List price' : `$${(cents / 100).toFixed(2)} a person a month`}${note ? `: ${note}` : ''} by ${who}`);
    return companyOut(row(r.slug));
  });
  on('POST', '/api/console/companies/:slug/flags', async ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = row(params.slug);
    need(r && r.status !== 'deleted', 404, 'No such company');
    const f = {};
    if (body.comped != null) f.comped = body.comped ? 1 : 0;
    if (body.manual_billing != null) f.manual_billing = body.manual_billing ? 1 : 0;
    // never billed twice: a card subscription still running has to end before invoices start
    if (f.manual_billing === 1 && !r.manual_billing) need(!(r.stripe_subscription && ['active', 'past_due', 'trialing', 'unpaid'].includes(r.stripe_status)), 409, `${r.name} still has a card subscription. Cancel it in Stripe (or let them close it) before switching to bank transfer, so they aren’t charged twice.`);
    // back to a card (or off): the days since the last invoice are invoiced now
    if (f.manual_billing === 0 && r.manual_billing) await invc.finalInvoice(r.slug, `Switched off bank transfer by ${who}`);
    setRow(r.slug, f);
    if (f.manual_billing === 1 && !r.manual_billing) invc.transferOn(row(r.slug));
    if (f.comped || f.manual_billing) { const fresh = row(r.slug); if (fresh.status === 'paused' && !fresh.closed_at) markActive(r.slug, f.comped ? 'Made free' : 'Paid by bank transfer'); }
    event(r.slug, 'flags', `${JSON.stringify(f)} by ${who}`);
    return companyOut(row(r.slug));
  });
  // ---------------- demo companies ----------------
  // Made here in one step for someone you're showing Staffwarden to: no request, no setup link. The owner
  // gets a one-time password and chooses their own at first sign-in. Free while it lasts; it pauses at its
  // end date. Optional sample people and two weeks of their work, all taken out again on request.
  const demo = require('./demo');
  const OTP_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const oneTime = () => { const c = [...crypto.randomBytes(9)].map((x) => OTP_CHARS[x % OTP_CHARS.length]).join(''); return `${c.slice(0, 3)}-${c.slice(3, 7)}-${c.slice(7, 9)}`; };
  const demoRow = (slug) => { const r = row(slug); need(r && r.status !== 'deleted' && r.demo, 404, 'No such demo company'); return r; };
  function ownerPassword(slug, untilIso) {
    const app = tenantApp(slug); need(app, 404, 'No such company');
    const o = app.db.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
    const password = oneTime();
    const { salt, hash } = hashPassword(password);
    app.db.prepare('UPDATE users SET pw_salt = ?, pw_hash = ?, must_change_pw = 1, otp_expires_at = ? WHERE id = ?').run(salt, hash, untilIso, o.id);
    app.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(o.id);   // anyone signed in with the old one is signed out
    return password;
  }
  // ---------------- invoices (companies paying by bank transfer) ----------------
  const invId = (p) => { const id = Number(p.id); need(Number.isInteger(id) && id > 0, 404, 'No such invoice'); return id; };
  const transferCo = (slug) => { const r = row(slug); need(r && r.status !== 'deleted', 404, 'No such company'); return r; };
  on('GET', '/api/console/invoices', ({ req, query }) => { consoleUser(req); return invc.list(query); });
  on('GET', '/api/console/invoices/:id', ({ req, params }) => { consoleUser(req); return invc.detail(invId(params)); });
  on('GET', '/api/console/invoices/:id/pdf', ({ req, params }) => {
    consoleUser(req);
    const i = invc.get(invId(params)); need(i, 404, 'No such invoice');
    return { raw: invc.pdfOf(i.id), type: 'application/pdf', headers: { 'Content-Disposition': `attachment; filename="${i.number}.pdf"`, 'Cache-Control': 'private, no-store' } };
  });
  on('POST', '/api/console/invoices/:id/pay', async ({ req, params, body }) => invc.pay(invId(params), body, consoleUser(req)));
  on('DELETE', '/api/console/invoices/:id', ({ req, params }) => invc.remove(invId(params), consoleUser(req)));
  on('POST', '/api/console/invoices/:id/cancel', async ({ req, params, body }) => invc.cancel(invId(params), body, consoleUser(req)));
  on('POST', '/api/console/invoices/:id/send', async ({ req, params }) => {
    const who = consoleUser(req);
    const i = invc.get(invId(params)); need(i, 404, 'No such invoice');
    need(i.status === 'open', 409, 'Only an invoice still to be paid is sent again');
    need(mailer.configured, 409, 'Sending email isn’t set up on the server yet');
    const r = await invc.sendEmail(i, 'invoice_new', {}, null, true);
    event(i.slug, 'invoice.sent', `${i.number} emailed by ${who}`);
    need(r && r.ok, 502, `It couldn’t be sent: ${(r && r.error) || 'the mail server refused it'}`);
    return invc.detail(i.id);
  });
  on('GET', '/api/console/invoice-settings', ({ req }) => { consoleUser(req); return { ...invc.settings(), fx: invc.fx(), mail: mailer.configured, blockers: { usd: invc.blockers('usd'), pkr: invc.blockers('pkr') } }; });
  on('POST', '/api/console/invoice-settings', ({ req, body }) => { const who = consoleUser(req); invc.saveSettings(body, who); return { ...invc.settings(), fx: invc.fx(), mail: mailer.configured, blockers: { usd: invc.blockers('usd'), pkr: invc.blockers('pkr') } }; });
  on('POST', '/api/console/invoice-settings/sample', async ({ req }) => {
    const who = consoleUser(req);
    need(mailer.configured, 409, 'Sending email isn’t set up on the server yet, so nothing can be sent');
    const r = await invc.sample(who);
    need(r && r.ok, 502, `It couldn’t be sent: ${(r && r.error) || 'the mail server refused it'}`);
    return { sent_to: who };
  });
  on('GET', '/api/console/companies/:slug/invoicing', ({ req, params }) => { consoleUser(req); return invc.companyBilling(transferCo(params.slug)); });
  on('POST', '/api/console/companies/:slug/invoicing', ({ req, params, body }) => { const who = consoleUser(req); return invc.saveCompany(transferCo(params.slug), body, who); });
  on('GET', '/api/console/companies/:slug/invoicing/month', ({ req, params, query }) => { consoleUser(req); return invc.monthPreview(transferCo(params.slug), String(query.get('month') || '')); });
  on('POST', '/api/console/companies/:slug/invoices/month', async ({ req, params, body }) => { const who = consoleUser(req); return invc.makeMonth(transferCo(params.slug), body, who); });
  on('GET', '/api/console/companies/:slug/invoicing/preview.pdf', ({ req, params }) => {
    consoleUser(req);
    const p = invc.previewFor(transferCo(params.slug));
    return { raw: p.buf, type: 'application/pdf', headers: { 'Content-Disposition': `attachment; filename="${p.name}"`, 'Cache-Control': 'private, no-store' } };
  });
  on('POST', '/api/console/companies/:slug/invoicing/test', async ({ req, params }) => { const who = consoleUser(req); return invc.testFor(transferCo(params.slug), who); });
  on('POST', '/api/console/companies/:slug/invoicing/extras', ({ req, params, body }) => { const who = consoleUser(req); return invc.addExtra(transferCo(params.slug), body, who); });
  on('DELETE', '/api/console/companies/:slug/invoicing/extras/:id', ({ req, params }) => { const who = consoleUser(req); return invc.removeExtra(transferCo(params.slug), Number(params.id), who); });
  on('POST', '/api/console/companies/:slug/invoices', async ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = transferCo(params.slug);
    need(mailer.configured || body.send === false, 409, 'Sending email isn’t set up on the server yet');
    return invc.manual(r, body, who);
  });
  // pausing for a late invoice is your call: read-only until it's paid (marking it paid turns it back on)
  on('POST', '/api/console/companies/:slug/pause', ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = transferCo(params.slug);
    need(!r.comped && !r.demo, 409, 'A free or demo company isn’t paused for billing');
    need(!paused(r), 409, `${r.name} is already paused`);
    markPaused(r.slug, `${String(body.reason || 'Invoice not paid').slice(0, 120)}, by ${who}`);
    return companyOut(row(r.slug));
  });
  on('POST', '/api/console/companies/:slug/resume', ({ req, params }) => {
    const who = consoleUser(req);
    const r = transferCo(params.slug);
    need(r.status === 'paused' && !r.closed_at, 409, `${r.name} isn’t paused`);
    markActive(r.slug, `Turned back on by ${who}`);
    return companyOut(row(r.slug));
  });

  on('GET', '/api/console/demos/config', ({ req }) => {
    consoleUser(req);
    return { base_domain: base, countries: COUNTRIES.map((c) => ({ code: c.code, name: c.name })), plans: P.ORDER.map((k) => ({ id: k, name: P.PLANS[k].name })), mail: mailer.configured };
  });
  on('GET', '/api/console/demos/suggest', ({ req, query }) => {
    consoleUser(req);
    // an address the owner typed is checked exactly as typed; a company name gets the nearest free address
    const typed = query.get('slug');
    if (typed != null) { const v = String(typed).slice(0, 40); return { slug: v, problem: v ? validSlug(v) : null }; }
    const name = String(query.get('company') || '').slice(0, 80);
    const slug = name ? suggestSlug(name) : '';
    return { slug, problem: slug ? validSlug(slug) : null };
  });
  on('POST', '/api/console/demos', ({ req, body }) => {
    const who = consoleUser(req);
    const name = str(body.name, 'name', 100);
    need(name.length >= 2, 400, 'Type their name');
    const email = String(body.email || '').trim().toLowerCase();
    need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 200, 400, 'That doesn’t look like an email address');
    const company = str(body.company, 'company', 80);
    need(company.length >= 2, 400, 'Type the company’s name');
    const slug = String(body.slug || suggestSlug(company)).trim().toLowerCase();
    const bad = validSlug(slug); need(!bad, 400, bad);
    const days = [7, 14, 30].includes(Number(body.days)) ? Number(body.days) : 14;
    const plan = P.PLANS[body.plan] ? body.plan : P.DEFAULT_PLAN;
    const country = byCode(body.country) ? body.country : 'US';
    const password = oneTime();
    const { salt, hash } = hashPassword(password);
    const { app, ownerId } = createCompany({ slug, name: company, country, size: null, owner: { email, name, salt, hash }, trialDays: days, plan });
    setRow(slug, { demo: 1 });
    const ends = row(slug).trial_ends_at;
    app.db.prepare('UPDATE users SET must_change_pw = 1, otp_expires_at = ? WHERE id = ?').run(ends, ownerId);
    let people = 0;
    if (body.sample !== false) people = demo.seed(app, { now: now() }).users.length;
    setRow(slug, { seats: countSeats(slug) });
    event(slug, 'demo.created', `${name} <${email}>, ${days} days${people ? `, ${people} sample people` : ''}, by ${who}`);
    return { ...companyOut(row(slug)), password, email, owner_name: name, ends_at: ends, sample_people: people };
  });
  on('POST', '/api/console/companies/:slug/demo-password', ({ req, params }) => {
    const who = consoleUser(req);
    const r = demoRow(params.slug);
    const password = ownerPassword(r.slug, r.trial_ends_at && Date.parse(r.trial_ends_at) > now() ? r.trial_ends_at : iso(now() + 7 * DAY));
    event(r.slug, 'demo.password', `by ${who}`);
    return { ...companyOut(row(r.slug)), password, email: r.owner_email, ends_at: r.trial_ends_at };
  });
  on('POST', '/api/console/companies/:slug/demo-email', async ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = demoRow(params.slug);
    const password = String(body.password || '');
    need(/^[A-Z2-9]{3}-[A-Z2-9]{4}-[A-Z2-9]{2}$/.test(password), 400, 'Make a new sign-in password first');
    await mailer.send('demo_signin', r.owner_email, { name: r.owner_name || '', company: r.name, url: urlOf(r.slug), address: hostOf(r.slug), email: r.owner_email, password, endsAt: r.trial_ends_at }, r.slug);
    event(r.slug, 'demo.emailed', `to ${r.owner_email} by ${who}`);
    return { ok: true };
  });
  on('POST', '/api/console/companies/:slug/demo-refresh', ({ req, params }) => {
    const who = consoleUser(req);
    const r = demoRow(params.slug);
    const app = tenantApp(r.slug); need(app, 404, 'No such company');
    demo.purge(app);
    const s = demo.seed(app, { now: now() });
    if (app.ctx && app.ctx.calc) app.ctx.calc.bump(null);
    setRow(r.slug, { seats: countSeats(r.slug) });
    app.ctx.emitAll('users');
    event(r.slug, 'demo.refreshed', `by ${who}`);
    return { ...companyOut(row(r.slug)), sample_people: s.users.length };
  });
  on('POST', '/api/console/companies/:slug/make-real', ({ req, params }) => {
    const who = consoleUser(req);
    const r = demoRow(params.slug);
    const app = tenantApp(r.slug); need(app, 404, 'No such company');
    demo.purge(app);
    setRow(r.slug, { seats: countSeats(r.slug) });
    setRow(r.slug, { demo: 0, status: 'trial', trial_ends_at: iso(now() + P.TRIAL_DAYS * DAY), paused_at: null, delete_after: null, reminders: '{}' });
    app.ctx.emitAll('me'); app.ctx.emitAll('users');
    event(r.slug, 'demo.made_real', `by ${who}`);
    return companyOut(row(r.slug));
  });
  // removing a company: its folder is moved aside (out of the service), not erased here
  on('POST', '/api/console/companies/:slug/remove', ({ req, params, body }) => {
    const who = consoleUser(req);
    const r = row(params.slug);
    need(r && r.status !== 'deleted', 404, 'No such company');
    need(r.slug !== defaultSlug && !r.comped, 400, 'This company can’t be removed here');
    need(removable(r), 400, 'A company that has paid can only be removed once it is past its keep date');
    need(String(body.confirm || '') === r.slug, 400, `Type ${r.slug} to confirm`);
    removeCompany(r, `by ${who}`);
    return { ok: true };
  });

  // ---------------- pages ----------------
  function serveFile(req, res, file, { cache = 'no-cache', csp = false } = {}) {
    let st; try { st = fs.statSync(file); } catch { st = null; }
    if (!st || st.isDirectory()) { res.writeHead(404, { 'Content-Type': 'text/plain', ...SEC }); res.end('Not found'); return; }
    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    const h = { 'Content-Type': type, ETag: etag, 'Cache-Control': cache, ...SEC, ...(csp || type.startsWith('text/html') ? { 'Content-Security-Policy': PAGE_CSP } : {}) };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, h); res.end(); return; }
    res.writeHead(200, h); res.end(fs.readFileSync(file));
  }
  function serveWeb(req, res, pathname, pages) {
    let rel;
    try { rel = decodeURIComponent(pathname).replace(/^\/+/, ''); } catch { res.writeHead(400, SEC); res.end(); return; }
    const page = pages[`/${rel}`] || pages[pathname];
    if (page === 'console.html') {
      // the console's own files, asked for by this build's address (never an old copy kept by the browser)
      let body; try { body = fs.readFileSync(path.join(webDir, page), 'utf8'); } catch { res.writeHead(404, SEC); res.end(); return; }
      body = body.replace(/(src|href)="(\/(?:js|css)\/[^"?#]+\.(?:js|css))"/g, `$1="$2?v=${WEB_BUILD}"`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...SEC, 'Content-Security-Policy': PAGE_CSP });
      res.end(body); return;
    }
    if (page) return serveFile(req, res, path.join(webDir, page));
    const file = path.normalize(path.join(webDir, rel));
    if (!file.startsWith(path.normalize(webDir) + path.sep) || /\.html$/.test(file) && !Object.values(pages).includes(path.basename(file))) { res.writeHead(404, { 'Content-Type': 'text/plain', ...SEC }); res.end('Not found'); return; }
    const long = file.includes(`${path.sep}fonts${path.sep}`) || file.includes(`${path.sep}vendor${path.sep}`);
    // a page that isn't there (a mistyped link): the site's own Not found page, not a blank one
    if (pages === APEX_PAGES && !path.extname(rel) && !fs.existsSync(file)) return notFound(req, res);
    return serveFile(req, res, file, { cache: long ? 'public, max-age=604800' : 'no-cache' });
  }
  function notFound(req, res) {
    let body = 'Not found';
    try { body = fs.readFileSync(path.join(webDir, '404.html')); } catch { /* plain text then */ }
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...SEC, 'Content-Security-Policy': PAGE_CSP });
    res.end(body);
  }
  // search engines: the public site is listed, company addresses and the console are not
  function robots(res, open) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', ...SEC });
    res.end(open ? `User-agent: *\nAllow: /\nDisallow: /setup\nSitemap: ${apexUrl}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n');
  }
  function sitemap(res) {
    const pages = ['/', '/download', '/signup', '/terms', '/privacy'];
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', ...SEC });
    res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `  <url><loc>${apexUrl}${p === '/' ? '/' : p}</loc></url>`).join('\n')}\n</urlset>\n`);
  }
  function noCompany(res, slug) {
    const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No company here · Staffwarden</title><link rel="stylesheet" href="/css/start.css"></head><body class="st-body"><main class="st-lost"><img src="/icons/icon-192.png" alt="" width="64" height="64"><h1>There’s no company at ${String(slug).replace(/[^a-z0-9-]/g, '')}.${base}</h1><p>Check the address in your invite, or find your company by email.</p><p><a class="st-btn" href="${apexUrl}/signin">Find your company</a> <a class="st-link" href="${apexUrl}/signup">Start a free trial</a></p></main></body></html>`;
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PAGE_CSP, ...SEC }); res.end(page);
  }

  async function readBody(req, max = 1024 * 1024) {
    return (await readLimited(req, max, () => new HttpError(413, 'Too large'))).toString('utf8');
  }
  async function runApi(req, res, url) {
    const send = (status, payload) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Workhelm-Build': WEB_BUILD, ...SEC }); res.end(JSON.stringify(payload)); };
    try {
      const r = api.find((x) => x.method === req.method && x.re.test(url.pathname));
      need(r, 404, 'Route not found');
      const m = url.pathname.match(r.re);
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const rawBody = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : '';
      let body = {};
      if (!r.raw && rawBody) { try { body = JSON.parse(rawBody); } catch { throw new HttpError(400, 'Invalid JSON'); } }
      const result = await r.handler({ req, body, rawBody, params, query: url.searchParams });
      if (result && result.raw) { res.writeHead(200, { 'Content-Type': result.type || 'application/octet-stream', ...(result.headers || {}), ...SEC }); res.end(result.raw); return; }
      send(200, result);
    } catch (e) {
      try {
        if (res.headersSent) { res.end(); return; }
        if (e instanceof HttpError) { if (e.status === 413) closeAfter(res); return send(e.status, { error: e.message }); }
        if (e && e.status && e.message) return send(e.status, { error: e.message });
        log.error(e);
        send(500, { error: 'Something went wrong on our side. Try again in a minute.' });
      } catch (e2) { log.error(e2); try { res.destroy(); } catch { /* already gone */ } }
    }
  }

  const APEX_PAGES = { '/': 'welcome.html', '/welcome': 'welcome.html', '/download': 'download.html', '/terms': 'terms.html', '/privacy': 'privacy.html', '/signup': 'start.html', '/signin': 'start.html', '/forgot': 'start.html', '/setup': 'start.html' };
  const CONSOLE_PAGES = { '/': 'console.html' };
  const deflt = () => (defaultSlug ? tenantApp(defaultSlug) : null);

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
    const isApex = !base || host === base || host === `www.${base}`;
    const sub = base && host.endsWith(`.${base}`) ? host.slice(0, -base.length - 1) : null;
    // browsers always use https here from now on (only when the service runs on https)
    if (scheme === 'https' && base) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (url.pathname === '/robots.txt' && base) return robots(res, isApex);
    if (url.pathname === '/sitemap.xml' && isApex && base) return sitemap(res);
    // installers are the same for everyone
    if (url.pathname.startsWith('/downloads/') || url.pathname === '/api/downloads' || url.pathname === '/api/app/latest') {
      // at a company's own address, that company answers: which build its people are offered depends on its
      // channel and on each person's own choice (signed in). The files themselves are shared.
      const own = sub && sub !== 'www' && sub !== 'admin' && SLUG_RE.test(sub) && !url.pathname.startsWith('/downloads/') ? tenantApp(sub) : null;
      const a = own || deflt() || tenants.values().next().value;
      if (a) return a.handle(req, res);
      if (url.pathname === '/api/downloads') { res.writeHead(200, { 'Content-Type': 'application/json', ...SEC }); res.end('[]'); return; }
      res.writeHead(404, SEC); res.end(); return;
    }
    if (sub === 'admin') {
      if (url.pathname.startsWith('/api/console/')) return runApi(req, res, url);
      if (url.pathname.startsWith('/api/')) { res.writeHead(404, { 'Content-Type': 'application/json', ...SEC }); res.end('{"error":"Route not found"}'); return; }
      return serveWeb(req, res, url.pathname, CONSOLE_PAGES);
    }
    if (sub && sub !== 'www') {
      const app = SLUG_RE.test(sub) ? tenantApp(sub) : null;
      if (!app) {
        if (url.pathname.startsWith('/api/')) { res.writeHead(404, { 'Content-Type': 'application/json', ...SEC }); res.end('{"error":"There’s no company at this address"}'); return; }
        if (/\.(css|png|svg|woff2|ico|js)$/.test(url.pathname)) return serveWeb(req, res, url.pathname, {});
        return noCompany(res, sub);
      }
      return app.handle(req, res);
    }
    // the plain address (or an address not under the domain, such as the server's IP)
    if (url.pathname.startsWith('/api/platform/')) return runApi(req, res, url);
    if (!isApex || !base) {
      // not set up as a service yet, or reached by IP: the first company, exactly as before
      const a = deflt();
      if (a) return a.handle(req, res);
    }
    if (url.pathname.startsWith('/api/')) {
      // desktop apps from before companies had their own addresses still talk to the plain address
      const a = deflt();
      if (a) return a.handle(req, res);
      res.writeHead(404, { 'Content-Type': 'application/json', ...SEC }); res.end('{"error":"Route not found"}'); return;
    }
    if (url.pathname.startsWith('/invoice/')) return invc.servePublic(req, res, url.pathname, SEC);
    if (url.pathname === '/index.html' || url.pathname === '/app') { res.writeHead(302, { Location: '/signin', ...SEC }); res.end(); return; }
    return serveWeb(req, res, url.pathname, APEX_PAGES);
  }

  const server = http.createServer((req, res) => Promise.resolve().then(() => handle(req, res)).catch((e) => { log.error(e); try { if (!res.headersSent) res.writeHead(500); res.end(); } catch { /* already gone */ } }));
  const closeServer = server.close.bind(server);
  server.close = (cb) => { clearInterval(sweeper); for (const a of tenants.values()) a.stop(); return closeServer(cb); };

  return { server, handle, store, tenants, tenantApp, row, sweep, onStripeEvent, createCompany, makeHandoff, mailer, urlOf, hostOf, companiesOf, syncSeats, billingInfo, invoicing: invc };
}

module.exports = { createPlatform, RESERVED };
