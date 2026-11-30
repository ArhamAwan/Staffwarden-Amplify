// Tasks: a board (To do / In progress / In review / Done) and a list, with a task panel for details,
// review, comments, files and history. Starting the desktop timer on a task tracks time against it.
import { html, raw, esc, dur, plural, dayShort, todayIn, addDays, icon, initials, avColor, relTime } from '../util.js';
import { get, post, patch, put, del, qs, download } from '../api.js';
import { S, actions, empty, toast, errMsg, openModal, confirmBox, qAttr, trap } from '../ui.js';
import { isMgr, loadPeople, select } from '../parts.js';
import { leave } from '../motion.js';
import { loadMyDay, myDay } from './pm.js';
import { openNewTask } from './newtask.js';

export const STATUS = { todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done' };
// god mode (the owner turns it on for someone): the same board, as a quest board
const GOD_COLS = { todo: 'Not started', in_progress: 'In battle', in_review: 'Awaiting judgment', done: 'Looted' };
const godOn = () => !!(S.me && S.me.fun_mode);
const questXp = (t) => Math.max(20, Math.round(t.estimate_min || 60));
export const PRIORITY = { urgent: 'Urgent', high: 'High', normal: 'Medium', low: 'Low' };
const RECUR = { none: 'Does not repeat', daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', monthly: 'Every month' };
const COLS = ['todo', 'in_progress', 'in_review', 'done'];
let cache = { tasks: [], projects: [], people: [] };

const myToday = () => todayIn((S.me.tz_offset_min ?? S.settings.tz_offset_min) - (S.me.day_start_min || 0));
export function dueChip(t) {
  if (!t.due_day) return '';
  const today = myToday();
  const label = t.due_day === today ? 'Today' : t.due_day === addDays(today, 1) ? 'Tomorrow' : t.due_day === addDays(today, -1) ? 'Yesterday' : dayShort(t.due_day);
  const cls = t.status === 'done' ? '' : t.overdue ? 'over' : t.due_today ? 'today' : '';
  return html`<span class="due ${cls}" title="Due ${dayShort(t.due_day)}">${icon('cal')}${t.overdue && t.status !== 'done' ? 'Overdue · ' : ''}${label}</span>`;
}
const prio = (p) => (p === 'normal' ? '' : html`<span class="prio p-${p}" title="${PRIORITY[p]} priority"><i></i>${PRIORITY[p]}</span>`);
// everyone on a task: one face, or up to three stacked and "+2" for the rest
export const peopleOf = (t) => (t.assignees && t.assignees.length ? t.assignees : t.assignee_id ? [{ id: t.assignee_id, name: t.assignee }] : []);
const who = (t) => {
  const ps = peopleOf(t);
  if (!ps.length) return html`<span class="avatar sm none" title="Unassigned">?</span>`;
  if (ps.length === 1) return html`<span class="avatar sm" style="background:${avColor(ps[0].id)}" title="${ps[0].name}">${initials(ps[0].name)}</span>`;
  const shown = ps.slice(0, ps.length > 3 ? 2 : 3), rest = ps.slice(shown.length);
  return html`<span class="avs" title="${ps.map((x) => x.name).join(', ')}" aria-label="${ps.map((x) => x.name).join(', ')}">${shown.map((x) => html`<span class="avatar sm" style="background:${avColor(x.id)}" aria-hidden="true">${initials(x.name)}</span>`)}${rest.length ? html`<span class="avatar sm more" aria-hidden="true">+${rest.length}</span>` : ''}</span>`;
};
export const peopleText = (t) => { const ps = peopleOf(t); return !ps.length ? null : ps.length === 1 ? ps[0].name : `${ps[0].name} +${ps.length - 1}`; };

export const projTag = (t) => (t.project ? html`<span class="proj"><i style="background:${t.project_color || '#9E98B6'}"></i><span class="proj-n">${t.project}</span></span>` : '');
// Time on a task against its estimate: "2h" before it starts, "1h 15m / 1h" once time is tracked.
export function hoursOf(t) {
  const est = t.estimate_min || 0, sec = t.tracked_secs || 0;
  if (!est && !sec) return null;
  const h = (m) => { const H = Math.floor(m / 60), M = Math.round(m % 60); return H ? (M ? `${H}h ${M}m` : `${H}h`) : `${M}m`; };
  const over = !!est && sec > est * 60;
  const text = !est ? dur(sec) : sec ? `${dur(sec)} / ${h(est)}` : h(est);
  const title = !est ? 'Time tracked (no estimate)' : over ? `Over its estimate of ${h(est)}` : sec ? `Tracked of ${h(est)} estimated` : 'Estimated';
  return { text, title, over };
}
const estChip = (t) => { const x = hoursOf(t); return x ? html`<span class="est${x.over ? ' over' : ''}" title="${x.title}">${x.text}</span>` : ''; };
const keyTag = (t) => (t.key ? html`<span class="tkey">${t.key}</span>` : '');
export function setTasks(list) { cache.tasks = list; }

// ---------------- filters shared by the Tasks page and a project's tasks ----------------
// Priority and deadline (and status, in a list) narrow what's shown; the choices live in the address.
export function fsel({ q, value, label, options }) {
  return html`<label class="sr" for="sel-${q}" data-k="lbl-${q}">${label}</label><select id="sel-${q}" class="fsel${value ? ' set' : ''}" data-q="${q}" data-k="sel-${q}" aria-label="${label}">${options.map(([v, t]) => html`<option value="${v}" ${String(v) === String(value) ? raw('selected') : ''}>${t}</option>`)}</select>`;
}
export const PRI_OPTS = [['', 'Any priority'], ['urgent', 'Urgent'], ['high', 'High'], ['normal', 'Medium'], ['low', 'Low']];
export const DUE_OPTS = [['', 'Any deadline'], ['overdue', 'Overdue'], ['today', 'Due today'], ['week', 'Due this week'], ['none', 'No deadline']];
export const ST_OPTS = [['', 'Any status'], ['todo', 'To do'], ['in_progress', 'In progress'], ['in_review', 'In review'], ['done', 'Done']];
export function taskFilters(q, { status = false } = {}) {
  const pick = (k, opts) => { const v = q.get(k) || ''; return opts.some(([o]) => o === v) ? v : ''; };
  const f = { pri: pick('pri', PRI_OPTS), due: pick('due', DUE_OPTS), st: status ? pick('st', ST_OPTS) : '' };
  const today = myToday(), week = addDays(today, 6);
  const match = (t) => (!f.pri || t.priority === f.pri)
    && (!f.st || t.status === f.st)
    && (!f.due || (f.due === 'none' ? !t.due_day
      : t.status === 'done' || !t.due_day ? false
      : f.due === 'overdue' ? t.due_day < today
      : f.due === 'today' ? t.due_day === today
      : t.due_day <= week));
  return { f, match, any: !!(f.pri || f.due || f.st) };
}
// clear the filters named on the button, keeping the rest of the address
actions['f-clear'] = (el) => {
  const [h, rest] = location.hash.split('?');
  const u = new URLSearchParams(rest || '');
  for (const k of (el.dataset.keys || '').split(',')) u.delete(k);
  const s = u.toString();
  location.hash = h + (s ? `?${s}` : '');
};

function card(t, { showProject = true } = {}) {
  return html`<article class="tcard${t.overdue ? ' is-over' : ''}" data-k="t${t.id}" draggable="true" data-task="${t.id}" data-act="open-task" data-id="${t.id}" tabindex="0" aria-label="${t.key ? t.key + ' ' : ''}${t.title}">
    <div class="tc-top">${keyTag(t)}${prio(t.priority)}${t.client ? (t.client_sees ? html`<span class="cvis yes" title="${t.client} can see this task and comment">${icon('eye')}Client sees</span>` : html`<span class="cvis no" title="Only the team sees this task">${icon('lock')}Team only</span>`) : ''}${showProject ? (t.project ? projTag(t) : html`<span class="proj none" title="This task is not in a project. Open it to choose one.">No project</span>`) : ''}${t.recurrence !== 'none' ? html`<span class="faint" title="${RECUR[t.recurrence]}">${icon('repeat')}</span>` : ''}</div>
    <h3>${t.title}</h3>
    ${godOn() && t.status !== 'done' && t.assignee_id === S.me.id ? html`<span class="px tc-xp${t.overdue ? ' boss' : ''}">${t.overdue ? 'BOSS · ' : ''}+${questXp(t)} XP</span>` : ''}
    ${t.steps && t.steps.total ? html`<span class="tc-steps"><span class="meter"><i style="width:${Math.round((t.steps.done / t.steps.total) * 100)}%"></i></span><span class="faint small">${t.steps.done} of ${t.steps.total} steps</span></span>` : ''}
    ${t.status === 'in_progress' && t.review_rounds ? html`<span class="tag late" style="margin-bottom:6px">Changes requested</span>` : ''}
    <div class="tc-foot">${who(t)}${dueChip(t)}<span class="tc-meta">${t.comment_count ? html`<span title="Comments">${icon('chat')}${t.comment_count}</span>` : ''}${t.file_count ? html`<span title="Files">${icon('clip')}${t.file_count}</span>` : ''}${estChip(t)}</span></div>
  </article>`;
}

// When something is due, in the words the list groups by
function whenOf(t, today) {
  if (!t.due_day) return 'none';
  if (t.overdue || t.due_day < today) return 'over';
  if (t.due_day === today) return 'today';
  if (t.due_day <= addDays(today, 6)) return 'week';
  return 'later';
}
// Group the list by project or by team (the team of the person doing it). The choice is kept in this browser.
function groupOf(q, { mgr, mineView, pid }) {
  let g = q.get('group');
  if (g == null) { try { g = localStorage.getItem('sw-task-group') || ''; } catch { g = ''; } }
  else { try { localStorage.setItem('sw-task-group', g); } catch { /* private window */ } }
  if (g === 'team' && (!mgr || mineView)) return '';
  if (g === 'project' && pid) return '';
  return g === 'project' || g === 'team' ? g : '';
}
function sections(open, group, projects) {
  const map = new Map();
  const add = (key, label, extra, t) => { if (!map.has(key)) map.set(key, { key, label, list: [], ...extra }); map.get(key).list.push(t); };
  if (group === 'project') {
    const byId = new Map(projects.map((p) => [p.id, p]));
    for (const t of open) {
      const p = t.project_id != null ? byId.get(t.project_id) : null;
      if (p) add(`p${p.id}`, p.name, { color: p.color || null, order: 0 }, t); else add('none', 'No project', { order: 1 }, t);
    }
  } else {
    const people = new Map((S.staff || S.people || []).map((u) => [u.id, u]));
    const teams = new Map((S.teams || []).map((x) => [x.id, x.name]));
    for (const t of open) {
      if (t.assignee_id == null) { add('open', 'Not assigned yet', { order: 2 }, t); continue; }
      const u = people.get(t.assignee_id) || (t.assignee_id === S.me.id ? S.me : null);
      const tid = u && u.team_id;
      if (tid && teams.has(tid)) add(`t${tid}`, teams.get(tid), { order: 0 }, t); else add('noteam', 'No team', { order: 1 }, t);
    }
  }
  return [...map.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}
const WHEN = [['over', 'Overdue', 'bad'], ['today', 'Today', 'warn'], ['week', 'This week', ''], ['later', 'Later', ''], ['none', 'No due date', '']];
function dueWords(t, today) {
  if (!t.due_day) return '';
  if (t.status === 'done') return 'Done';
  const days = Math.round((Date.parse(today) - Date.parse(t.due_day)) / 86400000);
  if (days > 0) return days === 1 ? '1 day late' : `${days} days late`;
  if (days === 0) return 'Today';
  if (days === -1) return 'Tomorrow';
  if (days > -7) return dayShort(t.due_day).split(',')[0];
  return dayShort(t.due_day);
}
// one task as a row: a tick to finish it, what it is, where it stands, when it's due
export function taskRow(t, { today = myToday(), showWho = false, showProject = true } = {}) {
  const mine = t.assignee_id === S.me.id || (!t.assignee_id && t.created_by === S.me.id);
  const canTick = t.status !== 'done' && t.status !== 'in_review' && (mine || t.can_manage);
  const stage = t.status === 'in_review' ? ['In review', 'warn'] : t.status === 'in_progress' && t.review_rounds ? ['Changes asked for', 'bad'] : t.status === 'in_progress' ? ['In progress', 'info'] : null;
  const w = whenOf(t, today);
  return html`<li class="v5-trow${t.status === 'done' ? ' is-done' : ''}" data-k="r${t.id}">
    ${canTick ? html`<button type="button" class="v5-tick" data-act="task-tick" data-id="${t.id}" aria-label="Finish ${t.title}"><span></span></button>` : t.status === 'done' ? html`<span class="v5-tick done" aria-hidden="true"><span></span></span>` : html`<span class="v5-tick off" aria-hidden="true"><span></span></span>`}
    ${showWho ? who(t) : ''}
    <span class="v5-tt" data-act="open-task" data-id="${t.id}" tabindex="0" role="button" aria-label="Open ${t.title}"><b>${t.title}</b><small>${[showWho ? (peopleText(t) || 'Not assigned') : null, showProject ? (t.project || 'No project') : null].filter(Boolean).join(', ')}${t.steps && t.steps.total ? `, ${t.steps.done} of ${t.steps.total} steps` : ''}</small></span>
    ${stage ? html`<span class="v5-chip c-${stage[1]}">${stage[0]}</span>` : ''}${t.priority === 'urgent' || t.priority === 'high' ? html`<span class="prio p-${t.priority}"><i></i>${PRIORITY[t.priority]}</span>` : ''}
    <span class="v5-due w-${t.status === 'done' ? 'done' : w}">${dueWords(t, today)}</span></li>`;
}

export default {
  title: 'Tasks',
  async load(q) {
    const mgr = isMgr();
    // managers and the owner start on everyone's tasks; everyone else on their own
    const assignee = q.get('who') || (mgr ? 'all' : 'me');
    const [tasks, projects, , day, sum] = await Promise.all([
      get(`/api/tasks${qs({ assignee, project: q.get('project') || null, q: q.get('q') })}`),
      get('/api/projects'),
      mgr ? loadPeople() : Promise.resolve([]),
      loadMyDay(),
      get('/api/tasks/summary').catch(() => ({})),
      mgr ? get('/api/teams').then((t) => { S.teams = t; }).catch(() => {}) : null,
    ]);
    // work waiting for me to approve, right at the top
    const review = sum.to_review ? (await get('/api/tasks?assignee=all&status=in_review').catch(() => [])).filter((t) => t.review_mine) : [];
    cache = { tasks, projects, people: mgr ? (S.staff || S.people) : [] };
    return { tasks, projects, assignee, day, review };
  },
  render({ tasks: all, projects, assignee, day, review }, q) {
    const mgr = isMgr(), today = myToday();
    const view = q.get('view') === 'board' ? 'board' : 'list';
    const { f, match, any: anyF } = taskFilters(q);
    const tasks = all.filter(match);
    const open = tasks.filter((t) => t.status !== 'done');
    const pid = /^\d+$/.test(q.get('project') || '') ? Number(q.get('project')) : null;
    const proj = pid && projects.find((p) => p.id === pid);
    const mineView = assignee === 'me';
    const group = groupOf(q, { mgr, mineView, pid });
    const person = !mineView && assignee !== 'all' && cache.people.find((p) => String(p.id) === String(assignee));
    const by = (w) => open.filter((t) => whenOf(t, today) === w);
    // the summary line counts everything in scope, not just what the filters show
    const openAll = all.filter((t) => t.status !== 'done');
    const over = openAll.filter((t) => whenOf(t, today) === 'over').length, dueToday = openAll.filter((t) => whenOf(t, today) === 'today').length;
    const say = !openAll.length ? 'Nothing open.' : [over ? `${over} overdue` : null, dueToday ? `${dueToday} due today` : null].filter(Boolean).join(', ') || plural(openAll.length, 'open task');
    const who = mineView ? '' : person ? `${person.name.split(' ')[0]} has ` : 'Your team has ';
    const summary = !openAll.length ? (mineView ? 'Nothing open. Add something below to keep track of it.' : 'Nothing open here.') : `${who ? who + say : say.charAt(0).toUpperCase() + say.slice(1)}.`;
    const scopes = mgr ? [['me', 'Mine'], ['all', 'Everyone']] : [];
    const tools = html`
      ${scopes.length ? html`<div class="seg" role="group" aria-label="Whose tasks">${scopes.map(([v, t]) => html`<button type="button" data-act="q" ${raw(qAttr('who', v === 'all' ? '' : v))} aria-pressed="${String(assignee === v)}">${t}</button>`)}</div>` : ''}
      <div class="seg" role="group" aria-label="View">${[['list', 'List'], ['board', 'Board']].map(([v, t]) => html`<button type="button" data-act="q" ${raw(qAttr('view', v === 'list' ? '' : v))} aria-pressed="${String(view === v)}">${t}</button>`)}</div>
      <button class="btn primary" data-act="task-new" data-project="${pid || ''}">${raw('+')} New task</button>`;
    const filters = html`<div class="v5-filters">
      ${mgr && cache.people.length ? select({ q: 'who', value: assignee === 'all' ? '' : String(assignee), label: 'Person', options: [['', 'Everyone'], ['me', 'Just me'], ['unassigned', 'Not assigned'], ...cache.people.filter((p) => p.id !== S.me.id).map((p) => [p.id, p.name])] }) : ''}
      ${projects.length ? select({ q: 'project', value: q.get('project') || '', label: 'Project', options: [['', 'All projects'], ['none', 'No project'], ...projects.filter((p) => !p.archived).map((p) => [p.id, p.name])] }) : ''}
      ${fsel({ q: 'pri', value: f.pri, label: 'Priority', options: PRI_OPTS })}${fsel({ q: 'due', value: f.due, label: 'Deadline', options: DUE_OPTS })}
      ${view === 'list' ? select({ q: 'group', value: group, label: 'Group by', options: [['', 'Group by due date'], ['project', 'Group by project'], ...(mgr && !mineView ? [['team', 'Group by team']] : [])] }) : ''}
      <label class="sr" for="tq">Search tasks</label><input id="tq" class="search" type="search" placeholder="Search tasks" value="${q.get('q') || ''}" data-q="q">
      ${anyF ? html`<button type="button" class="p3-clear" data-act="f-clear" data-keys="pri,due">Clear filters</button><span class="p3-count" role="status">Showing ${tasks.length} of ${plural(all.length, 'task')}</span>` : ''}</div>`;
    const reviewHtml = review.length ? html`<section class="v5-review" aria-labelledby="rv5-h"><h2 id="rv5-h">Waiting for your review <span class="v5-cnt">${review.length}</span></h2>
      ${review.slice(0, tUI.review).map((t) => html`<div class="v5-rvrow" data-k="rv${t.id}">${t.assignee ? html`<span class="avatar" style="background:${avColor(t.assignee_id)}">${initials(t.assignee)}</span>` : ''}
        <span class="v5-tt" data-act="open-task" data-id="${t.id}" tabindex="0" role="button"><b>${t.title}</b><small>${[t.assignee ? `${t.assignee} sent it` : null, t.project].filter(Boolean).join(', ')}</small></span>
        <span class="v5-rva"><button type="button" class="btn sm" data-act="t5-back" data-id="${t.id}">Send back</button><button type="button" class="btn sm good" data-act="t5-ok" data-id="${t.id}">Approve</button></span></div>`)}
      ${review.length > tUI.review ? html`<div class="v5-capm"><span>${tUI.review} of ${review.length}</span><button type="button" class="btn sm" data-act="t5-rvall">Show all ${review.length}</button></div>` : ''}</section>` : '';
    const quick = html`<form class="v5-quick" data-submit="t5-add" autocomplete="off"><span aria-hidden="true">+</span><label class="sr" for="t5q">Add a task</label><input id="t5q" name="title" maxlength="300" placeholder="${proj ? `Add a task to ${proj.name}` : 'Add a task for yourself, then press Enter'}"><input type="hidden" name="project_id" value="${pid || ''}"></form>`;
    const dayPanel = mineView && !q.get('q') && !pid ? myDay(day, { focus: q.get('view') === 'day' }) : '';
    let body;
    const nomatch = anyF && !tasks.length ? html`<p class="p3-nomatch" role="status">No tasks match these filters. Clear one or more of them to see more.</p>` : '';
    if (view === 'board') body = html`${nomatch}${boardHtml(tasks, { showProject: !pid, project: pid })}`;
    else {
      const showWho = !mineView;
      const groups = WHEN.map(([w, label, tone]) => [w, label, tone, by(w).sort((a, b) => (a.due_day || '').localeCompare(b.due_day || '') || ['urgent', 'high', 'normal', 'low'].indexOf(a.priority) - ['urgent', 'high', 'normal', 'low'].indexOf(b.priority))]).filter(([, , , l]) => l.length);
      const done = tasks.filter((t) => t.status === 'done');
      const sorted = (list) => list.sort((a, b) => ['over', 'today', 'week', 'later', 'none'].indexOf(whenOf(a, today)) - ['over', 'today', 'week', 'later', 'none'].indexOf(whenOf(b, today)) || (a.due_day || '9999').localeCompare(b.due_day || '9999') || ['urgent', 'high', 'normal', 'low'].indexOf(a.priority) - ['urgent', 'high', 'normal', 'low'].indexOf(b.priority));
      const byKey = group ? sections(open, group, projects) : null;
      if (byKey) {
        body = html`${byKey.length ? byKey.map((g, gi) => tgroup(`g-${g.key}`, html`${g.color ? raw(`<i class="v5-gdot" style="background:${esc(g.color)}"></i>`) : ''}${g.label}`, '', sorted(g.list), gi, open.length, (t) => taskRow(t, { today, showWho, showProject: group !== 'project' && !pid })))
          : html`<p class="v5-ok">${anyF ? 'No open tasks match these filters. Clear one or more of them to see more.' : q.get('q') ? 'No open tasks match your search.' : 'Nothing open. Nice.'}</p>`}
          ${done.length ? html`<details class="v5-done" data-k="done"><summary>Done in the last 14 days <span>${done.length}</span></summary><ul class="v5-tlist">${done.map((t) => taskRow(t, { today, showWho, showProject: !pid }))}</ul></details>` : ''}`;
      } else body = html`${groups.length ? groups.map(([w, label, tone, list], gi) => tgroup(`g${w}`, label, tone, list, gi, open.length, (t) => taskRow(t, { today, showWho, showProject: !pid })))
        : html`<p class="v5-ok">${anyF ? 'No open tasks match these filters. Clear one or more of them to see more.' : q.get('q') ? 'No open tasks match your search.' : 'Nothing open. Nice.'}</p>`}
        ${done.length ? html`<details class="v5-done" data-k="done"><summary>Done in the last 14 days <span>${done.length}</span></summary><ul class="v5-tlist">${done.map((t) => taskRow(t, { today, showWho, showProject: !pid }))}</ul></details>` : ''}`;
    }
    return html`
      <div class="page-h"><div><h1>${proj ? proj.name : mineView ? 'Your tasks' : person ? `${person.name}’s tasks` : 'Tasks'}</h1><p class="sub">${summary}</p></div>
        <div class="tools">${tools}</div></div>
      ${reviewHtml}${filters}${view === 'list' ? quick : ''}${dayPanel}${body}`;
  },
};
actions['t5-add'] = async (f) => {
  const title = f.title.value.trim();
  if (!title) { f.title.focus(); return; }
  const pid = f.project_id.value ? Number(f.project_id.value) : null;
  try { await post('/api/tasks', { title, ...(pid ? { project_id: pid } : {}) }); f.title.value = ''; toast('Added'); S.refresh(); } catch (e) { toast(errMsg(e), true); }
};
// A long list stays a screen or two: each group shows 8, then 12 more at a time, and with more than 20 open
// tasks the groups after the first start folded, with their count, so you open only what you need.
const tUI = { open: new Set(), n: new Map(), review: 5 };
function tgroup(key, label, tone, list, idx, total, row) {
  const folded = idx > 0 && total > 20 && !tUI.open.has(key);
  const n = tUI.n.get(key) || 8, shown = list.slice(0, n), left = list.length - shown.length;
  return html`<section class="v5-tg${folded ? ' folded' : ''}" data-k="${key}" aria-label="${typeof label === 'string' ? label : ''}">
    <h2 class="v5-gh ${tone}">${label} <span>${list.length}</span>${idx > 0 && total > 20 ? html`<button type="button" class="linkbtn v5-fold" data-act="t5-fold" data-k="${key}" aria-expanded="${folded ? 'false' : 'true'}">${folded ? 'Open' : 'Fold'}</button>` : ''}</h2>
    ${folded ? '' : html`<ul class="v5-tlist">${shown.map(row)}</ul>${left > 0 ? html`<div class="v5-capm"><span>${shown.length} of ${list.length}</span><button type="button" class="btn sm" data-act="t5-more" data-k="${key}">Show ${Math.min(12, left)} more</button>${left > 12 ? html`<button type="button" class="linkbtn" data-act="t5-more" data-k="${key}" data-all="1">Show all ${list.length}</button>` : ''}</div>` : ''}`}</section>`;
}
actions['t5-fold'] = (el) => { const k = el.dataset.k; if (tUI.open.has(k)) tUI.open.delete(k); else tUI.open.add(k); S.refresh(); };
actions['t5-more'] = (el) => { const k = el.dataset.k; tUI.n.set(k, el.dataset.all ? 1e6 : (tUI.n.get(k) || 8) + 12); S.refresh(); };
actions['t5-rvall'] = () => { tUI.review = 1e6; S.refresh(); };
// finish a task with one tick; work that needs approving goes to review instead
actions['task-tick'] = async (el) => {
  const id = el.dataset.id, row = el.closest('li');
  el.disabled = true; if (row) row.classList.add('is-ticking');
  try { await patch(`/api/tasks/${id}`, { status: 'done' }); toast('Done'); }
  catch (e) {
    if (e.status === 403 && /review/i.test(e.message)) {
      try { await patch(`/api/tasks/${id}`, { status: 'in_review' }); toast('Sent for review'); } catch (e2) { toast(errMsg(e2), true); el.disabled = false; if (row) row.classList.remove('is-ticking'); return; }
    } else { toast(errMsg(e), true); el.disabled = false; if (row) row.classList.remove('is-ticking'); return; }
  }
  S.refresh();
};
actions['t5-ok'] = async (el) => {
  el.disabled = true;
  try { await post(`/api/tasks/${el.dataset.id}/approve`); toast('Approved'); S.refresh(); } catch (e) { toast(errMsg(e), true); el.disabled = false; }
};
actions['t5-back'] = (el) => openModal({ title: 'Send it back', submit: 'Send back', body: html`<div class="field"><label class="f" for="t5-n">What needs to change?</label><textarea id="t5-n" name="note" maxlength="2000" data-mention></textarea><p class="hint">Sending work back counts as a round of changes.</p></div>`,
  onSubmit: async (fd) => { await post(`/api/tasks/${el.dataset.id}/send-back`, { note: fd.get('note') || null }); toast('Sent back'); S.refresh(); } });

// The board and the list, shared with the project page.
const HOLE = { todo: 'Nothing waiting. Drop a task here.', in_progress: 'Tasks someone has started show here.', in_review: 'Finished work waits here for approval.', done: 'Approved work lands here.' };
// The four columns always show, even with nothing in them; an empty one says what goes in it.
// starter: a project with no tasks yet gets one small card in To do with the one thing to do.
export function boardHtml(tasks, { showProject = true, project = null, starter = false, doneDays = 14 } = {}) {
  return html`<div class="board">${COLS.map((c) => {
    const list = tasks.filter((t) => t.status === c).sort((a, b) => a.position - b.position || a.id - b.id);
    const canAdd = c === 'todo' && project && !starter;
    return html`<section class="tcol c-${c}" data-k="col-${c}" data-col="${c}" aria-label="${STATUS[c]}">
      <header><i class="cdot" aria-hidden="true"></i><h2>${godOn() ? raw(`<span class="px">${GOD_COLS[c].toUpperCase()}</span>`) : STATUS[c]}</h2><span class="count num">${list.length}</span>${c === 'done' ? html`<span class="faint small">last ${doneDays} days</span>` : ''}${canAdd ? html`<button type="button" class="col-add" data-act="task-new" data-project="${project}" aria-label="New task in To do" title="New task">${icon('plus')}</button>` : ''}</header>
      <div class="tlist">${list.length ? list.map((t) => card(t, { showProject })) : starter && c === 'todo' ? html`<div class="starter"><b>Start with the first task</b><p>Break the work into small tasks people can pick up. Each one moves across these columns as it gets done.</p><button type="button" class="btn primary sm" data-act="task-new" data-project="${project}">${raw('+')} Add the first task</button></div>` : html`<p class="drop-hint">${HOLE[c]}</p>`}</div>
    </section>`;
  })}</div>`;
}
export function listHtml(tasks, { showProject = true } = {}) {
  const rows = [...tasks].sort((a, b) => COLS.indexOf(a.status) - COLS.indexOf(b.status) || (a.due_day || '9999').localeCompare(b.due_day || '9999'));
  return html`<section class="panel flush"><div class="tbl-wrap"><table class="t tasks-t"><thead><tr><th>Task</th><th>Status</th><th>People</th><th>Due</th><th>Priority</th><th class="r">Hours</th></tr></thead><tbody>
    ${rows.map((t) => html`<tr class="link" data-k="r${t.id}" data-act="open-task" data-id="${t.id}" tabindex="0">
      <td>${t.key ? html`<span class="tkey">${t.key}</span> ` : ''}<b>${t.title}</b>${showProject && t.project ? html`<br>${projTag(t)}` : ''}</td>
      <td><span class="st s-${t.status}">${STATUS[t.status]}</span></td>
      <td>${peopleOf(t).length ? html`<span class="who-cell">${who(t)}${peopleText(t)}</span>` : html`<span class="faint">Unassigned</span>`}</td>
      <td>${dueChip(t) || html`<span class="faint">–</span>`}</td>
      <td><span class="prio p-${t.priority}"><i></i>${PRIORITY[t.priority]}</span></td>
      <td class="r num">${hoursOf(t) ? html`<span class="${hoursOf(t).over ? 'warn-ink' : ''}" title="${hoursOf(t).title}">${hoursOf(t).text}</span>` : html`<span class="faint">–</span>`}</td></tr>`)}
  </tbody></table></div></section>`;
}

// ---------------- drag and drop on the board ----------------
let dragId = null;
document.addEventListener('dragstart', (e) => {
  const c = e.target.closest && e.target.closest('.tcard[data-task]');
  if (!c) return;
  dragId = Number(c.dataset.task);
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', String(dragId));
  c.classList.add('dragging');
});
document.addEventListener('dragend', (e) => { const c = e.target.closest && e.target.closest('.tcard'); if (c) c.classList.remove('dragging'); document.querySelectorAll('.tcol.over').forEach((x) => x.classList.remove('over')); });
document.addEventListener('dragover', (e) => {
  const col = e.target.closest && e.target.closest('.tcol[data-col]');
  if (!col || dragId == null) return;
  e.preventDefault();
  document.querySelectorAll('.tcol.over').forEach((x) => x !== col && x.classList.remove('over'));
  col.classList.add('over');
});
document.addEventListener('drop', async (e) => {
  const col = e.target.closest && e.target.closest('.tcol[data-col]');
  if (!col || dragId == null) return;
  e.preventDefault();
  col.classList.remove('over');
  const id = dragId; dragId = null;
  const t = cache.tasks.find((x) => x.id === id);
  if (!t) return;
  const to = col.dataset.col;
  // position: just above the card it was dropped on, or at the end
  const over = e.target.closest('.tcard[data-task]');
  const list = cache.tasks.filter((x) => x.status === to && x.id !== id).sort((a, b) => a.position - b.position);
  let position = list.length ? list[list.length - 1].position + 1 : 1;
  if (over) { const i = list.findIndex((x) => x.id === Number(over.dataset.task)); if (i >= 0) position = i === 0 ? list[0].position - 1 : (list[i - 1].position + list[i].position) / 2; }
  try {
    if (to === t.status) { await patch(`/api/tasks/${id}`, { position }); }
    else await moveTo(t, to, position);
    S.refresh();
  } catch (err) { toast(errMsg(err), true); }
});

// Moving between columns follows the review rules: a manager dropping into Done approves, dropping a task
// out of review sends it back (with a reason).
async function moveTo(t, to, position) {
  const reviewer = !!t.can_approve && t.assignee_id !== S.me.id;
  if (t.status === 'in_review' && to === 'done' && reviewer) { await post(`/api/tasks/${t.id}/approve`); toast('Approved'); return; }
  if (t.status === 'in_review' && (to === 'in_progress' || to === 'todo') && reviewer) { await sendBack(t); return; }
  await patch(`/api/tasks/${t.id}`, { status: to, ...(position != null ? { position } : {}) });
  if (to === 'in_review') toast('Sent for review');
}
function sendBack(t) {
  return new Promise((resolve, reject) => openModal({
    title: `Send "${t.title}" back`, submit: 'Send back', top: true,
    body: html`<div class="field"><label class="f" for="sb">What needs to change?</label><textarea id="sb" name="note" required maxlength="2000" placeholder="This is posted as a comment for ${t.assignee || 'them'}"></textarea><p class="hint">Sending work back counts against first-time accuracy.</p></div>`,
    onSubmit: async (fd) => { try { await post(`/api/tasks/${t.id}/send-back`, { note: fd.get('note') }); toast('Sent back with your note'); resolve(); } catch (e) { reject(e); throw e; } },
  }));
}

// ---------------- create ----------------
// Who a task can go to: managers pick anyone they manage; a project lead picks the project's members;
// everyone else takes it themselves (or leaves a project task open for someone to pick up).
export function assigneeOptions(projectId, projects, selected) {
  const p = projects.find((x) => x.id === Number(projectId));
  let list = [];
  if (isMgr()) list = (S.staff || S.people || []).filter((x) => x.id !== S.me.id);
  else if (p && p.my_role === 'lead') list = p.members.filter((m) => m.id !== S.me.id);
  const opts = [`<option value="${S.me.id}" ${selected === S.me.id ? 'selected' : ''}>Me</option>`,
    ...list.map((x) => `<option value="${x.id}" ${selected === x.id ? 'selected' : ''}>${esc(x.name)}${p && isMgr() && !p.members.some((m) => m.id === x.id) && p.access !== 'everyone' ? ' (will join the project)' : ''}</option>`)];
  if (selected != null && selected !== S.me.id && !list.some((x) => x.id === selected)) opts.push(`<option value="${selected}" selected>Current assignee</option>`);
  if (p || isMgr()) opts.push(`<option value="" ${selected == null ? 'selected' : ''}>Unassigned${p ? ' (anyone in the project can pick it up)' : ''}</option>`);
  return opts.join('');
}
function fieldsHtml(t, { projects, projectId }) {
  const pid = t ? t.project_id : projectId != null ? Number(projectId) : null;
  return html`
    <div class="field"><label class="f" for="tt">Task</label><input id="tt" name="title" required maxlength="200" value="${t ? t.title : ''}" placeholder="What needs doing?"></div>
    <div class="field"><label class="f" for="td">Description</label><textarea id="td" name="description" maxlength="10000" placeholder="Details, links, acceptance criteria">${t ? t.description : ''}</textarea></div>
    <div class="grid3">
      <div class="field"><label class="f" for="tpr">Project</label><select id="tpr" name="project_id"><option value="">No project</option>${projects.filter((p) => !p.archived).map((p) => html`<option value="${p.id}" ${pid === p.id ? raw('selected') : ''}>${p.key} · ${p.name}</option>`)}</select></div>
      <div class="field"><label class="f" for="ta">Assignee</label><select id="ta" name="assignee_id">${raw(assigneeOptions(pid, projects, t ? t.assignee_id : S.me.id))}</select></div>
      <div class="field"><label class="f" for="tdue">Due date</label><input id="tdue" type="date" name="due_day" value="${(t && t.due_day) || ''}"></div></div>
    <div class="grid3">
      <div class="field"><label class="f" for="tp">Priority</label><select id="tp" name="priority">${Object.entries(PRIORITY).map(([v, n]) => html`<option value="${v}" ${(t ? t.priority : 'normal') === v ? raw('selected') : ''}>${n}</option>`)}</select></div>
      <div class="field"><label class="f" for="test">Estimate (hours)</label><input id="test" name="estimate_h" type="number" min="0" max="1000" step="0.25" value="${t && t.estimate_min != null ? t.estimate_min / 60 : ''}" placeholder="Optional"></div>
      <div class="field"><label class="f" for="trc">Repeats</label><select id="trc" name="recurrence">${Object.entries(RECUR).map(([v, n]) => html`<option value="${v}" ${(t ? t.recurrence : 'none') === v ? raw('selected') : ''}>${n}</option>`)}</select><p class="hint">The next one is created when this is done</p></div></div>`;
}
const readFields = (fd) => ({
  title: fd.get('title'), description: fd.get('description') || null, priority: fd.get('priority'), due_day: fd.get('due_day') || null,
  project_id: fd.get('project_id') ? Number(fd.get('project_id')) : null, recurrence: fd.get('recurrence'),
  estimate_min: fd.get('estimate_h') ? Math.round(Number(fd.get('estimate_h')) * 60) : null,
  assignee_id: fd.get('assignee_id') ? Number(fd.get('assignee_id')) : null,
});

// New task opens its own window (pages/newtask.js): project, steps, and a picker under each chip
actions["task-new"] = async (el) => {
  const projectId = el && el.dataset && el.dataset.project ? Number(el.dataset.project) : null;
  try { await openNewTask({ projectId }); } catch (e) { toast(errMsg(e), true); }
};

// ---------------- the task panel ----------------
let panel = null;
actions['open-task'] = (el) => openTask(Number(el.dataset.id));
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-act="open-task"]') && !e.target.closest('.tpanel')) { e.preventDefault(); openTask(Number(e.target.dataset.id)); }
});

// every way of opening a task goes to the task page; links from notifications (#/tasks?task=12) are swapped for it
export async function openTask(id) {
  const to = `#/task?id=${Number(id)}`;
  if (/[?&]task=\d+/.test(location.hash)) location.replace(to); else location.hash = to;
}
// the old side panel, kept for now
export async function openTaskPanel(id) {
  if (panel) panel.close(false);
  const opener = document.activeElement;
  const scrim = document.createElement('div');
  scrim.className = 'scrim tpanel-scrim';
  scrim.innerHTML = '<aside class="tpanel" role="dialog" aria-modal="true" aria-label="Task"><div class="skeleton" style="height:100%"></div></aside>';
  document.getElementById('overlay').appendChild(scrim);
  const box = scrim.querySelector('.tpanel');
  let t = null, projects = [];
  const close = (refocus = true) => {
    document.removeEventListener('keydown', onKey, true); leave(scrim); panel = null;
    // opened from a link (#/tasks?task=12): drop it from the address so a refresh does not reopen it
    if (/[?&]task=/.test(location.hash)) history.replaceState(null, '', location.hash.replace(/([?&])task=\d+&?/, '$1').replace(/[?&]$/, '')); if (refocus && opener && opener.focus && document.contains(opener)) opener.focus(); };
  function onKey(e) {
    if (!scrim.isConnected || document.getElementById('overlay').lastElementChild !== scrim) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); } else trap(box, e);
  }
  document.addEventListener('keydown', onKey, true);
  scrim.addEventListener('mousedown', (e) => { if (e.target === scrim) close(); });
  panel = { close, id };

  async function load() {
    try {
      [t, projects] = await Promise.all([get(`/api/tasks/${id}`), get('/api/projects')]);
      if (isMgr()) await loadPeople();
      render();
    } catch (e) { box.innerHTML = `<div class="empty"><b>Couldn't open this task</b>${esc(errMsg(e))}</div>`; }
  }
  const after = async (msg) => { if (msg) toast(msg); S.refresh(); await load(); };
  const canEdit = () => t.can_manage || t.created_by === S.me.id;

  function actionsFor() {
    const mine = t.is_mine || (t.assignee_id == null && t.created_by === S.me.id);
    const btn = (act, label, cls = '') => `<button class="btn ${cls}" data-tp="${act}">${label}</button>`;
    const out = [];
    if (t.assignee_id == null && t.project_id && t.status !== 'done') out.push(btn('pickup', 'Assign to me', 'primary'));
    if (t.status === 'in_review' && t.can_approve && !t.is_mine) out.push(btn('approve', `${icon('check')} Approve`, t.review_mine === false ? '' : 'primary'), btn('sendback', 'Send back'));
    if (mine && t.status === 'todo') out.push(btn('status:in_progress', 'Start working'));
    if (mine && (t.status === 'todo' || t.status === 'in_progress')) {
      const personal = t.created_by === S.me.id;
      if (personal && !t.can_manage) out.push(btn('status:done', `${icon('check')} Mark done`, 'primary'));
      else if (!t.can_manage || t.is_mine) out.push(btn('status:in_review', 'Send for review', 'primary'));
    }
    if (mine && t.status === 'in_review') out.push(btn('status:in_progress', 'Withdraw from review'));
    if (t.can_manage && t.status !== 'done' && t.status !== 'in_review') out.push(btn('status:done', `${icon('check')} Mark done`, out.some((b) => b.includes('primary')) ? '' : 'primary'));
    if (t.status === 'done' && (t.can_manage || t.created_by === S.me.id)) out.push(btn('status:todo', 'Reopen'));
    return out.join('');
  }

  function render() {
    const est = t.estimate_min ? Math.min(100, Math.round((100 * t.tracked_secs) / (t.estimate_min * 60))) : null;
    const editable = canEdit();
    const opt = (sel, v) => (sel === v ? 'selected' : '');
    box.innerHTML = `
      <header class="tp-head">
        <div class="tp-crumbs">${t.key ? `<span class="tkey">${esc(t.key)}</span>` : ''}<span class="st s-${t.status}">${STATUS[t.status]}</span>${t.project ? `<a class="muted small" href="#/project?id=${t.project_id}">${esc(t.project)}</a>` : ''}${t.review_rounds ? `<span class="tag late">Sent back ${t.review_rounds}×</span>` : ''}${t.status === 'done' && t.first_time != null ? `<span class="tag ${t.first_time ? 'present' : 'late'}">${t.first_time ? 'Approved first time' : 'Approved after changes'}</span>` : ''}</div>
        <button class="btn icon" data-tp="close" aria-label="Close">${icon('x')}</button>
      </header>
      <div class="tp-body">
        ${editable ? `<textarea class="tp-title" data-f="title" rows="1" maxlength="200" aria-label="Task title">${esc(t.title)}</textarea>` : `<h2 class="tp-title">${esc(t.title)}</h2>`}
        <div class="tp-actions">${actionsFor()}</div>
        <dl class="tp-grid">
          <dt>Assignee</dt><dd>${t.can_manage ? `<select data-f="assignee_id">${assigneeOptions(t.project_id, projects, t.assignee_id)}</select>` : esc(t.assignee || 'Unassigned')}</dd>
          <dt>Due</dt><dd>${editable ? `<input type="date" data-f="due_day" value="${t.due_day || ''}">` : (t.due_day ? esc(dayShort(t.due_day)) : 'No deadline')} ${t.overdue ? '<span class="tag absent">Overdue</span>' : t.due_today ? '<span class="tag late">Due today</span>' : ''}</dd>
          <dt>Priority</dt><dd>${editable ? `<select data-f="priority">${Object.entries(PRIORITY).map(([v, n]) => `<option value="${v}" ${opt(t.priority, v)}>${n}</option>`).join('')}</select>` : PRIORITY[t.priority]}</dd>
          <dt>Project</dt><dd>${editable ? `<select data-f="project_id"><option value="">No project</option>${projects.map((p) => `<option value="${p.id}" ${opt(t.project_id, p.id)}>${esc(p.key + ' · ' + p.name)}</option>`).join('')}</select>` : t.project ? `<a href="#/project?id=${t.project_id}">${esc(t.project)}</a>` : 'No project'}</dd>
          <dt>Repeats</dt><dd>${editable ? `<select data-f="recurrence">${Object.entries(RECUR).map(([v, n]) => `<option value="${v}" ${opt(t.recurrence, v)}>${n}</option>`).join('')}</select>` : RECUR[t.recurrence]}</dd>
          ${t.client ? `<dt>Client sees it</dt><dd>${t.can_manage ? `<select data-f="client_visible" aria-label="Does ${esc(t.client)} see this task?"><option value="" ${t.client_visible == null ? 'selected' : ''}>Their setting: ${t.client_sees ? 'shared' : 'not shared'}</option><option value="1" ${t.client_visible === 1 ? 'selected' : ''}>Shared with ${esc(t.client)}</option><option value="0" ${t.client_visible === 0 ? 'selected' : ''}>Team only</option></select>` : t.client_sees ? `Yes, ${esc(t.client)} sees it` : 'No, team only'}</dd>` : ''}
          ${t.milestones && t.milestones.length ? `<dt>Milestone</dt><dd>${editable ? `<select data-f="milestone_id"><option value="">None</option>${t.milestones.map((m) => `<option value="${m.id}" ${opt(t.milestone_id, m.id)}>${esc(m.title)}${m.done_at ? ' (done)' : ''}</option>`).join('')}</select>` : esc((t.milestones.find((m) => m.id === t.milestone_id) || {}).title || 'None')}</dd>` : ''}
          <dt>Time tracked</dt><dd><b class="num">${dur(t.tracked_secs)}</b> <span class="muted small">in ${plural(t.sessions, 'session')}${t.estimate_min ? ` of ${dur(t.estimate_min * 60)} estimated` : ''}</span>${est != null ? `<span class="meter ${est > 100 ? 'bad' : ''}" style="display:block;margin-top:6px"><i style="width:${est}%"></i></span>` : ''}</dd>
        </dl>
        <section class="tp-sec"><h3>Description</h3>${editable ? `<textarea class="tp-desc" data-f="description" maxlength="10000" placeholder="Add details">${esc(t.description)}</textarea>` : `<p class="tp-text">${esc(t.description || 'No description.')}</p>`}</section>
        <section class="tp-sec tp-steps"><h3>Steps <span class="faint">${t.steps_list && t.steps_list.length ? `${t.steps_list.filter((x) => x.done).length} of ${t.steps_list.length}` : ''}</span></h3>
          ${t.client && t.client_sees ? `<p class="hint" style="margin:-4px 0 8px">${esc(t.client)} sees how many steps are done, and each step’s name.</p>` : ''}
          <ul class="tp-stl">${(t.steps_list || []).map((x, i) => `<li><label class="check"><input type="checkbox" data-step="${i}" ${x.done ? 'checked' : ''} ${editable || t.is_mine ? '' : 'disabled'}><span class="${x.done ? 'done' : ''}">${esc(x.title)}</span></label>${editable || t.is_mine ? `<button class="linkbtn faint small" data-tp="delstep:${i}" aria-label="Remove ${esc(x.title)}">Remove</button>` : ''}</li>`).join('')}</ul>
          ${editable || t.is_mine ? '<form class="tp-stadd" data-tp-step><input name="title" maxlength="200" placeholder="Add a step" aria-label="Add a step" required><button class="btn sm" type="submit">Add</button></form>' : ''}</section>
        <section class="tp-sec"><h3>Files <span class="faint">${t.files.length || ''}</span></h3>
          ${t.files.length ? `<ul class="tp-files">${t.files.map((f) => `<li>${icon('clip')}<button class="linkbtn" data-tp="file:${f.id}" data-name="${esc(f.name)}">${esc(f.name)}</button><span class="muted small">${Math.max(1, Math.round(f.size / 1024))} KB · ${esc(f.user || '')}</span>${f.user_id === S.me.id || t.can_manage ? `<button class="linkbtn danger-ink" data-tp="delfile:${f.id}" aria-label="Remove ${esc(f.name)}">Remove</button>` : ''}</li>`).join('')}</ul>` : ''}
          <label class="btn sm upload">${icon('clip')} Attach a file<input type="file" data-tp-file hidden></label><span class="hint" style="margin-left:8px">Up to 5 MB</span></section>
        <section class="tp-sec"><h3>Comments <span class="faint">${t.comments.length || ''}</span></h3>
          <ul class="tp-comments">${t.comments.map((c) => `<li><span class="avatar sm" style="background:${avColor(c.user_id)}">${esc(initials(c.user || '?'))}</span><div><p><b>${esc(c.user || 'Someone')}</b>${c.from_client ? ` <span class="ch-tag client">${esc(t.client || 'Client')}</span>` : ''}${c.team_only ? ` <span class="ch-tag note">Team only</span>` : ''} <span class="muted small">${esc(relTime(c.created_at))}</span>${c.user_id === S.me.id || t.can_manage ? ` <button class="linkbtn faint small" data-tp="delc:${c.id}">Delete</button>` : ''}</p>${c.body ? `<p class="tp-text">${esc(c.body)}</p>` : ''}${c.file ? `<button class="linkbtn small" data-tp="cfile:${c.id}" data-url="${esc(c.file.url)}" data-name="${esc(c.file.name)}">${icon('clip')} ${esc(c.file.name)}</button>` : ''}</div></li>`).join('')}</ul>
          <form class="tp-compose" data-tp-form><label class="sr" for="tpc">Write a comment</label><textarea id="tpc" name="body" maxlength="4000" rows="2" placeholder="Write a comment" required></textarea>${t.client && t.client_sees ? `<label class="check small tp-teamonly"><input type="checkbox" name="team_only" value="1"><span>Team only: ${esc(t.client)} won't see it</span></label>` : ''}<button class="btn primary sm" type="submit">Comment</button></form></section>
        <details class="tp-sec tp-hist"><summary>History</summary><ul>${t.events.map((e) => `<li><span class="muted small num">${esc(relTime(e.at))}</span> ${esc(e.user || 'Someone')} ${esc(EVENT[e.kind] || e.kind)}${e.detail ? `: <span class="muted">${esc(e.detail)}</span>` : ''}</li>`).join('')}</ul></details>
        ${t.can_manage || (t.created_by === S.me.id && t.is_mine) ? '<div class="tp-sec"><button class="btn danger sm" data-tp="delete">Delete task</button></div>' : ''}
      </div>`;
    const ti = box.querySelector('.tp-title[data-f]');
    if (ti) { const fit = () => { ti.style.height = 'auto'; ti.style.height = ti.scrollHeight + 'px'; }; fit(); ti.addEventListener('input', fit); }
  }

  // field edits save on change
  box.addEventListener('change', async (e) => {
    const f = e.target.dataset && e.target.dataset.f;
    if (f) {
      let v = e.target.value;
      if (f === 'assignee_id' || f === 'project_id') v = v ? Number(v) : null;
      if (f === 'due_day') v = v || null;
      if (f === 'client_visible' || f === 'milestone_id') v = v === '' ? null : Number(v);
      if (f === 'title' && !v.trim()) { e.target.value = t.title; return; }
      try { await patch(`/api/tasks/${t.id}`, { [f]: v }); await after(f === 'assignee_id' ? 'Reassigned' : null); } catch (err) { toast(errMsg(err), true); }
      return;
    }
    if (e.target.matches('[data-step]')) {
      const list = (t.steps_list || []).map((x, i) => ({ id: x.id, title: x.title, done: i === Number(e.target.dataset.step) ? e.target.checked : x.done }));
      try { await put(`/api/tasks/${t.id}/steps`, { steps: list }); await after(); } catch (err) { toast(errMsg(err), true); }
      return;
    }
    if (e.target.matches('[data-tp-file]') && e.target.files[0]) {
      const file = e.target.files[0];
      if (file.size > 5 * 1024 * 1024) { toast('Files can be at most 5 MB', true); return; }
      const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(file); });
      try { await post(`/api/tasks/${t.id}/files`, { name: file.name, mime: file.type || null, data_base64: b64 }); await after('File attached'); } catch (err) { toast(errMsg(err), true); }
    }
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.tp-title')) { e.preventDefault(); e.target.blur(); } });
  box.addEventListener('submit', async (e) => {
    if (e.target.matches('[data-tp-step]')) {
      e.preventDefault();
      const title = e.target.title.value.trim(); if (!title) return;
      try { await put(`/api/tasks/${t.id}/steps`, { steps: [...(t.steps_list || []).map((x) => ({ id: x.id, title: x.title, done: x.done })), { title }] }); await after(); box.querySelector('[data-tp-step] input')?.focus(); } catch (err) { toast(errMsg(err), true); }
      return;
    }
    if (!e.target.matches('[data-tp-form]')) return;
    e.preventDefault();
    const fd = new FormData(e.target), body = fd.get('body');
    if (!String(body).trim()) return;
    try { await post(`/api/tasks/${t.id}/comments`, { body, team_only: fd.get('team_only') === '1' }); await after(); box.querySelector('#tpc')?.focus(); } catch (err) { toast(errMsg(err), true); }
  });
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tp]');
    if (!b) return;
    const [a, arg] = b.dataset.tp.split(':');
    try {
      if (a === 'close') return close();
      if (a === 'pickup') { await patch(`/api/tasks/${t.id}`, { assignee_id: S.me.id }); return after('It is yours'); }
      if (a === 'approve') { await post(`/api/tasks/${t.id}/approve`); return after('Approved'); }
      if (a === 'sendback') { await sendBack(t); return after(); }
      if (a === 'status') { await moveTo(t, arg); return after(arg === 'done' ? 'Done' : arg === 'in_progress' && t.status === 'todo' ? 'Started' : null); }
      if (a === 'file') return download(`/api/tasks/${t.id}/files/${arg}`, b.dataset.name);
      if (a === 'delfile') { await del(`/api/tasks/${t.id}/files/${arg}`); return after('File removed'); }
      if (a === 'delc') { await del(`/api/tasks/${t.id}/comments/${arg}`); return after(); }
      if (a === 'delstep') { await put(`/api/tasks/${t.id}/steps`, { steps: (t.steps_list || []).filter((_, i) => i !== Number(arg)).map((x) => ({ id: x.id, title: x.title, done: x.done })) }); return after(); }
      if (a === 'cfile') return download(b.dataset.url, b.dataset.name);
      if (a === 'delete') {
        if (!(await confirmBox({ title: 'Delete this task?', message: 'Its comments and files are deleted too. Time already tracked is kept.', confirm: 'Delete task', danger: true }))) return;
        await del(`/api/tasks/${t.id}`); toast('Task deleted'); S.refresh(); return close();
      }
    } catch (err) { toast(errMsg(err), true); }
  });
  await load();
  box.querySelector('[data-tp="close"]')?.focus();
}
const EVENT = { member: 'added a project member', created: 'created it', status: 'changed the status', submitted: 'sent it for review', sent_back: 'sent it back', approved: 'approved it', completed: 'marked it done', reopened: 'reopened it', withdrawn: 'withdrew it from review', assigned: 'reassigned it', due: 'changed the deadline', edited: 'edited', file: 'attached a file' };
