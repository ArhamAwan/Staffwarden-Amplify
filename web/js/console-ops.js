// Console pages added for running the service: Encryption (screenshots are encrypted for every company),
// each company's capabilities, and Releases (which company gets which update). They plug into console.js
// through `api`, so they look and behave like the pages beside them.
const num = (n) => Number(n || 0).toLocaleString('en-US');
const mins = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim());
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const ICO = {
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', check: 'M5 12.5l4.5 4.5L19 7.5', warn: 'M12 9v4M12 17h.01M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  pause: 'M8 5h3v14H8zM13 5h3v14h-3z', play: 'M8 5l11 7-11 7z', copy: 'M8 8h12v12H8zM16 8V4H4v12h4', clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
};
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true" class="cx-i"><path d="${ICO[k]}"/></svg>`;

// ---------------- Encryption ----------------
let showAll = false, poll = null;
export async function encryptionPage(api, again = false) {
  const { call, top, root, esc, toast, wireOut, signOut, enter, skeleton } = api;
  clearTimeout(poll);
  if (!again) skeleton(false);
  let p;
  try { p = await call('GET', '/api/console/encryption'); } catch (e) { root.innerHTML = `${top()}<main class="cn-wrap"><div class="empty"><b>${esc(e.message)}</b></div></main>`; wireOut(); return; }
  document.title = 'Encryption · Owner console';
  const b = p.backup, both = !!(b.password_manager && b.offline);
  const running = p.state === 'running', fin = p.left === 0;
  const rows = showAll ? p.companies : p.companies.slice(0, 5);
  const step = (key, title, text, doneAt) => `<li class="cx-ck${doneAt ? ' done' : ''}"><span class="cx-box">${doneAt ? svg('check') : ''}</span>
    <div><b>${title}</b><small>${doneAt ? (doneAt === true ? text : `Confirmed by ${esc(doneAt.by.split('@')[0])}, ${when(doneAt.at)}`) : text}</small></div>
    ${key === 'server' ? '<span class="pill green"><i></i>Done</span>' : doneAt ? `<span class="pill green"><i></i>Done</span><button class="cn-btn cx-sm" type="button" data-undo="${key}">Undo</button>` : `<button class="cn-btn cx-sm" type="button" data-step="${key}">I’ve stored it</button>`}</li>`;
  root.innerHTML = `${top()}<main class="cn-wrap cx">
    <header class="cx-h"><h1>Encryption</h1><p>Screenshots for every company are encrypted on disk. One master key protects each company’s own key.</p></header>
    <section class="cx-stat">
      <div><small>New screenshots</small><b class="${p.test && !p.test.ok ? 'bad' : 'ok'}">${p.test && !p.test.ok ? 'Check failed' : 'Encrypted on arrival'}</b></div>
      <div><small>Key in use</small><b class="mono">${esc(p.key_id)}</b><small>Fingerprint ${esc(p.fingerprint)}</small></div>
      <div><small>Last test</small><b>${p.test ? esc(when(p.test.at)) : 'Not run'}</b><small>${p.test ? esc(p.test.detail) : ''}</small><button class="cn-btn cx-sm" type="button" id="cx-test">Test now</button></div>
    </section>
    <section class="panel cx-p"><h2>Earlier screenshots</h2><p class="cn-note">Screenshots taken before encryption was on are secured in the background, one company at a time. Each is checked to open again before it replaces the original.</p>
      <div class="cx-big"><div><b class="num">${num(p.secured)}</b><span> of ${num(p.total)} secured</span></div>${fin ? '<span class="pill green"><i></i>All secured</span>' : running ? `<span class="pill violet"><i></i>${p.eta_min ? `About ${mins(p.eta_min)} left` : 'Working'}</span>` : both ? '<span class="pill idle"><i></i>Not started</span>' : '<span class="pill amber"><i></i>Waiting for the key copies</span>'}</div>
      <div class="cx-bar" role="progressbar" aria-valuenow="${p.percent}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p.percent}%"></i></div>
      ${fin ? '' : `<div class="cx-row"><div><b>${running ? 'Securing now' : 'Start securing earlier screenshots'}</b><small>${both ? 'Slower while people are working so nothing is felt. You can pause at any time.' : 'Starts once both copies of the key are confirmed below.'}</small></div>
        <div class="cx-ctl"><div class="seg" role="group" aria-label="Speed">${['gentle', 'normal', 'fast'].map((s) => `<button type="button" data-speed="${s}" aria-pressed="${p.speed === s}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}</div>
        ${running ? `<button class="cn-btn" type="button" id="cx-go" data-a="pause">${svg('pause')}Pause</button>` : `<button class="cn-btn pri" type="button" id="cx-go" data-a="start"${both ? '' : ' disabled'}>${svg('play')}${p.state === 'paused' ? 'Resume' : 'Start'}</button>`}</div></div>`}
      ${p.companies.length ? `<div class="tw"><table class="t"><thead><tr><th>Company</th><th class="r">Secured</th><th class="r">Total</th><th>Progress</th></tr></thead><tbody>${rows.map((c) => `<tr><td>${esc(c.name)}</td><td class="r num">${num(c.secured)}</td><td class="r num">${num(c.total)}</td><td><div class="cx-bar sm"><i style="width:${c.total ? Math.round((100 * c.secured) / c.total) : 100}%"></i></div></td></tr>`).join('')}</tbody></table></div>
        ${p.companies.length > 5 ? `<div class="cx-more"><span class="cn-note">Showing ${rows.length} of ${p.companies.length} companies, least finished first</span><button class="cn-btn cx-sm" type="button" id="cx-all">${showAll ? 'Show fewer' : `Show all ${p.companies.length}`}</button></div>` : ''}` : '<p class="cn-note">No screenshots are stored yet.</p>'}
    </section>
    <section class="panel cx-p"><h2>Master key backup</h2><p class="cn-note">If this key is lost, every encrypted screenshot is lost with it. Keep two copies somewhere that isn’t this server.</p>
      <ul class="cx-cks">${step('server', 'Stored on the server', 'Held in the server’s environment. Never in git, the packages or the database backups.', true)}${step('password_manager', 'Copy in a password manager', 'Run the show-key script on the server, copy the key, save it in your password manager.', b.password_manager)}${step('offline', 'Offline copy, away from the server', 'Printed or on a USB drive, kept somewhere safe.', b.offline)}</ul>
      <div class="cx-fp"><div><b>Key fingerprint</b><small>Write this next to each copy so you can tell later that they match.</small></div><span class="mono">${esc(p.fingerprint)}</span><button class="cn-btn cx-sm" type="button" id="cx-copy">${svg('copy')}Copy</button></div>
      <p class="cx-note ${both ? 'ok' : ''}">${svg(both ? 'check' : 'warn')}<span>${both ? 'Both copies are confirmed. Securing the earlier screenshots can run.' : '<b>Earlier screenshots stay as they are for now.</b> New screenshots are already protected. Securing the older ones starts once both copies are confirmed.'}</span></p>
      <p class="cn-note">To see the key, run <span class="mono">sudo bash /opt/workhelm/deploy/show-key.sh</span> on the server yourself. The console never shows it.</p>
    </section></main>`;
  wireOut();
  const main = root.querySelector('.cn-wrap');
  if (!again) enter(main);
  const act = async (fn, done) => { try { await fn(); if (done) toast(done); await encryptionPage(api, true); } catch (e) { toast(e.message, true); } };
  root.querySelector('#cx-test').addEventListener('click', () => act(() => call('POST', '/api/console/encryption/test'), 'Test finished'));
  root.querySelector('#cx-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(p.fingerprint); toast('Fingerprint copied'); } catch { toast('Copy it by hand', true); } });
  const all = root.querySelector('#cx-all'); if (all) all.addEventListener('click', () => { showAll = !showAll; encryptionPage(api, true); });
  root.querySelectorAll('[data-step]').forEach((x) => x.addEventListener('click', () => act(() => call('POST', '/api/console/encryption/backup', { step: x.dataset.step }), 'Recorded')));
  root.querySelectorAll('[data-undo]').forEach((x) => x.addEventListener('click', () => act(() => call('POST', '/api/console/encryption/backup', { step: x.dataset.undo, undo: true }), 'Confirmation taken back')));
  root.querySelectorAll('[data-speed]').forEach((x) => x.addEventListener('click', () => act(() => call('POST', '/api/console/encryption/backfill', { speed: x.dataset.speed }))));
  const go = root.querySelector('#cx-go'); if (go) go.addEventListener('click', () => act(() => call('POST', '/api/console/encryption/backfill', { action: go.dataset.a }), go.dataset.a === 'start' ? 'Securing earlier screenshots' : 'Paused'));
  if (running && location.hash === '#/encryption') poll = setTimeout(() => { if (location.hash === '#/encryption') encryptionPage(api, true); }, 4000);
}

// ---------------- Capabilities (per company) ----------------
export async function mountCapabilities(api, slug, c) {
  const { call, esc, toast, confirmDlg } = api;
  const host = document.getElementById('cap-panel');
  if (!host) return;
  let data;
  try { data = await call('GET', `/api/console/companies/${encodeURIComponent(slug)}/capabilities`); } catch { return; }
  const { defs } = data;
  let flags = { ...data.flags };
  const hints = {
    hide_from_staff: 'Staff don’t see their own screenshots or the gallery. Enforced on the server, not just hidden.',
    silent: 'No capture sound, flash or reminder in the desktop app.',
    auto_start: 'The app opens with the computer and starts the timer once per shift.',
    always_on: 'The timer starts by itself whenever a person’s computer is on and they are signed in: any hour, any day, days off included. Each person keeps their own shift, which still decides late and absent: someone is on time if they are at the computer when their shift starts. Time outside the shift counts as work. Staff see it in the desktop app’s “How it works” screen; there is no new question to answer. Needs the “Track whenever the laptop is on” release and desktop app 0.9.77 or newer.',
    idle_shots: 'Screenshots carry on for 30 minutes after the keyboard and mouse go quiet (for people on calls), then wait until the person is back. Never on a break. Staff see it in the desktop app’s “How it works” screen; there is no new question to answer. Needs the “Track whenever the laptop is on” release.',
    no_stop: 'There is no Stop button. The timer stops by itself at the end of the shift (with “Track whenever the laptop is on”: when the computer sleeps or shuts down).',
    no_breaks: 'Staff can’t start or end a break themselves. The scheduled break happens by itself, and the timer starts again when they’re back (or 15 minutes after the break ends).',
    quiet: 'No app notifications for staff — screenshots, idle, tasks, updates. The owner’s boosts still show.',
    lock_on_break: 'When a break starts, the screen is covered and the computer locks, so nothing sensitive is left visible while the person is away. A protection, not monitoring — it captures nothing. Staff are told plainly.',
    web_consent: 'Staff read the short notice of what’s recorded and agree once on the website, the first time they sign in there. The desktop app then has no welcome screen and opens straight to the timer. If they open the app first, it points them to the website.',
    no_tours: 'Nobody gets the welcome tour, the projects guide or the “turn on notifications” page after signing in to the website. The Tour button still opens it. The desktop app’s consent screen still shows.',
    no_test_shot: 'The “Test a screenshot” button is removed from the desktop app, and “Your day so far” doesn’t show how many screenshots were taken. For everyone. Screenshots are taken exactly as before.',
    no_quit: 'From half an hour before a shift until it ends, staff can’t quit the desktop app from the tray, the menu-bar panel or Cmd+Q. It tells them until when. Updates and shutting the computer down still work.',
    apply_managers: 'Managers also lose Stop and the break button, and get the other timer rules here (start by itself, screen lock on breaks, can’t quit). They keep everything else a manager can do. The owner is never restricted.',
    short_intro: 'New staff get a one-screen welcome instead of the step-by-step walkthrough. It still says what’s recorded and still asks them to agree; the full “How it works” stays in the app.',
    no_how_to: 'The “How it works” link is removed from the desktop app’s Settings. Staff still read and agree to what’s recorded on the first-run screen before tracking starts, and again whenever what’s captured changes — this only hides the always-on link to re-read it.',
    no_open_web: 'The “Open the website” shortcut is removed from the desktop app’s menu and tray. Staff can still open the website in a browser; this only drops the shortcut.',
    check_in: 'Staff press Check in when they arrive and Check out when they leave, in the desktop app. That decides present, late or absent, instead of when the timer starts. Hours and pay still come from the timer.',
    check_in_office: 'Check in works only on a work location’s network (or “I’m at the office” on the website). Remote days and remote workers check in from anywhere, marked Remote. Needs “Check in and check out”.',
  };
  const sw = (k) => `<button type="button" class="cx-sw" role="switch" aria-checked="${flags[k]}" aria-labelledby="cap-${k}" data-k="${k}"><i></i></button>`;
  const rowFor = (k) => `<div class="cx-cap"><div><b id="cap-${k}">${esc(defs[k].label)}</b><small>${hints[k]}</small></div><div class="cx-cap-c">${sw(k)}</div></div>`;
  const render = () => {
    const anyOn = Object.keys(defs).some((k) => flags[k]);
    host.hidden = false;
    const ch = c.channel === 'early' ? 'early' : 'stable';
    host.innerHTML = `<div class="pn-h"><h2>Company rules</h2><span class="cn-note">For ${esc(c.name)}’s staff only. Managers aren’t restricted unless “Apply to managers too” is on, the owner never is, and every other company keeps the defaults.</span></div>
      ${Object.keys(defs).map(rowFor).join('')}
      <div class="cx-cap-bar" hidden><span class="cn-note" id="cap-n"></span><span class="sp"></span><button class="cn-btn" type="button" id="cap-discard">Discard</button><button class="cn-btn pri" type="button" id="cap-save">Save changes</button></div>
      <div class="cx-upd"><div><b id="ch-l">App updates</b><small>${ch === 'early' ? 'They get every new desktop build as soon as it’s out.' : 'They get a desktop build once you release it to everyone.'}</small></div>
        <div class="seg" role="group" aria-labelledby="ch-l"><button type="button" data-ch="stable" aria-pressed="${ch === 'stable'}">Stable</button><button type="button" data-ch="early" aria-pressed="${ch === 'early'}">Early access</button></div></div>`;
    host.querySelectorAll('.cx-sw').forEach((b) => b.addEventListener('click', async () => {
      const k = b.dataset.k, on = !flags[k];
      // check-ins are for a timer that runs the whole shift by itself: turning them on brings those two rules with them
      if (k === 'check_in' && on && !(flags.auto_start && flags.no_stop)) {
        if (!await confirmDlg({ title: 'Turn on check in and check out?', text: `${esc(c.name)}’s attendance will come from check-ins. So the timer runs through each shift by itself, <b>Start when the laptop opens</b> and <b>Staff can’t stop the timer</b> go on with it. Staff see the new card the next time they open the app.`, action: 'Turn on', safe: true })) return;
        flags.auto_start = true; flags.no_stop = true;
      }
      if (k === 'check_in_office' && on) flags.check_in = true;
      // tracking around the clock records more than staff agreed to: say so before it is switched on
      if (k === 'always_on' && on) {
        if (!await confirmDlg({ title: 'Track whenever the laptop is on?', text: `${esc(c.name)}’s staff will be tracked whenever their computer is on and they are signed in, <b>also outside their shift and on days off</b>, and that time counts as work. <b>Start when the laptop opens</b> goes on with it.`, action: 'Turn on', safe: true })) return;
        flags.auto_start = true;
      }
      flags[k] = on;
      if (k === 'check_in' && !on) flags.check_in_office = false;
      host.querySelectorAll('.cx-sw').forEach((x) => x.setAttribute('aria-checked', String(!!flags[x.dataset.k])));
      dirty();
    }));
    host.querySelectorAll('[data-ch]').forEach((b) => b.addEventListener('click', async () => { try { await call('POST', `/api/console/companies/${encodeURIComponent(slug)}/channel`, { channel: b.dataset.ch }); c.channel = b.dataset.ch; toast('Saved'); render(); } catch (e) { toast(e.message, true); } }));
    host.querySelector('#cap-discard').addEventListener('click', () => { flags = { ...data.flags }; render(); });
    host.querySelector('#cap-save').addEventListener('click', save);
    dirty();
  };
  const changedKeys = () => Object.keys(defs).filter((k) => flags[k] !== data.flags[k]);
  function dirty() {
    const n = changedKeys().length;
    const bar = host.querySelector('.cx-cap-bar'); if (!bar) return;
    bar.hidden = n === 0;
    if (n) host.querySelector('#cap-n').textContent = `${n} ${n === 1 ? 'change' : 'changes'} to ${c.name}. Applies to this company only and is logged.`;
  }
  async function save() {
    const body = {}; for (const k of changedKeys()) body[k] = flags[k];
    try { data = await call('POST', `/api/console/companies/${encodeURIComponent(slug)}/capabilities`, body); flags = { ...data.flags }; toast('Saved'); render(); }
    catch (e) { toast(e.message, true); }
  }
  render();
}

// The per-company blacked-out apps and websites: the same list the owner edits in their own Settings.
// The desktop app paints any window whose app or title contains one of these names solid black in every
// screenshot (on top of the built-in private windows). Matched by name, during work time.
export async function mountBlackout(api, slug, c) {
  const { call, esc, toast } = api;
  const host = document.getElementById('blk-panel');
  if (!host) return;
  let apps = [];
  try { apps = (await call('GET', `/api/console/companies/${encodeURIComponent(slug)}/blackout`)).apps || []; } catch { host.hidden = true; return; }
  host.hidden = false;
  let cur = apps.join(', ');
  const render = () => {
    host.innerHTML = `<div class="pn-h"><h2>Blacked-out apps &amp; sites</h2><span class="cn-note">Painted solid black in every screenshot, for ${esc(c.name)}. On top of the built-in private windows (banking, messaging, password managers, incognito). The same list ${esc(c.name)}’s owner sees in their Settings.</span></div>
      <form id="blk-f" class="blk-f">
        <label class="sr" for="blk-in">Apps and websites, separated by commas</label>
        <input id="blk-in" type="text" autocomplete="off" spellcheck="false" placeholder="e.g. Salesforce, internal-portal, patient records" value="${esc(cur)}">
        <p class="cn-note" style="margin:8px 0 0">One name per item, separated by commas. Up to 20. A window is blacked out when its app name or title contains the text — so “paypal” covers a PayPal tab. Takes effect on each person’s next screenshot.</p>
        <div class="blk-bar"><span class="sp"></span><button class="cn-btn pri" type="submit" id="blk-save" disabled>${svg('check')}Save list</button></div>
      </form>`;
    const f = host.querySelector('#blk-f'), input = host.querySelector('#blk-in'), save = host.querySelector('#blk-save');
    const parse = (v) => [...new Set(String(v).split(',').map((x) => x.trim()).filter(Boolean))];
    input.addEventListener('input', () => { save.disabled = parse(input.value).join(', ').toLowerCase() === parse(cur).join(', ').toLowerCase(); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const list = parse(input.value);
      if (list.length > 20) { toast('Up to 20 names', true); return; }
      if (list.some((x) => x.length > 40)) { toast('Each name must be 40 characters or fewer', true); return; }
      save.disabled = true; save.textContent = 'Saving…';
      try { const r = await call('POST', `/api/console/companies/${encodeURIComponent(slug)}/blackout`, { apps: list }); cur = (r.apps || []).join(', '); toast('Saved'); render(); }
      catch (err) { toast(err.message, true); save.disabled = false; render(); }
    });
  };
  render();
}

// ---------------- Releases ----------------
let relFilter = 'all';
const cmpV = (a, b) => { const p = String(a).split('.').map(Number), q = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((p[i] || 0) !== (q[i] || 0)) return (p[i] || 0) - (q[i] || 0); return 0; };
export async function releasesPage(api, again = false) {
  const { call, top, root, esc, toast, wireOut, enter, skeleton, confirmDlg, rail, ago } = api;
  if (!again) skeleton(false);
  let d;
  try { d = await call('GET', '/api/console/releases'); } catch (e) { root.innerHTML = `${top()}<main class="cn-wrap"><div class="empty"><b>${esc(e.message)}</b></div></main>`; wireOut(); return; }
  document.title = 'Releases · Owner console';
  // the desktop app's pipeline: early access first, then everyone
  const desk = d.releases.filter((r) => r.kind === 'desktop' && r.version);
  const stable = desk.filter((r) => r.audience === 'everyone' && !r.paused).sort((a, b) => cmpV(b.version, a.version))[0] || null;
  const early = desk.filter((r) => r.audience !== 'everyone' && !r.paused && (!stable || cmpV(r.version, stable.version) > 0)).sort((a, b) => cmpV(b.version, a.version));
  const older = desk.filter((r) => r.audience === 'everyone' && stable && r.key !== stable.key).length;
  const earlyCos = d.early_companies != null ? d.early_companies : null;
  rail.early = early.length;
  const who = (r) => (r.audience === 'chosen' ? `${r.reach} ${r.reach === 1 ? 'company' : 'companies'} you chose, plus early access` : `${r.reach ? `${r.reach} early-access ${r.reach === 1 ? 'company' : 'companies'}` : 'No early-access companies yet'}, and anyone who chose Early access in the app`);
  const earlyCard = (r, i) => `<article class="rl-b early" style="--i:${i}"><div class="rl-bh"><h3>${esc(r.version)}</h3><span class="cn-note">${r.released_at || r.created_at ? `Out ${esc(ago(r.released_at || r.created_at))}` : ''}</span></div>
      ${r.note ? `<p class="rl-note">${esc(r.note)}</p>` : ''}<p class="rl-who"><b>Who has it:</b> ${esc(who(r))}</p>
      <div class="rl-btns">${i === 0 ? `<button class="cn-btn pri" type="button" data-promote="${esc(r.key)}" data-v="${esc(r.version)}">Promote to everyone</button>` : ''}<a class="cn-btn" href="#/release/${encodeURIComponent(r.key)}">Manage</a></div></article>`;
  const pipe = desk.length ? `<section class="rl-pipe" aria-label="Desktop app">
      <div class="rl-lane rise" style="--i:1"><div class="rl-lh"><h2>Early access</h2><span class="cn-note">Being tried now</span></div>
        ${early.length ? early.map(earlyCard).join('') : '<div class="rl-empty"><b>Nothing waiting</b><span>The next desktop build you deploy lands here first.</span></div>'}</div>
      <div class="rl-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></div>
      <div class="rl-lane rise" style="--i:2"><div class="rl-lh"><h2>Everyone</h2><span class="cn-note">Stable</span></div>
        ${stable ? `<article class="rl-b"><div class="rl-bh"><h3>${esc(stable.version)}</h3><span class="pill green"><i></i>Stable</span></div>
          <p class="rl-who"><b>Who has it:</b> every company on stable, and new sign-ups. The website’s download buttons offer it.</p>
          <div class="rl-btns"><a class="cn-btn" href="#/release/${encodeURIComponent(stable.key)}">Manage</a></div></article>
          ${older ? `<p class="cn-note">${older} earlier ${older === 1 ? 'build is' : 'builds are'} kept. Promote one again to roll everyone back.</p>` : ''}`
          : '<div class="rl-empty"><b>No stable build yet</b><span>Promote an early-access build when it has held up.</span></div>'}</div>
    </section>`
    : `<section class="panel rl-none rise" style="--i:1"><h2>Desktop app</h2><p>No desktop builds are recorded yet, so every app is offered the newest build on the server. The next build you deploy is recorded here and goes to early access first.</p></section>`;
  const notEveryone = d.releases.filter((r) => r.audience !== 'everyone').length;
  const shown = d.releases.filter((r) => relFilter === 'all' || (relFilter === 'web' && r.kind === 'web') || (relFilter === 'desktop' && r.kind === 'desktop') || (relFilter === 'partial' && r.audience !== 'everyone'));
  const aud = (r) => r.audience === 'everyone' ? '<span class="pill green"><i></i>Everyone</span>' : r.audience === 'nobody' ? '<span class="pill amber"><i></i>Early access only</span>' : `<span class="pill amber"><i></i>${r.reach} ${r.reach === 1 ? 'company' : 'companies'}</span>`;
  root.innerHTML = `${top()}<main class="cn-wrap cx">
    <header class="cn-head rise" style="--i:0"><div><h1>Releases</h1><p>A new desktop build goes to early access first. Everyone else stays on the stable build until you promote it.</p></div></header>
    ${pipe}
    <div class="rl-row">
      <section class="panel cx-p rise" style="--i:3"><div class="pn-h"><h2>Every release</h2><span class="sp"></span><div class="seg" role="group" aria-label="Show">${[['all', `All ${d.releases.length}`], ['web', 'Web'], ['desktop', 'Desktop'], ['partial', `Not everyone ${notEveryone}`]].map(([k, l]) => `<button type="button" data-rf="${k}" aria-pressed="${relFilter === k}">${l}</button>`).join('')}</div></div>
        ${shown.length ? `<div class="tw"><table class="t"><thead><tr><th>Release</th><th>Type</th><th>Who has it</th><th><span class="sr">Open</span></th></tr></thead><tbody>${shown.map((r) => `<tr class="go" data-key="${esc(r.key)}" tabindex="0"><td><b>${esc(r.title)}</b>${r.note ? `<small class="rel-sub">${esc(r.note)}</small>` : ''}</td><td><span class="chip">${r.kind === 'desktop' ? 'Desktop' : 'Web'}${r.version ? ` ${esc(r.version)}` : ''}</span></td><td>${aud(r)}${r.paused ? ' <span class="pill idle"><i></i>Paused</span>' : ''}</td><td class="ch"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty"><b>${d.releases.length ? 'None of this kind' : 'No releases yet'}</b>${d.releases.length ? '' : 'A desktop build is added here when you deploy it. A web feature is added when you stage it.'}</div>`}
      </section>
      <div class="rl-side">
        <section class="panel cx-p rise" style="--i:4"><h2 id="nd-l">New companies start on</h2><p class="cn-note">What a company gets the day it signs up.</p>
          <div class="seg" role="group" aria-labelledby="nd-l"><button type="button" data-nd="stable" aria-pressed="${d.new_default === 'stable'}">Stable</button><button type="button" data-nd="all" aria-pressed="${d.new_default === 'all'}">Early access</button></div></section>
        <section class="panel cx-p rl-cli rise" style="--i:5"><h2>From your Mac</h2><p class="cn-note">The same actions, in Terminal from your Re-Amplify folder.</p>
          <pre><code>bash release.sh${early[0] ? `\nbash release.sh stable ${esc(early[0].version)}` : ''}\nbash release.sh company &lt;address&gt; early</code></pre></section>
      </div>
    </div>
    <p class="cx-note ok rise" style="--i:6"><svg viewBox="0 0 24 24" class="cx-i" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v6M12 7.5v.5"/></svg><span><b>Installers stay signed.</b> Choosing who gets a release only changes who is offered it. The packages themselves are never touched.</span></p>
  </main>`;
  wireOut(); if (!again) enter(root.querySelector('.cn-wrap'));
  root.querySelectorAll('[data-promote]').forEach((b) => b.addEventListener('click', async () => {
    const v = b.dataset.v;
    if (!await confirmDlg({ title: `Make ${esc(v)} the stable build?`, text: `Every company is offered desktop ${esc(v)}, and each app asks to update before its timer can start. You can promote an earlier build again to go back.`, action: `Promote ${v}`, safe: true })) return;
    b.disabled = true;
    try { await call('POST', `/api/console/releases/${encodeURIComponent(b.dataset.promote)}`, { audience: 'everyone' }); toast(`${v} is the stable build now`); releasesPage(api, true); }
    catch (e) { b.disabled = false; toast(e.message, true); }
  }));
  root.querySelectorAll('[data-nd]').forEach((b) => b.addEventListener('click', async () => { try { await call('POST', '/api/console/releases/new-default', { value: b.dataset.nd }); toast('Saved'); releasesPage(api, true); } catch (e) { toast(e.message, true); } }));
  root.querySelectorAll('[data-rf]').forEach((b) => b.addEventListener('click', () => { relFilter = b.dataset.rf; releasesPage(api, true); }));
  const go = (el) => { if (el) location.hash = `#/release/${el.dataset.key}`; };
  root.querySelectorAll('[data-key]').forEach((tr) => { tr.addEventListener('click', () => go(tr)); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(tr); } }); });
}

export async function releaseDetail(api, key, again = false) {
  const { call, top, root, esc, toast, wireOut, signOut, enter, skeleton } = api;
  if (!again) skeleton(false);
  let r;
  try { r = await call('GET', `/api/console/releases/${encodeURIComponent(key)}`); } catch (e) { root.innerHTML = `${top()}<main class="cn-wrap"><a class="cn-back" href="#/releases">${rel_back()}Releases</a><div class="empty"><b>${esc(e.message)}</b></div></main>`; wireOut(); return; }
  document.title = `${r.title} · Releases`;
  let companies = [...r.companies], audience = r.audience;
  const names = r.names || {};
  const allSlugs = Object.keys(names);
  const chip = (s) => `<span class="cx-tag">${esc(names[s] || s)}<button type="button" data-rm="${esc(s)}" aria-label="Remove">✕</button></span>`;
  const draw = () => {
    const changed = audience !== r.audience || JSON.stringify(companies.sort()) !== JSON.stringify([...r.companies].sort());
    root.innerHTML = `${top()}<main class="cn-wrap cx">
      <a class="cn-back" href="#/releases">${rel_back()}Releases</a>
      <header class="cx-h" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap"><div><h1>${esc(r.title)}</h1><p>${esc(r.note || '')} <span class="chip">${r.kind === 'desktop' ? 'Desktop' : 'Web'}${r.version ? ` ${esc(r.version)}` : ''}</span></p></div></header>
      <section class="panel cx-p"><h2>Who gets this release</h2><p class="cn-note">Anyone not chosen keeps what they have now.</p>
        <div class="seg" role="group" aria-label="Audience" style="align-self:flex-start">${[['nobody', 'Early access only'], ['chosen', 'Chosen companies'], ['everyone', 'Everyone']].map(([k, l]) => `<button type="button" data-aud="${k}" aria-pressed="${audience === k}">${l}</button>`).join('')}</div>
        <div class="cx-pick" ${audience === 'chosen' ? '' : 'hidden'}>
          <div class="cx-tags">${companies.map(chip).join('')}<select id="rel-add"><option value="">Add a company…</option>${allSlugs.filter((s) => !companies.includes(s)).map((s) => `<option value="${esc(s)}">${esc(names[s] || s)}</option>`).join('')}</select></div>
          <p class="cn-note">${companies.length} of ${allSlugs.length} chosen. Early-access companies also get it automatically.</p></div>
      </section>
      <section class="panel cx-p"><h2>If something goes wrong</h2>
        <div class="cx-row" style="border-top:0;padding-top:0"><div><b>${r.paused ? 'Resume this release' : 'Stop offering this release'}</b><small>Companies that already have it keep it. ${r.paused ? 'Offering it resumes.' : 'Nobody new is offered it.'}</small></div><button class="cn-btn" type="button" id="rel-pause">${r.paused ? 'Resume' : 'Pause'}</button></div></section>
      <section class="panel cx-p"><h2>History</h2>${r.history.length ? `<ol class="cx-tl">${r.history.map((h) => `<li><b>${esc(h.what)}</b><small>${esc(h.who || '')} · ${when(h.at)}</small></li>`).join('')}</ol>` : '<p class="cn-note">No changes yet.</p>'}</section>
      ${changed ? `<div class="cx-rel-bar"><span class="cn-note">Unsaved changes. Offered the next time each app checks for updates.</span><span class="sp" style="flex:1"></span><button class="cn-btn" type="button" id="rel-discard">Discard</button><button class="cn-btn pri" type="button" id="rel-save">Save changes</button></div>` : ''}
    </main>`;
    wireOut();
    root.querySelectorAll('[data-aud]').forEach((b) => b.addEventListener('click', () => { audience = b.dataset.aud; draw(); }));
    root.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { companies = companies.filter((s) => s !== b.dataset.rm); draw(); }));
    const add = root.querySelector('#rel-add'); if (add) add.addEventListener('change', () => { if (add.value) { companies.push(add.value); draw(); } });
    root.querySelector('#rel-pause').addEventListener('click', async () => { try { await call('POST', `/api/console/releases/${encodeURIComponent(key)}`, { paused: !r.paused }); toast(r.paused ? 'Resumed' : 'Paused'); releaseDetail(api, key, true); } catch (e) { toast(e.message, true); } });
    const save = root.querySelector('#rel-save');
    if (save) save.addEventListener('click', async () => { try { await call('POST', `/api/console/releases/${encodeURIComponent(key)}`, { audience, companies }); toast('Saved'); releaseDetail(api, key, true); } catch (e) { toast(e.message, true); } });
    const disc = root.querySelector('#rel-discard'); if (disc) disc.addEventListener('click', () => { companies = [...r.companies]; audience = r.audience; draw(); });
  };
  draw(); if (!again) enter(root.querySelector('.cn-wrap'));
}
function rel_back() { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>'; }
