// One way to pick a period, on every page that shows one (Reports, Performance, Leaderboard):
// arrows step to the period before or after, and the button opens the usual periods beside a calendar
// for any range (click a start day, then an end day). It looks like the date button on Attendance.
import { html, raw, esc, icon, addDays, monthKey, monthStart, monthEnd, addMonths, monthLabel, dayMD } from './util.js';
import { actions } from './ui.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Nov 23 – 29", "Nov 23 – Dec 3", "Nov 27", with the year when the range crosses one
export function rangeText(from, to) {
  if (!from) return '';
  if (from === to) return dayMD(from);
  const [y1, m1, d1] = from.split('-').map(Number), [y2, m2, d2] = to.split('-').map(Number);
  if (y1 !== y2) return `${MON[m1 - 1]} ${d1}, ${y1} – ${MON[m2 - 1]} ${d2}, ${y2}`;
  return m1 === m2 ? `${MON[m1 - 1]} ${d1} – ${d2}` : `${MON[m1 - 1]} ${d1} – ${MON[m2 - 1]} ${d2}`;
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

// the same kind of period, one step back (or forward): a month (or month so far) steps to the whole
// month before, a Monday-to-Sunday week (or week so far) to the whole week before, and anything else
// moves by its own length
export function stepRange(from, to, dir) {
  if (from === monthStart(monthKey(from)) && monthKey(to) === monthKey(from)) { const k = addMonths(monthKey(from), dir); return [monthStart(k), monthEnd(k)]; }
  const mon = (new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7 === 0;
  if (mon && daysBetween(from, to) <= 6 && daysBetween(from, to) >= 1) return [addDays(from, dir * 7), addDays(from, dir * 7 + 6)];
  const n = daysBetween(from, to) + 1;
  return [addDays(from, dir * n), addDays(to, dir * n)];
}

function setMany(set) {
  const [path, qs] = location.hash.split('?');
  const q = new URLSearchParams(qs || '');
  for (const [k, v] of Object.entries(set)) { if (v == null || v === '') q.delete(k); else q.set(k, v); }
  q.delete('page');
  const s = q.toString();
  location.hash = `${path || '#/'}${s ? '?' + s : ''}`;
}
const setAttr = (o) => raw(`data-set="${esc(JSON.stringify(o))}"`);
actions['prd-set'] = (el) => { const d = el.closest('details'); if (d) d.open = false; setMany(JSON.parse(el.dataset.set)); };

// name: what the period is called ("This week", "Custom"); items: [{ label, set, on }]
// prev / next: the query to set for the arrows (null hides or disables one); cal: { from, to, max, keys, extra }
export function periodPicker({ name, from, to, items, prev, next, cal, iconName = 'cal', label = 'Period' }) {
  return html`<span class="datenav prd" data-k="prd">
    <button type="button" class="btn icon" data-act="prd-set" ${prev ? setAttr(prev) : raw('disabled')} aria-label="Earlier period">${icon('left')}</button>
    <details class="prd-d">
      <summary class="dn-btn prd-btn" aria-label="${label}: ${name}, ${rangeText(from, to)}. Change">${icon(iconName)}<b>${name}</b><span class="prd-r num">${rangeText(from, to)}</span></summary>
      <div class="prd-pop${cal ? '' : ' slim'}" role="dialog" aria-label="Choose a period">
        <div class="prd-pre" role="list">${items.map((it) => html`<button type="button" role="listitem" class="prd-i" data-act="prd-set" ${setAttr(it.set)} aria-pressed="${String(!!it.on)}"><span>${it.label}</span>${it.on ? icon('check') : it.hint ? html`<small>${it.hint}</small>` : ''}</button>`)}</div>
        ${cal ? html`<div class="prd-cal" data-from="${cal.from}" data-to="${cal.to}" data-max="${cal.max || ''}" data-keys="${JSON.stringify(cal.keys || { from: 'from', to: 'to' })}" data-extra="${JSON.stringify(cal.extra || {})}"></div>` : ''}
      </div>
    </details>
    <button type="button" class="btn icon" data-act="prd-set" ${next ? setAttr(next) : raw('disabled')} aria-label="Later period">${icon('right')}</button>
  </span>`;
}

// ---- the calendar inside the popover, drawn when it opens
function drawCal(box) {
  const st = box._st;
  const k = st.month, first = monthStart(k), last = monthEnd(k);
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(first, -lead);
  const a = st.a, b = st.b || st.a, lo = a && b && a > b ? b : a, hi = a && b && a > b ? a : b;
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    if (i >= 35 && d > last) break;
    const out = d.slice(0, 7) !== k, off = st.max && d > st.max;
    const cls = ['prd-day', out ? 'out' : '', d === lo ? 's' : '', d === hi ? 'e' : '', lo && d > lo && d < hi ? 'in' : '', d === st.max ? 'today' : ''].filter(Boolean).join(' ');
    cells += `<button type="button" class="${cls}" data-day="${d}" ${off ? 'disabled' : ''} aria-pressed="${d >= lo && d <= hi}">${Number(d.slice(8))}</button>`;
  }
  const n = lo && hi ? daysBetween(lo, hi) + 1 : 0;
  const nextOff = st.max && monthStart(addMonths(k, 1)) > st.max;
  box.innerHTML = `<div class="prd-mh"><button type="button" class="btn icon sm" data-m="-1" aria-label="Earlier month">${icon('left')}</button><b>${esc(monthLabel(k))}</b><button type="button" class="btn icon sm" data-m="1" aria-label="Later month" ${nextOff ? 'disabled' : ''}>${icon('right')}</button></div>
    <div class="prd-g"><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span>${cells}</div>
    <div class="prd-ft"><span>${st.b ? `${n} ${n === 1 ? 'day' : 'days'}: ${esc(rangeText(lo, hi))}` : 'Now click the last day'}</span><button type="button" class="btn primary sm prd-go" ${st.b ? '' : 'disabled'}>Show ${st.b ? esc(rangeText(lo, hi)) : 'these days'}</button></div>`;
}
function openCal(details) {
  const box = details.querySelector('.prd-cal');
  if (!box) return;
  if (!box._st) box._st = { a: box.dataset.from, b: box.dataset.to, max: box.dataset.max || null, month: monthKey(box.dataset.to || box.dataset.from) };
  drawCal(box);
}
document.addEventListener('toggle', (e) => { const d = e.target; if (d instanceof HTMLDetailsElement && d.classList.contains('prd-d') && d.open) openCal(d); }, true);
document.addEventListener('click', (e) => {
  // a click outside an open period picker closes it
  for (const d of document.querySelectorAll('details.prd-d[open]')) if (!d.contains(e.target)) d.open = false;
  const box = e.target.closest('.prd-cal');
  if (!box || !box._st) return;
  const st = box._st;
  const m = e.target.closest('[data-m]');
  if (m && !m.disabled) { st.month = addMonths(st.month, Number(m.dataset.m)); drawCal(box); return; }
  const day = e.target.closest('[data-day]');
  if (day && !day.disabled) {
    const d = day.dataset.day;
    if (!st.a || st.b) { st.a = d; st.b = null; } else { st.b = d; }
    drawCal(box); return;
  }
  if (e.target.closest('.prd-go') && st.b) {
    const lo = st.a < st.b ? st.a : st.b, hi = st.a < st.b ? st.b : st.a;
    const keys = JSON.parse(box.dataset.keys), extra = JSON.parse(box.dataset.extra);
    box.closest('details').open = false;
    setMany({ ...extra, [keys.from]: lo, [keys.to]: hi });
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') for (const d of document.querySelectorAll('details.prd-d[open]')) { d.open = false; d.querySelector('summary').focus(); } });
