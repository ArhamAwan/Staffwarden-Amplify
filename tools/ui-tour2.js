// UI tour, part 2: the pages tools/ui-tour.js doesn't reach (announcements, own check-in, inbox, notes,
// productivity, review, HR import, pay, leaderboard, the developer pages, god mode, the client portal).
//   NODE_PATH=$(npm root -g) node tools/ui-tour2.js <out-dir> [dark|light] [width]
const fs = require('fs'), os = require('os'), path = require('path');
const { createApp } = require(path.join(__dirname, '..', 'server', 'app'));
const demo = require(path.join(__dirname, '..', 'server', 'platform', 'demo'));
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2], mode = process.argv[3] || 'dark', W = Number(process.argv[4]) || 1440;
  fs.mkdirSync(out, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-tour2-'));
  const app = createApp({ dataDir, webDir: path.join(__dirname, '..', 'web') });
  app.seedOwner('daniel@northwind.test', 'Daniel Brooks', 'owner-pass-998877');
  demo.seed(app, { now: Date.now() });
  await new Promise((r) => app.server.listen(0, r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (m, p, body, t) => (await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
  const login = async (email, password) => (await call('POST', '/api/auth/login', { email, password })).token;
  const own = await login('daniel@northwind.test', 'owner-pass-998877');
  const emp = await call('POST', '/api/users', { name: 'Emma Clark', email: 'emma@northwind.test', password: 'pass-emma-12345' }, own);
  const dev = await call('POST', '/api/users', { name: 'Noah Reed', email: 'noah@northwind.test', password: 'pass-noah-12345' }, own);
  app.ctx.db.prepare('UPDATE users SET is_dev = 1 WHERE id = ?').run(dev.id);
  const et = await login('emma@northwind.test', 'pass-emma-12345'); await call('POST', '/api/me/consent', null, et);
  const dt = await login('noah@northwind.test', 'pass-noah-12345'); await call('POST', '/api/me/consent', null, dt);
  const cl = await call('POST', '/api/clients', { name: 'Harbor and Pine Realty' }, own);
  const pj = await call('POST', '/api/projects', { name: 'Website refresh', lead_id: emp.id, client_id: cl.id }, own);
  await call('POST', '/api/tasks', { title: 'Homepage hero copy', project_id: pj.id, assignee_id: emp.id }, own);
  const cp = await call('POST', `/api/clients/${cl.id}/people`, { email: 'olivia@harborpine.test', name: 'Olivia Hart' }, own);
  const ct = cp.password ? await login('olivia@harborpine.test', cp.password) : null;
  await call('POST', '/api/announcements', { title: 'Office closed Friday', body: 'Enjoy the long weekend.' }, own).catch(() => {});
  for (const t of [own, et, dt, ct].filter(Boolean)) await call('PUT', '/api/me/theme', { theme: mode }, t).catch(() => {});
  const b = await chromium.launch();
  const report = [];
  const shoot = async (token, pages, who) => {
    const cx = await b.newContext({ viewport: { width: W, height: 1000 }, isMobile: W < 500, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: mode });
    await cx.addInitScript(() => { try { const g = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { return /^amp-.*-done-/.test(k) ? '1' : /^sw-ng-skip/.test(k) ? String(Date.now() + 9e8) : g.call(this, k); }; } catch {} });
    await cx.addInitScript(([t, m]) => { try { localStorage.setItem('at_token', t); localStorage.setItem('sw-mode', m); } catch {} }, [token, mode]);
    const p = await cx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    for (const [name, hash] of pages) {
      await p.goto(base + '/#/' + hash); await p.waitForTimeout(1800);
      await p.screenshot({ path: `${out}/${who}-${name}.png`, fullPage: true });
      const bad = await p.evaluate(() => { const o = []; for (const e of document.querySelectorAll('body *')) { const c = getComputedStyle(e); if (/gradient\((?!.*\) *$)/.test(c.backgroundImage) && !/repeating|mask/.test(c.backgroundImage) && e.getBoundingClientRect().width > 80) { const g = c.backgroundImage.match(/rgba?\([^)]*\)/g) || []; if (new Set(g).size > 1) o.push('gradient ' + e.className); } if (/Instrument|Bricolage/.test(c.fontFamily) && e.textContent.trim()) o.push('old font ' + e.className); if (parseFloat(c.borderRadius) > 14 && parseFloat(c.borderRadius) < 90 && e.getBoundingClientRect().width > 60 && e.getBoundingClientRect().height > 60) o.push('round ' + c.borderRadius + ' ' + e.className); } return [...new Set(o)].slice(0, 8); });
      if (bad.length) report.push(`${who}-${name}: ${bad.join(' | ')}`);
    }
    if (errs.length) report.push(`${who} page errors: ${[...new Set(errs)].slice(0, 4).join(' | ')}`);
    await cx.close();
  };
  await shoot(own, [['announcements', 'announcements'], ['inbox', 'inbox'], ['notes', 'notes'], ['productivity', 'productivity'], ['review', 'review'], ['hr-import', 'hr-import'], ['leaderboard', 'leaderboard'], ['project-team', `project?id=${pj.id}&tab=team`]], 'own');
  app.ctx.db.prepare("UPDATE users SET fun_mode = 'god' WHERE email = 'daniel@northwind.test'").run();
  await shoot(own, [['god', '']], 'own');
  await shoot(et, [['checkin', 'checkin'], ['pay', 'pay'], ['notes', 'notes'], ['inbox', 'inbox'], ['projects', 'projects']], 'emp');
  await shoot(dt, [['dev', 'dev'], ['dev-apps', 'dev-apps'], ['dev-errors', 'dev-errors'], ['dev-tools', 'dev-tools']], 'dev');
  if (ct) await shoot(ct, [['portal', ''], ['portal-project', `project?id=${pj.id}`]], 'client'); else report.push('no client sign-in');
  fs.writeFileSync(`${out}/report.txt`, report.join('\n'));
  console.log(report.length ? report.join('\n') : 'nothing left: no multi-colour gradients, old fonts or big round corners');
  await b.close(); app.server.close(); process.exit(0);
})();
