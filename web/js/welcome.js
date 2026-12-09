// The landing page's motion. The page tells one working day: the ruler across the top runs from 9 AM to
// 6 PM as you scroll, things rise into view, the desktop timer in the hero really counts, and the owl's
// eyes at the end follow the pointer. This file is loaded in the <head> so that it can mark the page as
// "live" before anything is drawn; without it (or with reduced motion) everything is simply there.
(() => {
  'use strict';
  const root = document.documentElement;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!still) root.setAttribute('data-live', '');

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const clock = (min) => { const t = Math.round(min), h = Math.floor(t / 60); return `${((h + 11) % 12) + 1}:${String(t % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  const hms = (sec) => { const s = Math.floor(sec); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const put = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };

  function init() {
    // ---------- the desktop app in the hero: it counts until Stop is pressed ----------
    const timer = $('[data-timer]'), emma = $('[data-emma]'), toggle = $('[data-toggle]');
    let running = true, worked = 8894, last = Date.now();   // 2h 28m 14s: Emma, at 11:30
    const stepTick = $('[data-tick]'); let stepFrom = 0;
    setInterval(() => {
      const now = Date.now();
      if (running) worked += (now - last) / 1000;
      last = now;
      put(timer, hms(worked));
      const m = Math.floor(worked / 60); put(emma, `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`);
      if (stepFrom) put(stepTick, hms((now - stepFrom) / 1000));
    }, 250);
    if (toggle) toggle.addEventListener('click', () => { running = !running; root.toggleAttribute('data-stopped', !running); });

    // ---------- the price: people on the team, and what they cost a month ----------
    const range = $('#ppl'), card = $('[data-each]');
    if (range && card) {
      const each = Number(card.dataset.each);
      const draw = () => { const n = Number(range.value); for (const el of $$('[data-ppl]')) el.textContent = `${n} people`; $('[data-total]').textContent = `$${(each * n).toLocaleString('en-US')}`; };
      range.addEventListener('input', draw); draw();
    }

    // ---------- the nav shows which part of the page you are in ----------
    const parts = $$('.nl[href^="#"]').map((a) => ({ a, el: $(a.getAttribute('href')) })).filter((x) => x.el);
    let current = null;
    function mark() {
      let now = null;
      for (const x of parts) if (x.el.getBoundingClientRect().top < innerHeight * .5) now = x;
      if (now === current) return;
      if (current) current.a.removeAttribute('aria-current');
      if (now) now.a.setAttribute('aria-current', 'true');
      current = now;
    }

    if (still) { addEventListener('scroll', mark, { passive: true }); mark(); return; }

    // ---------- things rise into view ----------
    const seen = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) { e.target.classList.add('in'); seen.unobserve(e.target); } }, { rootMargin: '0px 0px -10% 0px' });
    const risers = $$('.rv, .line, .strikes, .nap'); risers.forEach((el) => seen.observe(el));
    // each morning step lights up as it nears the middle of the screen, and stays lit
    const lit = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) { e.target.classList.add('on'); lit.unobserve(e.target); if (!stepFrom && e.target.contains(stepTick)) stepFrom = Date.now(); } }, { rootMargin: '0px 0px -28% 0px', threshold: .5 });
    $$('.step').forEach((el) => lit.observe(el));
    // numbers count up once
    const counted = new IntersectionObserver((list) => {
      for (const e of list) {
        if (!e.isIntersecting) continue;
        counted.unobserve(e.target);
        const el = e.target, to = Number(el.dataset.count), t0 = performance.now();
        const step = (t) => {
          const k = clamp((t - t0) / 1500), v = Math.round(to * (1 - Math.pow(1 - k, 3)));
          el.textContent = 'hm' in el.dataset ? `${Math.floor(v / 60)}h ${String(v % 60).padStart(2, '0')}m` : String(v);
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }
    }, { rootMargin: '0px 0px -12% 0px' });
    $$('[data-count]').forEach((el) => counted.observe(el));

    // ---------- what follows the scroll and the pointer ----------
    const fill = $('[data-fill]'), hand = $('[data-hand]'), clockEl = $('[data-clock]');
    const moments = $$('[data-t]').map((el) => ({ el, t: Number(el.dataset.t) }));
    const railwrap = $('.railwrap'), rail = $('.rail'), wide = matchMedia('(min-width: 901px)');
    const pupils = $$('[data-pupil]');
    let day = 0, railX = 0, mx = null, my = null, raf = 0, until = 0;

    function frame(now) {
      raf = 0;
      const vh = innerHeight;
      // which moment of the working day the reader is at, between the two sections around the reading line
      const y = vh * .45; let t = 540;
      for (let i = 0; i < moments.length; i++) {
        const a = moments[i].el.getBoundingClientRect().top;
        if (a > y) break;
        t = moments[i].t;
        const next = moments[i + 1];
        if (next) { const b = next.el.getBoundingClientRect().top; if (b > y) t += (next.t - t) * clamp((y - a) / Math.max(1, b - a)); }
      }
      const want = (t - 540) / 540;
      day += (want - day) * .14;
      if (fill) fill.style.clipPath = `inset(0 ${(100 - day * 100).toFixed(2)}% 0 0)`;
      if (hand) hand.style.left = `${(day * 100).toFixed(2)}%`;
      put(clockEl, day > .995 ? 'Day done' : clock(540 + day * 540));
      mark();

      // the feature tiles drift sideways as their section passes (wide screens; small ones swipe)
      let railWant = 0;
      if (railwrap && rail && wide.matches) {
        const b = railwrap.getBoundingClientRect();
        railWant = -clamp((vh * .9 - b.top) / (vh * .8 + b.height)) * Math.max(0, rail.scrollWidth - railwrap.clientWidth);
        railX += (railWant - railX) * .12;
        rail.style.transform = `translate3d(${railX.toFixed(1)}px,0,0)`;
      } else if (rail && rail.style.transform) { rail.style.transform = ''; railX = 0; }

      // the owl's eyes follow the pointer
      let eyesMoving = false;
      if (mx !== null) for (const p of pupils) {
        const e = p.parentElement.getBoundingClientRect();
        if (e.bottom < -200 || e.top > vh + 200) continue;
        let dx = (mx - e.left - e.width / 2) / 320, dy = (my - e.top - e.height / 2) / 320; const d = Math.hypot(dx, dy); if (d > 1) { dx /= d; dy /= d; }
        const lim = e.width * .2, tx = dx * lim, ty = dy * lim;
        p._x = (p._x || 0) + (tx - (p._x || 0)) * .14; p._y = (p._y || 0) + (ty - (p._y || 0)) * .14;
        p.style.transform = `translate(${p._x.toFixed(1)}px,${p._y.toFixed(1)}px)`;
        if (Math.abs(tx - p._x) + Math.abs(ty - p._y) > .3) eyesMoving = true;
      }

      // at the very end of the page, anything still waiting comes in
      if (root.scrollHeight - scrollY - vh < 4) for (const el of risers) el.classList.add('in');

      // keep going only while something is still settling
      if (now < until || Math.abs(want - day) > .0005 || Math.abs(railWant - railX) > .3 || eyesMoving) kick(0);
    }
    function kick(ms = 300) { until = Math.max(until, performance.now() + ms); if (!raf) raf = requestAnimationFrame(frame); }

    addEventListener('scroll', () => kick(), { passive: true });
    addEventListener('resize', () => kick());
    addEventListener('pointermove', (e) => { mx = e.clientX; my = e.clientY; kick(); }, { passive: true });
    kick();
  }

  // if anything here fails, the page must not be left with its contents waiting to appear
  const start = () => { try { init(); } catch (e) { root.removeAttribute('data-live'); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

// When companies are approved first, every "Start free trial" button asks for access instead.
fetch('/api/platform/config', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((c) => {
  if (!c || c.signup !== 'approval') return;
  const swap = () => { for (const a of document.querySelectorAll('a[href="/signup"]')) if (/free trial/i.test(a.textContent)) a.textContent = 'Request access'; };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', swap); else swap();
}).catch(() => { /* the page works as it is */ });
