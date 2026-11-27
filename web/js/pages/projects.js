// Projects, Jira / ClickUp style: a space per project with a key (MA) that numbers its tasks (MA-12),
// a lead, members, a board, a list, an overview and settings.
import { html, raw, esc, dur, hoursText, plural, dayShort, todayIn, daysBetween, initials, avColor, relTime, icon } from '../util.js';
import { get, post, patch, del, put, qs } from '../api.js';
import { S, actions, empty, toast, errMsg, openModal, confirmBox, kpis, meter, toneFor, qAttr, person } from '../ui.js';
import { isMgr, loadPeople, select } from '../parts.js';
import { boardHtml, listHtml, setTasks, dueChip, STATUS, fsel, taskFilters, PRI_OPTS, DUE_OPTS, ST_OPTS } from './tasks.js';
import { loadClientTab, clientTab, mountClientTab } from './clients.js';
import { loadAssets, assetsPanel, assetsAfter } from './assets.js';
import { teamTab, planTab, planAfter, loadPlan, setPlanRedraw } from './pm.js';
import { morph } from '../morph.js';

export const COLORS = ['#6B55D6', '#B45309', '#7C3AED', '#0F766E', '#BE185D', '#4F46E5', '#15803D', '#C2410C'];
const PSTATUS = { active: 'Active', on_hold: 'On hold', done: 'Done' };
const today = () => todayIn((S.me.tz_offset_min ?? S.settings.tz_offset_min) - (S.me.day_start_min || 0));

// A project's colour, darkened just enough for its white key letters to read (4.5:1).
const lumOf = (rgb) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
export function keyColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return hex;
  let rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  for (let i = 0; i < 12 && 1.05 / (lumOf(rgb) + 0.05) < 4.6; i++) rgb = rgb.map((v) => Math.round(v * 0.88));
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
const keyBlock = (p, big = false) => html`<span class="pkey${big ? ' big' : ''}" style="background:${keyColor(p.color)}" aria-hidden="true">${p.key}</span>`;
function faces(members, max = 5) {
  const shown = members.slice(0, max), more = members.length - shown.length;
  return html`<span class="faces">${shown.map((m) => html`<span class="avatar sm" style="background:${avColor(m.id)}" title="${m.name}${m.role === 'lead' ? ' (project manager)' : m.role === 'deputy' ? ' (stand-in)' : ''}">${initials(m.name)}</span>`)}${more > 0 ? html`<span class="avatar sm more">+${more}</span>` : ''}</span>`;
}
function dueText(p) {
  if (!p.due_day) return null;
  const d = daysBetween(today(), p.due_day);
  if (p.status === 'done') return html`<span class="due">${icon('cal')}${dayShort(p.due_day)}</span>`;
  if (d < 0) return html`<span class="due over">${icon('cal')}${plural(-d, 'day')} late</span>`;
  if (d === 0) return html`<span class="due today">${icon('cal')}Due today</span>`;
  return html`<span class="due ${d <= 7 ? 'today' : ''}">${icon('cal')}Due ${dayShort(p.due_day)}</span>`;
}
const statusTag = (p) => (p.archived ? html`<span class="tag off"><i></i>Archived</span>` : p.status === 'on_hold' ? html`<span class="tag late"><i></i>On hold</span>` : p.status === 'done' ? html`<span class="tag present"><i></i>Done</span>` : '');

const hrsOf = (min) => { const h = Math.floor(min / 60), m = Math.round(min % 60); return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`; };
// Where a project stands, as the header row and the Projects list both show it.
export function standing(p) {
  const c = p.counts, d = p.due_day ? daysBetween(today(), p.due_day) : null;
  const pct = c.total ? Math.round((100 * c.done) / c.total) : 0;
  const deadline = !p.due_day ? { value: 'Not set', sub: 'No end date', cls: '' }
    : p.status === 'done' ? { value: dayShort(p.due_day), sub: 'Project done', cls: '' }
    : d < 0 ? { value: dayShort(p.due_day), sub: `${plural(-d, 'day')} late`, cls: 'bad' }
    : d === 0 ? { value: dayShort(p.due_day), sub: 'Due today', cls: 'warn' }
    : { value: dayShort(p.due_day), sub: `${plural(d, 'day')} left`, cls: d <= 7 ? 'warn' : '' };
  const status = p.archived ? ['Archived', 'plain'] : p.status === 'on_hold' ? ['On hold', 'warn'] : p.status === 'done' ? ['Done', 'ok']
    : c.overdue ? [`${c.overdue} overdue`, 'warn'] : !c.total ? ['Active', 'plain'] : ['On track', 'ok'];
  const est = p.estimate_min || 0, sec = p.tracked_secs || 0;
  const hours = { value: sec >= 60 ? dur(sec) : '0h', pct: est ? Math.min(100, (sec / 60 / est) * 100) : 0, over: est && sec > est * 60,
    sub: est ? `of ${hrsOf(est)} estimated${p.over_estimate ? `, ${p.over_estimate} over` : ''}` : sec ? 'No estimates on its tasks' : 'No time yet',
    warn: !!p.over_estimate || (est && sec > est * 60) };
  return { pct, deadline, status, hours, donePct: c.total ? (100 * c.done) / c.total : 0, reviewPct: c.total ? (100 * c.in_review) / c.total : 0 };
}
const bar2 = (st, label) => html`<span class="p3-meter" role="img" aria-label="${label}"><b class="m-done" style="width:${st.donePct}%"></b><b class="m-rev" style="width:${st.reviewPct}%"></b></span>`;
function stack(members, max = 5) {
  const shown = members.slice(0, max), more = members.length - shown.length;
  return html`<span class="p3-stack">${shown.map((m) => html`<span class="avatar" style="background:${avColor(m.id)}" title="${m.name}">${initials(m.name)}</span>`)}${more > 0 ? html`<span class="avatar more" title="${plural(more, 'more person', 'more people')}">+${more}</span>` : ''}</span>`;
}
function facts(p) {
  const c = p.counts, st = standing(p), me = S.me.id;
  const lead = p.lead;
  const leads = p.members.filter((m) => m.role === 'lead').length;
  const fact = (label, value, sub, subCls = '') => html`<div class="p3-fact"><span class="fl">${label}</span><span class="fv">${value}</span><span class="fs ${subCls}">${sub}</span></div>`;
  const link = (act, text, extra = '') => html`<button type="button" class="fs-link" data-act="${act}" ${raw(extra)}>${text}</button>`;
  return html`<section class="p3-facts" aria-label="Project at a glance">
    ${fact('Project manager', lead ? html`<span class="avatar" style="background:${avColor(lead.id)}" aria-hidden="true">${initials(lead.name)}</span><span class="ell">${lead.id === me ? 'You' : lead.name}</span>` : html`<span class="ell faint-v">Nobody yet</span>`,
      lead ? (p.deputy ? `Stand-in: ${p.deputy.id === me ? 'you' : p.deputy.name}` : lead.away ? 'On leave today' : lead.id === me ? lead.name : 'Runs the project') : p.can_pick_manager ? link('project-settings', 'Choose one') : 'Ask a manager to choose one')}
    ${fact('Deadline', html`<span class="ell">${st.deadline.value}</span>`, !p.due_day && p.can_manage ? link('project-settings', 'Set a deadline') : st.deadline.sub, st.deadline.cls)}
    ${fact('Progress', html`<span class="num">${st.pct}%</span>${bar2(st, c.total ? `${c.done} of ${c.total} done, ${c.in_review} in review` : 'No tasks yet')}`, c.total ? `${c.done} done, ${c.total - c.done} pending` : 'No tasks yet')}
    ${fact('Status', html`<span class="tag3 t-${st.status[1]}"><i></i>${st.status[0]}</span>`, p.status === 'active' && !p.archived ? (!c.total ? 'Nothing planned yet' : c.unassigned ? `${c.unassigned} not assigned yet` : p.start_day ? `Started ${dayShort(p.start_day)}` : 'Active') : p.status === 'on_hold' ? 'Paused for now' : p.archived ? 'Hidden from lists' : 'Finished')}
    ${fact('Team', p.members.length ? stack(p.members) : html`<span class="faint-v">Nobody yet</span>`, p.members.length <= 1 && p.can_manage ? link('q', 'Add people', qAttr('tab', 'members')) : `${plural(p.members.length, 'person', 'people')}${leads ? ', 1 manager' : ''}`)}
    ${fact('Hours', html`<span class="num">${st.hours.value}</span>${p.estimate_min ? html`<span class="p3-meter" role="img" aria-label="${st.hours.value} tracked ${st.hours.sub}"><b class="m-hrs${st.hours.over ? ' over' : ''}" style="width:${st.hours.pct}%"></b></span>` : ''}`, st.hours.sub, st.hours.warn ? 'warn' : '')}
  </section>`;
}

// ---------------- the list of projects ----------------
export const projectsPage = {
  title: 'Projects',
  async load(q) { return get(`/api/projects${q.get('show') === 'archived' ? '?all=1' : ''}`); },
  render(list, q) {
    const show = q.get('show') || 'open';
    const term = (q.get('q') || '').trim().toLowerCase();
    const isMine = (p) => (p.lead && p.lead.id === S.me.id) || (p.deputy && p.deputy.id === S.me.id) || p.members.some((m) => m.id === S.me.id);
    const shown = list.filter((p) => (show === 'archived' ? p.archived : show === 'mine' ? !p.archived && p.status !== 'done' && isMine(p) : !p.archived && (show === 'done' ? p.status === 'done' : p.status !== 'done')))
      .filter((p) => !term || `${p.key} ${p.name} ${p.client || ''}`.toLowerCase().includes(term));
    const openList = list.filter((p) => !p.archived && p.status !== 'done');
    const late = openList.filter((p) => p.counts.overdue).length, review = openList.reduce((n, p) => n + p.counts.in_review, 0);
    const mgr = isMgr();
    const say = !openList.length ? (mgr ? 'No projects yet.' : 'You aren’t in any project yet.')
      : html`${plural(openList.length, mgr ? 'active project' : 'project')}${mgr ? '' : ' you’re part of'}.${late ? html` <b class="bad-ink">${late === 1 ? '1 has' : `${late} have`} overdue tasks</b>${review ? ',' : '.'}` : ''}${review ? html` ${plural(review, 'task')} ${review === 1 ? 'is' : 'are'} waiting for review.` : ''}`;
    const mineN = openList.filter(isMine).length;
    // client work first, then the newest; things needing attention rise within that
    const sorted = [...shown].sort((a, b) => (b.counts.overdue > 0) - (a.counts.overdue > 0) || (b.counts.in_review > 0) - (a.counts.in_review > 0) || (!!b.client_id - !!a.client_id) || a.name.localeCompare(b.name));
    return html`
      <div class="page-h"><div><h1>Projects</h1><p class="sub">${say}</p></div>
        <div class="tools">${mgr ? html`<button class="btn primary" data-act="project-new">${raw('+')} New project</button>` : html`<button class="btn" data-act="guide-projects">${icon('help')} How projects work</button>`}</div></div>
      <div class="v5-filters">
        <div class="seg" role="group" aria-label="Which projects">${[['open', 'Active', openList.length], ...(mgr && mineN ? [['mine', 'Mine', mineN]] : []), ['done', 'Finished'], ['archived', 'Archived']].map(([v, n, c]) => html`<button type="button" data-act="q" ${raw(qAttr('show', v === 'open' ? '' : v))} aria-pressed="${String(show === v)}">${n}${c != null ? html` <span class="faint">${c}</span>` : ''}</button>`)}</div>
        <label class="sr" for="pq">Search projects</label><input id="pq" class="search" type="search" placeholder="Search projects or clients" value="${q.get('q') || ''}" data-q="q"></div>
      ${shown.length ? html`<section class="panel flush"><div class="tbl-wrap"><table class="t p3-projects"><thead><tr><th>Project</th><th>Manager</th><th>Deadline</th><th>Progress</th><th>Status</th><th>Team</th><th class="r">Hours</th></tr></thead><tbody>
        ${sorted.map((p) => {
          const c = p.counts, st = standing(p);
          return html`<tr class="link" data-k="p${p.id}" data-act="go" data-href="#/project?id=${p.id}" tabindex="0" aria-label="Open ${p.name}">
            <td><span class="p3-pn">${keyBlock(p)}<span class="p3-two"><b>${p.name}</b><span>${p.client_id || p.client ? `For ${p.client}` : 'Internal'}</span></span></span></td>
            <td>${p.lead ? html`<span class="p3-who"><span class="avatar sm" style="background:${avColor(p.lead.id)}" aria-hidden="true">${initials(p.lead.name)}</span><span class="ell">${p.lead.id === S.me.id ? 'You' : p.lead.name}</span></span>` : html`<span class="faint">Nobody yet</span>`}</td>
            <td><span class="p3-two"><b>${p.due_day ? st.deadline.value : 'No deadline'}</b><span class="${st.deadline.cls ? `${st.deadline.cls}-t` : ''}">${p.due_day ? st.deadline.sub : 'Ongoing'}</span></span></td>
            <td><span class="p3-two">${bar2(st, c.total ? `${c.done} of ${c.total} done` : 'No tasks yet')}<span>${c.total ? `${st.pct}%, ${c.done} of ${c.total} done` : 'No tasks yet'}</span></span></td>
            <td><span class="tag3 t-${st.status[1]}"><i></i>${st.status[0]}</span>${c.in_review ? html`<span class="p3-rv">${c.in_review} to review</span>` : ''}</td>
            <td>${p.members.length ? stack(p.members, 4) : html`<span class="faint">Nobody yet</span>`}</td>
            <td class="r"><span class="p3-two r"><b class="num">${st.hours.value}</b><span class="${st.hours.warn ? 'warn-t' : ''}">${p.estimate_min ? st.hours.sub : 'No estimates'}</span></span></td></tr>`;
        })}</tbody></table></div></section>`
        : html`<section class="panel">${empty(term ? 'No projects match' : show === 'open' ? (mgr ? 'No projects yet' : 'You are not in any project yet') : show === 'mine' ? 'No projects of yours' : `No ${show === 'done' ? 'finished' : show} projects`,
          term ? 'Check the spelling, or clear the search.' : !mgr ? 'A manager or project manager adds you to a project. Its tasks then show up here and in the desktop app.' : show === 'open' ? 'Group tasks for a client or a piece of work, with a manager and a deadline.' : '',
          { icon: 'folder', action: mgr && show === 'open' && !term ? html`<button class="btn primary sm" data-act="project-new">${raw('+')} New project</button>` : '' })}</section>`}`;
  },
};

// ---------------- one project ----------------
let cur = null;
export const projectPage = {
  title: 'Project',
  async load(q) {
    const id = Number(q.get('id'));
    const onClient = q.get('tab') === 'client';
    // the Client tab loads alongside the project (it knows the project from the last visit, if any)
    const known = cur && cur.id === id ? cur : null;
    const early = onClient && known ? loadClientTab(known, q).catch(() => null) : null;
    // the day plan, for the manager and stand-in: on Plan today, and for the Today column on Team
    const tab = q.get('tab');
    // (asked for alongside the project when we already know this person plans it)
    const planner = tab === 'plan' || (tab === 'members' && known && known.can_plan);
    let [p, tasks, , assets, plan] = await Promise.all([get(`/api/projects/${id}`), get(`/api/tasks${qs({ assignee: 'all', project: id, done_days: 30 })}`), isMgr() ? loadPeople() : null, tab === 'assets' ? loadAssets({ project: id }) : null,
      planner ? loadPlan({ id }, tab === 'plan' ? q.get('day') || null : null).catch(() => null) : null]);
    if (!plan && tab === 'members' && p.can_plan) plan = await loadPlan(p, null).catch(() => null);
    cur = p; S.project = p; setTasks(tasks);
    document.title = `${p.key} ${p.name} · Staffwarden`;
    const client = onClient && (p.client_id || isMgr()) ? ((early && (await early) && known.client_id === p.client_id ? await early : null) || await loadClientTab(p, q)) : null;
    return { p, tasks, client, assets, plan };
  },
  after(view, data) {
    if (data && data.client) mountClientTab(view, data.client);
    if (data && data.plan && view.querySelector('.pl-board')) {
      planAfter(view);
      setPlanRedraw((b) => {
        data.plan = b;
        const q = new URLSearchParams(location.hash.split('?')[1] || '');
        morph(view, projectPage.render(data, q).toString());
        planAfter(view);
      });
    }
    if (data && data.assets) assetsAfter(view);
    // on a narrow screen the tabs scroll sideways: keep the open one in sight
    const bar = view.querySelector('.p3h > .tabs'), t = bar && bar.querySelector('.tab[aria-current="page"]');
    if (t && bar.scrollWidth > bar.clientWidth) { const l = t.offsetLeft - bar.offsetLeft, r = l + t.offsetWidth; if (l < bar.scrollLeft || r > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = Math.max(0, r - bar.clientWidth + 16); }
  },
  render({ p, tasks, client, assets, plan }, q) {
    const asked = { board: 'tasks', list: 'tasks', overview: 'about' }[q.get('tab')] || q.get('tab');
    const tab = ['about', 'members', 'client', 'assets', 'plan'].includes(asked) && (asked !== 'assets' || assets) && (asked !== 'client' || client) && (asked !== 'plan' || p.can_plan) ? asked : 'tasks';
    const tview = q.get('view') === 'list' || q.get('tab') === 'list' ? 'list' : 'board';
    const whoF = q.get('who') || '';
    const shown = whoF ? tasks.filter((t) => (whoF === 'none' ? t.assignee_id == null : t.assignee_id != null && (String(t.assignee_id) === whoF || (t.assignees || []).some((x) => String(x.id) === whoF)))) : tasks;
    const tabs = [['tasks', 'Tasks'], ...(p.can_plan ? [['plan', 'Plan today']] : []), ['members', 'Team', p.members.length], ...(p.client_id || isMgr() ? [['client', p.client_id ? 'Client' : 'Share with a client']] : []), ['assets', 'Files'], ['about', 'About']];
    const waiting = tasks.filter((t) => t.review_mine).length;
    let body, sub = '';
    if (tab === 'about') body = overview(p, tasks);
    else if (tab === 'members') body = teamTab(p, plan && plan.day === plan.today ? plan : null);
    else if (tab === 'plan') body = planTab(p, plan);
    else if (tab === 'client') body = clientTab(p, client);
    else if (tab === 'assets') body = assetsPanel(assets, { onProject: true });
    else {
      const { f, match, any: anyF } = taskFilters(q, { status: tview === 'list' });
      const shownF = shown.filter(match);
      const anyFilter = anyF || !!whoF;
      const starter = !tasks.length;
      const openN = shownF.filter((t) => t.status !== 'done').length;
      const count = starter ? 'No tasks yet' : anyFilter ? `Showing ${shownF.length} of ${plural(tasks.length, 'task')}` : plural(openN, 'open task');
      sub = html`<div class="p3-bar"><div class="seg" role="group" aria-label="View">${[['board', 'Board'], ['list', 'List']].map(([v, n]) => html`<button type="button" data-act="q" ${raw(qAttr('view', v === 'board' ? '' : v))} aria-pressed="${String(tview === v)}">${n}</button>`)}</div>
        ${starter ? '' : html`${fsel({ q: 'who', value: whoF, label: 'Person', options: [['', 'Everyone'], ['none', 'Not assigned'], ...p.members.map((m) => [String(m.id), m.id === S.me.id ? 'Me' : m.name])] })}
        ${fsel({ q: 'pri', value: f.pri, label: 'Priority', options: PRI_OPTS })}${fsel({ q: 'due', value: f.due, label: 'Deadline', options: DUE_OPTS })}${tview === 'list' ? fsel({ q: 'st', value: f.st, label: 'Status', options: ST_OPTS }) : ''}
        ${anyFilter ? html`<button type="button" class="p3-clear" data-act="f-clear" data-keys="who,pri,due,st">Clear filters</button>` : ''}`}
        <span class="p3-count" role="status">${count}</span></div>`;
      const nomatch = anyFilter && !shownF.length ? html`<p class="p3-nomatch" role="status">No tasks match these filters. Clear one or more of them to see more.</p>` : '';
      body = html`${nomatch}${tview === 'board' || starter ? boardHtml(shownF, { showProject: false, project: p.id, starter, doneDays: 30 }) : shownF.length ? listHtml(shownF, { showProject: false }) : ''}`;
    }
    const isEmpty = !tasks.length && p.counts.total === 0;
    return html`
      <div class="p3h" style="--pc:${p.color}"><a class="crumb" href="#/projects">${icon('left')}Projects</a>
        <div class="p3-id">${keyBlock(p)}<h1>${p.name}</h1>${p.client ? html`<span class="p3-client">for ${p.client}</span>` : ''}
          <div class="tools">${waiting ? html`<a class="btn" href="#/review">${icon('check')} Waiting for you <span class="tab-n">${waiting}</span></a>` : ''}${p.can_manage ? html`<button class="btn" data-act="project-settings">${icon('gear')} Settings</button>` : html`<button class="btn" data-act="guide-projects">${icon('help')} How it works</button>`}<button class="btn${isEmpty && tab === 'tasks' ? '' : ' primary'}" data-act="task-new" data-project="${p.id}">${raw('+')} New task</button></div></div>
        ${facts(p)}
        <nav class="tabs" aria-label="Project views">${tabs.map(([v, n, count]) => html`<button type="button" class="tab" data-act="q" ${raw(qAttr('tab', v === 'tasks' ? '' : v))} aria-current="${tab === v ? 'page' : 'false'}">${n}${count != null ? html`<span class="tab-n" aria-label="${plural(count, 'person', 'people')}">${count}</span>` : ''}${v === 'client' && client && client.pj && client.pj.unread ? html`<span class="badge" aria-label="${client.pj.unread} unread">${client.pj.unread}</span>` : ''}</button>`)}</nav>
        ${sub}</div>
      ${body}`;
  },
};

function overview(p, tasks) {
  const c = p.counts;
  const d = p.due_day ? daysBetween(today(), p.due_day) : null;
  const cells = [
    { label: 'Progress', value: c.progress_pct == null ? '–' : `${c.progress_pct}%`, meter: c.progress_pct || 0, tone: 'good', foot: c.total ? `${c.done} of ${plural(c.total, 'task')} done` : 'No tasks yet' },
    { label: 'Open', value: String(c.open), foot: !c.open ? 'Nothing open' : c.unassigned ? `${c.unassigned} not assigned yet` : 'All assigned' },
    { label: 'Overdue', value: String(c.overdue), tone: c.overdue ? 'bad' : '', foot: c.overdue ? 'Past their deadline' : 'Nothing late' },
    { label: 'In review', value: String(c.in_review), foot: 'Waiting for approval' },
    { label: 'Time tracked', value: dur(p.tracked_secs), foot: 'On this project, all time' },
    { label: 'Deadline', value: p.due_day ? dayShort(p.due_day) : 'None', tone: d != null && d < 0 && p.status !== 'done' ? 'bad' : '', foot: d == null ? 'No end date set' : p.status === 'done' ? 'Project done' : d < 0 ? `${plural(-d, 'day')} late` : d === 0 ? 'Today' : `${plural(d, 'day')} left` },
  ];
  const statusBar = c.total ? html`<div class="sbar" role="img" aria-label="Tasks by status">${['done', 'in_review', 'in_progress', 'todo'].map((s) => (c[s] ? html`<i class="sb-${s}" style="flex:${c[s]}" title="${STATUS[s]}: ${c[s]}"></i>` : ''))}</div>
    <div class="legend">${['todo', 'in_progress', 'in_review', 'done'].map((s) => html`<span><i class="sw sb-${s}"></i>${STATUS[s]} ${c[s]}</span>`)}</div>` : '';
  return html`${kpis(cells)}
    <div class="cols">
      <div>
        <section class="panel"><header><h2>About</h2>${p.can_manage ? html`<button class="btn sm" data-act="project-settings">Edit</button>` : ''}</header><div class="body">
          ${p.description ? html`<p class="pdesc">${p.description}</p>` : html`<p class="muted">${p.can_manage ? 'Add a short description so everyone knows what this project is for.' : 'No description yet.'}</p>`}
          ${statusBar ? html`<div class="mt">${statusBar}</div>` : ''}</div></section>
        <section class="panel flush"><header><h2>Coming up</h2><span class="muted small">Open tasks with a deadline</span></header>
          ${p.upcoming.length ? html`<ul class="plist">${p.upcoming.map((t) => html`<li data-act="open-task" data-id="${t.id}" tabindex="0" class="link"><span class="tkey">${t.key}</span><span class="pl-t"><b>${t.title}</b><span class="muted small">${t.assignee || 'Unassigned'} · ${STATUS[t.status]}</span></span>${dueChip({ ...t, due_today: t.due_day === today() })}</li>`)}</ul>`
            : html`<div class="body pad"><p class="muted">No deadlines coming up.</p></div>`}</section>
      </div>
      <div>
        <section class="panel flush"><header><h2>Workload</h2><span class="muted small">Open tasks per person</span></header>
          ${p.workload.length ? html`<ul class="plist">${[...p.workload].sort((a, b) => b.open - a.open).map((w) => html`<li><span class="avatar sm" style="background:${avColor(w.user_id)}">${initials(w.name)}</span><span class="pl-t"><b>${w.name}${w.role === 'lead' ? html` <span class="tag holiday" style="font-size:11px;padding:0 7px">Manager</span>` : ''}</b><span class="muted small">${w.done} done${w.tracked_secs ? ` · ${dur(w.tracked_secs)}` : ''}</span></span><span class="pl-n"><b class="num">${w.open}</b>${w.overdue ? html`<span class="bad-ink small"> ${w.overdue} late</span>` : ''}</span></li>`)}</ul>`
            : html`<div class="body pad"><p class="muted">No members yet.</p></div>`}</section>
        <section class="panel flush"><header><h2>Recent activity</h2></header>
          ${p.activity.length ? html`<ul class="feed">${p.activity.slice(0, 12).map((e) => html`<li><span class="muted small num">${relTime(e.at)}</span><span>${e.kind === 'member' ? html`<b>${e.user || 'Someone'}</b> added the person on <a href="#" data-act="open-task" data-id="${e.task_id}">${e.key}</a> to the project` : html`<b>${e.user || 'Someone'}</b> ${FEED[e.kind] || e.kind} <a href="#" data-act="open-task" data-id="${e.task_id}">${e.key}</a>${e.kind === 'created' ? html` <span class="muted">${e.title}</span>` : ''}`}</span></li>`)}</ul>`
            : html`<div class="body pad"><p class="muted">Nothing yet.</p></div>`}</section>
      </div>
    </div>`;
}
const FEED = { created: 'created', status: 'moved', submitted: 'sent for review', sent_back: 'sent back', approved: 'approved', completed: 'finished', reopened: 'reopened', withdrawn: 'withdrew', assigned: 'reassigned', due: 'changed the deadline of', edited: 'edited', file: 'attached a file to', member: 'added the assignee as a member with' };

// ---------------- create, settings, members ----------------
async function directory() { return get('/api/directory'); }
const suggestKey = (name) => {
  const w = String(name || '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  let k = w.length >= 2 ? w.slice(0, 4).map((x) => x[0]).join('') : (w[0] || '').slice(0, 3);
  if (k && !/^[A-Z]/.test(k)) k = 'P' + k;
  return k.slice(0, 6);
};
function swatches(sel) {
  return html`<div class="swatches" role="radiogroup" aria-label="Colour">${COLORS.map((c, i) => html`<label class="sw-pick" style="--c:${c}"><input type="radio" name="color" value="${c}" ${sel === c || (!sel && i === 0) ? raw('checked') : ''}><span aria-label="Colour ${i + 1}"></span></label>`)}</div>`;
}
function projectFields(p, people) {
  return html`
    <div class="grid2" style="grid-template-columns:minmax(0,1fr) 120px">
      <div class="field"><label class="f" for="pn">Project name</label><input id="pn" name="name" maxlength="100" required value="${p ? p.name : ''}" placeholder="Mobile app"></div>
      <div class="field"><label class="f" for="pk">Key</label><input id="pk" name="key" maxlength="6" value="${p ? p.key : ''}" placeholder="MA" style="text-transform:uppercase"><p class="hint" data-key-hint>Tasks: ${p ? p.key : 'MA'}-1, ${p ? p.key : 'MA'}-2…</p></div></div>
    <div class="field"><label class="f" for="pd">Description</label><textarea id="pd" name="description" maxlength="5000" placeholder="What is this project for?">${p ? p.description : ''}</textarea></div>
    <div class="grid3">
      <div class="field"><label class="f" for="pcl">Client (optional)</label><input id="pcl" name="client" maxlength="100" value="${(p && p.client) || ''}"></div>
      <div class="field"><label class="f" for="psd">Start date</label><input id="psd" name="start_day" type="date" value="${(p && p.start_day) || ''}"></div>
      <div class="field"><label class="f" for="pdd">Deadline</label><input id="pdd" name="due_day" type="date" value="${(p && p.due_day) || ''}"></div></div>
    <div class="grid3">
      <div class="field"><label class="f" for="pl">Project manager</label>${isMgr() ? html`<select id="pl" name="lead_id"><option value="">Nobody yet</option>${people.map((u) => html`<option value="${u.id}" ${p && p.lead && p.lead.id === u.id ? raw('selected') : ''}>${u.name}</option>`)}</select><p class="hint">Runs it: the team, their days and approvals</p>` : html`<input id="pl" value="${p && p.lead ? p.lead.name : 'Nobody yet'}" disabled><p class="hint">The owner chooses the manager</p>`}</div>
      ${p && p.can_manage ? html`<div class="field"><label class="f" for="pdp">Stand-in</label><select id="pdp" name="deputy_id"><option value="">Nobody</option>${p.members.filter((m) => !p.lead || m.id !== p.lead.id).map((u) => html`<option value="${u.id}" ${p.deputy && p.deputy.id === u.id ? raw('selected') : ''}>${u.name}</option>`)}</select><p class="hint">Plans and approves when the manager can’t</p></div>` : ''}
      ${p ? html`<div class="field"><label class="f" for="pst">Status</label><select id="pst" name="status">${Object.entries(PSTATUS).map(([v, n]) => html`<option value="${v}" ${p.status === v ? raw('selected') : ''}>${n}</option>`)}</select></div>` : ''}
      <div class="field"><label class="f" for="pac">Who can see it</label><select id="pac" name="access"><option value="members" ${!p || p.access === 'members' ? raw('selected') : ''}>Members only</option><option value="everyone" ${p && p.access === 'everyone' ? raw('selected') : ''}>Everyone in the company</option></select></div></div>
    <div class="field"><span class="f" style="display:block">Colour</span>${swatches(p && p.color)}</div>`;
}
const readProject = (fd) => ({
  name: fd.get('name'), key: String(fd.get('key') || '').trim().toUpperCase() || null, description: fd.get('description') || null, client: fd.get('client') || null,
  start_day: fd.get('start_day') || null, due_day: fd.get('due_day') || null, access: fd.get('access'), color: fd.get('color'),
  ...(fd.has('status') ? { status: fd.get('status') } : {}), ...(isMgr() ? { lead_id: fd.get('lead_id') ? Number(fd.get('lead_id')) : null } : {}),
  ...(fd.has('deputy_id') ? { deputy_id: fd.get('deputy_id') ? Number(fd.get('deputy_id')) : null } : {}),
});
function memberPicker(people, exclude = new Set()) {
  const list = people.filter((u) => !exclude.has(u.id));
  if (!list.length) return html`<p class="muted">Everyone is already in this project.</p>`;
  return html`<input class="search" type="search" placeholder="Find a person" data-filter-people style="width:100%!important;margin-bottom:8px" aria-label="Find a person">
    <div class="pickl">${list.map((u) => html`<label class="pick" data-name="${u.name.toLowerCase()}"><input type="checkbox" name="member" value="${u.id}"><span class="avatar sm" style="background:${avColor(u.id)}">${initials(u.name)}</span><span><b>${u.name}</b>${u.title ? html`<span class="muted small"> · ${u.title}</span>` : ''}</span></label>`)}</div>`;
}
document.addEventListener('input', (e) => {
  if (!e.target.matches || !e.target.matches('[data-filter-people]')) return;
  const v = e.target.value.trim().toLowerCase();
  e.target.parentElement.querySelectorAll('.pick').forEach((l) => { l.hidden = v && !l.dataset.name.includes(v); });
});

actions['project-new'] = async () => {
  const people = await directory();
  const m = openModal({
    title: 'New project', submit: 'Create project', wide: true,
    body: html`${projectFields(null, people)}<div class="field"><span class="f" style="display:block">Members</span>${memberPicker(people)}</div>`,
    onSubmit: async (fd) => {
      const body = { ...readProject(fd), member_ids: fd.getAll('member').map(Number) };
      const p = await post('/api/projects', body);
      toast(`${p.key} ${p.name} created`);
      S.navigate(`#/project?id=${p.id}`);
    },
  });
  // the key follows the name until it is typed by hand
  const name = m.form.querySelector('#pn'), key = m.form.querySelector('#pk');
  let touched = false;
  const hint = m.form.querySelector('[data-key-hint]');
  const showKey = () => { if (hint) hint.textContent = `Tasks: ${(key.value || 'MA').toUpperCase()}-1, ${(key.value || 'MA').toUpperCase()}-2…`; };
  key.addEventListener('input', () => { touched = true; showKey(); });
  name.addEventListener('input', () => { if (!touched) key.value = suggestKey(name.value); showKey(); });
};

actions['project-settings'] = async () => {
  const p = cur; if (!p) return;
  const people = isMgr() ? await directory() : [];
  openModal({
    title: `${p.key} settings`, submit: 'Save', wide: true,
    body: html`${projectFields(p, people)}
      <div class="check"><input id="parc" type="checkbox" name="archived" ${p.archived ? raw('checked') : ''}><label for="parc">Archived: hidden from lists and the desktop app; nothing is deleted</label></div>`,
    onSubmit: async (fd) => { await patch(`/api/projects/${p.id}`, { ...readProject(fd), archived: !!fd.get('archived') }); toast('Project saved'); S.refresh(); },
  });
};

actions['project-add-members'] = async () => {
  const p = cur; if (!p) return;
  const people = await directory();
  openModal({
    title: `Add people to ${p.name}`, submit: 'Add',
    body: memberPicker(people, new Set(p.members.map((m) => m.id))),
    onSubmit: async (fd) => {
      const ids = fd.getAll('member').map(Number);
      if (!ids.length) throw new Error('Choose at least one person');
      await put(`/api/projects/${p.id}/members`, { user_ids: ids });
      toast(`${plural(ids.length, 'person', 'people')} added`); S.refresh();
    },
  });
};

actions['project-remove-member'] = async (el) => {
  const p = cur; if (!p) return;
  if (!(await confirmBox({ title: `Remove ${el.dataset.name}?`, message: 'They will no longer see this project unless it is open to everyone. Their tasks stay assigned to them.', confirm: 'Remove', danger: true }))) return;
  try { await del(`/api/projects/${p.id}/members/${el.dataset.id}`); toast(`${el.dataset.name} removed`); S.refresh(); } catch (e) { toast(errMsg(e), true); }
};

export default projectsPage;
