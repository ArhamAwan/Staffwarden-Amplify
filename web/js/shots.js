// How often screenshots are taken: a count (0 to 5) spread over a stretch of minutes (5 to 60).
// One place for the words and the two pickers, so every page says it the same way. 5 in 5 minutes is the most.
import { html, raw } from './util.js';

export const SHOT_WINDOWS = [5, 10, 15, 20, 30, 60];
export const SHOTS_MAX = 5;
const W = (w) => (SHOT_WINDOWS.includes(Number(w)) ? Number(w) : 10);

// "Off", "1 every 10 min", "3 every 15 min"
export const shotsShort = (n, w) => (!n ? 'Off' : `${n} every ${W(w)} min`);
// "once every 10 minutes", "3 times every 15 minutes", "once an hour"
export const shotsWords = (n, w) => {
  const m = W(w);
  if (!n) return 'never';
  if (m === 60) return n === 1 ? 'once an hour' : `${n} times an hour`;
  return n === 1 ? `once every ${m} minutes` : `${n} times every ${m} minutes`;
};

// The two pickers side by side: how many, and over how many minutes. `withDefault` adds "Company default"
// (or "Team default") as the first choice of each, valued ''.
export function shotsPickers({ nName, wName, n, w, idPrefix = 'sp', withDefault = '', disabled = false }) {
  const opt = (v, t, cur) => html`<option value="${v}" ${String(cur ?? '') === String(v) ? raw('selected') : ''}>${t}</option>`;
  const dis = disabled ? raw('disabled') : '';
  return html`<div class="shp">
    <label class="shp-f"><span>How many</span><select id="${idPrefix}-n" name="${nName}" ${dis}>
      ${withDefault ? opt('', withDefault, n) : ''}${opt(0, 'Off', n)}${[1, 2, 3, 4, 5].map((k) => opt(k, k === 1 ? '1 screenshot' : `${k} screenshots`, n))}</select></label>
    <label class="shp-f"><span>Every</span><select id="${idPrefix}-w" name="${wName}" ${dis}>
      ${withDefault ? opt('', withDefault, w) : ''}${SHOT_WINDOWS.map((k) => opt(k, k === 60 ? '60 minutes (an hour)' : `${k} minutes`, w))}</select></label>
  </div>`;
}

// the stretch of minutes with a shaded part for each screenshot: one is taken somewhere in each part
export function shotRuler(n, w = 10) {
  if (!n) return html`<div class="shr off"><span>No screenshots. Time, activity and attendance are still tracked.</span></div>`;
  const part = 1 / n;
  return html`<div class="shr" aria-hidden="true"><div class="shr-bar">${Array.from({ length: n }, (_, i) => html`<i style="left:${(i * part + part * 0.2) * 100}%;width:${part * 0.6 * 100}%"></i>`)}</div>
    <div class="shr-axis"><span>0 min</span><span>${w / 2}</span><span>${w}</span></div></div>
    <p class="hint">${n === 1 ? 'One screenshot' : `${n} screenshots`} in every ${w} minutes, each at a random moment in its shaded part, so they can’t be predicted but are never seconds apart.</p>`;
}
