// Customize a dashboard: each person hides the sections they don't use and puts the rest in their own
// order. Some sections always stay (they are marked "Always shown"). The layout is theirs alone and is
// saved on the server, so it follows them to another computer. Design: Phase 4 canvas, Customize panel.
import { put } from './api.js';
import { S } from './ui.js';
import { esc, icon } from './util.js';

// defs: [{ k, t (name), s (what it shows), lock, col }] in the default order.
// Returns the sections in the person's order: all (every def, with .on) and shown(col) → the keys to draw.
export function layoutOf(page, defs) {
  const saved = ((S.me && S.me.dash_layout) || {})[page] || [];
  const byK = new Map(defs.map((d) => [d.k, d]));
  const order = saved.map(([k]) => k).filter((k) => byK.has(k));
  defs.forEach((d, i) => { if (!order.includes(d.k)) order.splice(Math.min(i, order.length), 0, d.k); });
  const off = new Set(saved.filter(([, on]) => on === false).map(([k]) => k));
  const all = order.map((k) => ({ ...byK.get(k), on: byK.get(k).lock || !off.has(k) }));
  return { all, shown: (col) => all.filter((d) => d.on && (col == null || d.col === col)).map((d) => d.k), changed: saved.length > 0 };
}

const COLS = { main: 'Main column', side: 'Side column' };
let open = null;   // { page, defs, all, after, panel, scrim, opener, timer }

export function openCustomize(page, defs, after, opener) {
  if (open) return;
  const scrim = document.createElement('div');
  scrim.className = 'dz-scrim';
  scrim.innerHTML = `<section class="dz" role="dialog" aria-modal="true" aria-labelledby="dz-h">
    <header><div><h2 id="dz-h">Customize this page</h2><p>Hide what you don’t use and put the rest in your order.</p></div>
      <button type="button" class="dz-x" data-dz="close" aria-label="Close">${icon('x')}</button></header>
    <div class="dz-body"></div>
    <footer><small>Only you see this layout.</small><button type="button" class="btn sm" data-dz="reset">Reset</button><button type="button" class="btn sm primary" data-dz="close">Done</button></footer></section>`;
  document.getElementById('overlay').appendChild(scrim);
  open = { page, defs, all: layoutOf(page, defs).all, after, scrim, panel: scrim.querySelector('.dz'), opener, timer: null };
  draw();
  scrim.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => { scrim.classList.add('in'); const f = open && open.panel.querySelector('.dz-x'); if (f) f.focus(); });
}

function draw(focusSel) {
  const { all, panel } = open;
  const fixed = all.filter((d) => d.lock), cols = [...new Set(all.filter((d) => !d.lock).map((d) => d.col || ''))];
  const row = (d) => {
    const same = all.filter((x) => !x.lock && (x.col || '') === (d.col || '')), i = same.indexOf(d);
    return `<div class="dz-i" data-k="${d.k}"><button type="button" class="dz-sw" role="switch" aria-checked="${d.on}" data-dz="tog" data-k="${d.k}" aria-label="Show ${esc(d.t)}"></button>
      <span class="dz-t"><b>${esc(d.t)}</b><small>${esc(d.s)}</small></span>
      <span class="dz-mv"><button type="button" data-dz="up" data-k="${d.k}" aria-label="Move ${esc(d.t)} up" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button><button type="button" data-dz="dn" data-k="${d.k}" aria-label="Move ${esc(d.t)} down" ${i === same.length - 1 ? 'disabled' : ''}>${icon('dn')}</button></span></div>`;
  };
  panel.querySelector('.dz-body').innerHTML = `${fixed.length ? `<div class="dz-gh">Always on this page</div><div class="dz-l">${fixed.map((d) => `<div class="dz-i"><span class="dz-t"><b>${esc(d.t)}</b><small>${esc(d.s)}</small></span><span class="dz-lock">${icon('lock')}Always shown</span></div>`).join('')}</div>` : ''}
    ${cols.map((c) => `<div class="dz-gh">${cols.length > 1 ? COLS[c] || 'Sections' : 'You can hide or move'}</div><div class="dz-l">${all.filter((d) => !d.lock && (d.col || '') === c).map(row).join('')}</div>`).join('')}`;
  if (focusSel) { const el = panel.querySelector(focusSel); if (el && !el.disabled) el.focus(); else { const alt = panel.querySelector(focusSel.replace(/data-dz="(up|dn)"/, 'data-dz="tog"')); if (alt) alt.focus(); } }
}

function save() {
  const { page, all, after } = open;
  const sections = all.map((d) => [d.k, d.on]);
  const dflt = open.defs.every((d, i) => all[i] && all[i].k === d.k && all[i].on);
  S.me.dash_layout = { ...(S.me.dash_layout || {}) };
  if (dflt) delete S.me.dash_layout[page]; else S.me.dash_layout[page] = sections;
  after();
  clearTimeout(open.timer);
  open.timer = setTimeout(() => { put('/api/me/dash-layout', { page, sections: dflt ? [] : sections }).catch(() => {}); }, 400);
}

function onClick(e) {
  if (!open) return;
  if (e.target === open.scrim) return close();
  const b = e.target.closest('[data-dz]'); if (!b || b.disabled) return;
  const act = b.dataset.dz, k = b.dataset.k, all = open.all;
  if (act === 'close') return close();
  if (act === 'reset') { open.all = open.defs.map((d) => ({ ...d, on: true })); save(); draw('.dz-x'); return; }
  const d = all.find((x) => x.k === k); if (!d) return;
  if (act === 'tog') { d.on = !d.on; save(); draw(`[data-dz="tog"][data-k="${k}"]`); return; }
  const same = all.filter((x) => !x.lock && (x.col || '') === (d.col || '')), i = same.indexOf(d), other = same[act === 'up' ? i - 1 : i + 1];
  if (!other) return;
  const a = all.indexOf(d), z = all.indexOf(other); [all[a], all[z]] = [all[z], all[a]];
  save(); draw(`[data-dz="${act}"][data-k="${k}"]`);
}

function onKey(e) {
  if (!open) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
  if (e.key === 'Tab') {
    const f = [...open.panel.querySelectorAll('button:not([disabled])')]; if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
}

function close() {
  if (!open) return;
  const { scrim, opener, timer, page, all } = open;
  if (timer) { clearTimeout(timer); const dflt = open.defs.every((d, i) => all[i] && all[i].k === d.k && all[i].on); put('/api/me/dash-layout', { page, sections: dflt ? [] : all.map((d) => [d.k, d.on]) }).catch(() => {}); }
  document.removeEventListener('keydown', onKey, true);
  open = null;
  scrim.classList.add('out');
  setTimeout(() => scrim.remove(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160);
  if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  else { const b = document.querySelector('[data-act="dz-open"]'); if (b) b.focus({ preventScroll: true }); }
  if (S.resumeLive) S.resumeLive();
}
