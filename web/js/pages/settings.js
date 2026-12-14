import { html, raw, icon, plural, tod, dayShort, addDays, minOfDayIn, dur, hhmmText, hm, zoneOffset, initials, avColor, nowMs } from '../util.js';

const breakLen = (a, b) => (((hm(b) - hm(a)) % 1440) + 1440) % 1440;
import { get, post, put } from '../api.js';
import { S, actions, empty, toast, errMsg, confirmBox, qAttr, timeInput, timeProblem } from '../ui.js';
import { scopeLine } from './setscope.js';
import { zoneOptions } from '../parts.js';
import { companyBlock, companyAfter, loadCompany } from './company.js';
import { billingBlock, accountBlock, loadBilling, account } from './billing.js';
import { formatsBlock } from './formats.js';
import { shotsPickers, shotsShort, shotRuler } from '../shots.js';
import { tsBlock } from './tsapproval.js';
import { calBlock } from './calendar.js';

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const bytes = (n) => (n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');

// The settings page: a menu of sections in four groups with a search box, one section on screen at a time
// (#/settings?sec=hours), an overview with what needs attention, and one save bar for every section.
// the kinds of private window; each is hidden unless switched off (password managers always are)
export const PRIVATE_KINDS = [
  ['messaging', 'Messaging apps', 'WhatsApp, Telegram, Signal and others.'],
  ['private_browsing', 'Private and incognito windows', 'Any private browser window.'],
  ['banking', 'Banking and payments', 'Bank sites, wallets and payment pages.'],
  ['social', 'Social media', 'Facebook, Instagram, X, TikTok and others.'],
  ['notifications', 'Notification pop-ups', 'They can show messages from any app.'],
];
const short = (t) => (t ? hhmmText(t).replace(':00', '') : '');
const dayRun = (wd) => {
  const on = DAYS.filter(([v]) => wd.has(v)).map(([, n]) => n);
  if (on.length === 7) return 'Every day';
  const names = DAYS.map(([, n]) => n), idx = on.map((n) => names.indexOf(n));
  const run = idx.length > 2 && idx.every((x, i) => !i || x === idx[i - 1] + 1);
  return run ? `${on[0]}–${on[on.length - 1]}` : on.join(', ') || 'No days';
};

const SEC_ICON = { billing: 'wallet', account: 'users', company: 'building', formats: 'flag', timeoff: 'sun', hours: 'clock', timesheets: 'check', integrations: 'cal', shots: 'camera', privacy: 'lock', tasks: 'tasks', open: 'eye', live: 'pulse', reports: 'mail', storage: 'db', chat: 'chats' };
// one short line under each section's name in the strip: what it's set to now
function summaries(s, { storage, gifs, mail, co, bill, acc } = {}) {
  const wd = new Set(String(s.work_days).split(',').map(Number));
  const extra = (s.blackout_apps || []).filter((a) => a.toLowerCase() !== 'whatsapp').length;
  return {
    billing: bill ? (account() && account().demo ? 'Demo, never billed' : bill.comped ? 'Free' : bill.status === 'trial' ? `Trial, ${plural(bill.trial_days_left || 0, 'day')} left` : bill.status === 'past_due' ? 'Payment due' : bill.status === 'paused' ? 'Paused' : `${(bill.plans.find((p) => p.id === bill.plan) || {}).name || ''}, ${bill.interval}ly`) : '',
    account: acc && acc.owner ? `${acc.owner.name}, ${plural(acc.admins.length, 'admin')}` : 'Owner, admins, export',
    timeoff: `${plural(s.paid_leave_per_month ?? 1, 'paid day')} a month, ${s.holidays_this_year ? plural(s.holidays_this_year, 'holiday') : 'no holidays yet'}`,
    formats: (() => { const c = (s.countries || []).find((x) => x.code === s.country); return `${c ? c.name : 'Formats'}, ${{ mdy: 'Nov 30, 2026', dmy: '30 Nov 2026', iso: '2026-11-30', dot: '30.11.2026' }[s.date_format || 'mdy']}`; })(),
    company: co && co.images && co.images.logo ? 'Logo and details' : co && (co.address || co.ntn) ? 'Details, no logo yet' : 'Add your logo',
    hours: `${short(s.shift_start)}–${short(s.shift_end)}, ${dayRun(wd)}`,
    integrations: s.cal_feed && s.cal_feed.on ? 'Calendar links on' : 'Off',
    timesheets: { week: 'Weekly', two: 'Every 2 weeks', month: 'Monthly' }[s.ts_approval] || 'Off',
    shots: `${s.shots_per_10 ? shotsShort(s.shots_per_10, s.shots_window) : 'No screenshots'}${s.blur_shots ? ', blurred' : ''}, kept ${s.retention_days} days`,
    privacy: (() => { const off = PRIVATE_KINDS.filter(([k]) => s.blackout_categories && s.blackout_categories[k] === false).length; return `${off ? `${PRIVATE_KINDS.length - off + 1} of ${PRIVATE_KINDS.length + 1} hidden` : 'All hidden'}${extra ? `, +${extra}` : ''}`; })(),
    tasks: s.task_review_required !== false ? 'Review before done' : 'Done when ticked',
    open: { everyone: 'Everyone sees colleagues’ status', team: 'Only their own team', off: 'Only managers see status' }[s.team_visibility || 'everyone'],
    live: `No signal after ${s.no_signal_min} min`,
    reports: mail ? (mail.on ? `To ${plural(mail.to.length, 'address', 'addresses')}${mail.last_error && (!mail.last_sent_at || mail.last_error_at > mail.last_sent_at) ? ', last send failed' : ''}` : 'Off') : '',
    storage: storage ? `${plural(storage.screenshots, 'screenshot')}, ${bytes(storage.bytes)}` : '',
    chat: gifs ? (gifs.has_key ? 'GIFs on' : 'GIFs off') : '',
  };
}

// the shift as a 24-hour strip, starting 3 hours before the shift: the shift, the break inside it, and
// where "late" begins. Drawn again as the times are typed.
function shiftStrip(f) {
  const ss = hm(f.shift_start), se = hm(f.shift_end);
  if (ss == null || se == null) return '';
  const origin = (Math.floor(ss / 60) - 3 + 24) % 24 * 60;
  const pos = (m) => ((((m - origin) % 1440) + 1440) % 1440) / 1440 * 100;
  const len = (a, b) => ((((b - a) % 1440) + 1440) % 1440 || 1440) / 1440 * 100;
  const bs = hm(f.break_start), be = hm(f.break_end), grace = Number(f.grace_min) || 0;
  const ticks = [0, 6, 12, 18].map((h) => { const m = (origin + h * 60) % 1440; return html`<span class="ss-tick" style="left:${(h / 24) * 100}%">${short(`${String(Math.floor(m / 60)).padStart(2, '0')}:00`)}</span>`; });
  const work = ((se - ss + 1440) % 1440 || 1440) - (bs != null && be != null ? breakLen(f.break_start, f.break_end) : 0);
  // a shift of nearly the whole day ends right beside where it starts: the two time labels then sit either
  // side of that point instead of on top of each other
  const endAt = (pos(ss) + len(ss, se)) % 100 || 100;
  const near = Math.abs(endAt - pos(ss)) < 9;
  const endFirst = endAt <= pos(ss);
  return html`<div class="ss" aria-hidden="true">
      <div class="ss-bar"><i class="ss-shift" style="left:${pos(ss)}%;width:${Math.min(len(ss, se), 100 - pos(ss))}%"></i>${pos(ss) + len(ss, se) > 100 ? html`<i class="ss-shift" style="left:0;width:${pos(ss) + len(ss, se) - 100}%"></i>` : ''}
        ${bs != null && be != null ? html`<i class="ss-break" style="left:${pos(bs)}%;width:${len(bs, be)}%"></i>` : ''}
        ${grace ? html`<i class="ss-grace" style="left:${pos(ss)}%;width:${(grace / 1440) * 100}%"></i>` : ''}
        <b class="ss-pin${near ? (endFirst ? ' rt' : ' lf') : ''}" style="left:${pos(ss)}%">${short(f.shift_start)}</b><b class="ss-pin end${near ? (endFirst ? ' lf' : ' rt') : ''}" style="left:${endAt}%">${short(f.shift_end)}</b></div>
      <div class="ss-axis">${ticks}</div></div>
    <p class="ss-sum"><b>${dur(Math.max(0, work) * 60)}</b> of work${bs != null && be != null ? html`, with a <b>${dur(breakLen(f.break_start, f.break_end) * 60)}</b> break from ${short(f.break_start)} to ${short(f.break_end)}` : ', no fixed break'}${grace ? html`. Starting up to <b>${grace} min</b> late still counts as on time` : ''}.${(se < ss) ? html` The shift crosses midnight, so work until ${short(f.shift_end)} counts for the day it began.` : ''}</p>`;
}
// where screenshots can fall inside their stretch of minutes (each in the middle of its own part)

// the sections, in the groups of the menu on the left; key -> [title, icon]
const GROUPS = [
  ['Company', ['company', 'formats', 'billing', 'account', 'storage']],
  ['Time and attendance', ['hours', 'timeoff', 'timesheets', 'tasks']],
  ['Tracking and privacy', ['shots', 'privacy', 'open', 'live']],
  ['Connections', ['integrations', 'reports', 'chat']],
];
const TITLE = { company: 'Your company', formats: 'Country and formats', billing: 'Billing', account: 'Owner and admins', storage: 'Storage', hours: 'Working hours', timeoff: 'Time off', timesheets: 'Timesheet approval', tasks: 'Tasks', shots: 'Screenshots and activity', privacy: 'Private windows', open: 'Who sees what', live: 'Live status', integrations: 'Google Calendar', reports: 'Shift report email', chat: 'Chat' };
const OWNER_ONLY = new Set(['billing', 'account']);
// words people search for that aren't in a section's own text
const ALSO = { company: 'logo payslip certificate signature stamp brand colour color address tax', formats: 'date time currency money number week country', timeoff: 'leave holiday holidays vacation sick annual paid days', hours: 'shift break schedule late grace target timezone time zone days', shots: 'screenshot blur idle activity monitor', privacy: 'whatsapp password incognito bank hide private blackout', open: 'transparency visibility status colleagues', live: 'signal offline session', integrations: 'google calendar ics outlook apple feed', reports: 'email smtp mail report gmail', chat: 'gif giphy tenor', storage: 'disk space delete purge encrypt encryption secure key', billing: 'plan card invoice price payment stripe', account: 'owner admin export close handover', timesheets: 'approve approval lock payroll', tasks: 'review done' };

// the menu: folded to icons unless pinned open (it opens when pointed at), and groups folded by name;
// both remembered on this computer
const PANEL_SVG = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M9 4v16M16 9.5 13.5 12l2.5 2.5"/></svg>';
const PIN_SVG = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5M6 17h12l-2-4.5V4H8v8.5z"/></svg>';
const CHEV_SVG = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';
function navPrefs() {
  let pinned = false, shut = [];
  try { pinned = localStorage.getItem('sw-set-pinned') === '1'; shut = JSON.parse(localStorage.getItem('sw-set-shut') || '[]') || []; } catch { /* private window: defaults */ }
  return { pinned, shut: Array.isArray(shut) ? shut : [] };
}
actions['sx-pin'] = (el) => {
  const sx = el.closest('.sx'), pinned = sx.classList.contains('sx-folded');
  try { localStorage.setItem('sw-set-pinned', pinned ? '1' : '0'); } catch { /* fine */ }
  sx.classList.toggle('sx-folded', !pinned);
  el.innerHTML = pinned ? PANEL_SVG : PIN_SVG;
  const t = pinned ? 'Fold the menu to icons' : 'Keep the menu open'; el.setAttribute('aria-label', t); el.title = pinned ? `${t}. It opens when you point at it.` : t;
  if (!pinned) el.blur();
};
actions['sx-fold'] = (el) => {
  const list = el.nextElementSibling, open = list.hidden;
  list.hidden = !open; el.setAttribute('aria-expanded', String(open));
  el.classList.toggle('has', !open && !!list.querySelector('.on'));
  const { shut } = navPrefs(), g = el.dataset.g;
  try { localStorage.setItem('sw-set-shut', JSON.stringify(open ? shut.filter((x) => x !== g) : [...new Set([...shut, g])])); } catch { /* fine */ }
  updateBar();
};
actions['sx-rfind'] = () => { const i = document.querySelector('.sx-nav [data-sx-find]'); if (i) i.focus(); };

// the menu stays inside the window: its height is what's left below where it starts (it sticks 14px
// from the top once the page scrolls)
let fitQueued = false;
function fitNav() {
  const w = document.querySelector('.sx-navw'); if (!w) return;
  // folded, it starts level with the app's sidebar (which sticks at its own top), not below the page's top row
  const side = document.querySelector('body > * nav.rail, nav.rail'), view = document.getElementById('view');
  let lift = 0;
  if (side && view && window.innerWidth > 1080 && side.getBoundingClientRect().left < view.getBoundingClientRect().left) {
    const sideTop = parseFloat(getComputedStyle(side).top) || 14;
    lift = Math.max(0, Math.round(view.getBoundingClientRect().top + window.scrollY - sideTop));
  }
  w.style.setProperty('--sx-lift', `${lift}px`);
  // and flush against it, wearing its surface (so it follows the theme)
  if (lift && side) {
    const root = w.closest('.sx') || w, cur = parseFloat(root.style.getPropertyValue('--sx-shift')) || 0;
    const folded = !!w.closest('.sx-folded');
    const gap = Math.round(w.getBoundingClientRect().left + (folded ? cur : 0) - side.getBoundingClientRect().right);
    root.style.setProperty('--sx-shift', `${Math.max(0, gap)}px`);
    const cs = getComputedStyle(side);
    w.style.setProperty('--sx-side-bg', cs.backgroundImage !== 'none' ? `${cs.backgroundImage}, ${cs.backgroundColor}` : cs.backgroundColor);
    w.style.setProperty('--sx-side-edge', cs.borderRightColor);
    side.classList.add('sx-joined');
  } else if (side) side.classList.remove('sx-joined');
  const top = Math.max(14, w.getBoundingClientRect().top);
  w.style.setProperty('--sx-avail', `${Math.max(240, window.innerHeight - top - 14)}px`);
}
const queueFit = () => { if (fitQueued) return; fitQueued = true; requestAnimationFrame(() => { fitQueued = false; fitNav(); }); };
window.addEventListener('scroll', queueFit, { passive: true });
window.addEventListener('resize', queueFit);

// the overview's group cards in two columns of about the same height (a card is as tall as its rows),
// so neither column ends in a gap; on one column they go back to the menu's order
function glanceCols(groups) {
  const g = groups.map(([t, ks], n) => [t, ks, n]), h = (list) => list.reduce((a, [, ks]) => a + ks.length + 1.2, 0);
  let best = null;
  for (let m = 0; m < 1 << g.length; m++) {
    if (!(m & 1)) continue;                     // the first group stays on the left
    const a = g.filter((_, i) => m & (1 << i)), b = g.filter((_, i) => !(m & (1 << i)));
    const d = Math.abs(h(a) - h(b));
    if (!best || d < best.d - 0.01) best = { d, cols: [a, b] };
  }
  return best.cols.filter((c) => c.length);
}

let lastSec = null, pendingHl = null;
export const settingsPage = {
  title: 'Settings',
  async load() {
    const [s, storage, gifs, mail, co, acct] = await Promise.all([get('/api/settings'), get('/api/admin/storage'), get('/api/chat/gifs/setup').catch(() => null), get('/api/shift-reports/email').catch(() => null), loadCompany(), loadBilling()]);
    S.settings = s;
    return { s, storage, gifs, mail, co, acct };
  },
  render({ s, storage, gifs, mail, co, acct }, q) {
    const wd = new Set(String(s.work_days).split(',').map(Number));
    const has = { billing: !!(acct && acct.bill), account: !!(acct && acct.acc), reports: !!mail, chat: !!gifs };
    const shown = (k) => has[k] !== false;
    const want = (q && q.get && q.get('sec')) || '';
    const cur = TITLE[want] && shown(want) ? want : '';
    const sum = summaries(s, { storage, gifs, mail, co, bill: acct && acct.bill, acc: acct && acct.acc });
    const row = (label, hint, control, { id, wide, tog } = {}) => html`<div class="srow ${wide ? 'wide' : ''} ${tog ? 'tog' : ''}"><div class="srow-t">${id ? html`<label for="${id}">${label}</label>` : html`<span class="srow-l">${label}</span>`}${hint ? html`<p>${hint}</p>` : ''}</div><div class="srow-c">${control}</div></div>`;
    const sw = (name, on, id) => html`<label class="switch"><input type="checkbox" id="${id}" name="${name}" ${on ? raw('checked') : ''}><span></span></label>`;
    const num = (id, name, v, min, max, unit, step = 1) => html`<span class="unit-in"><input id="${id}" name="${name}" type="number" inputmode="decimal" min="${min}" max="${max}" step="${step}" value="${v}" required><em>${unit}</em></span>`;
    const radios = (name, cur2, list, label) => html`<div class="seg-r" role="radiogroup" aria-label="${label}">${list.map(([v, t]) => html`<label><input type="radio" name="${name}" value="${v}" ${String(cur2) === String(v) ? raw('checked') : ''}><span>${t}</span></label>`)}</div>`;
    // a section: its title, what it's for and who it affects, then its rows in one or more cards
    const card = (title, body, note) => html`<div class="scard">${title ? html`<h3>${title}</h3>` : ''}${note ? html`<p class="scard-n">${note}</p>` : ''}${body}</div>`;
    const sec = (key, lead, body) => html`<section class="panel sset" id="set-${key}" data-k="set-${key}"><header><div><h2>${TITLE[key]}</h2>${lead ? html`<p>${lead}</p>` : ''}${scopeLine(key)}</div></header><div class="body">${body}</div></section>`;
    const extra = (s.blackout_apps || []).filter((a) => a.toLowerCase() !== 'whatsapp');
    const holidays = s.holidays_this_year;
    const navItem = (k) => html`<a class="sx-ni${cur === k ? ' on' : ''}" href="#/settings?sec=${k}" data-sx="${k}" ${cur === k ? raw('aria-current="page"') : ''}>${icon(SEC_ICON[k] || 'gear')}<span>${TITLE[k]}</span><i class="sx-dot" title="Unsaved changes" hidden></i>${OWNER_ONLY.has(k) ? html`<em>Owner</em>` : ''}</a>`;
    const groups = GROUPS.map(([t, ks]) => [t, ks.filter(shown)]).filter(([, ks]) => ks.length);
    const { pinned, shut } = navPrefs();
    return html`
      <div class="sx${cur ? ' in-sec' : ''}${pinned ? '' : ' sx-folded'}" data-sec="${cur || 'home'}">
        <div class="sx-navw"><nav class="sx-nav" aria-label="Settings">
          <div class="sx-nvh"><h1>Settings</h1><button type="button" class="sx-pin" data-act="sx-pin" aria-label="${pinned ? 'Fold the menu to icons' : 'Keep the menu open'}" title="${pinned ? 'Fold the menu to icons. It opens when you point at it.' : 'Keep the menu open'}">${raw(pinned ? PANEL_SVG : PIN_SVG)}</button></div>
          <label class="sx-find">${icon('search')}<input type="search" data-sx-find placeholder="Find a setting" aria-label="Find a setting" autocomplete="off" spellcheck="false"><kbd aria-hidden="true">/</kbd></label>
          <button type="button" class="sx-rfind" data-act="sx-rfind" aria-label="Find a setting" title="Find a setting">${icon('search')}</button>
          <div class="sx-groups">
            <a class="sx-ni${cur ? '' : ' on'}" href="#/settings" ${cur ? '' : raw('aria-current="page"')}>${icon('home')}<span>Overview</span></a>
            ${groups.map(([t, ks]) => { const closed = shut.includes(t); return html`<i class="sx-sep" aria-hidden="true"></i><button type="button" class="sx-ng${closed && ks.includes(cur) ? ' has' : ''}" data-act="sx-fold" data-g="${t}" aria-expanded="${String(!closed)}">${raw(CHEV_SVG)}<span>${t}</span><i class="sx-gdot" title="Unsaved changes inside" hidden></i><b class="sx-gc">${ks.length}</b></button><div class="sx-gl" ${closed ? raw('hidden') : ''}>${ks.map(navItem)}</div>`; })}
          </div>
        </nav></div>
        <div class="sx-main">
          <a class="sx-back" href="#/settings">${icon('left')}Settings</a>
          <div class="sx-res" data-own="sx-res" hidden aria-live="polite"></div>

          <div class="sx-ov">
            <header class="sx-ovh"><h2>Overview</h2><p>The rules for the whole company. Teams and people can have their own screenshots, schedule and privacy on the People page.</p></header>
            ${needsYou({ s, mail, co, acct })}
            ${staffRules()}
            <div class="sx-glance">${glanceCols(groups).map((col) => html`<div class="sx-gcol">${col.map(([t, ks, n]) => html`<div class="sx-gc" style="order:${n}"><h3>${t}</h3>${ks.map((k) => html`<a class="sx-gi" href="#/settings?sec=${k}">${icon(SEC_ICON[k] || 'gear')}<span class="t"><b>${TITLE[k]}</b>${sum[k] ? html`<span>${sum[k]}</span>` : ''}</span>${icon('right')}</a>`)}</div>`)}</div>`)}</div>
          </div>

          ${acct ? billingBlock(acct) : ''}
          ${companyBlock(co)}
          ${acct ? accountBlock(acct) : ''}
          ${formatsBlock(s, row)}
          ${sec('storage', 'Where screenshots are kept, for how long, and how they are protected.', html`${storage.encryption ? card('Encryption', html`${row('Screenshots at rest', 'AES-256, a separate key for your company', html`<span class="sx-enc">${icon('lock')}Encrypted</span>`)}${storage.encryption.secured < storage.encryption.total ? row(`Securing earlier screenshots: ${storage.encryption.secured} of ${storage.encryption.total}`, 'Runs quietly in the background. Everything keeps working as normal and nothing is lost.', html`<div class="sx-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(100 * storage.encryption.secured / storage.encryption.total)}"><i style="width:${Math.round(100 * storage.encryption.secured / storage.encryption.total)}%"></i></div>`, { wide: true }) : ''}${row('Who can open them', 'Owners, admins and anyone you give screenshot access to, only inside Staffwarden. Each time someone opens one, the person in it can see.', '')}`, 'Every screenshot is encrypted on our servers with its own key, from the moment it arrives. This is on for every company and can’t be switched off.') : ''}${card('Keeping screenshots', row(`${plural(storage.screenshots, 'screenshot')} stored`, html`Using <b>${bytes(storage.bytes)}</b>. Anything older than ${s.retention_days} days is removed on its own. Change that in <a href="#/settings?sec=shots">Screenshots and activity</a>.`, html`<button type="button" class="btn danger" data-act="purge">Delete expired now</button>`))}`)}
          ${tsBlock(s, row)}
          ${calBlock(s)}
          <form class="sx-form" data-submit="save-settings" data-setform novalidate>
          ${sec('hours', 'Attendance, lateness and weekly targets are worked out from these.', html`
            ${card('The shift', html`
              <div data-strip>${shiftStrip(s)}</div>
              <div class="set-times">
                <div class="field"><label class="f" for="s-ss">Shift starts</label>${timeInput({ id: 's-ss', name: 'shift_start', value: s.shift_start, required: true, placeholder: '9:00 AM' })}</div>
                <div class="field"><label class="f" for="s-se">Shift ends</label>${timeInput({ id: 's-se', name: 'shift_end', value: s.shift_end, required: true, placeholder: '6:00 PM' })}</div>
                <div class="field"><label class="f" for="s-bs">Break starts</label>${timeInput({ id: 's-bs', name: 'break_start', value: s.break_start || '', placeholder: 'No break' })}</div>
                <div class="field"><label class="f" for="s-be">Break ends</label>${timeInput({ id: 's-be', name: 'break_end', value: s.break_end || '', placeholder: 'No break' })}</div>
              </div>
              <p class="hint set-brk">The desktop app reminds people when the break starts and ends. <button type="button" class="linkbtn" data-act="set-nobreak">No fixed break</button></p>
              ${row('Working days', '', html`<div class="days" role="group" aria-label="Working days">${DAYS.map(([v, n]) => html`<label><input type="checkbox" name="wd" value="${v}" ${wd.has(v) ? raw('checked') : ''}><span>${n}</span></label>`)}</div>`, { wide: true })}`)}
            ${card('On time and targets', html`
              ${row('Grace period', 'Starting this late still counts as on time.', num('s-gr', 'grace_min', s.grace_min, 0, 120, 'min'), { id: 's-gr' })}
              ${row('Weekly target', 'Hours each person aims for in a week.', num('s-wt', 'weekly_h', s.weekly_target_min / 60, 0, 100, 'hours', 0.5), { id: 's-wt' })}
              ${row('Time zone', 'The default for everyone. Set each remote person’s own zone on the People page.', html`<select id="s-tz" name="tz">${zoneOptions(s.tz_name || null, { fixed: s.tz_name ? null : s.tz_offset_min })}</select>`, { id: 's-tz' })}`)}`)}
          ${sec('timeoff', 'Paid days, who approves, and public holidays.', html`
            ${card('', html`
              ${row('Paid days off', 'Each person gets these every month. Unused days don’t carry over; unpaid days are always allowed.', num('s-lv', 'paid_leave_per_month', s.paid_leave_per_month ?? 1, 0, 31, 'a month'), { id: 's-lv' })}
              ${row('Managers approve time off', 'For the people they manage: approve, decline and record time off. Off: only you do. Nobody approves their own.', sw('managers_approve_leave', s.managers_approve_leave !== false, 's-ma'), { id: 's-ma', tog: true })}
              ${row('Not next to weekends', 'Time off on a day next to a weekend or a holiday (a Friday or a Monday) is only allowed in an emergency.', sw('no_sandwich_leave', s.no_sandwich_leave !== false, 's-sw'), { id: 's-sw', tog: true })}`)}
            ${card('', row('Public holidays', 'Nobody is marked absent on them.', html`<span class="sx-hol">${holidays ? plural(holidays, 'holiday') : 'None added yet'}<a class="btn sm${holidays ? '' : ' primary'}" href="#/timeoff">${holidays ? 'See them' : 'Add holidays'}</a></span>`))}`)}
          ${sec('tasks', 'How assigned work is counted as done.', card('', row('Review before done', 'Assigned tasks go to a manager or the project manager before they count as done. Task accuracy on Performance is the share approved first time.', sw('task_review_required', s.task_review_required !== false, 's-rv'), { id: 's-rv', tog: true })))}
          ${sec('shots', 'What the desktop app captures, and what counts as working.', html`
            ${card('Screenshots', html`
              ${row('How often', 'The company default: how many, spread over how many minutes. The most is 5 in 5 minutes. Set a different one for a person, a team or a group on the per-person page.', shotsPickers({ nName: 'shots_per_10', wName: 'shots_window', n: s.shots_per_10, w: s.shots_window || 10, idPrefix: 's-shots' }))}
              <div data-ruler>${shotRuler(s.shots_per_10, s.shots_window || 10)}</div>
              ${row('Rate by person', 'See everyone’s screenshot rate and set it for one person or many at once.', html`<a class="btn" href="#/shotrates">Open per-person rates</a>`)}
              ${row('Screens to capture', 'People work on their own computers, so other monitors are left out by default.', radios('capture_screens', s.capture_screens === 'all' ? 'all' : 'active', [['active', 'The one in use'], ['all', 'All screens']], 'Screens to capture'))}
              ${row('Blur screenshots', 'Blurred on the person’s computer before sending: you see that work is happening, not what is on screen.', sw('blur_shots', s.blur_shots, 's-blur'), { id: 's-blur', tog: true })}
              ${row('Keep screenshots for', 'Older ones are deleted on their own.', num('s-rd', 'retention_days', s.retention_days, 1, 3650, 'days'), { id: 's-rd' })}
              ${row('People can delete their own', 'They can always see their screenshots and who opened each one.', sw('employees_can_delete_shots', s.employees_can_delete_shots, 's-del'), { id: 's-del', tog: true })}`)}
            ${card('Activity', html`
              ${row('Counts as active', 'A second counts as active when the keyboard or mouse was used within this long before it. 30 seconds lets reading, thinking and scrolling count. 2 seconds is strict: only typing and moving the mouse count.', radios('active_window_secs', String([2, 30, 60].includes(s.active_window_secs) ? s.active_window_secs : 30), [['2', '2 seconds'], ['30', '30 seconds'], ['60', '1 minute']], 'Counts as active'))}
              ${row('Idle after', 'With no keyboard or mouse for this long, the time shows as idle and no screenshots are taken.', num('s-il', 'idle_limit_min', s.idle_limit_min, 1, 120, 'min'), { id: 's-il' })}`)}`)}
          ${sec('privacy', 'Painted black on the person’s computer before a screenshot leaves it, so nobody ever sees them.', html`
            ${card('', html`
              <div class="srow tog"><div class="srow-t"><span class="srow-l">Password managers</span><p>Always hidden: passwords would be readable in screenshots.</p></div><div class="srow-c"><span class="lockd">${icon('lock')}Always hidden</span></div></div>
              ${PRIVATE_KINDS.map(([k, label, hint]) => row(label, hint, sw(`bo_${k}`, !s.blackout_categories || s.blackout_categories[k] !== false, `s-bo-${k}`), { id: `s-bo-${k}`, tog: true }))}`)}
            ${card('Also hide', html`<div class="srow wide sx-tags"><div class="srow-t"><label for="s-bo-add">Apps and sites</label><p>Matches the app name or window title, so a site open in any browser is covered too. Press Enter to add.</p></div>
                <div class="srow-c"><input type="hidden" name="blackout_apps" value="${extra.join(', ')}" data-initial="${extra.join(', ')}" data-tags-value>
                  <div class="tags" data-tags>${extra.map((t) => html`<span class="tag-x">${t}<button type="button" data-act="set-tag-rm" data-tag="${t}" aria-label="Stop hiding ${t}">${icon('x')}</button></span>`)}
                    <input id="s-bo-add" data-tag-add placeholder="${extra.length ? 'Add another' : 'Add an app or site, like Gmail'}" maxlength="40" autocomplete="off"></div></div></div>`)}`)}
          ${sec('open', 'What colleagues can see about each other.', card('', html`
            ${row('Who sees colleagues’ status', 'Working, on a break, idle or not started, and hours today. Never screenshots or activity. Widening it asks everyone to agree again.', html`<select id="s-tv" name="team_visibility">${[['everyone', 'Everyone in the company'], ['team', 'Only their own team'], ['off', 'Nobody, only managers']].map(([v, t]) => html`<option value="${v}" ${(s.team_visibility || 'everyone') === v ? raw('selected') : ''}>${t}</option>`)}</select>`, { id: 's-tv' })}
            ${row('Only the newest desktop app starts the timer', 'Older apps show “Update to start your timer”. A timer already running keeps going.', sw('require_latest_app', s.require_latest_app !== false, 's-rl'), { id: 's-rl', tog: true })}`))}
          ${sec('live', 'When a running timer counts as gone quiet.', card('', html`
            ${row('“No signal” after', 'A running timer that hasn’t been heard from.', num('s-ns', 'no_signal_min', s.no_signal_min, 1, 60, 'min'), { id: 's-ns' })}
            ${row('Close a silent session after', 'It ends at the last time the app was heard from.', num('s-st', 'stale_min', s.stale_min, 5, 240, 'min'), { id: 's-st' })}`))}
            <p class="err sx-ferr" data-err></p><button type="submit" hidden>Save</button>
          </form>
          ${mail ? sec('reports', 'After the last shift of each work day, the report is emailed with the PDF attached.', card('', mailForm(mail, row, sw))) : ''}
          ${gifs ? sec('chat', 'GIFs in every chat, for everyone.', card('', html`
            <form class="gif-set" data-submit="gif-key" novalidate>
              ${row('GIF search', gifs.has_key ? html`On, from <b>${gifs.provider === 'tenor' ? 'Tenor' : 'GIPHY'}</b>. Paste a new key to change it.` : 'Free from developers.giphy.com, or a Tenor key from Google Cloud.',
                html`<div class="gif-in"><input id="s-gif" name="key" autocomplete="off" spellcheck="false" aria-label="GIF search key" placeholder="${gifs.has_key ? `Key ending ${gifs.hint}` : 'Paste a GIPHY or Tenor key'}"><button type="submit" class="btn">Save key</button>${gifs.has_key ? html`<button type="button" class="btn" data-act="gif-off">Turn off</button>` : ''}</div><span class="err" data-err></span>`, { wide: true })}
            </form>`)) : ''}

          <div class="sx-bar" data-own="sx-bar" hidden role="region" aria-label="Unsaved changes"></div>
        </div>
      </div>`;
  },
  after(view, d, q) {
    const sx = view.querySelector('.sx'); if (!sx) return;
    if (d) companyAfter(view, d.co);
    setupForm();
    const cur = sx.dataset.sec;
    fitNav();
    snapAll(view);
    updateBar();
    // a new section starts at the top; a search result goes straight to its row
    if (cur !== lastSec) { lastSec = cur; if (!pendingHl) window.scrollTo(0, 0); }
    if (pendingHl && pendingHl.sec === cur) { const p = pendingHl; pendingHl = null; setTimeout(() => flashRow(p), 30); }
  },
};

// what needs the owner's attention, at the top of the overview
// The timer rules set for this company's staff (from Staffwarden, on request). Read-only here: the owner sees what
// their people experience, and that managers and the owner are never restricted.
function staffRules() {
  const r = S.me && S.me.staff_rules;
  if (!r) return '';
  const on = [
    r.no_stop && ['clock', 'Staff can’t stop the timer', r.always_on ? 'There’s no Stop button. The timer stops when the computer sleeps or shuts down.' : 'There’s no Stop button. The timer stops by itself at the end of each person’s shift.'],
    r.no_breaks && ['pause', 'No break button', 'Staff can’t start or end breaks. The scheduled break happens by itself and ends when they’re back, or 15 minutes after it.'],
    r.always_on && ['repeat', 'Tracked whenever the computer is on', 'The timer starts by itself whenever a person’s computer is on and they are signed in, at any hour and on any day. Their own shift still decides late and absent: they are on time if they are at the computer when it starts. Time outside the shift counts as work.'],
    r.auto_start && !r.always_on && ['repeat', 'Starts with the computer', 'The desktop app opens at sign-in and starts the timer once per shift.'],
    r.idle_shots && ['camera', 'Screenshots while idle', 'Screenshots carry on for 30 minutes after the keyboard and mouse go quiet, then wait until the person is back. Never on a break.'],
    r.quiet && ['bell', 'No notifications for staff', 'Staff get no pop-ups from the app and aren’t asked to turn notifications on.'],
    r.lock_on_break && ['lock', 'Screen locks on breaks', 'When a break starts, the screen is covered and the computer locks, so nothing sensitive is left on view while staff are away. It captures nothing.'],
    r.web_consent && ['help', 'Staff agree on the website', 'New staff read what’s recorded and agree once on the website; the desktop app then opens straight to the timer.'],
    r.no_tours && ['help', 'No welcome tours', 'Nobody gets the welcome tour, the projects guide or the notifications page after signing in. The Tour button still opens the tour.'],
    r.no_test_shot && ['camera', 'No “Test a screenshot” or screenshot count', 'The “Test a screenshot” button and the screenshot count in “Your day so far” are removed from the desktop app. Screenshots are taken exactly as before.'],
    r.no_quit && ['lock', 'Can’t quit during the shift', 'From half an hour before a shift until it ends, the desktop app can’t be quit. Shutting the computer down still works.'],
    r.apply_managers && ['user', 'Managers too', 'The timer rules above also apply to managers. They keep everything else a manager can do.'],
    r.short_intro && ['help', 'Shorter welcome screen', 'New staff get a one-screen welcome instead of the step-by-step walkthrough. The full “How it works” stays in the app’s Settings.'],
    r.no_how_to && ['help', 'No “How it works” link', 'The “How it works” link is removed from the desktop app’s Settings. Staff still read and agree to what’s recorded before tracking starts, and again when it changes.'],
    r.no_open_web && ['ext', 'No “Open the website” link', 'The “Open the website” shortcut is removed from the desktop app’s menu and tray. Staff can still reach the website in a browser.'],
  ].filter(Boolean);
  if (!on.length) return '';
  return html`<section class="panel sx-rules" aria-labelledby="sx-rules-h"><header><h2 id="sx-rules-h">Rules for your staff</h2><p>Set for your company by Staffwarden. You and your managers keep every control. To change them, contact Staffwarden.</p></header>
    <ul>${on.map(([ic, t, d]) => html`<li>${icon(ic)}<div><b>${t}</b><small>${d}</small></div></li>`)}</ul></section>`;
}
function needsYou({ s, mail, co, acct }) {
  const items = [];
  const b = acct && acct.bill;
  const when = (iso) => new Date(iso).toLocaleString([], { weekday: 'long', month: 'short', day: 'numeric' });
  if (b && b.owed) items.push(['bad', 'wallet', 'Your card was declined', 'Update it or tracking pauses for everyone.', 'Open billing', '#/settings?sec=billing']);
  else if (b && b.status === 'trial' && !b.card && !b.comped && (b.trial_days_left ?? 99) <= 3) items.push(['warn', 'wallet', b.trial_days_left ? `${plural(b.trial_days_left, 'day')} left in your trial` : 'Your trial ends today', 'Add a card so nothing stops.', 'Add a card', '#/settings?sec=billing']);
  if (mail && mail.on && mail.last_error && (!mail.last_sent_at || mail.last_error_at > mail.last_sent_at)) items.push(['bad', 'mail', 'The shift report email failed', `${when(mail.last_error_at)}: ${mail.last_error}`, 'Fix it', '#/settings?sec=reports']);
  if (!s.holidays_this_year) items.push(['warn', 'sun', `No public holidays for ${new Date().getFullYear()}`, 'Until you add them, people are marked absent on holidays.', 'Add holidays', '#/timeoff']);
  if (co && !(co.images && co.images.logo)) items.push(['warn', 'building', 'No logo on payslips yet', 'Your logo goes on payslips, certificates and client statements.', 'Add your logo', '#/settings?sec=company']);
  return html`<div class="sx-need"><h3>Needs you</h3>${items.length ? items.map(([tone, ic, t, sub, b2, href]) => html`<div class="sx-nd"><span class="sx-ic ${tone}">${icon(ic)}</span><span class="t"><b>${t}</b><span>${sub}</span></span><a class="btn sm" href="${href}">${b2}</a></div>`)
    : html`<p class="sx-none">${icon('check')}Nothing needs you right now.</p>`}</div>`;
}

// ---- emailing the shift report ----
const PROVIDERS = [['Hostinger', 'smtp.hostinger.com', 465], ['Gmail', 'smtp.gmail.com', 465], ['Outlook', 'smtp.office365.com', 587]];
function mailForm(m, row, sw) {
  const when = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const status = m.last_error && (!m.last_sent_at || m.last_error_at > m.last_sent_at)
    ? html`<p class="rm-st bad">${icon('alert')}<span><b>Last try failed</b> ${when(m.last_error_at)}: ${m.last_error}</span></p>`
    : m.last_sent_at ? html`<p class="rm-st ok">${icon('check')}<span>Last sent ${when(m.last_sent_at)}</span></p>` : '';
  return html`<form class="rm" data-submit="report-mail" novalidate>
    ${row('Email the report after each shift', m.on ? `On. Goes to ${m.to.join(', ')}.` : 'Off. Reports are still on the Shift reports page and in the bell.', sw('on', m.on, 'rm-on'), { id: 'rm-on', tog: true })}
    ${row('Send it to', 'Up to 10 addresses, separated by commas. Yours for now; add the owner’s when you’re happy with it.', html`<input id="rm-to" name="to" type="text" inputmode="email" autocomplete="off" value="${m.to.join(', ')}" placeholder="${m.owner_email || 'you@company.com'}">`, { id: 'rm-to', wide: true })}
    <div class="srow wide"><div class="srow-t"><span class="srow-l">Send from this mailbox</span><p>Its mail server login. A Gmail account needs an app password (Google Account › Security › App passwords), not the normal one.</p></div>
      <div class="srow-c rm-box">
        <div class="rm-pre" role="group" aria-label="Fill in for">${PROVIDERS.map(([n, h, pt]) => html`<button type="button" class="chip" data-act="rm-pre" data-host="${h}" data-port="${pt}">${n}</button>`)}</div>
        <div class="rm-grid">
          <div class="field"><label class="f" for="rm-host">Mail server</label><input id="rm-host" name="host" value="${m.host}" placeholder="smtp.hostinger.com" autocomplete="off" spellcheck="false"></div>
          <div class="field"><label class="f" for="rm-port">Port</label><select id="rm-port" name="port">${[[465, '465 (SSL)'], [587, '587 (STARTTLS)'], [2525, '2525']].map(([v, t]) => html`<option value="${v}" ${Number(m.port) === v ? raw('selected') : ''}>${t}</option>`)}</select></div>
          <div class="field"><label class="f" for="rm-user">Username</label><input id="rm-user" name="user" value="${m.user}" placeholder="reports@yourcompany.com" autocomplete="off" spellcheck="false"></div>
          <div class="field"><label class="f" for="rm-pass">Password</label><input id="rm-pass" name="pass" type="password" autocomplete="new-password" placeholder="${m.has_pass ? 'Saved. Type a new one to change it' : 'The mailbox password'}"></div>
          <div class="field rm-from"><label class="f" for="rm-from">Send as <span class="muted">(optional)</span></label><input id="rm-from" name="from" value="${m.from}" placeholder="Same as the username" autocomplete="off" spellcheck="false"></div>
        </div></div></div>
    ${status}
    <div class="rm-a"><span class="err" data-err></span><button type="button" class="btn" data-act="rm-test">Send a test now</button><button type="submit" class="btn primary">Save</button></div>
  </form>`;
}
const rmBody = (f) => ({ on: f.querySelector('[name=on]').checked, to: f.querySelector('[name=to]').value, host: f.querySelector('[name=host]').value, port: Number(f.querySelector('[name=port]').value),
  user: f.querySelector('[name=user]').value, pass: f.querySelector('[name=pass]').value, from: f.querySelector('[name=from]').value });
actions['report-mail'] = async (form) => {
  const err = form.querySelector('[data-err]'), btn = form.querySelector('button[type=submit]');
  err.textContent = ''; btn.disabled = true;
  try { const r = await put('/api/shift-reports/email', rmBody(form)); rmClean(form); toast(r.on ? `Shift reports will be emailed to ${r.to.join(', ')}` : 'Saved. The email is off'); S.refresh(); return true; }
  catch (e) { err.textContent = errMsg(e); } finally { btn.disabled = false; }
};
// filled in by a button, so marked as edited: a live refresh of the page must not put the old values back
actions['rm-pre'] = (el) => {
  const f = el.closest('form'), host = f.querySelector('[name=host]'), port = f.querySelector('[name=port]');
  host.value = el.dataset.host; port.value = el.dataset.port; host.dataset.dirty = '1'; port.dataset.dirty = '1';
  f.querySelector('[name=user]').focus();
};
// once saved, the page shows what the server has (the password field empties)
const rmClean = (f) => { f.querySelectorAll('[data-dirty]').forEach((x) => delete x.dataset.dirty); const p = f.querySelector('[name=pass]'); if (p) p.value = ''; };
actions['rm-test'] = async (el) => {
  const f = el.closest('form'), err = f.querySelector('[data-err]');
  err.textContent = ''; el.disabled = true; const label = el.textContent; el.textContent = 'Sending…';
  try {
    try { await put('/api/shift-reports/email', rmBody(f)); rmClean(f); }   // what's on screen is what gets tested
    catch (e) { err.textContent = errMsg(e); return; }
    try { const r = await post('/api/shift-reports/email/test', {}); toast(`Test sent to ${r.to.join(', ')}. Check the inbox (and spam).`); }
    catch (e) { toast('The test didn’t go through. The reason is shown above the buttons.', true); }
    S.refresh();                                                            // the result shows in the status line
  } finally { el.disabled = false; el.textContent = label; }
};

// ---- the live parts: the shift picture, the screenshot ruler, the tags ----
const formOf = () => document.querySelector('[data-setform]');
function setupForm() {
  const f = formOf(); if (!f) return;
  if (!f.dataset.ready) {
    f.dataset.ready = '1';
    f.addEventListener('input', () => refreshForm(f));
    f.addEventListener('change', () => refreshForm(f));
  }
  refreshForm(f);
}
function values(f) { const fd = new FormData(f); return Object.fromEntries(['shift_start', 'shift_end', 'break_start', 'break_end', 'grace_min'].map((k) => [k, fd.get(k)])); }
function refreshForm(f) {
  const strip = f.querySelector('[data-strip]'); if (strip) strip.innerHTML = shiftStrip(values(f)).toString();
  const ruler = f.querySelector('[data-ruler]'); if (ruler) { const fd = new FormData(f); ruler.innerHTML = shotRuler(Number(fd.get('shots_per_10')) || 0, Number(fd.get('shots_window')) || 10).toString(); }
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-tag-add]')) { e.preventDefault(); addTag(e.target); }
});
document.addEventListener('focusout', (e) => { if (e.target.matches && e.target.matches('[data-tag-add]') && e.target.value.trim()) addTag(e.target); });
function tagValues(f) { return String(f.querySelector('[data-tags-value]').value || '').split(',').map((x) => x.trim()).filter(Boolean); }
function setTags(f, list) {
  const hidden = f.querySelector('[data-tags-value]'); hidden.value = list.join(', ');
  const box = f.querySelector('[data-tags]'), input = box.querySelector('[data-tag-add]');
  box.querySelectorAll('.tag-x').forEach((x) => x.remove());
  for (const t of list) input.insertAdjacentHTML('beforebegin', html`<span class="tag-x">${t}<button type="button" data-act="set-tag-rm" data-tag="${t}" aria-label="Stop hiding ${t}">${icon('x')}</button></span>`.toString());
  input.placeholder = list.length ? 'Add another' : 'Add an app or site, like Gmail';
  hidden.dataset.dirty = '1';
  refreshForm(f); updateBar();
}
function addTag(input) {
  const f = formOf(), v = input.value.replace(/,/g, ' ').trim(); if (!v) return;
  const list = tagValues(f);
  if (!list.some((x) => x.toLowerCase() === v.toLowerCase())) list.push(v);
  input.value = ''; delete input.dataset.dirty;
  setTags(f, list);
}
actions['set-tag-rm'] = (el) => { const f = formOf(); setTags(f, tagValues(f).filter((x) => x !== el.dataset.tag)); };
actions['set-nobreak'] = () => { const f = formOf(); for (const n of ['break_start', 'break_end']) { const i = f.querySelector(`[name=${n}]`); i.value = ''; i.dataset.dirty = '1'; } refreshForm(f); updateBar(); };

// ---- one save bar for every section ----
// Every form that saves settings is on the page at once (only the open section shows), so a change
// made in one section is still there after moving to another. The bar lists what changed, and Save
// saves each changed form in turn.
const SAVES = ['save-settings', 'save-formats', 'save-ts', 'save-cal', 'co-save', 'report-mail'];
const saveForms = () => Array.from(document.querySelectorAll('.sx-main form[data-submit]')).filter((f) => SAVES.includes(f.dataset.submit));
const init = new WeakMap();                       // form -> Map(field name -> value as loaded)
const fieldsOf = (f) => {
  const m = new Map();
  for (const el of f.elements) {
    if (!el.name || el.disabled || /^(file|submit|button|search)$/.test(el.type) || el.matches('[data-tag-add]')) continue;
    const v = el.type === 'checkbox' ? (el.checked ? el.value || 'on' : '') : el.type === 'radio' ? (el.checked ? el.value : null) : el.value;
    if (!m.has(el.name)) m.set(el.name, []);
    if (v !== null && v !== '') m.get(el.name).push(v); else if (el.type !== 'radio' && el.type !== 'checkbox') m.get(el.name).push('');
  }
  for (const [k, v] of m) m.set(k, JSON.stringify(v));
  return m;
};
const busyField = (f, name) => Array.from(f.elements).some((el) => el.name === name && (el.dataset.dirty || document.activeElement === el));
// what the page shows from the server is the starting point; a field being edited keeps the one it had
function snapAll() {
  for (const f of saveForms()) {
    const now = fieldsOf(f), old = init.get(f) || new Map();
    for (const [k, v] of now) if (!old.has(k) || !busyField(f, k)) old.set(k, v);
    init.set(f, old);
  }
}
const changedIn = (f) => { const now = fieldsOf(f), old = init.get(f); if (!old) return []; return [...now].filter(([k, v]) => old.has(k) && old.get(k) !== v).map(([k]) => k); };
const fieldEl = (f, name) => Array.from(f.elements).find((el) => el.name === name);
const secOf = (el) => { const s = el && el.closest('.sset'); return s ? s.id.replace(/^set-/, '') : ''; };
function labelOf(f, name) {
  if (name === 'wd') return 'Working days';
  if (name === 'brand') return 'Brand colour';
  const el = fieldEl(f, name); if (!el) return name;
  const rowEl = el.closest('.srow'), field = el.closest('.field');
  const t = (field && field.querySelector('label')) || (rowEl && rowEl.querySelector('.srow-t label, .srow-t .srow-l'));
  return ((t && t.textContent) || el.getAttribute('aria-label') || name).replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}
let saving = false, barErr = '';
function updateBar() {
  const bar = document.querySelector('.sx-bar'); if (!bar) return;
  const list = [];
  for (const f of saveForms()) for (const n of changedIn(f)) list.push({ f, n, sec: secOf(fieldEl(f, n)) });
  const secs = [...new Set(list.map((x) => x.sec).filter(Boolean))];
  for (const a of document.querySelectorAll('.sx-ni[data-sx]')) { const d = a.querySelector('.sx-dot'); if (d) d.hidden = !secs.includes(a.dataset.sx); }
  for (const g of document.querySelectorAll('.sx-ng')) { const d = g.querySelector('.sx-gdot'), l = g.nextElementSibling; if (d && l) d.hidden = !(l.hidden && Array.from(l.querySelectorAll('[data-sx]')).some((x) => secs.includes(x.dataset.sx))); }
  document.body.classList.toggle('set-dirty', !!list.length);
  if (!list.length && !barErr) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  const names = [...new Set(list.map((x) => labelOf(x.f, x.n)))];
  const where = secs.map((k) => TITLE[k] || k);
  bar.innerHTML = html`<div class="sx-bt"><b>${list.length ? plural(names.length, 'unsaved change') : 'Not saved'}</b>${barErr ? html`<span class="err" role="alert">${barErr}</span>` : html`<span>${where.length ? `In ${where.join(', ')}: ` : ''}${names.join(', ')}</span>`}</div>
    <button type="button" class="btn" data-act="sx-discard" ${saving ? raw('disabled') : ''}>Discard</button><button type="button" class="btn primary" data-act="sx-save" ${saving || !list.length ? raw('disabled') : ''}>${saving ? 'Saving…' : 'Save changes'}</button>`.toString();
}
document.addEventListener('input', (e) => { if (e.target.closest && e.target.closest('.sx-main form') && !e.target.matches('[data-tag-add]')) { barErr = ''; updateBar(); } });
document.addEventListener('change', (e) => { if (e.target.closest && e.target.closest('.sx-main form')) { barErr = ''; setTimeout(updateBar); } });
// Enter in a field, or ⌘S / Ctrl+S, saves everything that changed, like the bar does
document.addEventListener('submit', (e) => {
  const f = e.target; if (!f.closest || !f.closest('.sx-main') || !SAVES.includes(f.dataset.submit)) return;
  e.preventDefault(); e.stopPropagation(); saveAll();
}, true);
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && document.querySelector('.sx-bar:not([hidden])')) { e.preventDefault(); saveAll(); }
  if (e.key === '/' && !e.metaKey && !e.ctrlKey && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).nodeName || '') && !document.activeElement?.isContentEditable) {
    const box = Array.from(document.querySelectorAll('[data-sx-find]')).find((x) => x.offsetParent); if (box) { e.preventDefault(); box.focus(); }
  }
});
async function saveAll() {
  if (saving) return;
  const todo = saveForms().filter((f) => changedIn(f).length);
  if (!todo.length) return;
  saving = true; barErr = ''; updateBar();
  let failed = null;
  for (const f of todo) {
    const er = f.querySelector('[data-err]'); if (er) er.textContent = '';
    const bad = timeProblem(f);
    if (bad) { failed = { f, msg: bad.message, el: bad.el }; break; }
    let ok = false;
    try { ok = (await actions[f.dataset.submit](f)) === true; } catch (e) { if (er) er.textContent = errMsg(e); }
    if (!ok) { failed = { f, msg: (er && er.textContent) || 'Couldn’t save this. Try again.' }; break; }
    f.querySelectorAll('[data-dirty]').forEach((x) => delete x.dataset.dirty);
    init.set(f, fieldsOf(f));
  }
  saving = false;
  if (failed) {
    const el = failed.el || fieldEl(failed.f, changedIn(failed.f)[0]);
    const k = secOf(el);
    barErr = `${TITLE[k] ? `${TITLE[k]}: ` : ''}${failed.msg}`;
    if (k && document.querySelector('.sx').dataset.sec !== k) { pendingHl = null; location.hash = `#/settings?sec=${k}`; }
    if (el) setTimeout(() => { el.scrollIntoView({ block: 'center' }); el.focus({ preventScroll: true }); }, 120);
  } else if (todo.length > 1) toast('Saved. Desktop apps pick it up when they next start a session.');
  updateBar();
}
actions['sx-save'] = () => saveAll();
actions['sx-discard'] = () => {
  barErr = '';
  for (const f of saveForms()) {
    f.querySelectorAll('[data-dirty]').forEach((x) => delete x.dataset.dirty);
    const er = f.querySelector('[data-err]'); if (er) er.textContent = '';
    if (f.dataset.submit === 'report-mail') rmClean(f);
    f.reset();
    const tags = f.querySelector('[data-tags-value]'); if (tags) setTags(f, String(tags.dataset.initial || '').split(',').map((x) => x.trim()).filter(Boolean));
    if (tags) delete tags.dataset.dirty;
    init.delete(f);
  }
  // put back what the server has (a refresh redraws every field that is no longer being edited)
  const bar = document.querySelector('.sx-bar'); if (bar) { bar.hidden = true; bar.innerHTML = ''; }
  document.querySelectorAll('.sx-dot').forEach((d) => { d.hidden = true; });
  S.refreshNow();
};

// ---- finding a setting ----
function indexAll() {
  const out = [];
  for (const secEl of document.querySelectorAll('.sx-main .sset[id^="set-"]')) {
    const k = secEl.id.slice(4); if (!TITLE[k]) continue;
    const lead = (secEl.querySelector(':scope > header p') || {}).textContent || '';
    out.push({ k, i: -1, t: TITLE[k], h: lead, extra: ALSO[k] || '' });
    secEl.querySelectorAll('.srow, .co-sec, .field').forEach((r, i) => {
      if (r.matches('.field') && r.closest('.srow')) return;
      const t = (r.querySelector(':scope > .srow-t label, :scope > .srow-t .srow-l, :scope > h3, :scope > label') || {}).textContent;
      if (!t || !t.trim()) return;
      const h = (r.querySelector(':scope > .srow-t p, :scope > p.hint') || {}).textContent || '';
      out.push({ k, i, t: t.replace(/\s+/g, ' ').trim(), h: h.replace(/\s+/g, ' ').trim(), extra: '' });
    });
  }
  return out;
}
function runFind(q) {
  const box = document.querySelector('.sx-res'); if (!box) return;
  const v = q.trim().toLowerCase();
  document.querySelectorAll('[data-sx-find]').forEach((x) => { if (x.value !== q) x.value = q; });
  if (!v) { box.hidden = true; box.innerHTML = ''; document.querySelector('.sx')?.classList.remove('finding'); return; }
  const words = v.split(/\s+/);
  const hits = indexAll().map((x) => {
    const hay = `${x.t} ${x.h} ${TITLE[x.k]} ${x.extra}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) return null;
    const score = (x.t.toLowerCase().includes(v) ? 0 : 2) + (x.i < 0 ? 0 : 1);
    return { ...x, score };
  }).filter(Boolean).sort((a, b) => a.score - b.score).slice(0, 20);
  document.querySelector('.sx')?.classList.add('finding');
  box.hidden = false;
  box.innerHTML = html`<header class="sx-resh"><h2>${hits.length ? `${plural(hits.length, 'setting')} for “${q.trim()}”` : `Nothing called “${q.trim()}”`}</h2><p>${hits.length ? 'Choose one to go straight to it.' : 'Try a word like screenshots, break, holidays or email.'}</p></header>
    ${hits.length ? html`<div class="sx-hits">${hits.map((x) => html`<button type="button" class="sx-hit" data-act="sx-go" data-sec="${x.k}" data-i="${x.i}"><small>${x.i < 0 ? (GROUPS.find(([, ks]) => ks.includes(x.k)) || ['Settings'])[0] : TITLE[x.k]}</small><b>${x.t}</b>${x.h ? html`<span>${x.h}</span>` : ''}</button>`)}</div>` : ''}`.toString();
}
document.addEventListener('input', (e) => { if (e.target.matches && e.target.matches('[data-sx-find]')) { runFind(e.target.value); } });
document.addEventListener('keydown', (e) => {
  if (!e.target.matches || !e.target.matches('[data-sx-find]')) return;
  if (e.key === 'Escape') { runFind(''); e.target.blur(); }
  if (e.key === 'Enter') { e.preventDefault(); const first = document.querySelector('.sx-hit'); if (first) first.click(); }
});
actions['sx-go'] = (el) => {
  const p = { sec: el.dataset.sec, i: Number(el.dataset.i) };
  runFind('');
  if (document.querySelector('.sx').dataset.sec === p.sec) flashRow(p);
  else { pendingHl = p; location.hash = `#/settings?sec=${p.sec}`; }
};
function flashRow({ sec, i }) {
  const secEl = document.getElementById(`set-${sec}`); if (!secEl) return;
  const rows = Array.from(secEl.querySelectorAll('.srow, .co-sec, .field'));
  const r = i >= 0 ? rows[i] : null;
  if (!r) { window.scrollTo(0, 0); return; }
  r.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  r.classList.remove('sx-flash'); void r.offsetWidth; r.classList.add('sx-flash');
  const input = r.querySelector('input:not([type=hidden]), select, textarea'); if (input) input.focus({ preventScroll: true });
}

actions['gif-key'] = async (form) => {
  const key = form.querySelector('[name=key]').value.trim(), err = form.querySelector('[data-err]');
  err.textContent = '';
  if (!key) { err.textContent = 'Paste a key first'; return; }
  try { const r = await put('/api/chat/gifs/setup', { key }); toast(`GIF search is on, from ${r.provider === 'tenor' ? 'Tenor' : 'GIPHY'}`); S.refresh(); } catch (e) { err.textContent = errMsg(e); }
};
actions['gif-off'] = async () => { try { await put('/api/chat/gifs/setup', { key: '' }); toast('GIFs are off'); S.refresh(); } catch (e) { toast(errMsg(e), true); } };
actions['save-settings'] = async (form) => {
  const fd = new FormData(form), err = form.querySelector('[data-err]'), btn = form.querySelector('button[type=submit]');
  err.textContent = '';
  const wd = fd.getAll('wd').map(Number).sort();
  if (!wd.length) { err.textContent = 'Pick at least one working day'; return; }
  const n = (k) => Number(fd.get(k));
  if (!fd.get('break_start') !== !fd.get('break_end')) { err.textContent = 'Give the break a start and an end, or neither.'; return; }
  const body = {
    shift_start: fd.get('shift_start'), shift_end: fd.get('shift_end'), break_start: fd.get('break_start') || null, break_end: fd.get('break_end') || null, grace_min: n('grace_min'),
    ...(() => { const v = String(fd.get('tz') || ''); if (v.startsWith('z:')) return { tz_name: v.slice(2), tz_offset_min: zoneOffset(v.slice(2)) }; return {}; })(), weekly_target_min: Math.round(n('weekly_h') * 60), paid_leave_per_month: n('paid_leave_per_month'), no_sandwich_leave: !!fd.get('no_sandwich_leave'), managers_approve_leave: !!fd.get('managers_approve_leave'),
    work_days: wd.join(','), shots_per_10: n('shots_per_10'), shots_window: n('shots_window') || 10, idle_limit_min: n('idle_limit_min'), active_window_secs: n('active_window_secs') || 30, retention_days: n('retention_days'),
    blackout_apps: String(fd.get('blackout_apps') || '').split(',').map((x) => x.trim()).filter(Boolean),
    blackout_categories: Object.fromEntries(PRIVATE_KINDS.map(([k]) => [k, fd.get(`bo_${k}`) === 'on'])),
    employees_can_delete_shots: !!fd.get('employees_can_delete_shots'), team_visibility: ['everyone', 'team', 'off'].includes(fd.get('team_visibility')) ? fd.get('team_visibility') : 'everyone', require_latest_app: !!fd.get('require_latest_app'), capture_screens: fd.get('capture_screens') === 'all' ? 'all' : 'active', blur_shots: !!fd.get('blur_shots'), task_review_required: !!fd.get('task_review_required'), no_signal_min: n('no_signal_min'), stale_min: n('stale_min'),
  };
  btn.disabled = true;
  try {
    await put('/api/settings', body);
    form.querySelectorAll('[data-dirty]').forEach((el) => delete el.dataset.dirty);
    toast('Saved. Desktop apps pick it up when they next start a session.');
    S.refresh();
    return true;
  } catch (e) { err.textContent = errMsg(e); } finally { btn.disabled = false; }
};
actions.purge = async () => {
  if (!(await confirmBox({ title: 'Delete expired screenshots?', message: 'Screenshots older than the retention period are removed for good.', confirm: 'Delete', danger: true }))) return;
  try { const r = await post('/api/admin/purge'); toast(`${plural(r.purged, 'screenshot')} deleted`); S.refresh(); } catch (e) { toast(errMsg(e), true); }
};

// ---------------- audit log ----------------
const LABEL = {
  'user.created': 'Added a person', 'user.updated': 'Changed a person', 'user.tracking_on': 'Turned on time tracking for', 'team.created': 'Created a team', 'team.renamed': 'Renamed a team', 'team.deleted': 'Deleted a team',
  'project.created': 'Created a project', 'project.updated': 'Changed a project', 'settings.changed': 'Changed settings', 'screenshot.deleted': 'Deleted a screenshot', 'screenshots.purged': 'Deleted expired screenshots', 'screenshots.trimmed': 'Removed screenshots after a backdated pause',
  'timeoff.requested': 'Requested time off', 'timeoff.recorded': 'Recorded time off', 'timeoff.approved': 'Approved time off', 'timeoff.denied': 'Denied time off', 'timeoff.cancelled': 'Cancelled time off',
  'holiday.saved': 'Saved a holiday', 'holiday.removed': 'Removed a holiday', 'password.changed': 'Changed their password', 'policy.accepted': 'Accepted the monitoring policy',
  'time.manual_added': 'Added time by hand', 'time.deleted': 'Deleted a time entry', 'timer.lost': 'Timer closed after losing contact',
  'time.requested': 'Asked to add missing time', 'time.request_approved': 'Approved missing time', 'time.request_declined': 'Declined missing time',
  'login': 'Signed in', 'login.failed': 'Failed sign-in', 'logout.all': 'Signed out everywhere else', 'task.deleted': 'Deleted a task',
  'project.member_added': 'Added someone to a project', 'project.member_removed': 'Removed someone from a project', 'team.screenshots': 'Changed a team’s screenshots',
  'client.created': 'Added a client', 'client.changed': 'Changed a client', 'client.login': 'Client signed in', 'client.login_failed': 'Client sign-in failed',
  'client.person_added': 'Gave someone at a client a sign-in', 'client.person_changed': 'Changed a client’s sign-in', 'client.project_added': 'Shared a project with a client',
  'client.project_removed': 'Stopped sharing a project', 'client.project_fresh': 'Started a client project afresh', 'client.request': 'Answered a client request',
  'client.approval_asked': 'Asked a client to approve', 'client.approval_decided': 'Client decided on an approval', 'client.estimate_answered': 'Client answered an estimate',
  'client.meeting': 'Changed a client call', 'client.update_posted': 'Posted a client update',
  'hr.record': 'Changed an HR record', 'hr.pay': 'Changed someone’s pay', 'hr.step': 'Moved an HR step', 'hr.viewed': 'Opened an HR record',
  'hr.doc_added': 'Added an HR document', 'hr.doc_changed': 'Changed an HR document', 'hr.doc_opened': 'Opened an HR document', 'hr.doc_removed': 'Removed an HR document',
  'payroll.started': 'Started a payroll month', 'payroll.submitted': 'Sent payroll for approval', 'payroll.approved': 'Approved payroll', 'payroll.paid': 'Marked payroll paid',
  'payroll.reopened': 'Reopened payroll', 'payroll.removed': 'Removed a payroll draft', 'payroll.item_added': 'Added a payroll line', 'payroll.item_removed': 'Removed a payroll line', 'payroll.line_removed': 'Took a line off a payslip', 'payroll.line_restored': 'Put a payslip line back', 'payroll.person_left_off': 'Left someone off a month', 'payroll.person_back': 'Put someone back on a month', 'company.changed': 'Changed the company details', 'company.image': 'Uploaded a company picture', 'company.image_removed': 'Removed a company picture',
  'payroll.question': 'Asked about a payslip', 'payroll.answered': 'Answered a payslip question', 'payroll.slip_viewed': 'Opened a payslip', 'payroll.bank_sheet': 'Downloaded the bank sheet',
  'payroll.register': 'Downloaded the payroll register', 'payroll.rules': 'Changed payroll rules',
  'expense.sent': 'Sent an expense claim', 'expense.approved': 'Approved an expense', 'expense.declined': 'Declined an expense',
  'advance.asked': 'Asked for an advance', 'advance.approved': 'Approved an advance', 'advance.declined': 'Declined an advance',
  'team.announcement': 'Posted an announcement', 'team.boost': 'Boosted the team', 'team.boost_quiet': 'Changed who gets the boost show', 'team.chat_created': 'Started a chat', 'settings.idle_rules': 'Changed the idle rules',
  'user.fun_on': 'Turned on god mode for', 'user.fun_off': 'Turned off god mode for',
};
// anything not named above still reads as words, never as a code
const words = (a) => { const t = String(a).replace(/[._]/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const AUDIT_PAGE = 100;
// what kind of thing an entry is about, for the filters and the chip on each row
const AU_KINDS = [['money', 'Money'], ['privacy', 'Privacy'], ['settings', 'Settings'], ['time', 'Time'], ['people', 'People'], ['clients', 'Clients'], ['signin', 'Sign-ins']];
const kindOf = (a) => (/^screenshot|hr\.(viewed|doc_opened)|payroll\.slip_viewed/.test(a) ? 'privacy' : /^(payroll|expense|advance)|hr\.pay/.test(a) ? 'money' : /^(settings|company|holiday|team\.screenshots|policy)/.test(a) ? 'settings'
  : /^(time|timer|timeoff)/.test(a) ? 'time' : /^client/.test(a) ? 'clients' : /^(login|logout|password)/.test(a) ? 'signin' : /^(user|team|hr|project|task)/.test(a) ? 'people' : 'other');
// times stored in an entry's details read as "Sat, Oct 24, 3:00 PM", not as raw ISO stamps
const tidyDetail = (d, tz) => String(d || '').replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z/g, (iso) => { const day = new Date(Date.parse(iso) + tz * 60000).toISOString().slice(0, 10); return `${dayShort(day)}, ${tod(iso, tz)}`; });
const kindChip = (a) => { const k = kindOf(a), n = (AU_KINDS.find((x) => x[0] === k) || [k, 'Other'])[1]; return html`<span class="au-k k-${k}">${n}</span>`; };

export const auditPage = {
  title: 'Audit log',
  // 100 entries a page; "Show older" raises ?n= and the next pages are read with ?before=<id>
  async load(q) {
    const want = Math.min(5000, Math.max(AUDIT_PAGE, Number(q.get('n')) || AUDIT_PAGE));
    const usersP = get('/api/users?all=1');
    const rows = [];
    let more = false;
    while (rows.length < want) {
      const take = Math.min(499, want - rows.length);
      const page = await get(`/api/audit?limit=${take + 1}${rows.length ? `&before=${rows[rows.length - 1].id}` : ''}`);
      more = page.length > take;
      rows.push(...page.slice(0, take));
      if (!more) break;
    }
    return { rows, users: await usersP, more, want };
  },
  render({ rows: all, users, more, want }, q) {
    const name = (id) => (id == null ? '' : (users.find((u) => u.id === id) || {}).name || `#${id}`);
    const tz = S.settings.tz_offset_min;
    const dayOf = (iso) => new Date(Date.parse(iso) + tz * 60000).toISOString().slice(0, 10);
    const kind = q.get('kind') || '';
    const rows = kind ? all.filter((r) => kindOf(r.action) === kind) : all;
    const count = (k) => all.filter((r) => kindOf(r.action) === k).length;
    const today = dayOf(new Date(nowMs()).toISOString());
    let lastDay = null;
    const dayRow = (r) => { const d = dayOf(r.at); if (d === lastDay) return ''; lastDay = d; return html`<tr class="au-day"><th colspan="6">${d === today ? 'Today, ' : ''}${dayShort(d)}</th></tr>`; };
    const who = (r) => (r.actor_id ? html`<span class="au-who"><span class="avatar sm" style="background:${avColor(r.actor_id)}" aria-hidden="true">${initials(r.actor_name || '?')}</span>${r.actor_name}</span>` : html`<span class="au-who"><span class="avatar sm au-sys" aria-hidden="true">${icon('gear')}</span>${r.actor_name || 'System'}</span>`);
    return html`
      <div class="page-h"><div><h1>Audit log</h1><p class="sub">Who changed what, newest first. Deleted and opened screenshots are recorded here too.</p></div>
        <div class="seg au-kinds" role="group" aria-label="Show">${[['', 'Everything', all.length], ...AU_KINDS.map(([k, n]) => [k, n, count(k)])].filter(([k, , n]) => !k || n).map(([k, n, c]) => html`<button type="button" data-act="q" ${raw(qAttr('kind', k))} aria-pressed="${String(kind === k)}">${n}<span class="au-n">${c}</span></button>`)}</div></div>
      <section class="panel flush"><div class="body">${rows.length ? html`<div class="tbl-wrap"><table class="t stack au-t"><thead><tr><th>When</th><th>Who</th><th>What</th><th>About</th><th>Details</th><th>Kind</th></tr></thead><tbody>
        ${rows.map((r) => html`${dayRow(r)}<tr data-k="a${r.id}"><td class="num small nowrap">${tod(r.at, tz)}</td><td class="nowrap">${who(r)}</td><td><b>${LABEL[r.action] || words(r.action)}</b></td><td>${name(r.target_user_id)}</td><td class="au-d">${tidyDetail(r.detail, tz)}</td><td>${kindChip(r.action)}</td></tr>`)}</tbody></table></div>
        <div class="au-more"><span class="muted small">${more ? `Showing the latest ${rows.length}` : `${plural(rows.length, 'entry', 'entries')}, all of them`}</span>${more ? html`<button type="button" class="btn sm" data-act="q" ${raw(qAttr('n', String(want + AUDIT_PAGE)))}>Show ${AUDIT_PAGE} older</button>` : ''}</div>` : empty('Nothing recorded yet', '')}</div></section>`;
  },
};
