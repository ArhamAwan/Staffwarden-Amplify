// Projects, Jira / ClickUp style: a space per project with a key (MA) that numbers its tasks (MA-12),
// a lead, members, a board, a list, an overview and settings.
import { html, raw, esc, dur, hoursText, plural, dayShort, todayIn, daysBetween, initials, avColor, relTime, icon } from '../util.js';
import { get, post, patch, del, put, qs } from '../api.js';
import { S, actions, empty, toast, errMsg, openModal, confirmBox, kpis, meter, toneFor, qAttr, person } from '../ui.js';
import { isMgr, loadPeople, select } from '../parts.js';
import { boardHtml, listHtml, setTasks, dueChip, STATUS } from './tasks.js';
import { loadClientTab, clientTab, mountClientTab } from './clients.js';
import { loadAssets, assetsPanel, assetsAfter } from './assets.js';
import { teamTab, planTab, planAfter, loadPlan, setPlanRedraw } from './pm.js';
import { morph } from '../morph.js';

export const COLORS = ['#6B55D6', '#B45309', '#7C3AED', '#0F766E', '#BE185D', '#4F46E5', '#15803D', '#C2410C'];
const PSTATUS = { active: 'Active', on_hold: 'On hold', done: 'Done' };
const today = () => todayIn((S.me.tz_offset_min ?? S.settings.tz_offset_min) - (S.me.day_start_min || 0));

const keyBlock = (p, big = false) => html`<span class="pkey${big ? ' big' : ''}" style="background:${p.color}" aria-hidden="true">${p.key}</span>`;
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
      ${shown.length ? html`<section class="panel flush"><div class="tbl-wrap"><table class="t v5-projects"><thead><tr><th>Project</th><th>Run by</th><th>Progress</th><th>Needs attention</th><th class="r">This month</th></tr></thead><tbody>
        ${sorted.map((p) => {
          const c = p.counts;
          const flags = [c.overdue ? html`<span class="v5-chip c-bad">${c.overdue} overdue</span>` : '', c.in_review ? html`<span class="v5-chip c-warn">${c.in_review} to review</span>` : '', c.unassigned ? html`<span class="v5-chip">${c.unassigned} not assigned</span>` : ''].filter(Boolean);
          return html`<tr class="link" data-k="p${p.id}" data-act="go" data-href="#/project?id=${p.id}" tabindex="0">
            <td><span class="v5-pn"><i style="background:${p.color}" aria-hidden="true"></i><span><b>${p.name}</b><span class="v5-sub">${p.client_id ? p.client : 'Internal'}${p.status === 'on_hold' ? ', on hold' : ''}${p.due_day && p.status !== 'done' ? html`, ${dueText(p)}` : ''}</span></span></span></td>
            <td>${p.lead ? (p.lead.id === S.me.id ? 'You' : p.lead.name) : html`<span class="faint">Nobody yet</span>`}</td>
            <td><span class="v5-prog"><span class="v5-bar"><i style="width:${c.progress_pct || 0}%"></i></span><span class="v5-sub">${c.total ? `${c.done} of ${c.total} done` : 'Nothing planned yet'}</span></span></td>
            <td>${flags.length ? html`<span class="v5-flags">${flags}</span>` : c.total ? html`<span class="good-ink small">On track</span>` : html`<span class="faint small">No tasks yet</span>`}</td>
            <td class="r num">${p.month_secs ? dur(p.month_secs) : html`<span class="faint">–</span>`}</td></tr>`;
        })}</tbody></table></div></section>`
        : html`<section class="panel">${empty(term ? 'No projects match' : show === 'open' ? (mgr ? 'No projects yet' : 'You are not in any project yet') : show === 'mine' ? 'No projects of yours' : `No ${show === 'done' ? 'finished' : show} projects`,
          !mgr ? 'A manager or project manager adds you to a project. Its tasks then show up here and in the desktop app.' : show === 'open' ? html`<button class="btn primary mt" data-act="project-new">${raw('+')} Create the first project</button>` : '')}</section>`}`;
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
    const bar = view.querySelector('.page-h > .tabs'), t = bar && bar.querySelector('.tab[aria-current="page"]');
    if (t && bar.scrollWidth > bar.clientWidth) { const l = t.offsetLeft - bar.offsetLeft, r = l + t.offsetWidth; if (l < bar.scrollLeft || r > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = Math.max(0, r - bar.clientWidth + 16); }
  },
  render({ p, tasks, client, assets, plan }, q) {
    const asked = { board: 'tasks', list: 'tasks', overview: 'about' }[q.get('tab')] || q.get('tab');
    const tab = ['about', 'members', 'client', 'assets', 'plan'].includes(asked) && (asked !== 'assets' || assets) && (asked !== 'client' || client) && (asked !== 'plan' || p.can_plan) ? asked : 'tasks';
    const tview = q.get('view') === 'list' || q.get('tab') === 'list' ? 'list' : 'board';
    const whoF = q.get('who') || '';
    const shown = whoF ? tasks.filter((t) => (whoF === 'none' ? t.assignee_id == null : String(t.assignee_id) === whoF)) : tasks;
    const tabs = [['tasks', 'Tasks'], ...(p.can_plan ? [['plan', 'Plan today']] : []), ['members', 'Team', p.members.length], ...(p.client_id || isMgr() ? [['client', p.client_id ? 'Client' : 'Share with a client']] : []), ['assets', 'Files'], ['about', 'About']];
    const waiting = tasks.filter((t) => t.review_mine).length;
    let body, sub = '';
    if (tab === 'about') body = overview(p, tasks);
    else if (tab === 'members') body = teamTab(p, plan && plan.day === plan.today ? plan : null);
    else if (tab === 'plan') body = planTab(p, plan);
    else if (tab === 'client') body = clientTab(p, client);
    else if (tab === 'assets') body = assetsPanel(assets, { onProject: true });
    else {
      const filter = select({ q: 'who', value: whoF, label: 'Assignee', options: [['', 'Everyone'], ['none', 'Unassigned'], ...p.members.map((m) => [String(m.id), m.id === S.me.id ? 'Me' : m.name])] });
      sub = html`<div class="subbar"><div class="seg" role="group" aria-label="View">${[['board', 'Board'], ['list', 'List']].map(([v, n]) => html`<button type="button" data-act="q" ${raw(qAttr('view', v === 'board' ? '' : v))} aria-pressed="${String(tview === v)}">${n}</button>`)}</div>${filter}<span class="muted small">${plural(shown.filter((t) => t.status !== 'done').length, 'open task')}.${tview === 'board' ? ' Drag cards between columns. Finished work goes to In review.' : ' Open a task to change it.'}</span></div>`;
      body = html`${shown.length ? (tview === 'board' ? boardHtml(shown, { showProject: false }) : listHtml(shown, { showProject: false })) : html`<section class="panel">${empty('No tasks here yet', html`<button class="btn primary mt" data-act="task-new" data-project="${p.id}">${raw('+')} Add the first task</button>`)}</section>`}`;
    }
    return html`
      <div class="page-h phead" style="--pc:${p.color}"><a class="crumb" href="#/projects">${icon('left')}Projects</a><div class="ph-id">${keyBlock(p, true)}<div><h1>${p.name} ${statusTag(p)}</h1>
          <p class="sub">${p.client ? `For ${p.client}. ` : ''}${p.lead ? `Run by ${p.lead.id === S.me.id ? 'you' : p.lead.name}.` : 'No project manager yet.'} ${p.counts.total ? `${p.counts.done} of ${plural(p.counts.total, 'task')} done` : 'No tasks yet'}${p.counts.overdue ? html`, <b class="bad-ink">${p.counts.overdue} overdue</b>` : ''}.${p.due_day && p.status !== 'done' ? ` Due ${dayShort(p.due_day)}.` : ''}</p></div></div>
        <div class="tools">${waiting ? html`<a class="btn" href="#/review">${icon('check')} Waiting for you <span class="tab-n">${waiting}</span></a>` : ''}${p.can_manage ? html`<button class="btn" data-act="project-settings">${icon('gear')} Settings</button>` : html`<button class="btn" data-act="guide-projects">${icon('help')} How it works</button>`}<button class="btn primary" data-act="task-new" data-project="${p.id}">${raw('+')} New task</button></div>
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
      <div class="field"><label class="f" for="pk">Key</label><input id="pk" name="key" maxlength="6" value="${p ? p.key : ''}" placeholder="MA" style="text-transform:uppercase"><p class="hint" data-key-hint>Tasks become ${p ? p.key : 'MA'}-1, -2…</p></div></div>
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
  const showKey = () => { if (hint) hint.textContent = `Tasks become ${(key.value || 'MA').toUpperCase()}-1, -2…`; };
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
