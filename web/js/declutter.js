// Chart labels that would touch each other: the axis times under a timeline ("8:30 AM" and "10 AM",
// "6 PM" under the "Now" tag) and the "46m to go" note in a narrow end of the shift. Where they are placed
// is worked out in percentages, so on a narrow card they can collide; this measures the real boxes after
// every render (and on resize) and hides the one that would collide. "Now" always wins, then the ends.
const AXES = '.sh-ticks';
const GAP = 6;

function axis(el) {
  const now = el.querySelector('.sh-nowtag');
  const nr = now && now.getBoundingClientRect();
  const spans = [...el.children].filter((c) => c !== now && c.tagName === 'SPAN');
  spans.forEach((s) => s.removeAttribute('data-clash'));
  const box = (s) => s.getBoundingClientRect();
  // the two ends first, then the times between, left to right
  const order = [spans[0], spans[spans.length - 1], ...spans.slice(1, -1)].filter(Boolean);
  const kept = [];
  for (const s of order) {
    const r = box(s);
    const hit = (o) => r.left < o.right + GAP && r.right > o.left - GAP;
    if ((nr && hit(nr)) || kept.some(hit)) s.setAttribute('data-clash', '');
    else kept.push(r);
  }
}

function togo(el) {
  el.removeAttribute('data-clash');
  if (el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().width < 64) el.setAttribute('data-clash', '');
}

let queued = false;
export function declutter() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    document.querySelectorAll(AXES).forEach(axis);
    document.querySelectorAll('.sh-togo').forEach(togo);
  });
}

export function watchClutter(root) {
  if (!root || typeof MutationObserver !== 'function') return;
  new MutationObserver(declutter).observe(root, { childList: true, subtree: true, characterData: true });
  addEventListener('resize', declutter);
  declutter();
}
