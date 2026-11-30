// Calendar links (server: routes/calendar.js): the owner's switch in Settings › Integrations, and
// "Your calendar" on a person's Profile with their private link for Google Calendar (or any calendar app).
import { html, raw, icon, esc } from '../util.js';
import { scopeLine } from './setscope.js';
import { get, post, put, del } from '../api.js';
import { S, actions, toast, errMsg, confirmBox } from '../ui.js';

const full = (u) => (/^https?:/.test(u) ? u : `${location.origin}${u}`);
const googleLink = (u) => `https://calendar.google.com/calendar/u/0/r?cid=${encodeURIComponent(full(u).replace(/^https?:/, 'webcal:'))}`;

// ---------- Settings › Integrations ----------
export function calBlock(s) {
  const c = s.cal_feed || {};
  const ck = (k, label, sub, on) => html`<label class="cal-ck"><input type="checkbox" name="${k}" ${on ? raw('checked') : ''}><span><b>${label}</b>${sub ? html`<small>${sub}</small>` : ''}</span></label>`;
  return html`<section class="panel sset" id="set-integrations" data-k="set-integrations"><header><div><h2>Google Calendar</h2><p>Lets each person put their Staffwarden schedule in their own Google Calendar (or Outlook, or Apple Calendar). Only the schedule: no hours worked, activity, screenshots or pay.</p>${scopeLine('integrations')}</div></header><div class="body">
    <form data-submit="save-cal" novalidate>
      <div class="srow tog"><div class="srow-t"><label for="cal-on">Calendar links</label><p>Off: every link stops working.</p></div><div class="srow-c"><label class="switch"><input type="checkbox" id="cal-on" name="on" ${c.on ? raw('checked') : ''}><span></span></label></div></div>
      <div class="cal-what">
        ${ck('shifts', 'Their shifts', 'Start and end, with the break in the note. Night shifts run across midnight.', c.shifts !== false)}
        ${ck('leave', 'Approved time off and public holidays', '', c.leave !== false)}
        ${ck('calls', 'Calls booked with clients', 'From Projects, with the call link', c.calls !== false)}
        ${ck('tasks', 'Task due dates', '', !!c.tasks)}
        ${ck('team', 'Managers also get a team calendar', 'Who is off and holidays for the people they manage. No hours, no activity.', c.team !== false)}
      </div>
      <p class="err sx-ferr" data-err></p><div class="ts-save"><button class="btn primary" type="submit">Save</button></div>
    </form></div></section>`;
}
// what shows under the switch follows the switch on screen (css :has), so a live refresh of the page
// can't flip it back while someone is changing it
actions['save-cal'] = async (form) => {
  const b = {}; for (const k of ['on', 'shifts', 'leave', 'calls', 'tasks', 'team']) b[k] = !!form.querySelector(`[name=${k}]`).checked;
  try { await put('/api/settings', { cal_feed: b }); form.querySelectorAll('[data-dirty]').forEach((x) => delete x.dataset.dirty); S.settings = await get('/api/settings'); toast(b.on ? 'Calendar links are on. Each person makes theirs on their Profile.' : 'Calendar links are off, and every link stops working'); S.refresh(); return true; }
  catch (e) { const er = form.querySelector('[data-err]'); if (er) er.textContent = errMsg(e); else toast(errMsg(e), true); }
};

// ---------- Profile › Your calendar ----------
export async function loadCal() { try { return await get('/api/me/calendar'); } catch { return null; } }
export function yourCalendar(c) {
  if (!c || !c.on) return '';
  const what = [c.what.shifts && 'your shifts', c.what.leave && 'time off and holidays', c.what.calls && 'client calls', c.what.tasks && 'task due dates'].filter(Boolean);
  const link = (kind, d, title, sub) => html`<div class="cal-l">
    <div class="cal-lh"><b>${title}</b><span class="muted small">${sub}</span></div>
    ${d ? html`<div class="cal-url"><code>${full(d.url)}</code><button type="button" class="btn sm" data-act="cal-copy" data-url="${full(d.url)}">${icon('clip')}Copy</button></div>
      <div class="cal-btns"><a class="btn sm primary" href="${googleLink(d.url)}" target="_blank" rel="noopener">${icon('cal')}Add to Google Calendar</a><button type="button" class="btn sm" data-act="cal-new" data-kind="${kind}">Make a new link</button><button type="button" class="btn sm" data-act="cal-off" data-kind="${kind}">Turn it off</button></div>
      <p class="muted small">${d.last_read_at ? 'Your calendar app is reading it.' : 'Not read by a calendar app yet.'} Google checks it every few hours on its own schedule, so a change can take a while to show.</p>`
    : html`<div class="cal-btns"><button type="button" class="btn primary sm" data-act="cal-new" data-kind="${kind}">${icon('cal')}Make my link</button></div>`}
  </div>`;
  return html`<section class="panel cal-card" id="calendar"><header><h2>Your calendar</h2><span class="muted small">In Google Calendar, Outlook or Apple Calendar</span></header><div class="body">
    <p class="cal-lead">A private link with ${what.join(', ').replace(/, ([^,]*)$/, ' and $1')}. Anyone with the link can see your schedule, so keep it to yourself; a new link turns the old one off.</p>
    ${link('me', c.me, c.name, 'Read-only, updated by Staffwarden')}
    ${c.team_on ? link('team', c.team, 'Team calendar: who’s off', 'For the people you manage') : ''}
  </div></section>`;
}
actions['cal-copy'] = async (el) => { try { await navigator.clipboard.writeText(el.dataset.url); toast('Link copied'); } catch { toast('Select the link and copy it', true); } };
actions['cal-new'] = async (el) => {
  const had = !!el.closest('.cal-l').querySelector('code');
  if (had && !(await confirmBox({ title: 'Make a new link?', message: 'The old link stops working. Calendars subscribed to it stop updating until you add the new one.', confirm: 'Make a new link' }))) return;
  el.disabled = true;
  try { await post('/api/me/calendar', { kind: el.dataset.kind }); toast(had ? 'New link made. Add it to your calendar again.' : 'Your link is ready'); S.refresh(); }
  catch (e) { toast(errMsg(e), true); el.disabled = false; }
};
actions['cal-off'] = async (el) => {
  if (!(await confirmBox({ title: 'Turn off this link?', message: 'Calendars subscribed to it stop updating. You can make a new link any time.', confirm: 'Turn it off', danger: true }))) return;
  try { await del(`/api/me/calendar?kind=${el.dataset.kind}`); toast('The link is off'); S.refresh(); } catch (e) { toast(errMsg(e), true); }
};
export { esc };
