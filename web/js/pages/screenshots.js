import { html, dayLong, plural, todayIn } from '../util.js';
import { get, qs } from '../api.js';
import { S, actions, empty, shotGroups, setShots, findPeople, findBox, noMatch, qAttr } from '../ui.js';
import { raw } from '../util.js';
import { isMgr, loadPeople, dayNav, select, teamSelect } from '../parts.js';

// how much keyboard and mouse there was in the 10 minutes around a screenshot
const ACT = [['', 'Any activity'], ['low', 'Under 30% active'], ['mid', '30 to 60% active'], ['high', 'Over 60% active']];
const PAGE = 10;   // people per page: a big company's day is fetched a page of people at a time
// Screenshots go by the calendar date where the person is, even on a night shift: 1 AM on the 9th is on the 9th
// (hours, attendance and pay still count the whole shift as one work day)
const companyToday = () => todayIn(S.settings.tz_offset_min);
const myToday = () => todayIn(S.me.tz_offset_min ?? S.settings.tz_offset_min);
const personToday = (p) => todayIn(((p && p.effective) || {}).tz_offset_min ?? S.settings.tz_offset_min);

export default {
  title: 'Screenshots',
  async load(q) {
    let day = q.get('day') || (isMgr() ? companyToday() : myToday());
    let who = 'me';
    if (!isMgr()) return { day, who, list: await get(`/api/screenshots${qs({ day, user_id: who })}`) };
    who = q.get('user') || 'all';
    const f = { team_id: q.get('team') || '', project_id: q.get('project') || '', act: q.get('act') || '' };
    const [, teams, projects] = await Promise.all([loadPeople(), get('/api/teams').catch(() => []), get('/api/projects').catch(() => [])]);
    S.teams = teams;
    // one person and no day picked: today where they are
    const person = who !== 'all' ? (S.people || []).find((p) => String(p.id) === String(who)) : null;
    if (person && !q.get('day')) day = personToday(person);
    if (who !== 'all') return { day, who, f, projects, person, list: await get(`/api/screenshots${qs({ day, user_id: who, ...f })}`) };
    // everyone: the matching people first (small), then the pictures of the people on this page only
    const people = await get(`/api/screenshots/people${qs({ day, user_id: 'all', ...f })}`);
    const found = findPeople(people, q, (p) => p.name);
    const n = Math.max(PAGE, Number(q.get('n')) || PAGE), page = found.slice(0, n);
    const list = page.length ? await get(`/api/screenshots${qs({ day, user_id: 'all', ...f, users: page.map((p) => p.user_id).join(',') })}`) : [];
    return { day, who, f, projects, people, found, n, list };
  },
  render(d, q) {
    const { day, who } = d;
    const all = who === 'all', mgr = isMgr();
    // grouped by person on screen, so the viewer's next/previous follows the same order
    const list = all ? [...d.list].sort((a, b) => a.user_name.localeCompare(b.user_name) || (a.taken_at < b.taken_at ? -1 : 1)) : d.list;
    setShots(list);
    const today = d.person ? personToday(d.person) : mgr ? companyToday() : myToday();
    const f = d.f || {}, filtered = !!(f.team_id || f.project_id || f.act);
    const total = all ? d.people.reduce((a, p) => a + p.count, 0) : list.length;
    const nPeople = all ? d.people.length : 1;
    const filters = mgr ? html`<div class="shf" role="group" aria-label="Filter screenshots">
        ${all && d.people.length > 5 ? findBox(q) : ''}
        ${select({ q: 'user', value: who, label: 'Person', options: [['all', 'Everyone'], ...S.people.map((p) => [p.id, p.name])] })}
        ${teamSelect(f.team_id)}
        ${d.projects.length ? select({ q: 'project', value: f.project_id, label: 'Project', options: [['', 'All projects'], ...d.projects.map((p) => [p.id, p.name])] }) : ''}
        ${select({ q: 'act', value: f.act, label: 'Activity', options: ACT })}
        ${filtered ? html`<button class="btn sm" type="button" data-act="shf-clear">Clear filters</button>` : ''}</div>` : '';
    const more = all && d.found.length > d.n ? html`<section class="panel flush"><div class="lst-more"><span class="muted small">Showing ${d.n} of ${plural(d.found.length, 'person', 'people')}</span><button class="btn sm" type="button" data-act="q" ${raw(qAttr('n', String(d.n + PAGE)))}>Show ${Math.min(PAGE, d.found.length - d.n)} more</button></div></section>` : '';
    let body;
    if (!list.length) {
      body = all && d.people.length && !d.found.length ? html`<section class="panel">${noMatch(q)}</section>`
        : html`<section class="panel">${filtered ? empty('No screenshots match', 'Try another team, project or activity level, or clear the filters.') : empty('No screenshots for this day', 'They appear here within a minute of being taken.')}</section>`;
    } else body = all ? html`${shotGroups(list, { byPerson: true, day, rows: true })}${more}` : html`<section class="panel"><div class="body">${shotGroups(list, { day })}</div></section>`;
    return html`
      <div class="page-h"><div><h1>Screenshots</h1><p class="sub">${dayLong(day)}, midnight to midnight · ${plural(total, 'screenshot')}${all && nPeople > 1 ? `, ${plural(nPeople, 'person', 'people')}` : ''}${filtered ? ' match' : ''}</p></div>
        <div class="tools">${dayNav(day, today)}</div></div>
      ${filters}
      <div class="banner info"><span>${mgr ? `By default ${S.settings.shots_per_10 === 0 ? 'screenshots are off' : `${S.settings.shots_per_10 === 1 ? 'one screenshot is' : S.settings.shots_per_10 + ' screenshots are'} taken at random moments in every ${S.settings.shots_window || 10} minutes`} while a timer runs (each team or person can differ). Nothing is captured while paused or idle, and private windows are blacked out on the employee's computer. Activity is keyboard and mouse use in those 10 minutes, not a measure of how productive someone was.` : 'These are your screenshots. Only you and your managers can see them, and you can delete any of them. Nothing is captured while your timer is paused or stopped.'}</span></div>
      ${body}`;
  },
};

// clear every filter at once (the person and the day stay)
actions['shf-clear'] = () => {
  const [path, query] = location.hash.split('?');
  const u = new URLSearchParams(query || '');
  for (const k of ['team', 'project', 'act', 'n']) u.delete(k);
  location.hash = `${path}${u.toString() ? `?${u}` : ''}`;
};
