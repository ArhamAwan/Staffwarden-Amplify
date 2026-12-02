'use strict';
// The shift bar: the person's shift laid out left to right (the same bar as the web app's Activity page).
// Work fills it green, breaks amber, idle grey; the planned break is striped; a line marks now.
// Used by the main window and the menu bar panel.
(function () {
  const H = 3600000;
  const mk = (tag, cls) => { const n = document.createElement(tag); if (cls) n.className = cls; return n; };
  const pad = (n) => String(n).padStart(2, '0');
  // "9 AM", "12 PM", "3:30 PM" in the person's own time zone
  const hourText = (ms, tz) => { const d = new Date(ms + tz * 60000); let h = d.getUTCHours(); const m = d.getUTCMinutes(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return m ? `${h}:${pad(m)} ${ap}` : `${h} ${ap}`; };

  function create(host, { ticks = true, label = 'Your shift so far' } = {}) {
    const wrap = mk('div', 'sbar');
    const bar = mk('div', 'bar');
    bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', label);
    const plan = mk('span', 'seg plan'); plan.hidden = true;
    const segBox = mk('span'); segBox.style.cssText = 'position:absolute;inset:0';
    const now = mk('span', 'now');
    bar.append(plan, segBox, now);
    const tickRow = mk('div', 'ticks'); tickRow.setAttribute('aria-hidden', 'true');
    wrap.append(bar);
    if (ticks) wrap.append(tickRow);
    host.append(wrap);
    let tickKey = '';
    const segEls = [];

    function update(st, { tz = 0, nowMs = Date.now(), noBreak = false } = {}) {
      const segs = (st && st.segments) || [];
      let a = st && st.shift ? st.shift.startMs : null, b = st && st.shift ? st.shift.endMs : null;
      if (!a || !(b > a)) { a = segs.length ? Date.parse(segs[0].s) : nowMs - 2 * H; b = Math.max(a + 9 * H, nowMs + H); }
      const span = b - a;
      const pct = (ms) => `${((Math.max(a, Math.min(b, ms)) - a) / span * 100).toFixed(2)}%`;
      const width = (s, e) => `${Math.max(0.5, (Math.max(a, Math.min(b, e)) - Math.max(a, Math.min(b, s))) / span * 100).toFixed(2)}%`;
      const sh = st && st.shift;
      if (!noBreak && sh && sh.breakStartMs && sh.breakEndMs > sh.breakStartMs) { plan.hidden = false; plan.style.left = pct(sh.breakStartMs); plan.style.width = width(sh.breakStartMs, sh.breakEndMs); } else plan.hidden = true;
      const shown = segs.map((g) => ({ t: g.t, s: Date.parse(g.s), e: Date.parse(g.e) })).filter((g) => g.e > a && g.s < b && g.e > g.s);
      shown.forEach((g, i) => {
        let n = segEls[i];
        if (!n) { n = mk('span'); segBox.append(n); segEls[i] = n; }
        n.className = `seg ${g.t === 'b' ? 'b' : g.t === 'i' ? 'i' : 'w'}`;
        n.style.left = pct(g.s); n.style.width = width(g.s, g.e);
      });
      while (segEls.length > shown.length) segEls.pop().remove();
      now.style.left = pct(nowMs);
      now.hidden = nowMs < a || nowMs > b;
      if (ticks) {
        const key = `${a}|${b}|${tz}`;
        if (key !== tickKey) {
          tickKey = key;
          tickRow.replaceChildren();
          const hours = span / H, step = hours > 12 ? 4 : 3;
          const marks = [a];
          for (let t = a + step * H; t < b - H; t += step * H) marks.push(t);
          marks.push(b);
          for (const t of marks) { const s = mk('span'); s.textContent = hourText(t, tz); s.style.left = pct(t); tickRow.append(s); }
        }
      }
    }
    return { el: wrap, update };
  }
  window.WhBar = { create };
})();
