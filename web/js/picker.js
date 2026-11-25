// Every dropdown on the site opens Staffwarden's own list instead of the browser's: the same look and motion
// as the pickers in New task (a raised card that fades in under the field, a tick on the current choice,
// a search box on long lists, arrow keys, Enter, Escape and type-to-jump).
// The real <select> stays where it is, so its size, its label, form checks and every page's change handlers
// keep working: picking here sets select.value and fires the same input and change events a person would.
// Phones and tablets keep the system picker (it is the better control on a touch screen), and a select can
// opt out with data-native.

const coarse = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : { matches: false };
const SEARCH_AT = 10; // lists this long get a search box
let cur = null; // { sel, pop, list, rows, active, search, up }
let seq = 0;

const usable = (sel) => sel instanceof HTMLSelectElement && !sel.multiple && !(sel.size > 1) && !sel.disabled
  && !coarse.matches && !sel.hasAttribute('data-native') && sel.options.length > 0;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TICK = '<svg class="pk-tick" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

// what the list shows: section headings for <optgroup>, a row per option (hidden ones and an empty
// "choose one" placeholder that can't be picked are left out)
function entries(sel) {
  const out = [];
  const add = (o) => {
    if (o.hidden || (o.disabled && o.value === '' && !o.textContent.trim())) return;
    out.push({ kind: 'opt', o, label: o.label || o.textContent, value: o.value, disabled: o.disabled, picked: o.selected });
  };
  for (const c of sel.children) {
    if (c.tagName === 'OPTGROUP') { out.push({ kind: 'head', label: c.label }); for (const o of c.children) if (o.tagName === 'OPTION') add(o); }
    else if (c.tagName === 'OPTION') add(c);
  }
  return out;
}

function build(sel) {
  const id = `pk-${++seq}`;
  const items = entries(sel);
  const opts = items.filter((x) => x.kind === 'opt');
  const pop = document.createElement('div');
  pop.className = 'pk-pop';
  pop.setAttribute('data-pk', '');
  const label = (sel.labels && sel.labels[0] && sel.labels[0].textContent.trim()) || sel.getAttribute('aria-label') || sel.title || 'Choose';
  pop.innerHTML = `${opts.length >= SEARCH_AT ? `<div class="pk-find"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="text" class="pk-q" placeholder="Search" aria-label="Search ${esc(label.toLowerCase())}" autocomplete="off" spellcheck="false" aria-controls="${id}"></div>` : ''}
    <div class="pk-list" role="listbox" id="${id}" aria-label="${esc(label)}">${items.map((x, i) => x.kind === 'head'
      ? `<div class="pk-head" role="presentation">${esc(x.label)}</div>`
      : `<div class="pk-row" role="option" id="${id}-${i}" data-i="${i}" aria-selected="${x.picked}"${x.disabled ? ' aria-disabled="true"' : ''}><span class="pk-t">${esc(x.label)}</span>${x.picked ? TICK : ''}</div>`).join('')}
      <div class="pk-none" hidden>Nothing matches</div></div>`;
  return { pop, items, list: pop.querySelector('.pk-list'), search: pop.querySelector('.pk-q') };
}

function rowsShown() { return [...cur.list.querySelectorAll('.pk-row:not([hidden]):not([aria-disabled])')]; }

function setActive(row, scroll = true) {
  if (!cur) return;
  cur.list.querySelectorAll('.pk-row.on').forEach((r) => r.classList.remove('on'));
  cur.active = row || null;
  if (!row) { cur.sel.removeAttribute('aria-activedescendant'); return; }
  row.classList.add('on');
  const target = cur.search || cur.sel;
  target.setAttribute('aria-activedescendant', row.id);
  if (scroll) row.scrollIntoView({ block: 'nearest' });
}

function place() {
  if (!cur) return;
  const { sel, pop } = cur;
  if (!sel.isConnected || sel.getClientRects().length === 0) { close(false); return; }
  const r = sel.getBoundingClientRect();
  const vw = innerWidth, vh = innerHeight, gap = 6, edge = 8;
  const width = Math.min(Math.max(r.width, 200), 380, vw - edge * 2);
  pop.style.width = `${width}px`;
  pop.style.maxHeight = '';
  const natural = Math.min(pop.scrollHeight, 360);
  const below = vh - r.bottom - gap - edge, above = r.top - gap - edge;
  const up = below < Math.min(natural, 220) && above > below;
  const room = Math.max(120, up ? above : below);
  pop.style.maxHeight = `${Math.min(360, room)}px`;
  const h = Math.min(natural, room);
  pop.style.left = `${Math.min(Math.max(edge, r.left), vw - width - edge)}px`;
  pop.style.top = `${up ? r.top - gap - h : r.bottom + gap}px`;
  pop.classList.toggle('pk-up', up);
  cur.up = up;
}

function open(sel) {
  close(false);
  const b = build(sel);
  cur = { sel, ...b, active: null };
  document.body.appendChild(b.pop);
  sel.classList.add('pk-open');
  sel.setAttribute('aria-expanded', 'true');
  sel.setAttribute('aria-controls', b.list.id);
  place();
  const picked = b.list.querySelector('.pk-row[aria-selected="true"]:not([aria-disabled])');
  setActive(picked || rowsShown()[0], false);
  if (picked) picked.scrollIntoView({ block: 'center' });
  if (b.search) b.search.focus({ preventScroll: true });
  b.list.addEventListener('mousemove', (e) => { const row = e.target.closest('.pk-row'); if (row && row !== cur.active && !row.hasAttribute('aria-disabled')) setActive(row, false); });
  b.list.addEventListener('click', (e) => { const row = e.target.closest('.pk-row'); if (row && !row.hasAttribute('aria-disabled')) choose(row); });
  if (b.search) b.search.addEventListener('input', filter);
}

function close(refocus = true) {
  if (!cur) return;
  const { sel, pop } = cur;
  cur = null;
  sel.classList.remove('pk-open');
  sel.setAttribute('aria-expanded', 'false');
  sel.removeAttribute('aria-activedescendant');
  pop.classList.add('pk-out');
  setTimeout(() => pop.remove(), 130);
  if (refocus && sel.isConnected) sel.focus({ preventScroll: true });
}

function choose(row) {
  const { sel, items } = cur;
  const x = items[Number(row.dataset.i)];
  close();
  if (!x || x.o.selected) return;
  x.o.selected = true;
  sel.dispatchEvent(new Event('input', { bubbles: true }));
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}

function filter() {
  const q = cur.search.value.trim().toLowerCase();
  let shown = 0;
  let head = null, headHas = false;
  const finishHead = () => { if (head) head.hidden = !headHas; };
  for (const el of cur.list.children) {
    if (el.classList.contains('pk-head')) { finishHead(); head = el; headHas = false; continue; }
    if (!el.classList.contains('pk-row')) continue;
    const hit = !q || el.textContent.toLowerCase().includes(q);
    el.hidden = !hit;
    if (hit) { shown++; headHas = true; }
  }
  finishHead();
  cur.list.querySelector('.pk-none').hidden = shown > 0;
  setActive(rowsShown()[0]);
  place();
}

// type a few letters on an open list without a search box: jump to the first option that starts with them
let typed = '', typedAt = 0;
function jump(ch) {
  const now = Date.now();
  typed = now - typedAt > 700 ? ch : typed + ch;
  typedAt = now;
  const rows = rowsShown();
  const hit = rows.find((r) => r.textContent.trim().toLowerCase().startsWith(typed)) || rows.find((r) => r.textContent.trim().toLowerCase().includes(typed));
  if (hit) setActive(hit);
}

function move(by) {
  const rows = rowsShown();
  if (!rows.length) return;
  const i = rows.indexOf(cur.active);
  const n = by === 'first' ? 0 : by === 'last' ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, (i < 0 ? -1 : i) + by));
  setActive(rows[n]);
}

function onDown(e) {
  if (cur && cur.pop.contains(e.target)) return;
  const sel = e.target.closest ? e.target.closest('select') : null;
  if (cur && sel === cur.sel) { e.preventDefault(); close(); return; }
  if (cur) close(false);
  if (!sel || e.button !== 0 || !usable(sel)) return;
  e.preventDefault();
  sel.focus({ preventScroll: true });
  open(sel);
}

function onKey(e) {
  if (cur) {
    const k = e.key;
    const inSearch = e.target === cur.search;
    if (k === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (k === 'Tab') { close(false); return; }
    if (k === 'ArrowDown') { e.preventDefault(); move(1); return; }
    if (k === 'ArrowUp') { e.preventDefault(); move(-1); return; }
    if (k === 'PageDown') { e.preventDefault(); move(8); return; }
    if (k === 'PageUp') { e.preventDefault(); move(-8); return; }
    if ((k === 'Home' || k === 'End') && !inSearch) { e.preventDefault(); move(k === 'Home' ? 'first' : 'last'); return; }
    if (k === 'Enter' || (k === ' ' && !inSearch)) { e.preventDefault(); e.stopImmediatePropagation(); if (cur.active) choose(cur.active); return; }
    if (!inSearch && k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); jump(k.toLowerCase()); }
    return;
  }
  const sel = e.target;
  if (!(sel instanceof HTMLSelectElement) || !usable(sel)) return;
  const k = e.key;
  if (k === 'Enter' || k === ' ' || k === 'F4' || k === 'ArrowDown' || k === 'ArrowUp') {
    e.preventDefault();
    e.stopImmediatePropagation();
    open(sel);
  }
}

let started = false;
export function initPickers() {
  if (started || typeof document === 'undefined') return;
  started = true;
  // on window, capturing: an open list hears a key before dialogs do (Escape closes the list, not the dialog)
  addEventListener('mousedown', onDown, true);
  addEventListener('keydown', onKey, true);
  addEventListener('resize', () => cur && place());
  addEventListener('scroll', (e) => { if (cur && !cur.pop.contains(e.target)) place(); }, true);
  addEventListener('blur', () => close(false));
  // a page redrawn under an open list (live updates) takes the list with it
  new MutationObserver(() => { if (cur && !cur.sel.isConnected) close(false); }).observe(document.body, { childList: true, subtree: true });
}
