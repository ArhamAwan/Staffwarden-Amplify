// UI tour: every page of the app with the sample company's data, as the owner and as an employee, in a
// chosen mode. Saves one screenshot per page (and lists page errors) so a restyle can be checked page by page.
//   NODE_PATH=$(npm root -g) node tools/ui-tour.js <out-dir> [dark|light] [width]
const fs = require('fs'), os = require('os'), path = require('path');
const { createApp } = require(path.join(__dirname, '..', 'server', 'app'));
const demo = require(path.join(__dirname, '..', 'server', 'platform', 'demo'));
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2], mode = process.argv[3] || 'dark', W = Number(process.argv[4]) || 1440;
  fs.mkdirSync(out, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-tour-'));
  const app = createApp({ dataDir, webDir: path.join(__dirname, '..', 'web') });
  app.seedOwner('daniel@northwind.test', 'Daniel Brooks', 'owner-pass-998877');
  demo.seed(app, { now: Date.now() });
  await new Promise((r) => app.server.listen(0, r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (m, p, body, t) => (await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
  const own = (await call('POST', '/api/auth/login', { email: 'daniel@northwind.test', password: 'owner-pass-998877' })).token;
  await call('PUT', '/api/me/theme', { theme: mode }, own);
  const teams = await call('GET', '/api/teams', null, own);
  const emp = await call('POST', '/api/users', { name: 'Emma Clark', email: 'emma@northwind.test', password: 'pass-emma-12345', team_id: teams[0] && teams[0].id }, own);
  const et = (await call('POST', '/api/auth/login', { email: 'emma@northwind.test', password: 'pass-emma-12345' })).token;
  await call('POST', '/api/me/consent', null, et);
  await call('PUT', '/api/me/theme', { theme: mode }, et);
  const pj = await call('POST', '/api/projects', { name: 'Website refresh', lead_id: emp.id }, own);
  const t1 = await call('POST', '/api/tasks', { title: 'Homepage hero copy', project_id: pj.id, assignee_id: emp.id, description: '1. Write three headline options\nKeep each under eight words.\n\n2. Pick one with the team\n- Share in chat\n- Vote by Friday' }, own);
  await call('POST', '/api/tasks', { title: 'Pricing page table', project_id: pj.id, assignee_id: emp.id }, own);
  for (const title of ['Phase 2: navigation and screen layout', 'Phase 3: project management improvements', 'Phase 4: owner and employee dashboards']) await call('POST', '/api/tasks', { title, project_id: pj.id, assignee_id: emp.id }, own);
  await call('PATCH', `/api/tasks/${t1.id}`, { status: 'in_progress' }, et);
  await call('POST', '/api/timer/start', {}, et).catch(() => {});
  const report = [];
  // text below WCAG AA against what is really behind it (each colour blended down to the page)
  const CONTRAST = () => {
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] == null ? 1 : p[3]]; };
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const L = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
    const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
    const bgOf = (el) => { const stack = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) stack.push(c); if (c && c[3] >= 1) break; }
      let base = parse(getComputedStyle(document.documentElement).backgroundColor) || [255, 255, 255, 1]; if (base[3] < 1) base = [15, 17, 23, 1];
      for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base); return base; };
    const out = [];
    for (const el of document.querySelectorAll('#view *, nav *, aside *, header *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim().length > 1);
      if (!own) continue;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || +cs.opacity < 0.5) continue;
      if (getComputedStyle(el).backgroundImage !== 'none') continue;
      const fg = parse(cs.color); if (!fg) continue;
      const bg = bgOf(el), f = over(fg, bg);
      const a = L(f), b2 = L(bg), ratio = (Math.max(a, b2) + 0.05) / (Math.min(a, b2) + 0.05);
      const big = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.6 && +cs.fontWeight >= 600);
      if (ratio < (big ? 3 : 4.5)) out.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 2).join('.')} "${el.textContent.trim().slice(0, 24)}" ${ratio.toFixed(1)}`);
    }
    return [...new Set(out)].slice(0, 12);
  };
  const layout = [];
  // layout problems a person would notice: sideways scrolling, things sticking out of their card or cut off,
  // things overlapping, cards side by side ending at different heights, edges that almost line up, tiny type
  // and (on a phone) small tap targets
  const LAYOUT = () => {
    const out = [], vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
    const name = (e) => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${String(e.className && e.className.baseVal != null ? e.className.baseVal : e.className).trim().split(/\s+/).slice(0, 2).join('.')}`;
    const txt = (e) => (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28);
    const view = document.querySelector('#view'); if (!view) return out;
    if (document.scrollingElement.scrollWidth > innerWidth + 1) out.push(`page scrolls sideways by ${document.scrollingElement.scrollWidth - innerWidth}px`);
    const scrolls = (e) => { for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) { const o = getComputedStyle(x).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
    const panels = [...view.querySelectorAll('.panel, .card, .tcard, .kpis > *')].filter(vis);
    for (const pn of panels) {
      const pr = pn.getBoundingClientRect();
      for (const e of pn.querySelectorAll('*')) {
        if (!vis(e) || scrolls(e) || getComputedStyle(e).position === 'absolute' || getComputedStyle(e).position === 'fixed') continue;
        const r = e.getBoundingClientRect();
        if (r.right > pr.right + 2 || r.left < pr.left - 2) { out.push(`sticks out of its card: ${name(e)} "${txt(e)}" by ${Math.round(Math.max(r.right - pr.right, pr.left - r.left))}px`); break; }
      }
      // edges that almost line up: the right ends of the header and the rows
      const pad = parseFloat(getComputedStyle(pn).paddingRight) || 0;
      const ends = [...pn.querySelectorAll('header > :last-child, li > :last-child, tr > :last-child, .row > :last-child, dd, a.btn, .badge, .tag, .pill')].filter(vis).filter((e) => !scrolls(e))
        .map((e) => ({ e, r: e.getBoundingClientRect().right })).filter((x) => pr.right - x.r < 80 && pr.right - x.r >= 0);
      if (ends.length >= 2) { const max = Math.max(...ends.map((x) => x.r)); const off = ends.filter((x) => max - x.r >= 4 && max - x.r <= 48); if (off.length && off.length < ends.length) out.push(`right edges don't line up in ${name(pn)}: ${name(off[0].e)} "${txt(off[0].e)}" ends ${Math.round(max - off[0].r)}px short`); }
    }
    // text cut off without an ellipsis
    for (const e of view.querySelectorAll('*')) {
      if (!vis(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
      const cs = getComputedStyle(e);
      if (cs.overflow.includes('hidden') && cs.textOverflow !== 'ellipsis' && (e.scrollWidth > e.clientWidth + 2 || e.scrollHeight > e.clientHeight + 3) && !cs.webkitLineClamp) out.push(`text cut off: ${name(e)} "${txt(e)}"`);
      if (parseFloat(cs.fontSize) < 11.5 && !e.closest('.cp, svg') && !e.matches('.avatar, .avatar *, .cav')) out.push(`tiny text (${cs.fontSize}): ${name(e)} "${txt(e)}"`);
    }
    // cards side by side that end at different heights
    for (const c of view.querySelectorAll('*')) {
      const kids = [...c.children].filter((k) => vis(k) && getComputedStyle(k).position !== 'absolute' && (k.matches('.panel, .card') || k.querySelector(':scope > .panel, :scope > .card')));
      if (kids.length < 2) continue;
      const rs = kids.map((k) => k.getBoundingClientRect());
      for (let i = 1; i < rs.length; i++) if (Math.abs(rs[i].top - rs[i - 1].top) < 3 && Math.abs(rs[i].bottom - rs[i - 1].bottom) > 8) { out.push(`cards side by side end ${Math.round(Math.abs(rs[i].bottom - rs[i - 1].bottom))}px apart: ${name(kids[i - 1])} / ${name(kids[i])}`); break; }
    }
    // overlapping neighbours
    for (const c of view.querySelectorAll('*')) {
      if (c.closest('svg') || c.matches('.stack, .avs, .av-stack, .sto-ring') || c.closest('.cp')) continue;
      const kids = [...c.children].filter((k) => vis(k) && !k.matches('.avatar, .cav') && !['absolute', 'fixed'].includes(getComputedStyle(k).position) && getComputedStyle(k).float === 'none');
      for (let i = 1; i < kids.length; i++) { const a = kids[i - 1].getBoundingClientRect(), b = kids[i].getBoundingClientRect(); const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (ox > 3 && oy > 3) { out.push(`overlap: ${name(kids[i - 1])} "${txt(kids[i - 1])}" and ${name(kids[i])} "${txt(kids[i])}"`); break; } }
    }
    // tap targets on a phone
    if (innerWidth < 500) for (const e of document.querySelectorAll('#view button, #view a.btn, #view select, #view input:not([type=checkbox]):not([type=radio]), nav button')) { if (!vis(e)) continue; const r = e.getBoundingClientRect(); if (r.height < 30 || r.width < 30) out.push(`small tap target ${Math.round(r.width)}x${Math.round(r.height)}: ${name(e)} "${txt(e) || e.getAttribute('aria-label') || ''}"`); }
    return [...new Set(out)].slice(0, 25);
  };
  const b = await chromium.launch();
  const shoot = async (token, pages, who) => {
    const cx = await b.newContext({ viewport: { width: W, height: 1000 }, isMobile: W < 500, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    await cx.addInitScript(() => { try { const g = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { return /^amp-.*-done-/.test(k) ? '1' : /^sw-ng-skip/.test(k) ? String(Date.now() + 9e8) : g.call(this, k); }; } catch {} });
    await cx.addInitScript((t) => { try { localStorage.setItem('at_token', t); } catch {} }, token);
    const p = await cx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    for (const [name, hash] of pages) {
      await p.goto(base + '/#/' + hash); await p.waitForTimeout(1800);
      await p.screenshot({ path: `${out}/${who}-${name}.png`, fullPage: !!process.env.FULL });
      const lay = await p.evaluate(LAYOUT);
      if (lay.length) layout.push(`== ${who}-${name}\n  ${lay.join('\n  ')}`);
      const low = await p.evaluate(CONTRAST);
      if (low.length) report.push(`${who}-${name}: ${low.join(' | ')}`);
    }
    if (errs.length) console.log(who, 'page errors:', [...new Set(errs)].slice(0, 5).join(' | '));
    await cx.close();
  };
  await shoot(own, [['team', ''], ['projects', 'projects'], ['project', `project?id=${pj.id}`], ['tasks', 'tasks'], ['task', `tasks?task=${t1.id}`], ['performance', 'performance'], ['activity', 'timeline'], ['screenshots', 'screenshots'],
    ['timesheets', 'timesheets'], ['attendance', 'attendance'], ['timeoff', 'timeoff'], ['requests', 'requests'], ['reports', 'reports'], ['shiftreports', 'shift-report'], ['people', 'people'], ['settings', 'settings'],
    ['audit', 'audit'], ['chat', 'chat'], ['checkins', 'checkins'], ['clients', 'clients'], ['hr', 'hr'], ['payroll', 'payroll'], ['expenses', 'expenses'], ['profile', 'me?tab=appearance']], 'own');
  await shoot(et, [['shift', ''], ['tasks', 'tasks'], ['task', `tasks?task=${t1.id}`], ['timesheet', 'timesheets'], ['profile', 'profile'], ['appearance', 'profile?tab=appearance']], 'emp');
  fs.writeFileSync(`${out}/contrast.txt`, report.join('\n'));
  fs.writeFileSync(`${out}/layout.txt`, layout.join('\n'));
  console.log(`layout: ${layout.length} pages with something to look at, see layout.txt`);
  console.log(report.length ? `${report.length} pages have text below AA, see contrast.txt` : 'contrast: all text passes AA');
  await b.close(); app.server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(0);
})();
