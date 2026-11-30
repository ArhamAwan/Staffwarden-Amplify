import { html, raw, esc, icon, dayShort, dayMD, dayLong, plural, addDays, dow, dur, timeOf } from '../util.js';
import { get, post, put, patch, del, qs } from '../api.js';
import { S, actions, tag, avatar, empty, openModal, confirmBox, toast, errMsg } from '../ui.js';
import { myToday } from '../parts.js';

// Work locations and remote work. Two pages:
//   Remote work     (everyone): where you stand right now, asking to work remotely, answering requests,
//                               and who is remote this week.
//   Work locations  (the owner): the places people work, and what happens when someone is away from them.
// Location is only checked while a timer runs, and only "inside" or "outside" is kept, never a place.

const isOwner = () => S.me.role === 'owner';
const decides = () => isOwner() || S.me.role === 'manager' || !!S.me.hr;
const first = (n) => String(n || '').split(' ')[0];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PRIVACY = 'Your location is checked only while your timer runs. Staffwarden keeps inside or outside, never where you are.';
// "Thu 26 Nov, Fri 27 Nov and Mon 30 Nov", or a range when the days run on from each other
const daysText = (days) => {
  if (!days.length) return '';
  if (days.length === 1) return dayShort(days[0]);
  if (days.every((d, i) => i === 0 || addDays(days[i - 1], 1) === d)) return `${dayMD(days[0])} to ${dayMD(days[days.length - 1])}`;
  return `${days.slice(0, -1).map(dayMD).join(', ')} and ${dayMD(days[days.length - 1])}`;
};
const clock = (iso) => timeOf(iso);
const STATUS = { pending: 'Waiting', approved: 'Approved', denied: 'Declined', cancelled: 'Cancelled' };

// ---------- where I stand right now ----------
function nowCard(st) {
  const block = st.mode === 'block';
  const v = {
    inside: ['in', `You’re at ${st.place}`, st.via === 'check' ? 'Confirmed from this browser. That lasts for this shift.' : 'You’re on the office network, so your timer starts as usual.'],
    outside: ['out', 'You’re not at a work location', block ? 'Your timer can’t start here. If you’re working from somewhere else today, ask to work remotely: you can start as soon as the request is sent.' : 'Your timer still starts here. The time is marked Outside for your manager.'],
    waiting: ['wait', 'Your remote request is waiting for an answer', 'You can start your timer now. The time is marked Waiting until someone answers; if it’s declined, it’s marked Outside.'],
    remote_day: ['rem', 'You’re working remotely today', `${st.by ? `Approved by ${st.by}. ` : ''}Your location isn’t checked today. It’s checked again on your next working day without remote work.`],
    remote_worker: ['rem', 'You work remotely', 'Your location is never checked. Your timer starts anywhere.'],
  }[st.state];
  if (!v) return '';
  const marks = [st.outside_secs ? `${dur(st.outside_secs)} marked Outside today` : '', st.waiting_secs ? `${dur(st.waiting_secs)} marked Waiting today` : ''].filter(Boolean).join(' · ');
  return html`<section class="gf-now ${v[0]}" aria-label="Where you are right now">
    <span class="gf-pin" aria-hidden="true">${icon('pin')}</span>
    <div class="gf-now-t"><span class="gf-kick">Right now</span><h2>${v[1]}</h2><p>${v[2]}</p>${marks ? html`<p class="gf-marks">${marks}</p>` : ''}</div>
    <div class="gf-now-a">
      ${st.state === 'outside' ? html`<button class="btn primary" data-act="new-remote">Request remote work</button>` : ''}
      ${(st.state === 'outside' || st.state === 'waiting') && st.can_check ? html`<button class="btn" data-act="gf-here">I’m at the office</button>` : ''}
    </div>
    <p class="gf-priv">${PRIVACY}</p></section>`;
}

// ---------- requests waiting for me ----------
// More than three requests: compact rows with the decision on the row, 8 then the rest, and one button for all
const rwUI = { n: 8, all: 10 };
actions['remote-allmore'] = () => { rwUI.all += 10; S.refresh(); };
function askRows(mine) {
  const shown = mine.slice(0, rwUI.n);
  return html`<section class="panel flush gf-rows" aria-label="Requests waiting for your answer"><header><h2>Waiting for your answer <span class="gf-n">${mine.length}</span></h2><button type="button" class="btn sm primary" data-act="remote-all">Approve all ${mine.length}</button></header>
    <ul class="rq-rows">${shown.map((r) => html`<li data-k="a${r.id}">${avatar({ id: r.user_id, name: r.user_name })}<span class="rq-rt"><b>${r.user_name}</b><small>${[r.place, daysText(r.days), r.reason].filter(Boolean).join(' · ')}</small></span>
      <span class="rq-ra"><button class="btn sm" data-act="remote-decide" data-id="${r.id}" data-who="${r.user_name}" data-days="${daysText(r.days)}">Decline</button><button class="btn sm primary" data-act="remote-decide" data-approve="1" data-id="${r.id}" data-who="${r.user_name}" data-days="${daysText(r.days)}">Approve</button></span></li>`)}</ul>
    ${mine.length > shown.length ? html`<div class="lst-more"><span class="muted small">${shown.length} of ${mine.length}</span><button type="button" class="btn sm" data-act="remote-more">Show ${mine.length - shown.length} more</button></div>` : ''}</section>`;
}
actions['remote-more'] = () => { rwUI.n = 1e6; S.refresh(); };
actions['remote-all'] = async (el) => {
  const ids = [...document.querySelectorAll('.gf-rows [data-act="remote-decide"][data-approve]')].map((b) => b.dataset.id);
  const n = Number((el.textContent.match(/\d+/) || [ids.length])[0]);
  if (!(await confirmBox({ title: `Approve all ${n} requests?`, message: 'Everyone is told. Their location isn’t checked on the days they asked for.', confirm: `Approve all ${n}` }))) return;
  el.disabled = true;
  try { const list = await get('/api/remote'); const all = (list.requests || list).filter((r) => r.can_decide && r.status === 'pending'); for (const r of all) await post(`/api/remote/${r.id}/decision`, { approve: true, note: null }); toast(`Approved ${all.length}. Everyone gets a notification`); }
  catch (e) { toast(errMsg(e), true); }
  S.refresh();
};
function askCard(r) {
  const m = r.months[0] || {}, used = m.cap ? `${m.others + m.asked} of ${m.cap}` : `${m.others + m.asked}`;
  return html`<article class="gf-ask" data-k="a${r.id}">
    <header><span class="person">${avatar({ id: r.user_id, name: r.user_name })}<span><b>${r.user_name}</b><span>Asked ${dayShort(r.created_at.slice(0, 10))} at ${clock(r.created_at)}</span></span></span>${tag('pending', 'Needs your answer')}</header>
    <dl class="gf-facts"><div><dt>Wants to work remotely on</dt><dd>${daysText(r.days)}</dd></div>${r.place ? html`<div><dt>Working from</dt><dd>${r.place}</dd></div>` : ''}<div><dt>Remote days in ${m.name || 'that month'}, with this</dt><dd>${used}${r.over_cap ? html` <span class="gf-over">over the allowance</span>` : ''}</dd></div></dl>
    <div class="gf-why"><span>${first(r.user_name)}’s reason</span><p>${r.reason}</p></div>
    ${r.working_since ? html`<p class="lv-msg warn"><b>${first(r.user_name)} is already working.</b> Their timer started away from a work location at ${clock(r.working_since)}, and that time is marked Waiting until you answer.</p>` : ''}
    <footer><p>If you approve, ${first(r.user_name)}’s location isn’t checked on ${r.days.length === 1 ? 'that day' : 'those days'}. It’s checked again afterwards, by itself.</p>
      <div><button class="btn" data-act="remote-decide" data-id="${r.id}" data-who="${r.user_name}" data-days="${daysText(r.days)}">Decline</button><button class="btn primary" data-act="remote-decide" data-approve="1" data-id="${r.id}" data-who="${r.user_name}" data-days="${daysText(r.days)}">Approve</button></div></footer>
  </article>`;
}

// ---------- who is where this week ----------
function weekGrid(w) {
  if (w.people.length < 2 && !Object.keys((w.people[0] || {}).days || {}).length && !(w.people[0] || {}).remote_worker) return '';
  const cell = (p, d) => {
    if (!p.work_days.includes(dow(d))) return html`<td class="off"><span>Off</span></td>`;
    if (p.remote_worker || p.days[d] === 'remote') return html`<td class="rem"><span>Remote</span></td>`;
    if (p.days[d] === 'asked') return html`<td class="ask"><span>Asked</span></td>`;
    return html`<td class="ofc"><span>Office</span></td>`;
  };
  return html`<section class="panel flush gf-week"><header><h2>Who is where this week</h2><span class="muted small">${dayMD(w.from)} to ${dayMD(w.to)} · Remote means location isn’t checked that day</span></header>
    <div class="body"><div class="tbl-wrap"><table class="gf-grid"><thead><tr><th scope="col" class="who">Person</th>${w.days.map((d) => html`<th scope="col" class="${d === w.today ? 'now' : ''}">${d === w.today ? 'Today' : WD[dow(d)]}<small>${Number(d.slice(8))}</small></th>`)}</tr></thead>
      <tbody>${w.people.map((p) => html`<tr data-k="w${p.user_id}"><th scope="row">${p.name}${p.user_id === S.me.id ? html` <small>you</small>` : ''}</th>${w.days.map((d) => cell(p, d))}</tr>`)}</tbody></table></div></div></section>`;
}

// ---------- today, for the people who manage others ----------
const NOW = { inside: ['approved', 'At a work location'], outside: ['late', 'Outside'], waiting: ['pending', 'Waiting for an answer'], remote_day: ['leave', 'Remote today'], remote_worker: ['leave', 'Remote worker'], unknown: ['idle', 'Timer on, not seen yet'], not_working: ['idle', 'Not working now'] };
function todayPanel(list) {
  if (!list || !list.length) return '';
  return html`<section class="panel flush"><header><h2>Your people today</h2><span class="muted small">Someone who works remotely all the time is never checked</span></header>
    <div class="body"><div class="tbl-wrap"><table class="t stack"><thead><tr><th>Person</th><th>Right now</th><th>Marked today</th><th class="r">Works remotely</th></tr></thead><tbody>
      ${list.map((p) => { const s = NOW[p.state] || NOW.not_working; const mine = !p.can_change;
        return html`<tr data-k="t${p.user_id}"><td><b>${p.name}</b></td><td>${tag(s[0], p.state === 'inside' && p.place ? `At ${p.place}` : s[1])}${p.state === 'inside' && p.via === 'check' ? html` <span class="small muted">confirmed from a browser</span>` : ''}${p.state === 'remote_day' && p.by ? html` <span class="small muted">approved by ${p.by}</span>` : ''}</td>
          <td class="num">${p.outside_secs || p.waiting_secs ? [p.outside_secs ? `${dur(p.outside_secs)} outside` : '', p.waiting_secs ? `${dur(p.waiting_secs)} waiting` : ''].filter(Boolean).join(', ') : html`<span class="muted">Nothing</span>`}</td>
          <td class="r">${mine ? html`<span class="small muted">${p.remote_worker ? 'Yes' : 'No'}</span>` : html`<label class="gf-sw"><span>${p.remote_worker ? 'Yes' : 'No'}</span><span class="switch"><input type="checkbox" data-act="remote-worker" data-id="${p.user_id}" data-who="${p.name}" aria-label="${p.name} works remotely" ${p.remote_worker ? raw('checked') : ''}><span></span></span></label>`}</td></tr>`; })}
    </tbody></table></div></div></section>`;
}

function reqTable(reqs, all) {
  if (!reqs.length) return empty('No requests yet', all ? 'Requests from your people appear here.' : 'When you ask to work remotely, the request and its answer show here.');
  return html`<div class="tbl-wrap"><table class="t stack"><thead><tr>${all ? html`<th>Person</th>` : ''}<th>Days</th><th>From</th><th>Status</th><th>Reason</th><th></th></tr></thead><tbody>
    ${reqs.map((r) => html`<tr data-k="q${r.id}">${all ? html`<td><b>${r.user_name}</b></td>` : ''}<td class="num">${daysText(r.days)}</td><td>${r.place || html`<span class="muted">Not said</span>`}</td>
      <td>${tag(r.status, STATUS[r.status])}${r.status === 'cancelled' && r.cancelled_by ? html` <span class="small muted">by ${r.cancelled_by_id === S.me.id ? 'you' : r.cancelled_by_id === r.user_id ? 'them' : r.cancelled_by}</span>` : r.decided_by ? html` <span class="small muted">by ${r.decided_by_id === S.me.id ? 'you' : r.decided_by}</span>` : ''}</td>
      <td class="muted small">${r.reason}${r.decision_note ? html`<br><i>Reply: ${r.decision_note}</i>` : ''}${r.cancel_note ? html`<br><i>Why it was cancelled: ${r.cancel_note}</i>` : ''}</td>
      <td class="r nowrap">${r.can_decide ? html`<button class="btn sm primary" data-act="remote-decide" data-approve="1" data-id="${r.id}" data-who="${r.user_name}" data-days="${daysText(r.days)}">Approve</button> <button class="btn sm" data-act="remote-decide" data-id="${r.id}" data-who="${r.user_name}" data-days="${daysText(r.days)}">Decline</button> ` : ''}${r.can_cancel ? html`<button class="btn sm danger" data-act="remote-cancel" data-id="${r.id}" data-mine="${r.user_id === S.me.id ? '1' : ''}" data-who="${r.user_name}" data-days="${daysText(r.days)}">Cancel</button>` : ''}</td></tr>`)}
  </tbody></table></div>`;
}

export const remotePage = {
  title: 'Remote work',
  async load() {
    const [st, reqs, week, people] = await Promise.all([get('/api/geofence/status'), get('/api/remote'), get('/api/remote/week'), S.me.role === 'owner' || S.me.role === 'manager' ? get('/api/geofence/today') : null]);
    return { st, reqs, week, people };
  },
  render({ st, reqs, week, people }) {
    const off = st.mode === 'off', mine = reqs.filter((r) => r.can_decide), rest = reqs.filter((r) => !r.can_decide);
    const sub = off ? 'Location isn’t checked here, so timers start anywhere' : decides() ? 'Answer requests, and see who is working from where' : 'Ask to work from somewhere else. On approved days your location isn’t checked';
    return html`
      <div class="page-h"><div><h1>Remote work</h1><p class="sub">${sub}</p></div>
        <div class="tools">${off || st.remote_worker || st.state === 'outside' ? '' : html`<button class="btn primary" data-act="new-remote">${decides() ? 'Record or request remote work' : 'Request remote work'}</button>`}</div></div>
      ${off ? html`<section class="gf-now none"><span class="gf-pin" aria-hidden="true">${icon('pin')}</span><div class="gf-now-t"><span class="gf-kick">Right now</span><h2>Nobody’s location is checked</h2><p>${isOwner() ? 'Timers start anywhere. To have timers run only at the office, add a work location and choose what happens outside it.' : 'Your timer starts anywhere, so there is nothing to ask for.'}</p></div>${isOwner() ? html`<div class="gf-now-a"><a class="btn primary" href="#/locations">Set up work locations</a></div>` : ''}</section>` : nowCard(st)}
      ${mine.length ? (mine.length > 3 ? askRows(mine) : html`<section class="gf-asks" aria-label="Requests waiting for your answer"><h2>Waiting for your answer <span class="gf-n">${mine.length}</span></h2>${mine.map(askCard)}</section>`) : ''}
      ${off ? '' : weekGrid(week)}
      ${off ? '' : todayPanel(people)}
      ${off && !reqs.length ? '' : html`<section class="panel flush"><header><h2>${decides() ? 'All requests' : 'Your requests'}</h2><span class="muted small">Every answer shows who gave it</span></header><div class="body">${reqTable(rest.slice(0, rwUI.all), decides())}${rest.length > rwUI.all ? html`<div class="lst-more"><span class="muted small">${rwUI.all} of ${rest.length}</span><button class="btn sm" type="button" data-act="remote-allmore">Show ${Math.min(10, rest.length - rwUI.all)} more</button></div>` : ''}</div></section>`}`;
  },
};

// ---------- asking ----------
const PLACES = ['Home', 'Travelling', 'A client’s office'];
// the next working days, from today
function comingDays(n = 10) {
  const wd = String(S.me.work_days || S.settings.work_days || '1,2,3,4,5').split(',').map(Number), out = [];
  for (let d = myToday(), i = 0; out.length < n && i < 40; d = addDays(d, 1), i++) if (wd.includes(dow(d))) out.push(d);
  return out;
}
actions['new-remote'] = async () => {
  const today = myToday(), days = comingDays();
  let people = [];
  if (decides()) { try { people = (await get('/api/geofence/today')).filter((p) => p.user_id !== S.me.id && !p.remote_worker); } catch { /* HR without a team: only their own */ } }
  const m = openModal({
    title: 'Request remote work', submit: 'Send request', wide: true,
    sub: 'On approved days location isn’t checked, so the timer starts anywhere. Nothing needs switching back afterwards.',
    body: html`${people.length ? html`<div class="field"><label class="f" for="rw-u">Who is it for?</label><select id="rw-u" name="user_id"><option value="">Me</option>${people.map((p) => html`<option value="${p.user_id}">${p.name}</option>`)}</select></div>` : ''}
      <fieldset class="gf-days"><legend class="f">1. Which days?</legend>
        <div class="gf-quick"><button type="button" class="chipbtn" data-rw-pick="today">Today only</button><button type="button" class="chipbtn" data-rw-pick="week">Rest of this week</button><button type="button" class="chipbtn" data-rw-pick="none">Clear</button></div>
        <div class="gf-chips">${days.map((d, i) => html`<label class="gf-day"><input type="checkbox" name="days" value="${d}" ${i === 0 ? raw('checked') : ''}><span><small>${d === today ? 'Today' : WD[dow(d)]}</small><b>${dayMD(d)}</b></span></label>`)}</div>
        <p class="gf-count" data-rw-count role="status" aria-live="polite"></p></fieldset>
      <div class="field"><label class="f" for="rw-r">2. Why? <span class="gf-hint">Whoever answers needs a reason to decide.</span></label><textarea id="rw-r" name="reason" maxlength="500" rows="3" placeholder="For example: I have a delivery at home on Thursday"></textarea></div>
      <fieldset class="gf-places"><legend class="f">3. Working from</legend>${PLACES.map((p, i) => html`<label class="gf-place"><input type="radio" name="place" value="${p}" ${i === 0 ? raw('checked') : ''}><span>${p}</span></label>`)}</fieldset>
      <div class="gf-effects" data-rw-check role="status" aria-live="polite"></div>`,
    onSubmit: async (fd) => {
      const picked = fd.getAll('days');
      if (!picked.length) throw new Error('Pick at least one day');
      if (String(fd.get('reason') || '').trim().length < 3) { f.querySelector('#rw-r').focus(); throw new Error('Add a reason, so whoever answers can decide'); }
      const r = await post('/api/remote', { user_id: fd.get('user_id') ? Number(fd.get('user_id')) : undefined, days: picked, reason: fd.get('reason'), place: fd.get('place') || null });
      toast(r.status === 'approved' ? 'Remote work recorded' : r.includes_today ? 'Sent. You can start your timer now' : 'Sent for an answer'); S.refresh();
    },
  });
  const f = m.form, box = f.querySelector('[data-rw-check]'), count = f.querySelector('[data-rw-count]'), sub = f.querySelector('button[type="submit"]');
  let seq = 0;
  const check = async () => {
    const n = ++seq, picked = [...f.querySelectorAll('input[name=days]:checked')].map((x) => x.value), forMe = !f.user_id || !f.user_id.value;
    count.textContent = picked.length ? `${plural(picked.length, 'day')} picked: ${daysText(picked)}` : 'No days picked yet. Tap the days you need.';
    sub.textContent = forMe ? 'Send request' : 'Record remote work';
    if (!picked.length) { box.innerHTML = ''; sub.disabled = true; return; }
    let w;
    try { w = await post('/api/remote/check', { user_id: forMe ? undefined : Number(f.user_id.value), days: picked }); } catch (e) { if (n === seq) { box.innerHTML = `<p class="lv-msg bad">${esc(errMsg(e))}</p>`; sub.disabled = true; } return; }
    if (n !== seq) return;
    const who = forMe ? 'Your' : 'Their', parts = [];
    const refused = forMe && w.refused && w.refused.length ? `${w.refused[0].by || 'Someone'} already declined remote work for ${daysText(w.refused.map((x) => x.day))}. Talk to them if something has changed; they can record it for you.` : '';
    if (w.problem || refused) parts.push(`<p class="lv-msg bad">${esc(w.problem || refused)}</p>`);
    else {
      parts.push(`<h3>${forMe ? 'If this is approved' : 'What this does'}</h3><ul><li>${who} location isn’t checked on ${esc(daysText(w.days))}.</li><li>It’s checked again from ${esc(dayLong(w.checked_again))}, by itself.</li><li>Screenshots, activity and shift hours stay exactly as they are.</li><li>The team sees ${forMe ? 'you' : 'them'} as Remote on ${w.days.length === 1 ? 'that day' : 'those days'}.</li></ul>`);
      if (w.skipped.length) parts.push(`<p class="lv-msg">${esc(daysText(w.skipped))} ${w.skipped.length === 1 ? 'is a day off, so it isn’t' : 'are days off, so they aren’t'} included.</p>`);
      if (forMe && w.includes_today) parts.push('<p class="lv-msg">Today is one of the days: you can start your timer as soon as this is sent. That time is marked Waiting until someone answers.</p>');
      for (const mo of w.months) parts.push(mo.over ? `<p class="lv-msg warn"><b>This goes over the ${mo.cap} remote days for ${esc(mo.name)}</b> (${mo.used} used or asked for, ${mo.asked} in this request). It can still be sent, and whoever answers will see that.</p>`
        : mo.cap ? `<p class="gf-allow">${esc(mo.name)}: ${mo.used} of ${mo.cap} remote days used or asked for, ${mo.asked} more in this request.</p>` : '');
    }
    box.innerHTML = parts.join('');
    sub.disabled = !!w.problem || !!refused;
  };
  f.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rw-pick]'); if (!b) return;
    const boxes = [...f.querySelectorAll('input[name=days]')], k = b.dataset.rwPick, sat = addDays(today, 6 - dow(today));
    boxes.forEach((x, i) => { x.checked = k === 'today' ? i === 0 : k === 'week' ? x.value <= sat : false; });
    check();
  });
  f.addEventListener('change', check);
  check();
};

actions['remote-decide'] = (el) => {
  const approve = !!el.dataset.approve, id = el.dataset.id, who = first(el.dataset.who);
  openModal({
    title: `${approve ? 'Approve' : 'Decline'} ${el.dataset.who}’s remote work?`, sub: el.dataset.days, submit: approve ? 'Approve' : 'Decline request', cancel: 'Go back', danger: !approve,
    body: approve ? html`<p class="lv-msg">${who}’s location won’t be checked on ${el.dataset.days.includes(' ') && /,| to | and /.test(el.dataset.days) ? 'those days' : 'that day'}. Anything marked Waiting is cleared.</p><div class="field"><label class="f" for="rd-n">Reply (optional)</label><textarea id="rd-n" name="note" maxlength="500"></textarea></div>`
      : html`<div class="field"><label class="f" for="rd-n">Why are you declining? <span class="gf-hint">${who} sees this, so they know what to do next.</span></label><textarea id="rd-n" name="note" maxlength="500" required placeholder="For example: we need everyone in for the client visit"></textarea></div>`,
    onSubmit: async (fd) => {
      const note = String(fd.get('note') || '').trim();
      if (!approve && note.length < 3) throw new Error(`Say why, so ${who} knows what to do next`);
      await post(`/api/remote/${id}/decision`, { approve, note: note || null });
      toast(approve ? `Approved. ${who} gets a notification` : `Declined. ${who} sees your reason`); S.refresh();
    },
  });
};
actions['remote-cancel'] = async (el) => {
  if (el.dataset.mine) {
    if (!(await confirmBox({ title: 'Cancel this remote work?', message: `${el.dataset.days}. Today and the days still to come go back to being checked.`, confirm: 'Cancel remote work', cancel: 'Keep it', danger: true }))) return;
    try { await del(`/api/remote/${el.dataset.id}`); toast('Cancelled'); S.refresh(); } catch (e) { toast(errMsg(e), true); }
    return;
  }
  openModal({
    title: `Cancel ${el.dataset.who}’s remote work?`, sub: `${el.dataset.days}. Today and the days still to come go back to being checked.`, submit: 'Cancel remote work', cancel: 'Keep it', danger: true,
    body: html`<div class="field"><label class="f" for="rc-r">Why? <span class="gf-hint">They see this.</span></label><textarea id="rc-r" name="reason" maxlength="500" placeholder="For example: the team day moved to Tuesday"></textarea></div>`,
    onSubmit: async (fd) => {
      const reason = String(fd.get('reason') || '').trim();
      if (reason.length < 3) throw new Error('Give a reason; they see it');
      await del(`/api/remote/${el.dataset.id}${qs({ reason })}`); toast(`Cancelled. ${first(el.dataset.who)} gets a notification`); S.refresh();
    },
  });
};
actions['remote-worker'] = async (el) => {
  const on = el.checked, who = el.dataset.who;
  if (!(await confirmBox({ title: on ? `${who} works remotely?` : `${who} works from a work location again?`, message: on ? `${first(who)}’s location will never be checked, and their timer starts anywhere. They are told.` : `${first(who)}’s location will be checked while their timer runs. They are told.`, confirm: on ? 'Yes, never check' : 'Yes, check again' }))) { el.checked = !on; return; }
  try { await put('/api/geofence/remote-worker', { user_id: Number(el.dataset.id), remote: on }); toast(on ? `${first(who)} is never checked now` : `${first(who)} is checked again`); S.refresh(); }
  catch (e) { el.checked = !on; toast(errMsg(e), true); }
};

// "I'm at the office": the browser says where it is, once; the server answers inside or not and keeps only that
const whereAmI = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) { reject(new Error('This browser can’t share a location. Try from your phone.')); return; }
  navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
    (e) => reject(new Error(e.code === 1 ? 'Location is switched off for Staffwarden in this browser. Allow it (the padlock next to the address), then try again.' : 'Your device couldn’t work out where it is. Turn on Wi-Fi or try from your phone.')),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
});
actions['gf-here'] = async (el) => {
  const label = el.textContent; el.disabled = true; el.textContent = 'Checking where you are…';
  try {
    const r = await post('/api/geofence/check', await whereAmI());
    if (r.inside) toast(`You’re at ${r.place}. Your timer can start`);
    else if (await confirmBox({ title: 'You’re not at a work location', message: `Your device puts you about ${r.away_m >= 1000 ? `${Math.round(r.away_m / 100) / 10} km` : `${r.away_m} m`} outside ${r.place}. If you’re working from somewhere else today, ask to work remotely.`, confirm: 'Request remote work', cancel: 'Close' })) { actions['new-remote'](); return; }
    S.refresh();
  } catch (e) { toast(errMsg(e), true); } finally { el.disabled = false; el.textContent = label; }
};

// =====================================================================================================
// Work locations (the owner)
// =====================================================================================================
const MODES = [
  ['block', 'Stop the timer from starting', 'The timer starts only at a work location. Someone already working who leaves is not stopped by surprise: after the time below, that time is marked Outside and their manager is told.'],
  ['flag', 'Let it run, and mark the time', 'The timer starts anywhere. Time away from a work location still counts, and is marked Outside for managers.'],
  ['off', 'Don’t check location', 'Timers start anywhere and nobody’s location is checked.'],
];
const radiusHint = (r) => (r < 100 ? 'Tight: phones and laptops are often 50 m off, so people at their desks may read as outside.' : r > 500 ? 'Wide: this takes in the streets around the building.' : 'Good for one building and its car park.');

function locCard(l, d) {
  const here = d.my_network && l.networks.some((n) => n.net === d.my_network);
  return html`<article class="gf-loc" data-k="l${l.id}">
    <header><div><h3>${l.name}</h3>${l.address ? html`<p>${l.address}</p>` : ''}</div><div class="gf-loc-a"><button class="btn sm" data-act="loc-edit" data-id="${l.id}">Edit</button><button class="btn sm danger" data-act="loc-del" data-id="${l.id}" data-name="${l.name}">Remove</button></div></header>
    <div class="gf-two">
      <div class="gf-part"><h4>Office network</h4><p class="gf-help">Anyone whose computer is on this network counts as here. Nothing to install or allow.</p>
        ${l.networks.length ? html`<ul class="gf-nets">${l.networks.map((n) => html`<li><span><b class="num">${n.net}</b>${n.label ? html`<small>${n.label}</small>` : ''}</span><button class="gf-x" data-act="net-del" data-id="${l.id}" data-net="${n.net}" aria-label="Remove the network ${n.net}">${raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>')}</button></li>`)}</ul>` : html`<p class="gf-none">No network yet.</p>`}
        ${here ? html`<p class="gf-ok">${icon('check')}You’re on this network now</p>` : ''}
        <div class="gf-btns">${!here && d.my_network && !d.my_network_known ? html`<button class="btn sm primary" data-act="net-mine" data-id="${l.id}">Add the network I’m on now</button>` : ''}<button class="btn sm" data-act="net-add" data-id="${l.id}" data-name="${l.name}">Type an address</button></div></div>
      <div class="gf-part"><h4>Pin and fence</h4><p class="gf-help">For “I’m at the office” from a phone or browser, when someone is on a different network.</p>
        ${l.has_pin ? html`<div class="gf-fence"><span class="gf-ring" aria-hidden="true"><i></i></span><div><b class="num">${l.radius_m} m around the pin</b><span class="num">${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}</span><a href="https://www.google.com/maps?q=${l.lat},${l.lng}" target="_blank" rel="noopener noreferrer">Check the pin on a map${icon('ext')}</a></div></div>`
          : html`<p class="gf-none">No pin yet, so that check isn’t offered for this location.</p><div class="gf-btns"><button class="btn sm" data-act="loc-edit" data-id="${l.id}">Add a pin</button></div>`}</div>
    </div></article>`;
}

export const locationsPage = {
  title: 'Work locations',
  async load() { const [d, st] = await Promise.all([get('/api/geofence/locations'), get('/api/geofence/status')]); locationsPage.data = d; return { d, st }; },
  render({ d, st }) {
    const ready = d.locations.some((l) => l.has_pin || l.has_network), mode = d.mode;
    return html`
      <div class="page-h"><div><h1>Work locations</h1><p class="sub">Where people work, and what happens away from it. Location is checked only while a timer runs; inside or outside is kept, never where someone was</p></div></div>
      ${d.suggestions && d.suggestions.length && d.locations.length ? html`<section class="gf-tip" role="status"><div><b>${d.suggestions[0].people} people are outside from the same network (${d.suggestions[0].net})</b><p>If that’s the office, its internet address has probably changed. Add it so they count as inside.</p></div><button class="btn primary" data-act="net-suggest" data-net="${d.suggestions[0].net}">Add it to ${d.locations[0].name}</button></section>` : ''}
      ${d.network_hidden ? html`<p class="lv-msg warn gf-cdn"><b>Office networks can’t be used yet.</b> Staffwarden is seeing Cloudflare’s address instead of each person’s own. Ask whoever runs the server to pass on visitors’ addresses; until then, use a pin and “I’m at the office”.</p>` : ''}
      <section class="panel"><header><h2>1. Where people work</h2><button class="btn primary" data-act="loc-new">${raw('+')} Add a location</button></header>
        <div class="body">${d.locations.length ? d.locations.map((l) => locCard(l, d)) : empty('No work locations yet', 'Add the office first. The quickest way is to do it while you’re there: Staffwarden picks up the office network by itself.')}</div></section>
      <section class="panel"><header><h2>2. What happens outside</h2></header><div class="body">
        <form data-submit="gf-save" novalidate class="gf-rules">
          <fieldset class="gf-modes"><legend class="f">When someone is away from every work location</legend>
            ${MODES.map(([k, t, h]) => html`<label class="lv-opt"><input type="radio" name="geofence_mode" value="${k}" ${mode === k ? raw('checked') : ''} ${k !== 'off' && !ready ? raw('disabled') : ''}><span><b>${t}</b><small>${h}</small></span></label>`)}</fieldset>
          ${ready ? '' : html`<p class="lv-msg">Add a location with an office network or a pin first. Without one, everybody would count as outside.</p>`}
          ${mode === 'off' ? html`<p class="lv-msg" data-gf-consent>Switching checking on is more than people agreed to, so everyone is told and asked to agree again before their next timer starts.</p>` : ''}
          ${mode !== 'off' && st.state === 'outside' ? html`<p class="lv-msg warn"><b>You’re outside every work location right now.</b> ${mode === 'block' ? 'Your own timer won’t start here' : 'Your own time here is marked Outside'} unless you’re marked as a remote worker.</p>` : ''}
          <div class="gf-row"><div><label for="gf-g">Short trips outside</label><p>How long someone can step out mid-shift before it counts. Covers a walk to the shop.</p></div>
            <select id="gf-g" name="geofence_grace_min">${[0, 5, 10, 15, 20, 30, 45, 60].map((n) => html`<option value="${n}" ${d.grace_min === n ? raw('selected') : ''}>${n ? `${n} minutes` : 'None'}</option>`)}${[0, 5, 10, 15, 20, 30, 45, 60].includes(d.grace_min) ? '' : html`<option value="${d.grace_min}" selected>${d.grace_min} minutes</option>`}</select></div>
          <div class="gf-row"><div><label for="gf-c">Remote days a month</label><p>How many each person may ask for. Going over warns the person and whoever answers; it never blocks a request. 0 means no limit.</p></div>
            <span class="unit-in"><input id="gf-c" name="remote_days_per_month" type="number" inputmode="numeric" min="0" max="31" step="1" value="${d.cap}" required><em>days</em></span></div>
          <div class="gf-save"><span class="gf-err" data-err role="alert"></span><button class="btn primary" type="submit">Save</button></div>
        </form></div></section>
      <p class="gf-foot">Remote work requests, who is remote this week and who was marked Outside today are on <a href="#/remote">Remote work</a>.</p>`;
  },
};

const locForm = (l = {}, d = {}) => html`
  <div class="field"><label class="f" for="lf-n">Name</label><input id="lf-n" name="name" maxlength="60" required value="${l.name || ''}" placeholder="Head office"></div>
  <div class="field"><label class="f" for="lf-a">Address <span class="gf-hint">Optional. Shown to people so they know which place this is.</span></label><input id="lf-a" name="address" maxlength="200" value="${l.address || ''}"></div>
  ${l.id ? '' : d.my_network ? html`<label class="lv-em gf-mine"><input type="checkbox" name="add_my_network" checked><span><b>I’m at this location now: add the network I’m on</b><small>Anyone on this network counts as here. Untick this if you’re setting it up from somewhere else.</small></span></label>` : html`<p class="lv-msg">Staffwarden can’t see which network you’re on from here, so add the office’s address afterwards.</p>`}
  <fieldset class="gf-pinf"><legend class="f">Pin and fence <span class="gf-hint">Optional. Lets people confirm they’re here from a phone or browser.</span></legend>
    <div class="gf-btns"><button type="button" class="btn sm" data-lf-here>Use where I am now</button><button type="button" class="btn sm" data-lf-clear>No pin</button></div>
    <div class="grid2"><div class="field"><label class="f" for="lf-lat">Latitude</label><input id="lf-lat" name="lat" inputmode="decimal" value="${l.lat ?? ''}" placeholder="For example 33.68440"></div>
      <div class="field"><label class="f" for="lf-lng">Longitude</label><input id="lf-lng" name="lng" inputmode="decimal" value="${l.lng ?? ''}" placeholder="For example 73.04790"></div></div>
    <p class="gf-help">Standing somewhere else? In any maps app, press and hold on the building and copy the two numbers it shows.</p>
    <div class="field"><label class="f" for="lf-r">How far the fence reaches <output data-lf-out>${l.radius_m || 200} m</output></label><input id="lf-r" name="radius_m" type="range" min="50" max="1000" step="10" value="${l.radius_m || 200}"><p class="gf-help" data-lf-hint>${radiusHint(l.radius_m || 200)}</p></div>
  </fieldset>`;
function wireLocForm(f) {
  const out = f.querySelector('[data-lf-out]'), hint = f.querySelector('[data-lf-hint]');
  f.radius_m.addEventListener('input', () => { out.textContent = `${f.radius_m.value} m`; hint.textContent = radiusHint(Number(f.radius_m.value)); });
  f.querySelector('[data-lf-clear]').addEventListener('click', () => { f.lat.value = ''; f.lng.value = ''; });
  f.querySelector('[data-lf-here]').addEventListener('click', async (e) => {
    const b = e.currentTarget, label = b.textContent; b.disabled = true; b.textContent = 'Checking where you are…';
    try { const p = await whereAmI(); f.lat.value = p.lat.toFixed(6); f.lng.value = p.lng.toFixed(6); toast(p.accuracy > 150 ? `Pin set, but only to within ${Math.round(p.accuracy)} m. Check it on a map afterwards` : 'Pin set to where you are'); }
    catch (err) { toast(errMsg(err), true); } finally { b.disabled = false; b.textContent = label; }
  });
}
const locBody = (fd) => {
  const lat = String(fd.get('lat') || '').trim(), lng = String(fd.get('lng') || '').trim();
  if ((lat === '') !== (lng === '')) throw new Error('Give the pin both numbers, or leave both empty');
  if (lat !== '' && (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng)))) throw new Error('The pin’s numbers look like 33.68440 and 73.04790');
  return { name: fd.get('name'), address: fd.get('address') || null, lat: lat === '' ? null : Number(lat), lng: lng === '' ? null : Number(lng), radius_m: Number(fd.get('radius_m')) };
};
actions['loc-new'] = () => {
  const m = openModal({ title: 'Add a work location', submit: 'Add location', wide: true, body: locForm({}, locationsPage.data || {}),
    onSubmit: async (fd) => { await post('/api/geofence/locations', { ...locBody(fd), add_my_network: !!fd.get('add_my_network') }); toast('Location added'); S.refresh(); } });
  wireLocForm(m.form);
};
actions['loc-edit'] = (el) => {
  const l = ((locationsPage.data || {}).locations || []).find((x) => x.id === Number(el.dataset.id)); if (!l) return;
  const m = openModal({ title: `Edit ${l.name}`, submit: 'Save', wide: true, body: locForm(l, locationsPage.data),
    onSubmit: async (fd) => { await patch(`/api/geofence/locations/${l.id}`, locBody(fd)); toast('Saved'); S.refresh(); } });
  wireLocForm(m.form);
};
actions['loc-del'] = async (el) => {
  if (!(await confirmBox({ title: `Remove ${el.dataset.name}?`, message: 'People there will no longer count as at a work location.', confirm: 'Remove', danger: true }))) return;
  try { await del(`/api/geofence/locations/${el.dataset.id}`); toast('Location removed'); S.refresh(); } catch (e) { toast(errMsg(e), true); }
};
actions['net-mine'] = async (el) => { try { await post(`/api/geofence/locations/${el.dataset.id}/networks`, { mine: true }); toast('Network added. Anyone on it counts as here'); S.refresh(); } catch (e) { toast(errMsg(e), true); } };
actions['net-suggest'] = async (el) => { const l = ((locationsPage.data || {}).locations || [])[0]; if (!l) return; try { await post(`/api/geofence/locations/${l.id}/networks`, { net: el.dataset.net, label: 'Added after the address changed' }); toast('Network added'); S.refresh(); } catch (e) { toast(errMsg(e), true); } };
actions['net-add'] = (el) => openModal({
  title: `Add a network to ${el.dataset.name}`, submit: 'Add network', sub: 'The office’s public internet address. Searching “what is my IP” from an office computer shows it.',
  body: html`<div class="field"><label class="f" for="na-n">Address</label><input id="na-n" name="net" required maxlength="60" placeholder="203.0.113.7" autocomplete="off"><p class="gf-help">A range such as 203.0.113.0/24 works too, for an office whose address changes within a block.</p></div>
    <div class="field"><label class="f" for="na-l">Label <span class="gf-hint">Optional</span></label><input id="na-l" name="label" maxlength="60" placeholder="Office fibre line"></div>`,
  onSubmit: async (fd) => { await post(`/api/geofence/locations/${el.dataset.id}/networks`, { net: fd.get('net'), label: fd.get('label') || null }); toast('Network added'); S.refresh(); },
});
actions['net-del'] = async (el) => {
  if (!(await confirmBox({ title: 'Remove this network?', message: `People on ${el.dataset.net} will no longer count as at this location.`, confirm: 'Remove', danger: true }))) return;
  try { await del(`/api/geofence/locations/${el.dataset.id}/networks${qs({ net: el.dataset.net })}`); toast('Network removed'); S.refresh(); } catch (e) { toast(errMsg(e), true); }
};
actions['gf-save'] = async (form) => {
  const fd = new FormData(form), err = form.querySelector('[data-err]'), btn = form.querySelector('button[type="submit"]');
  const body = { geofence_mode: fd.get('geofence_mode') || 'off', geofence_grace_min: Number(fd.get('geofence_grace_min')), remote_days_per_month: Number(fd.get('remote_days_per_month')) };
  if (!Number.isInteger(body.remote_days_per_month) || body.remote_days_per_month < 0 || body.remote_days_per_month > 31) { err.textContent = 'Remote days a month is a whole number from 0 to 31'; return; }
  const turningOn = (locationsPage.data || {}).mode === 'off' && body.geofence_mode !== 'off';
  if (turningOn && !(await confirmBox({ title: 'Start checking location?', message: 'Everyone is told what changed, and is asked to agree again before their next timer starts. People away from a work location will need a remote request or to be marked as remote workers.', confirm: 'Start checking' }))) return;
  err.textContent = ''; btn.disabled = true;
  try { await put('/api/settings', body); S.settings = await get('/api/settings'); toast(turningOn ? 'Location is checked from now on. Everyone has been told' : 'Saved'); S.refresh(); }
  catch (e) { err.textContent = errMsg(e); } finally { btn.disabled = false; }
};
