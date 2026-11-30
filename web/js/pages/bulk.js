// People: change many at once, and add people from a spreadsheet (server: routes/bulk.js).
import { html, raw, esc, icon, plural, hhmmText } from '../util.js';
import { get, post, download, fileBase64 } from '../api.js';
import { S, actions, toast, errMsg, openModal } from '../ui.js';
import { zoneOptions } from '../parts.js';

// ---------- picking people on the list ----------
const picked = new Set();
const canPick = (u) => u.active && u.role !== 'owner' && u.id !== S.me.id && (S.me.role === 'owner' || u.role === 'employee');
export const pickBox = (u) => (canPick(u) ? html`<span class="ap-cb pp-cb${picked.has(u.id) ? ' on' : ''}" data-act="pp-tick" data-id="${u.id}" role="checkbox" aria-checked="${picked.has(u.id)}" tabindex="0" aria-label="Select ${u.name}"></span>` : html`<span class="pp-cb-gap"></span>`);
export function pickBar(list) {
  const ids = list.filter(canPick).map((u) => u.id);
  const hr = S.me.role === 'owner' || S.me.hr;
  const b = (k, t) => html`<button type="button" class="btn sm" data-act="pp-bulk" data-kind="${k}">${t}</button>`;
  return html`<div class="pp-selbar" data-pp-sel data-ids="${ids.join(',')}" hidden><span class="ap-cb on" data-act="pp-all" role="checkbox" aria-checked="true" tabindex="0" aria-label="Select everyone shown"></span><b data-pp-n></b>
    <button type="button" class="btn sm linkish" data-act="pp-all-shown" data-pp-allbtn>Select all ${ids.length}</button><span class="sp"></span>
    <span class="pp-acts">${b('hours', 'Hours')}${hr ? b('pay', 'Pay') : ''}${b('team', 'Team')}${b('more', 'More…')}<button type="button" class="btn sm" data-act="pp-clear" aria-label="Clear the selection">${icon('x')}</button></span></div>`;
}
export function syncPick(root = document) {
  const bar = root.querySelector('[data-pp-sel]'); if (!bar) return;
  const boxes = [...root.querySelectorAll('[data-act="pp-tick"]')];
  for (const x of boxes) { const v = picked.has(Number(x.dataset.id)); x.classList.toggle('on', v); x.setAttribute('aria-checked', String(v)); x.closest('.pp-row').classList.toggle('sel', v); }
  const all = bar.dataset.ids ? bar.dataset.ids.split(',').map(Number) : [];
  for (const id of [...picked]) if (!all.includes(id) && !boxes.some((x) => Number(x.dataset.id) === id)) picked.delete(id);
  bar.hidden = !picked.size;
  bar.querySelector('[data-pp-n]').textContent = `${picked.size} selected`;
  const allBtn = bar.querySelector('[data-pp-allbtn]'); allBtn.hidden = picked.size >= all.length;
  const head = bar.querySelector('[data-act="pp-all"]'); head.classList.toggle('on', picked.size >= all.length); head.classList.toggle('some', picked.size < all.length);
}
actions['pp-tick'] = (el) => { const id = Number(el.dataset.id); if (picked.has(id)) picked.delete(id); else picked.add(id); syncPick(); };
actions['pp-all-shown'] = () => { const bar = document.querySelector('[data-pp-sel]'); bar.dataset.ids.split(',').filter(Boolean).forEach((id) => picked.add(Number(id))); syncPick(); };
actions['pp-all'] = () => { const bar = document.querySelector('[data-pp-sel]'); const all = bar.dataset.ids.split(',').filter(Boolean).map(Number); if (all.every((id) => picked.has(id))) picked.clear(); else all.forEach((id) => picked.add(id)); syncPick(); };
actions['pp-clear'] = () => { picked.clear(); syncPick(); };

// ---------- the change dialog, with a preview ----------
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
actions['pp-bulk'] = (el) => {
  const kind = el.dataset.kind, ids = [...picked], n = ids.length;
  const st = S.settings, teams = S.teams || [];
  const whole = ['PKR', 'INR', 'BDT', 'IDR', 'NGN', 'KES', 'PHP', 'EGP'].includes(st.pay_currency);
  const today = new Date().toISOString().slice(0, 10);
  const nextMonth = (() => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10); })();
  const forms = {
    hours: { title: 'Change hours', body: html`<div class="bk-g2"><div class="field"><label class="f" for="bk-ss">Shift starts</label><input id="bk-ss" name="shift_start" type="time" value="${st.shift_start}" required></div><div class="field"><label class="f" for="bk-se">Shift ends</label><input id="bk-se" name="shift_end" type="time" value="${st.shift_end}" required></div></div>
      <div class="field"><span class="f">Work days</span><div class="days" role="group" aria-label="Work days">${DAYS.map(([v, t]) => html`<label><input type="checkbox" name="wd" value="${v}" ${String(st.work_days).split(',').includes(String(v)) ? raw('checked') : ''}><span>${t}</span></label>`)}</div></div>
      <p class="hint">A shift that ends before it starts runs overnight. Their break and time zone stay as they are.</p>`,
      body2: (f) => ({ kind: 'hours', shift_start: f.get('shift_start'), shift_end: f.get('shift_end'), work_days: f.getAll('wd').join(',') || null }), go: `Change hours for ${n}` },
    pay: { title: 'Change pay', body: html`<div class="bk-g2"><div class="field"><label class="f" for="bk-m">Change</label><select id="bk-m" name="mode"><option value="pct">Raise by a percentage</option><option value="add">Raise by an amount</option><option value="set">Set to an amount</option></select></div><div class="field"><label class="f" for="bk-v">By</label><input id="bk-v" name="value" inputmode="decimal" value="10" required></div></div>
      <div class="bk-g2"><div class="field"><label class="f" for="bk-f">From</label><input id="bk-f" name="effective_from" type="date" value="${nextMonth}" required></div><div class="field"><label class="f" for="bk-r">Round to</label><select id="bk-r" name="round">${(whole ? [[500, 'Nearest 500'], [1000, 'Nearest 1,000'], [100, 'Nearest 100'], [1, 'Nearest 1'], [0, 'Don’t round']] : [[0, 'Don’t round'], [1, 'Nearest 1'], [10, 'Nearest 10'], [100, 'Nearest 100']]).map(([v, t]) => html`<option value="${v}">${t}</option>`)}</select></div></div>
      <div class="field"><label class="f" for="bk-n">Note for salary history</label><input id="bk-n" name="note" maxlength="200" placeholder="Yearly raise"></div>
      <p class="hint">Only the owner and HR see this. Each person’s salary history gets a line, and their next payslip shows the new pay.</p>`,
      body2: (f) => ({ kind: 'pay', mode: f.get('mode'), value: Number(String(f.get('value')).replace(/[,%\s]/g, '')), effective_from: f.get('effective_from'), round: Number(f.get('round')), note: f.get('note') }), go: `Change pay for ${n}` },
    team: { title: 'Move to another team', body: html`<div class="field"><label class="f" for="bk-t">Move to</label><select id="bk-t" name="team_id">${teams.map((t) => html`<option value="${t.id}">${t.name}</option>`)}</select></div><p class="hint">Their manager becomes that team’s manager. Screenshot and location rules follow the new team.</p>`,
      body2: (f) => ({ kind: 'team', team_id: Number(f.get('team_id')) }), go: `Move ${n}` },
    more: { title: 'Change a setting', body: html`<div class="field"><label class="f" for="bk-k">Change</label><select id="bk-k" name="k"><option value="weekly">Weekly hours target</option><option value="tz">Time zone</option><option value="title">Job title</option>${S.me.role === 'owner' ? html`<option value="role">Role</option><option value="tracking">Tracks time</option>` : ''}</select></div>
      <div class="field" data-bk="weekly"><label class="f" for="bk-w">Weekly hours</label><input id="bk-w" name="weekly" inputmode="decimal" value="${(st.weekly_target_min || 2400) / 60}"></div>
      <div class="field" data-bk="tz" hidden><label class="f" for="bk-z">Time zone</label><select id="bk-z" name="tz">${zoneOptions(null, { inherit: 'The company’s' })}</select></div>
      <div class="field" data-bk="title" hidden><label class="f" for="bk-ti">Job title</label><input id="bk-ti" name="title" maxlength="100"></div>
      <div class="field" data-bk="role" hidden><label class="f" for="bk-ro">Role</label><select id="bk-ro" name="role"><option value="employee">Employee</option><option value="manager">Manager</option></select></div>
      <div class="field" data-bk="tracking" hidden><label class="f" for="bk-tr">Tracks time</label><select id="bk-tr" name="tracking"><option value="1">Yes</option><option value="0">No</option></select></div>`,
      body2: (f) => { const k = f.get('k'); return k === 'weekly' ? { kind: 'weekly', weekly_target_min: Math.round(Number(f.get('weekly')) * 60) } : k === 'tz' ? { kind: 'tz', tz_name: f.get('tz') || null } : k === 'title' ? { kind: 'title', title: f.get('title') } : k === 'role' ? { kind: 'role', role: f.get('role') } : { kind: 'tracking', tracks_time: f.get('tracking') === '1' }; },
      go: `Change for ${n}` },
  };
  const F = forms[kind];
  let last = null;
  const m = openModal({
    title: F.title, wide: true, submit: F.go, sub: `${plural(n, 'person', 'people')} selected. Everyone changed is told what changed.`,
    body: html`<div class="bk-form">${F.body}</div><div class="bk-prev" aria-live="polite"></div>`,
    onSubmit: async () => {
      const r = await post('/api/users/bulk', { user_ids: ids, change: F.body2(new FormData(m.form)) });
      toast(r.changed ? `${plural(r.changed, 'person', 'people')} changed` : 'Nothing needed changing');
      picked.clear(); S.refresh();
      return true;
    },
  });
  const prev = m.form.querySelector('.bk-prev'), btn = m.form.querySelector('button[type=submit]');
  let seq = 0;
  async function preview() {
    if (kind === 'more') { const k = m.form.querySelector('[name=k]').value; m.form.querySelectorAll('[data-bk]').forEach((x) => { x.hidden = x.dataset.bk !== k; }); }
    const my = ++seq;
    let r;
    try { r = await post('/api/users/bulk', { user_ids: ids, preview: true, change: F.body2(new FormData(m.form)) }); }
    catch (e) { if (my === seq) { prev.innerHTML = `<p class="err">${esc(errMsg(e))}</p>`; btn.disabled = true; } return; }
    if (my !== seq) return;
    last = r; btn.disabled = !r.changed;
    const shown = r.lines.slice(0, 6);
    const tot = r.totals ? Object.entries(r.totals).map(([c, t]) => `<div class="bk-row tot"><span>All, a month (${esc(c)})</span><span><s>${t.from.toLocaleString('en-US')}</s> → <b>${t.to.toLocaleString('en-US')}</b></span></div>`).join('') : '';
    prev.innerHTML = `<div class="bk-box"><h4>${r.changed ? `${plural(r.changed, 'person changes', 'people change')}${r.unchanged ? `, ${r.unchanged} already ${r.unchanged === 1 ? 'has' : 'have'} this` : ''}` : 'Nobody changes: they all have this already'}</h4>
      ${shown.map((l) => `<div class="bk-row"><span>${esc(l.name)}</span><span><s>${esc(l.from)}</s> → <b>${esc(l.to)}</b></span></div>`).join('')}${r.lines.length > shown.length ? `<div class="bk-row more"><span>and ${r.lines.length - shown.length} more</span><span></span></div>` : ''}${tot}</div>
      ${r.warn ? `<p class="bk-warn">${esc(r.warn)}</p>` : ''}`;
  }
  m.form.addEventListener('input', () => { clearTimeout(m.form._t); m.form._t = setTimeout(preview, 250); });
  m.form.addEventListener('change', preview);
  preview();
};

// ---------- adding people from a spreadsheet ----------
actions['pp-import'] = () => {
  const ctxt = { step: 0, file: null, read: null, map: null, check: null, f: 'all', n: 25 };
  const m = openModal({ title: 'Add people from a spreadsheet', wide: true, footer: false, sub: 'Names, teams, hours and pay in one go. Nothing is saved until the last step.', body: html`<div class="im" data-im></div>` });
  m.form.closest('.modal').classList.add('im-modal');
  const box = m.form.querySelector('[data-im]');
  const steps = ['Upload', 'Match columns', 'Check', 'Add'];
  const stepper = () => `<div class="im-top"><ol class="im-steps">${steps.map((t, i) => `<li class="${i < ctxt.step ? 'done' : i === ctxt.step ? 'on' : ''}" ${i === ctxt.step ? 'aria-current="step"' : ''}><i>${i < ctxt.step ? '✓' : i + 1}</i>${t}</li>`).join('')}</ol>${ctxt.step < 4 ? '<button type="button" class="btn sm" data-close>Cancel</button>' : ''}</div>`;
  const hr = S.me.role === 'owner' || S.me.hr;
  function draw() {
    let body = '';
    if (ctxt.step === 0) body = `<div class="im-drop" data-drop tabindex="0"><span class="im-ic">${icon('upload')}</span><b>Drop the file here</b><span class="muted">or</span><label class="btn primary">Choose a file<input type="file" accept=".xlsx,.csv,.xls,text/csv" data-file hidden></label><span class="muted small">.xlsx or .csv, up to 2,000 people</span></div>
      <div class="im-two"><div class="im-opt"><b>Download the template</b><span class="muted small">The columns below with an example row. Fill it in, then upload it.</span><button type="button" class="btn sm" data-im="tpl">${icon('down')}Template.xlsx</button></div>
        <div class="im-opt"><b>Change people you already have</b><span class="muted small">Your people in the same columns. Change cells, upload it again, and only what differs is changed.</span><button type="button" class="btn sm" data-im="mine">${icon('down')}My people.xlsx</button></div></div>
      <p class="muted small im-cols"><b>Columns we read.</b> Name and Email are needed. The rest is optional: Role, Team, Job title, Time zone, Hours (or Shift start and Shift end), Work days, Weekly hours${hr ? ', Start date, Monthly pay, Currency, Contract, Phone' : ''}. Dates are read the way your company writes them; times can be 09:00 or 9am, and night shifts like 22:00 – 06:00 work.</p>`;
    if (ctxt.step === 1) {
      const r = ctxt.read, opts = (cur) => `<option value="">Don’t import</option>${r.fields.filter((f) => hr || !f.hr).map((f) => `<option value="${f.key}" ${cur === f.key ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}`;
      const matched = ctxt.map.filter(Boolean).length;
      body = `<p class="im-lead"><b>${esc(r.name)}</b>, ${plural(r.rows.length, 'row')}. ${matched} of ${r.headers.length} columns matched by their names. Check the rest.</p>
        <div class="im-map">${r.headers.map((h, i) => `<div class="im-mrow"><code>${esc(h)}</code><span class="muted">→</span><select data-map="${i}" aria-label="${esc(h)}">${opts(ctxt.map[i])}</select><span class="muted small im-ex">${esc(r.samples[i].join(', '))}</span></div>`).join('')}</div>
        <div class="im-foot"><span class="err" data-err></span><button type="button" class="btn" data-im="back">Back</button><button type="button" class="btn primary" data-im="check">Check ${plural(r.rows.length, 'row')}</button></div>`;
    }
    if (ctxt.step === 2) {
      const c = ctxt.check, kind = (x) => (x.kind === 'same' ? 'update' : x.kind);
      const list = c.rows.filter((x) => ctxt.f === 'all' || kind(x) === ctxt.f), rows = list.slice(0, ctxt.n);
      const chip = (k, t, n) => `<button type="button" data-f="${k}" aria-pressed="${ctxt.f === k}">${t} <b>${n}</b></button>`;
      const tag = (x) => x.kind === 'bad' ? '<span class="tag absent"><i></i>Needs a fix</span>' : x.kind === 'new' ? '<span class="tag ap-wait"><i></i>New</span>' : x.kind === 'update' ? '<span class="tag late"><i></i>Update</span>' : '<span class="tag idle"><i></i>No change</span>';
      body = `<div class="im-chips">${chip('all', 'All', c.rows.length)}${chip('new', 'New', c.counts.new)}${chip('update', 'Updates', c.counts.update + c.counts.same)}${chip('bad', 'Need a fix', c.counts.bad)}</div>
        <div class="im-table"><div class="im-tr im-th"><span>#</span><span>Person</span><span>Team</span><span>Hours</span><span>${hr ? 'Pay a month' : 'Days'}</span><span>Check</span></div>
        ${rows.map((x) => `<div class="im-tr${x.kind === 'bad' ? ' bad' : ''}"><span class="muted small">${x.n}</span><span><b>${esc(x.name || '–')}</b><small>${esc(x.email || '')}</small></span><span class="${x.team_new ? 'im-new' : ''}">${esc(x.team || '')}${x.team_new ? ' <small>new</small>' : ''}</span><span class="num">${esc(x.hours || '')}<small>${esc(x.days || '')}</small></span><span class="num">${hr ? (x.pay != null ? `${x.pay.toLocaleString('en-US')} ${esc(x.currency)}` : '') : esc(x.days || '')}</span><span>${tag(x)}${x.why.length ? `<small class="im-why">${esc(x.why.join('. '))}</small>` : x.changes.length ? `<small>${esc(x.changes.map((ch) => `${ch.field}: ${ch.from || '–'} → ${ch.to}`).join('; '))}</small>` : ''}</span></div>`).join('')}
        ${list.length > rows.length ? `<div class="im-more"><span class="muted small">Showing ${rows.length} of ${list.length}</span><button type="button" class="btn sm" data-im="more">Show 25 more</button></div>` : ''}${list.length ? '' : '<p class="muted im-none">Nothing here.</p>'}</div>
        <div class="im-foot"><span class="muted small">${c.counts.bad ? `${plural(c.counts.bad, 'row needs', 'rows need')} a fix: change ${c.counts.bad === 1 ? 'it' : 'them'} in the sheet and upload again, or ${c.counts.bad === 1 ? 'it is' : 'they are'} skipped` : 'Every row reads well'}</span><button type="button" class="btn" data-im="back">Back</button><button type="button" class="btn primary" data-im="next" ${c.counts.new + c.counts.update ? '' : 'disabled'}>Next: add ${plural(c.counts.new + c.counts.update, 'person', 'people')}</button></div>`;
    }
    if (ctxt.step === 3) {
      const c = ctxt.check;
      body = `<p class="im-lead">${plural(c.counts.new, 'new person', 'new people')}, ${plural(c.counts.update, 'change')} for people already here${c.counts.bad ? `. ${plural(c.counts.bad, 'row')} skipped` : ''}.</p>
        <div class="im-choose">
          <label class="im-r"><input type="radio" name="inv" value="now" ${c.mail ? 'checked' : 'disabled'}><span><b>Send the invitations now</b><small>${c.mail ? 'Each new person gets an email to set their own password and download the app. They don’t count toward your bill until they join.' : 'Email isn’t set up on this server, so invitations can’t be sent from here.'}</small></span></label>
          <label class="im-r"><input type="radio" name="inv" value="later" ${c.mail ? '' : 'checked'}><span><b>Add them, invite later</b><small>They show in People as invited. Use Invite again on their row when you’re ready, or Create logins for people without email.</small></span></label>
          ${c.new_teams.length ? `<label class="im-r"><input type="checkbox" name="teams" checked><span>Make the ${plural(c.new_teams.length, 'new team')}: <b>${c.new_teams.map(esc).join(', ')}</b><small>Without them, the people in ${c.new_teams.length === 1 ? 'it' : 'them'} are skipped.</small></span></label>` : ''}
        </div>
        <div class="im-foot"><span class="err" data-err></span><button type="button" class="btn" data-im="back">Back</button><button type="button" class="btn primary" data-im="commit">Add ${plural(c.counts.new + c.counts.update, 'person', 'people')}</button></div>`;
    }
    if (ctxt.step === 4) {
      const d = ctxt.done;
      body = `<div class="im-done"><b class="im-big num">${d.added + d.updated}</b><b>${d.added + d.updated === 1 ? 'person' : 'people'} added or updated</b>
        <p class="muted">${d.added ? `${plural(d.added, 'new person', 'new people')}${d.invite === 'now' ? `, ${d.invited} invited by email` : ', not invited yet'}. ` : ''}${d.updated ? `${plural(d.updated, 'person', 'people')} changed. ` : ''}${d.new_teams.length ? `New ${d.new_teams.length === 1 ? 'team' : 'teams'}: ${d.new_teams.map(esc).join(', ')}. ` : ''}${d.skipped.length ? `${plural(d.skipped.length, 'row')} skipped.` : ''}</p>
        ${d.links.length ? `<div class="im-links"><b>These invitations didn’t send. Pass the links on yourself:</b>${d.links.map((l) => `<div><span>${esc(l.name)}</span>${l.link ? `<code>${esc(l.link)}</code>` : `<span class="err">${esc(l.error || 'No link')}</span>`}</div>`).join('')}</div>` : ''}
        ${d.skipped.length ? `<div class="im-links"><b>Skipped</b>${d.skipped.slice(0, 20).map((s) => `<div><span>Row ${s.n} ${esc(s.email || '')}</span><span class="muted">${esc(s.why.join('. '))}</span></div>`).join('')}</div>` : ''}
        <div class="im-foot"><button type="button" class="btn primary" data-im="close">Go to People</button></div></div>`;
    }
    box.innerHTML = stepper() + body;
  }
  async function readFile(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('Files can be up to 5 MB', true); return; }
    box.querySelector('.im-drop').classList.add('busy');
    try {
      ctxt.read = await post('/api/people/import/read', { name: file.name, data_base64: await fileBase64(file) });
      ctxt.map = ctxt.read.map.slice(); ctxt.step = 1; draw();
    } catch (e) { toast(errMsg(e), true); draw(); }
  }
  box.addEventListener('change', (e) => {
    if (e.target.matches('[data-file]')) readFile(e.target.files[0]);
    if (e.target.matches('[data-map]')) { const i = Number(e.target.dataset.map), v = e.target.value; if (v) ctxt.map = ctxt.map.map((x, j) => (x === v && j !== i ? '' : x)); ctxt.map[i] = v; draw(); }
  });
  box.addEventListener('dragover', (e) => { if (e.target.closest('[data-drop]')) { e.preventDefault(); e.target.closest('[data-drop]').classList.add('over'); } });
  box.addEventListener('dragleave', (e) => { const d = e.target.closest('[data-drop]'); if (d) d.classList.remove('over'); });
  box.addEventListener('drop', (e) => { if (!e.target.closest('[data-drop]')) return; e.preventDefault(); readFile(e.dataTransfer.files[0]); });
  box.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-f]'); if (f) { ctxt.f = f.dataset.f; ctxt.n = 25; draw(); return; }
    const b = e.target.closest('[data-im]'); if (!b) return;
    const a = b.dataset.im, err = box.querySelector('[data-err]');
    if (a === 'tpl') return download('/api/people/import/template.xlsx', 'people-template.xlsx').catch((x) => toast(errMsg(x), true));
    if (a === 'mine') return download('/api/people/export.xlsx', 'people.xlsx').catch((x) => toast(errMsg(x), true));
    if (a === 'back') { ctxt.step -= 1; draw(); return; }
    if (a === 'more') { ctxt.n += 25; draw(); return; }
    if (a === 'next') { ctxt.step = 3; draw(); return; }
    if (a === 'close') { m.close ? m.close() : m.form.closest('.scrim').remove(); S.refresh(); return; }
    b.disabled = true;
    try {
      if (a === 'check') { ctxt.check = await post('/api/people/import/check', { rows: ctxt.read.rows, map: ctxt.map }); ctxt.f = ctxt.check.counts.bad ? 'bad' : 'all'; ctxt.step = 2; draw(); }
      if (a === 'commit') {
        const inv = box.querySelector('[name=inv]:checked'), teams = box.querySelector('[name=teams]');
        ctxt.done = await post('/api/people/import/commit', { rows: ctxt.read.rows, map: ctxt.map, invite: inv ? inv.value : 'later', create_teams: teams ? teams.checked : true });
        ctxt.step = 4; draw(); S.refresh();
      }
    } catch (x) { if (err) err.textContent = errMsg(x); else toast(errMsg(x), true); b.disabled = false; }
  });
  draw();
};
export { hhmmText };
