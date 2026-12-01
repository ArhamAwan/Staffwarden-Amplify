// Screenshots: the whole company's rate, set right here, then everyone's own rate at a glance, for one
// person or many at once. Blur and how long screenshots are kept stay in Settings. Stays usable at 100+
// people: search, team and frequency filters, and "show more".
import { html, raw, esc, icon, plural } from '../util.js';
import { get, post, put } from '../api.js';
import { S, actions, toast, openModal, person, errMsg, confirmBox } from '../ui.js';
import { SHOT_WINDOWS, shotsShort, shotsWords, shotsPickers, shotRuler } from '../shots.js';

let data = { users: [], teams: [] };
const sel = new Set();        // selected user ids
let shown = 25;               // rows rendered so far (incremental)
let q = { find: '', team: '', freq: '' };

const def = () => (S.settings && S.settings.shots_per_10 != null ? S.settings.shots_per_10 : 0);
const defW = () => (S.settings && S.settings.shots_window) || 10;
const rateText = (n, w) => shotsShort(n, w);
// a person's effective rate (how many, over how many minutes) and where it comes from
function effRate(u) {
  const own = u.shots_per_10 != null;
  const n = u.effective ? u.effective.shots_per_10 : (own ? u.shots_per_10 : def());
  const w = (u.effective && u.effective.shots_window) || u.shots_window || defW();
  const src = u.effective ? u.effective.shots_source : (own ? 'person' : 'company');
  return { n, w, own, src };
}

// the company card's line: what everyone gets, and how many follow it
function coLine() {
  const ppl = managed(), follow = ppl.filter((u) => effRate(u).src === 'company').length;
  const words = shotsWords(def(), defW());
  const what = def() ? `${words[0].toUpperCase()}${words.slice(1)} while the timer runs.` : 'Off: no screenshots. Time and activity are still tracked.';
  if (!ppl.length) return `${what} No one is tracked yet.`;
  return `${what} ${follow === ppl.length ? 'Everyone follows it.' : `${follow} of ${plural(ppl.length, 'person', 'people')} follow it; the rest have a team or their own rate.`}`;
}

// people this page manages: everyone who is tracked, except the owner (who sets the rates)
const managed = () => data.users.filter((u) => u.active && u.tracks_time && u.role !== 'owner');

function matches(u) {
  const r = effRate(u);
  if (q.team && String(u.team_id || '') !== q.team) return false;
  if (q.freq === 'own' && !r.own) return false;
  if (q.freq === 'default' && r.own) return false;
  if (/^\d$/.test(q.freq) && r.n !== Number(q.freq)) return false;
  if (q.find) { const s = q.find.toLowerCase(); if (!(`${u.name} ${u.team || ''}`.toLowerCase().includes(s))) return false; }
  return true;
}

export default {
  title: 'Screenshots',
  async load() {
    const [users, teams] = await Promise.all([get('/api/users?all=1'), get('/api/teams')]);
    S.teams = teams; data = { users, teams };
    sel.clear(); shown = 25; q = { find: '', team: '', freq: '' };
    return { users, teams };
  },
  after(view) { wire(view); paint(view); },
  render() {
    const teamOpts = data.teams.map((t) => html`<option value="${t.id}">${t.name}</option>`);
    return html`
      <div class="page-h"><div><h1>Screenshots</h1><p class="sub">How often screens are captured while the timer runs. Taken at random moments, at most 5 in 5 minutes.</p></div>
        <div class="tools"><a class="btn" href="#/settings?sec=shots">Blur and keeping</a></div></div>

      <section class="shr-co" aria-labelledby="shr-co-h">
        <div class="shr-co-t"><h2 id="shr-co-h">Whole company</h2>
          <p id="shr-co-now">${coLine()}</p></div>
        <form class="shr-co-f" id="shr-co-f" novalidate>
          ${shotsPickers({ nName: 'n', wName: 'w', n: def(), w: defW(), idPrefix: 'shr-co' })}
          <button type="submit" class="btn primary" id="shr-co-save" disabled>Save for everyone</button>
        </form>
        <div class="shr-co-r" id="shr-co-r">${shotRuler(def(), defW())}</div>
        <div class="shr-co-x" id="shr-co-x"></div>
      </section>

      <section class="shr-ppl" aria-labelledby="shr-ppl-h">
        <div class="shr-h"><div><h2 id="shr-ppl-h">Rate by person</h2><p>A person’s own rate beats their team’s, which beats the company’s. It starts at their next session.</p></div></div>
        <div class="shr-tools">
          <label class="shr-find">${icon('search')}<input id="shr-find" type="search" placeholder="Search people" aria-label="Search people" autocomplete="off"></label>
          <select id="shr-team" class="shr-sel" aria-label="Team"><option value="">All teams</option>${teamOpts}</select>
          <select id="shr-freq" class="shr-sel" aria-label="Frequency"><option value="">Any rate</option><option value="own">Their own rate</option><option value="default">Following the company</option><option value="0">Off</option>${[1, 2, 3, 4, 5].map((k) => html`<option value="${k}">${k === 1 ? '1 screenshot' : `${k} screenshots`}</option>`)}</select>
        </div>
        <div class="shr-selbar" id="shr-selbar" hidden></div>
        <div class="shr-tablew"><table class="shr-t"><thead><tr><th class="shr-cbh"><span class="shr-cb" id="shr-all" role="checkbox" aria-checked="false" tabindex="0" aria-label="Select all shown"></span></th><th>Person</th><th>Team</th><th class="shr-fh">Rate</th></tr></thead><tbody id="shr-body"></tbody></table></div>
        <div class="shr-more" id="shr-more"></div>
      </section>`;
  },
};

// ---- interactions (client-side; selection and filters never trigger a page reload) ----
function wire(view) {
  const cf = view.querySelector('#shr-co-f');
  if (cf) {
    const save = cf.querySelector('#shr-co-save');
    const read = () => ({ n: Number(cf.querySelector('[name=n]').value), w: Number(cf.querySelector('[name=w]').value) });
    cf.onchange = () => {
      const v = read();
      save.disabled = v.n === def() && v.w === defW();
      view.querySelector('#shr-co-r').innerHTML = shotRuler(v.n, v.w).toString();
    };
    cf.onsubmit = async (e) => {
      e.preventDefault();
      const v = read();
      if (v.n === def() && v.w === defW()) return;
      save.disabled = true; save.textContent = 'Saving…';
      try {
        await put('/api/settings', { shots_per_10: v.n, shots_window: v.w });
        S.settings.shots_per_10 = v.n; S.settings.shots_window = v.w;
        for (const u of data.users) if (u.effective && u.effective.shots_source === 'company') { u.effective.shots_per_10 = v.n; u.effective.shots_window = v.w; }
        toast(v.n ? `Everyone on the company rate: ${shotsWords(v.n, v.w)}.` : 'Screenshots are off for everyone on the company rate.');
        paint(view);
      } catch (err) { toast(errMsg(err), true); save.disabled = false; }
      save.textContent = 'Save for everyone';
    };
  }
  const find = view.querySelector('#shr-find');
  if (find) { find.oninput = () => { q.find = find.value.trim(); shown = 25; paint(view); }; }
  const team = view.querySelector('#shr-team'); if (team) team.onchange = () => { q.team = team.value; shown = 25; paint(view); };
  const freq = view.querySelector('#shr-freq'); if (freq) freq.onchange = () => { q.freq = freq.value; shown = 25; paint(view); };
  const all = view.querySelector('#shr-all');
  const toggleAll = () => {
    const rows = managed().filter(matches).slice(0, shown);
    const everyOn = rows.length && rows.every((u) => sel.has(u.id));
    if (everyOn) rows.forEach((u) => sel.delete(u.id)); else rows.forEach((u) => sel.add(u.id));
    paint(view);
  };
  if (all) { all.onclick = toggleAll; all.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggleAll(); } }; }
}

function paint(view) {
  const body = view.querySelector('#shr-body'); if (!body) return;
  const rows = managed().filter(matches);
  const slice = rows.slice(0, shown);
  body.replaceChildren();
  for (const u of slice) {
    const r = effRate(u);
    const on = sel.has(u.id);
    const tr = document.createElement('tr');
    tr.className = on ? 'shr-on' : '';
    tr.innerHTML = html`
      <td><span class="shr-cb${on ? ' y' : ''}" data-pick="${u.id}" role="checkbox" aria-checked="${on}" tabindex="0" aria-label="Select ${esc(u.name)}">${on ? icon('check') : ''}</span></td>
      <td>${person(u, u.title || (u.role === 'manager' ? 'Manager' : ''))}</td>
      <td class="muted">${u.team ? esc(u.team) : '—'}</td>
      <td><button type="button" class="shr-rate${r.own ? ' own' : ''}" data-rate="${u.id}">${rateText(r.n, r.w)}<small>${r.own ? 'Own' : r.src === 'team' ? 'Team' : 'Company'}</small>${icon('dn')}</button></td>`;
    body.append(tr);
  }
  if (!slice.length) body.innerHTML = html`<tr><td colspan="4" class="shr-empty">${q.find || q.team || q.freq ? 'No one matches that.' : 'No tracked people yet.'}</td></tr>`;

  // pick checkboxes + per-row rate buttons
  body.querySelectorAll('[data-pick]').forEach((el) => {
    const id = Number(el.dataset.pick);
    const t = () => { if (sel.has(id)) sel.delete(id); else sel.add(id); paint(view); };
    el.onclick = t; el.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); t(); } };
  });
  body.querySelectorAll('[data-rate]').forEach((el) => { el.onclick = () => setRate(view, [Number(el.dataset.rate)]); });

  // "select all shown" tri-state
  const all = view.querySelector('#shr-all');
  if (all) { const everyOn = slice.length && slice.every((u) => sel.has(u.id)); all.classList.toggle('y', !!everyOn); all.setAttribute('aria-checked', String(!!everyOn)); all.innerHTML = everyOn ? icon('check').toString() : ''; }

  // the company card: who follows it, and anyone with their own rate can be put back on it
  const now = view.querySelector('#shr-co-now'); if (now) now.textContent = coLine();
  const ownPpl = managed().filter((u) => u.shots_per_10 != null);
  const x = view.querySelector('#shr-co-x');
  if (x) {
    if (ownPpl.length) {
      x.innerHTML = html`<span>${plural(ownPpl.length, 'person has', 'people have')} their own rate.</span><button type="button" class="btn sm" id="shr-back">Put ${ownPpl.length === 1 ? 'them' : 'all of them'} on the company rate</button>`.toString();
      x.querySelector('#shr-back').onclick = async () => {
        if (!await confirmBox({ title: 'Put everyone on the company rate?', message: `${plural(ownPpl.length, 'person', 'people')} lose their own rate and follow the company (or their team): ${shotsWords(def(), defW())}.`, confirm: 'Put them back' })) return;
        const ids = ownPpl.map((u) => u.id);
        try { await post('/api/users/screenshot-rates', { ids, shots_per_10: null }); }
        catch (err) { toast(errMsg(err), true); return; }
        for (const u of data.users) if (ids.includes(u.id)) { u.shots_per_10 = null; u.shots_window = null; if (u.effective) { u.effective.shots_per_10 = def(); u.effective.shots_window = defW(); u.effective.shots_source = 'company'; } }
        toast(`${plural(ids.length, 'person', 'people')} back on the company rate.`);
        paint(view);
      };
    } else x.innerHTML = '';
  }


  const bar = view.querySelector('#shr-selbar');
  if (bar) {
    if (sel.size) { bar.hidden = false; bar.innerHTML = html`<span class="shr-cb y">${icon('check')}</span><b>${plural(sel.size, 'person', 'people')} selected</b><span style="flex:1"></span><button type="button" class="btn sm primary" id="shr-set">Set rate for ${sel.size}…</button><button type="button" class="btn sm" id="shr-clr">Clear</button>`;
      bar.querySelector('#shr-set').onclick = () => setRate(view, [...sel]);
      bar.querySelector('#shr-clr').onclick = () => { sel.clear(); paint(view); };
    } else { bar.hidden = true; bar.innerHTML = ''; }
  }

  const more = view.querySelector('#shr-more');
  if (more) {
    more.replaceChildren();
    const note = (text) => { const s = document.createElement('span'); s.className = 'muted'; s.textContent = text; return s; };
    if (rows.length > shown) {
      more.append(note(`Showing ${slice.length} of ${rows.length}.`));
      const b = document.createElement('button'); b.className = 'btn sm'; b.textContent = `Show ${Math.min(25, rows.length - shown)} more`;
      b.onclick = () => { shown += 25; paint(view); };
      more.append(b);
    } else if (rows.length > 25) {
      more.append(note(`All ${rows.length} shown.`));
    }
  }
}

// one dialog for one person or many: choose a rate (or clear to the company default)
function setRate(view, ids) {
  const many = ids.length > 1;
  const one = many ? null : data.users.find((u) => u.id === ids[0]);
  const subject = many ? `${plural(ids.length, 'person', 'people')}` : (one && one.name) || 'this person';
  // for a single person, start on their current choice; for many, start on nothing (so a stray submit can't blanket-set)
  const cur = one ? (one.shots_per_10 == null ? '' : String(one.shots_per_10)) : null;
  const opt = (val, label, note) => html`<label class="shr-opt"><input type="radio" name="rate" value="${val}" ${cur === val ? raw('checked') : ''}><span><b>${label}</b>${note ? html`<small>${note}</small>` : ''}</span></label>`;
  const curW = one && one.shots_window ? one.shots_window : defW();
  openModal({
    title: many ? `Set rate for ${subject}` : `Screenshots for ${esc(subject)}`,
    sub: 'Taken at random moments while their timer runs. The most is 5 in 5 minutes.',
    submit: 'Set rate',
    body: html`<div class="shr-opts">
      ${opt('', 'Company rate', `Follow the company (${rateText(def(), defW())}) or their team.`)}
      ${opt('0', 'Off', 'No screenshots. Time and activity are still tracked.')}
      <div class="shr-cust">
        <div class="shr-nums" role="radiogroup" aria-label="How many">${[1, 2, 3, 4, 5].map((k) => html`<label class="shr-num"><input type="radio" name="rate" value="${k}" ${cur === String(k) ? raw('checked') : ''}><span>${k}</span></label>`)}</div>
        <label class="shr-every"><span>every</span><select name="win" aria-label="Every how many minutes">${SHOT_WINDOWS.map((w) => html`<option value="${w}" ${w === curW ? raw('selected') : ''}>${w} minutes</option>`)}</select></label>
      </div>
    </div>`,
    onSubmit: async (fd) => {
      const v = fd.get('rate');
      if (v == null) { toast('Pick a rate first.', true); return false; }
      const shots_per_10 = v === '' ? null : Number(v);
      const shots_window = shots_per_10 ? Number(fd.get('win')) || 10 : null;
      let r;
      try { r = await post('/api/users/screenshot-rates', { ids, shots_per_10, ...(shots_per_10 ? { shots_window } : {}) }); }
      catch (e) { toast(errMsg(e), true); return false; }
      // update local rows so the table reflects it without a full reload
      for (const u of data.users) if (ids.includes(u.id)) {
        u.shots_per_10 = shots_per_10;
        if (shots_per_10 != null) u.shots_window = shots_window; else u.shots_window = null;
        if (u.effective) { u.effective.shots_per_10 = shots_per_10 == null ? def() : shots_per_10; u.effective.shots_window = shots_per_10 ? shots_window : defW(); u.effective.shots_source = shots_per_10 == null ? 'company' : 'person'; }
      }
      sel.clear(); paint(view);
      toast(r.changed ? `Set for ${plural(r.changed, 'person', 'people')}.` : 'No change.');
      return true;
    },
  });
}
