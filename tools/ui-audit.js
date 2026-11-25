// UI audit: every changed screen at five widths, in a chosen theme, with awkward data (long team names, a
// team with every setting changed). Saves screenshots to look at AND measures what a picture can hide:
// anything sticking out of its card, panel or dialog, sideways scrolling, and page errors.
//   NODE_PATH=$(npm root -g) node tools/ui-audit.js <out-dir> [theme: night|gold|sapphire|bordeaux|graphite]
// Exits 1 when it finds a problem. Run it (and look at the pictures) before packaging anything.
const fs = require('fs'), os = require('os'), path = require('path');
const { createApp } = require(path.join(__dirname, '..', 'server', 'app'));
const { chromium } = require('playwright');
(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-a-'));
  const app = createApp({ dataDir, webDir: path.join(__dirname, '..', 'web') });
  app.seedOwner('daniel@northwind.test', 'Daniel Brooks', 'owner-pass-998877');
  await new Promise((r) => app.server.listen(0, r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (m, p, body, t) => (await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
  const tok = (await call('POST', '/api/auth/login', { email: 'daniel@northwind.test', password: 'owner-pass-998877' })).token;
  const theme = process.argv[3] || 'gold';
  console.log('theme', JSON.stringify(await call('PUT', '/api/me/theme', { theme }, tok)).slice(0, 80));
  const mk = async (name) => call('POST', '/api/teams', { name }, tok);
  const dev = await mk('Dev Team'), sales = await mk('Sales Department'), vid = await mk('Video Editors'), lng = await mk('Customer Success and Onboarding Specialists');
  await call('PATCH', '/api/teams/' + sales.id, { shots_per_10: 0, settings: { blur_shots: true, idle_limit_min: 15, active_window_secs: 60, capture_screens: 'all', employees_can_delete_shots: true, blackout_categories: { social: false, messaging: false, banking: true } } }, tok);
  const mgr = await call('POST', '/api/users', { name: 'Ali Subhan', email: 'ali@northwind.test', password: 'pass-ali-1234567', role: 'manager', team_id: sales.id, manages_team_ids: [sales.id] }, tok);
  for (const [n, e, t] of [['Emma Clark', 'emma', dev.id], ['Liam Brooks', 'liam', dev.id], ['Olivia Hart', 'olivia', sales.id], ['Noah Price', 'noah', sales.id], ['Ava Stone', 'ava', vid.id], ['Mia Chen', 'mia', lng.id]])
    await call('POST', '/api/users', { name: n, email: e + '@northwind.test', password: 'pass-' + e + '-12345', team_id: t }, tok);
  // the redesigned pages get awkward data too: a long project name, tasks due at every distance, a client
  const day = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  const pj = await call('POST', '/api/projects', { name: 'Customer Success Onboarding Programme for Enterprise Accounts', lead_id: mgr.id }, tok);
  for (const [t, d] of [['Write the very long welcome email that goes to every new enterprise account manager', -3], ['Product photos', 0], ['Menu page', 2], ['Quarterly review', 12], ['Tidy the drive', null]])
    await call('POST', '/api/tasks', { title: t, project_id: pj.id, due_day: d == null ? null : day(d) }, tok);
  const cl = await call('POST', '/api/clients', { name: 'Harbor and Pine Realty Group of Northern California' }, tok);
  await call('PUT', `/api/clients/${cl.id}/projects/${pj.id}`, { on: true }, tok);
  let problems = 0;
  const b = await chromium.launch();
  const out = process.argv[2];
  // anything sticking out of the card, panel or dialog it sits in, or text cut off inside its box
  const overflow = (p, scope) => p.evaluate((scope) => {
    const bad = [];
    for (const box of document.querySelectorAll(scope)) {
      const br = box.getBoundingClientRect();
      for (const el of box.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
        if (r.right > br.right + 1 || r.left < br.left - 1) bad.push(`${el.tagName.toLowerCase()}.${el.className}: "${(el.textContent || '').trim().slice(0, 30)}" sticks out of ${scope} by ${Math.round(Math.max(r.right - br.right, br.left - r.left))}px`);
      }
    }
    return [...new Set(bad)].slice(0, 8);
  }, scope);
  for (const w of [1440, 1280, 1024, 768, 390]) {
    const cx = await b.newContext({ viewport: { width: w, height: 1000 }, isMobile: w < 500 });
    await cx.addInitScript(() => { try { const g = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { return /^amp-.*-done-/.test(k) ? '1' : g.call(this, k); }; } catch {} });
    await cx.addInitScript((t) => { try { localStorage.setItem('at_token', t); } catch {} }, tok);
    const p = await cx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(base + '/#/people'); await p.waitForTimeout(2500);
    await p.evaluate(() => { document.querySelectorAll('.ngate').forEach((x) => { let e = x; while (e.parentElement && e.parentElement !== document.body) e = e.parentElement; e.remove(); }); });
    const tc = await p.$('.tcards'); await tc.evaluate((x) => x.scrollIntoView({ block: 'center' })); await p.waitForTimeout(300);
    await tc.screenshot({ path: `${out}/cards-${w}.png` });
    const pageOver = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (pageOver > 0) console.log('  too wide:', (await p.evaluate(() => { const W = document.documentElement.clientWidth, out = [];
      for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.right > W + 1 && r.width > 0) { out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} right=${Math.round(r.right)} pos=${getComputedStyle(el).position} "${(el.textContent || '').trim().slice(0, 30)}"`); } }
      return out.slice(0, 6); })).join(' | '));
    const cards = await overflow(p, '.tcard');
    await (await p.$$('[data-act="team-settings"]'))[1].click(); await p.waitForTimeout(700);
    await p.screenshot({ path: `${out}/dlg-${w}.png` });
    const dlg = await overflow(p, '.modal');
    await p.evaluate(() => { const m = document.querySelector('.modal'); m.scrollTop = 99999; }); await p.waitForTimeout(250);
    await p.screenshot({ path: `${out}/dlg-end-${w}.png` });
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    // a person's edit dialog: schedule with typed times, one left empty, one that isn't a time
    await p.click('[data-act="edit-user"]'); await p.waitForTimeout(700);
    const ps = await p.$('#ps'); await ps.evaluate((x) => x.scrollIntoView({ block: 'center' }));
    await p.fill('#ps', '6:30 pm'); await p.fill('#pe2', '3:30am'); await p.fill('#pbs', '22:00'); await p.fill('#pbe', 'eleven');
    await p.click('.modal button[type=submit]'); await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/person-${w}.png` });
    const person = await overflow(p, '.modal');
    const msg = await p.$eval('.modal', (m) => (m.querySelector('.tf-msg') || {}).textContent || '');
    if (!/6:30 PM/.test(await p.inputValue('#ps')) || !msg) person.push(`typed times not handled (shown "${await p.inputValue('#ps')}", message "${msg}")`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    await p.goto(base + '/#/settings'); await p.waitForTimeout(2000);
    await p.evaluate(() => { document.querySelectorAll('.ngate').forEach((x) => { let e = x; while (e.parentElement && e.parentElement !== document.body) e = e.parentElement; e.remove(); }); });
    const pv = await p.$('#set-privacy'); await pv.evaluate((x) => x.scrollIntoView({ block: 'start' })); await p.waitForTimeout(400);
    await pv.screenshot({ path: `${out}/priv-${w}.png` });
    const priv = await overflow(p, '#set-privacy');
    const ss = await p.$('#s-ss'); await ss.evaluate((x) => x.closest('section,.card,form').scrollIntoView({ block: 'start' })); await p.waitForTimeout(300);
    await p.screenshot({ path: `${out}/schedule-${w}.png` });
    // the redesigned pages: nothing sideways, nothing sticking out of its card
    const v5 = [];
    for (const [route, name] of [['/#/', 'home'], ['/#/me', 'day'], ['/#/tasks?who=all', 'tasks'], ['/#/projects', 'projects'], [`/#/project?id=${pj.id}`, 'project'], ['/#/clients', 'clients'], [`/#/clients?id=${cl.id}`, 'client'], ['/#/remote', 'remote'], ['/#/locations', 'locations']]) {
      await p.goto(base + route); await p.waitForTimeout(1800);
      await p.evaluate(() => { document.querySelectorAll('.ngate').forEach((x) => { let e = x; while (e.parentElement && e.parentElement !== document.body) e = e.parentElement; e.remove(); }); });
      await p.screenshot({ path: `${out}/v5-${name}-${w}.png`, fullPage: true });
      const side = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (side > 0) v5.push(`${name} sideways ${side}px`);
      for (const sc of ['.dash-clean > .kpi', '.v5-need', '.v5-num', '.v5-wcard', '.v5-trow', '.v5-review', '.v5-preset', '.sh-hero', '.sh-tile', '.sh-need', '.sh-read', '.sh-people', '.sh-rail .panel', '.sh-mrow .panel', '.gf-now', '.gf-ask', '.gf-loc', '.gf-part', '.gf-rules']) for (const x of await overflow(p, sc)) v5.push(`${name}: ${x}`);
    }
    if (pageOver > 0 || cards.length || dlg.length || priv.length || person.length || errs.length || v5.length) problems++;
    console.log(`${w}: redesigned pages ${v5.length ? v5.join(' ; ') : 'ok'}`);
    console.log(`${w}: page sideways ${pageOver}px | cards ${cards.length ? cards.join(' ; ') : 'ok'} | dialog ${dlg.length ? dlg.join(' ; ') : 'ok'} | private windows ${priv.length ? priv.join(' ; ') : 'ok'} | person dialog ${person.length ? person.join(' ; ') : 'ok'} | errors ${errs.length}`);
    await cx.close();
  }
  await b.close(); app.server.close(); console.log(problems ? `${problems} width(s) with problems` : 'no problems found'); process.exit(problems ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
