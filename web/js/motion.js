// Motion that explains change: a page settles in when you open it, numbers count up once,
// and a number that changes on a live update gives a short pulse so the eye catches it.
// Live refreshes never replay the entrance, and everything is skipped when the OS asks for reduced motion.

export const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

let enterTimer = null;
export function enter(view) {
  if (reduced()) return;
  view.classList.remove('enter');
  void view.offsetWidth; // restart the animation if it was mid-way
  view.classList.add('enter');
  clearTimeout(enterTimer);
  enterTimer = setTimeout(() => view.classList.remove('enter'), 1200);
  // the new look also counts the dashboard's own tiles
  const figs = document.documentElement.dataset.look === '2' ? '.kpi .v, .sh-tile > b' : '.kpi .v';
  view.querySelectorAll(figs).forEach((v, i) => countUp(v, 120 + Math.min(i, 8) * 60));
}

// big numbers in tiles: "27h 04m" gets a smaller h and m so the digits can be large and still fit
const UNIT_RE = /^(\d[\d,]*)h(?: (\d+)m)?$|^(\d+)m$/;
function unitizeOne(el) {
  if (el.querySelector('.u')) return;
  if (el.children.length) return;
  const t = el.textContent.trim(), m = UNIT_RE.exec(t);
  if (!m) return;
  const u = (x) => `<small class="u">${x}</small>`;
  el.innerHTML = m[3] ? `${m[3]}${u('m')}` : `${m[1]}${u('h')}${m[2] != null ? ` ${m[2]}${u('m')}` : ''}`;
}
export function unitize(root) {
  if (!root || !root.querySelectorAll) return;
  const sel = document.documentElement.dataset.look === '2' ? '.kpis .kpi .v, .sh-tile > b, .hero-stats b.num, .dial-c b.big' : '.kpis .kpi .v, .sh-tile > b';
  for (const el of root.querySelectorAll(sel)) if (!el.dataset.counting) unitizeOne(el);
}

// "150h 33m" -> counts 0h 00m up to it. Only the digits move; units stay put.
function countUp(el, delay) {
  unitizeOne(el);
  const nodes = [];
  const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3 && /\d/.test(c.data)) nodes.push(c); else if (c.nodeType === 1 && !c.classList.contains('u')) walk(c); } };
  walk(el);
  if (!nodes.length) return;
  const anims = nodes.map((node, k) => {
    const final = node.data, parts = final.split(/(\d+)/);
    // minutes after an hours unit keep two digits (04, not 4)
    const pad = k > 0 && /h$/.test((node.previousSibling && node.previousSibling.textContent) || '');
    const fmt = (v, i) => { const s = parts[i]; return s[0] === '0' || pad || /h $/.test(parts[i - 1]) ? String(v).padStart(s.length, '0') : String(v); };
    return { node, final, at: (e) => parts.map((s, i) => (i % 2 ? fmt(Math.round(Number(s) * e), i) : s)).join(''), last: null };
  });
  el.dataset.counting = '1';
  const t0 = performance.now() + delay, len = 750;
  const frame = (now) => {
    if (anims.some((a) => !a.node.isConnected || a.node.data !== a.last)) { delete el.dataset.counting; return; } // re-rendered meanwhile
    const p = Math.min(1, Math.max(0, (now - t0) / len));
    for (const a of anims) { a.node.data = p >= 1 ? a.final : a.at(1 - Math.pow(1 - p, 3)); a.last = a.node.data; }
    if (p < 1) requestAnimationFrame(frame); else delete el.dataset.counting;
  };
  for (const a of anims) { a.node.data = a.at(0); a.last = a.node.data; }
  requestAnimationFrame(frame);
}

// Remember each KPI value before a live re-render, then pulse the ones that changed.
export function snapshot(view) {
  const m = new Map();
  view.querySelectorAll('.kpi[data-k]').forEach((k) => m.set(k.dataset.k, k.querySelector('.v')?.textContent));
  view.querySelectorAll('[data-k] .tag').forEach((t) => { const k = t.closest('[data-k]').dataset.k; m.set('tag:' + k, t.textContent); });
  return m;
}
export function pulseChanges(view, before) {
  if (!before || reduced() || view.classList.contains('enter')) return;
  view.querySelectorAll('.kpi[data-k]').forEach((k) => {
    const v = k.querySelector('.v');
    if (v && before.has(k.dataset.k) && before.get(k.dataset.k) !== v.textContent) replay(v, 'bump');
  });
  view.querySelectorAll('[data-k] .tag').forEach((t) => {
    const k = 'tag:' + t.closest('[data-k]').dataset.k;
    if (before.has(k) && before.get(k) !== t.textContent) replay(t, 'bump');
  });
}
function replay(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), 900); }

// Dialogs leave the way they came in instead of vanishing.
export function leave(el, done) {
  if (reduced() || !el.isConnected) { el.remove(); done && done(); return; }
  el.classList.add('leaving');
  setTimeout(() => { el.remove(); done && done(); }, 160);
}
