// Projects and tasks, for managers and the owner: where each project stands and every open task across them.
// Look only, like the rest of the app: changes are made on the website.
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { addDays, dayLong, dayOf, dur, md, plural } from '../lib/format';
import { offlineSince, useFmt, useProject, useProjects, useTask, useTeamDash, useTeamTasks } from '../lib/hooks';
import { C } from '../lib/theme';
import { Avatar, Card, CardTitle, Chips, Empty, Fig, Icon, KRow, Lead, Meter, Note, Pill, Problem, Row, Screen, Seg, SkelPage, Tx } from '../ui/kit';

const STATUS: Record<string, string> = { todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done' };
const open = (t: any) => t.status !== 'done';

// the manager's day, as the server sees it
function useToday(): string {
  const f = useFmt();
  const d = useTeamDash().data?.day;
  return d || dayOf(new Date().toISOString(), f);
}
function dueText(t: any, today: string, f: ReturnType<typeof useFmt>): string {
  if (!t.due_day) return 'no due date';
  if (t.due_day < today && open(t)) return `was due ${md(t.due_day, f).replace(' ', '\u00a0')}`;
  if (t.due_day === today) return 'due today';
  if (t.due_day === addDays(today, 1)) return 'due tomorrow';
  return `due ${md(t.due_day, f).replace(' ', '\u00a0')}`;
}
const who = (t: any) => (t.assignees && t.assignees.length > 1 ? `${t.assignees[0].name} and ${t.assignees.length - 1} more` : t.assignee || 'No one yet');
const isLate = (t: any, today: string) => open(t) && !!t.overdue;
const late = (p: any) => (p.counts?.overdue || 0) > 0 || !!p.overdue;

function TaskRow({ t, today, first }: { t: any; today: string; first?: boolean }) {
  const f = useFmt();
  const lateNow = isLate(t, today);
  return (
    <Row first={first} lines={2} lead={t.assignee ? <Avatar name={t.assignee} /> : <Lead icon="tasks" />} title={t.title}
      sub={`${t.key ? `${t.key} · ` : ''}${who(t)} · ${t.status === 'in_review' ? 'sent for review' : dueText(t, today, f)}`} subTone={lateNow ? 'bad' : undefined}
      right={lateNow ? <Pill label="Late" tone="bad" /> : t.status === 'in_review' ? <Pill label="Review" /> : <Fig value={dur(t.tracked_secs)} size={15} />}
      chevron={false} onPress={() => router.push(`/work/task/${t.id}`)} label={`${t.title}, ${who(t)}`} />
  );
}

function ProjectCard({ p, i }: { p: any; i: number }) {
  const f = useFmt();
  const c = p.counts || {};
  const pct = c.progress_pct ?? 0;
  const bits = [p.lead ? `${p.lead.name} leads` : 'No manager', p.client || null, p.due_day ? `due ${md(p.due_day, f)}` : null].filter(Boolean).join(' · ');
  return (
    <Card i={i}>
      <Row first title={p.name} sub={bits} lines={2} onPress={() => router.push(`/work/project/${p.id}`)} label={`${p.name}, ${pct}% done`}
        right={<Fig value={c.total ? `${pct}%` : '–'} size={19} />} />
      <Meter pct={pct} tone={late(p) ? 'warn' : undefined} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10, marginTop: 9 }}>
        <Tx size={13.5} color={late(p) ? C.amber : C.soft} style={{ flexShrink: 1 }}>{c.total ? `${c.done} of ${c.total} done${c.overdue ? ` · ${c.overdue} late` : ''}` : 'No tasks yet'}</Tx>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}><Fig value={dur(p.week_secs)} size={14} color={C.soft} /><Tx size={13.5} color={C.mute}>this week</Tx></View>
      </View>
    </Card>
  );
}

type Filter = 'all' | 'late' | 'review' | 'soon';
export default function Work() {
  const f = useFmt();
  const today = useToday();
  const [view, setView] = useState<'Projects' | 'Tasks'>('Projects');
  const [filter, setFilter] = useState<Filter>('all');
  const [shut, setShut] = useState(true);
  const pq = useProjects(true);
  const tq = useTeamTasks();
  const projects = pq.data || [];
  const active = projects.filter((p) => p.status === 'active' && !p.archived);
  const rest = projects.filter((p) => !(p.status === 'active' && !p.archived));
  const tasks = useMemo(() => (tq.data || []).filter(open), [tq.data]);
  const soonEnd = addDays(today, 7);
  const groups = useMemo(() => {
    const lateL = tasks.filter((t) => isLate(t, today)), review = tasks.filter((t) => !isLate(t, today) && t.status === 'in_review');
    const taken = new Set([...lateL, ...review].map((t) => t.id));
    const soon = tasks.filter((t) => !taken.has(t.id) && t.due_day && t.due_day <= soonEnd).sort((a, b) => a.due_day.localeCompare(b.due_day));
    soon.forEach((t) => taken.add(t.id));
    const later = tasks.filter((t) => !taken.has(t.id)).sort((a, b) => (a.due_day || '9999').localeCompare(b.due_day || '9999'));
    return { late: lateL, review, soon, later };
  }, [tasks, today, soonEnd]);
  const stale = offlineSince(view === 'Projects' ? pq : tq);
  const refresh = () => Promise.all([pq.refetch(), tq.refetch()]);
  const list = (title: string, rows: any[], i: number) => (rows.length ? (
    <Card tight key={title} i={i}><View style={{ paddingTop: 8 }}><CardTitle title={title} right={String(rows.length)} /></View>{rows.map((t, n) => <TaskRow key={t.id} t={t} today={today} first={n === 0} />)}</Card>
  ) : null);
  const shown: Record<Filter, [string, any[]][]> = {
    all: [['Late', groups.late], ['Waiting for review', groups.review], ['Due in the next 7 days', groups.soon], ['Later or no date', groups.later]],
    late: [['Late', groups.late]], review: [['Waiting for review', groups.review]], soon: [['Due in the next 7 days', groups.soon]],
  };
  const empty: Record<Filter, string> = { all: 'No open tasks', late: 'Nothing late', review: 'Nothing waiting for review', soon: 'Nothing due in the next 7 days' };
  return (
    <Screen title="Projects and tasks" sub={dayLong(today, f)} back onRefresh={refresh}>
      <Seg options={['Projects', 'Tasks']} value={view} onChange={(v) => setView(v as any)} label="Show" />
      {stale ? <Note icon="warn">{`No connection. Showing what was last loaded.`}</Note> : null}
      {view === 'Projects' ? (
        !pq.data ? (pq.isError ? <Problem q={pq} what="Projects" /> : <SkelPage />) : !projects.length ? (
          <Empty title="No projects yet" text="Projects are made on the website, under Projects. They show here as soon as there is one. Tasks without a project are under Tasks." />
        ) : (
          <>
            {tq.data ? <KRow items={[{ label: 'Open tasks', value: String(tasks.length) }, { label: 'Late', value: String(groups.late.length) }, { label: 'In review', value: String(groups.review.length) }]} /> : null}
            {active.map((p, n) => <ProjectCard key={p.id} p={p} i={n} />)}
            {!active.length ? <Note>No project is active right now.</Note> : null}
            {rest.length ? (
              <Card tight i={active.length}>
                <Row first title={`On hold and finished · ${rest.length}`} onPress={() => setShut(!shut)} right={<View style={{ transform: [{ rotate: shut ? '0deg' : '90deg' }] }}><Icon name="right" size={18} color={C.mute} /></View>} label={shut ? 'Show projects on hold and finished' : 'Hide projects on hold and finished'} />
                {!shut ? rest.map((p) => (
                  <Row key={p.id} lines={2} title={p.name} sub={`${p.archived ? 'Archived' : p.status === 'done' ? 'Finished' : 'On hold'} · ${p.counts?.done || 0} of ${p.counts?.total || 0} done`} chevron onPress={() => router.push(`/work/project/${p.id}`)} />
                )) : null}
              </Card>
            ) : null}
          </>
        )
      ) : !tq.data ? (tq.isError ? <Problem q={tq} what="Tasks" /> : <SkelPage />) : (
        <>
          <Chips value={filter} onChange={(k) => setFilter(k as Filter)} options={[
            { key: 'all', label: `All ${tasks.length}` }, { key: 'late', label: `Late ${groups.late.length}` },
            { key: 'review', label: `In review ${groups.review.length}` }, { key: 'soon', label: `Due soon ${groups.soon.length}` }]} />
          {shown[filter].some(([, r]) => r.length) ? shown[filter].map(([t, r], i) => list(t, r, i)) : <Empty title={empty[filter]} />}
          <Note>To change a task, open Staffwarden on your computer.</Note>
        </>
      )}
    </Screen>
  );
}

export function ProjectScreen({ id }: { id: number }) {
  const f = useFmt();
  const today = useToday();
  const q = useProject(id);
  const tq = useTeamTasks();
  const p = q.data;
  if (!p) return <Screen title="Project" back onRefresh={() => q.refetch()}>{q.isError ? <Problem q={q} what="This project" /> : <SkelPage />}</Screen>;
  const c = p.counts || {};
  const pct = c.progress_pct ?? 0;
  const left = p.due_day ? Math.round((Date.parse(`${p.due_day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000) : null;
  const tasks = (tq.data || []).filter((t) => t.project_id === p.id && open(t))
    .sort((a, b) => Number(isLate(b, today)) - Number(isLate(a, today)) || Number(b.status === 'in_review') - Number(a.status === 'in_review') || (a.due_day || '9999').localeCompare(b.due_day || '9999'));
  const sub = [p.lead ? `${p.lead.name} leads` : 'No manager', p.due_day ? `due ${md(p.due_day, f)}` : null].filter(Boolean).join(' · ');
  const people = [...(p.workload || [])].sort((a, b) => (a.role === 'lead' ? -1 : b.role === 'lead' ? 1 : b.tracked_secs - a.tracked_secs));
  return (
    <Screen title={p.name} sub={sub} back onRefresh={() => Promise.all([q.refetch(), tq.refetch()])}>
      <Card i={0}>
        <CardTitle title="Progress" right={c.total ? `${c.done} of ${c.total} tasks done` : 'No tasks yet'} />
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 6 }}>
          <Fig value={c.total ? `${pct}%` : '–'} size={30} />
          {left != null && p.status !== 'done' ? <Tx size={13.5} color={left < 0 ? C.redText : C.mute}>{left < 0 ? `${plural(-left, 'day')} late` : left === 0 ? 'Due today' : `${plural(left, 'day')} left`}</Tx> : <Tx size={13.5} color={C.mute}>{p.status === 'done' ? 'Finished' : p.status === 'on_hold' ? 'On hold' : 'No due date'}</Tx>}
        </View>
        <Meter pct={pct} tone={late(p) ? 'warn' : undefined} />
        <Tx size={13.5} color={C.mute} style={{ marginTop: 10 }}>
          {`${dur(p.week_secs)} this week · ${dur(p.tracked_secs)} in all`}
        </Tx>
        {p.estimate_min ? (
          <Tx size={13.5} color={C.mute} style={{ marginTop: 4 }}>
            {p.estimated_tasks >= c.total ? `Estimated at ${dur(p.estimate_min * 60)}` : `${dur(p.estimate_min * 60)} estimated, on ${p.estimated_tasks} of ${c.total} tasks`}
            {p.over_estimate ? ` · ${plural(p.over_estimate, 'task')} over the estimate` : ''}
          </Tx>
        ) : null}
        {p.client ? <Tx size={13.5} color={C.mute} style={{ marginTop: 4 }}>{`For ${p.client}`}</Tx> : null}
      </Card>
      {people.length ? (
        <Card tight i={1}>
          <View style={{ paddingTop: 8 }}><CardTitle title="People" right="Time on it" /></View>
          {people.map((m: any, n: number) => (
            <Row key={m.user_id} first={n === 0} lead={<Avatar name={m.name} />} title={m.name}
              sub={[m.role === 'lead' ? 'Manager' : m.role === 'deputy' ? 'Stands in' : null, m.open ? `${m.open} open` : 'Nothing open', m.overdue ? `${m.overdue} late` : null, m.in_review ? `${m.in_review} in review` : null].filter(Boolean).join(' · ')}
              subTone={m.overdue ? 'bad' : undefined} right={<Fig value={dur(m.tracked_secs)} size={15} />} />
          ))}
        </Card>
      ) : null}
      <Card tight i={2}>
        <View style={{ paddingTop: 8 }}><CardTitle title="Open tasks" right={String(tasks.length)} /></View>
        {!tq.data ? <View style={{ paddingVertical: 12 }}><Tx color={C.mute}>{tq.isError ? 'The tasks could not be loaded.' : 'Loading…'}</Tx></View>
          : tasks.length ? tasks.map((t, n) => <TaskRow key={t.id} t={t} today={today} first={n === 0} />)
          : <View style={{ paddingVertical: 12 }}><Tx color={C.mute}>{c.total ? 'Every task is done.' : 'No tasks yet.'}</Tx></View>}
      </Card>
      <Note>To change a project, open Staffwarden on your computer.</Note>
    </Screen>
  );
}

export function TaskScreen({ id }: { id: number }) {
  const f = useFmt();
  const today = useToday();
  const q = useTask(id);
  const t = q.data;
  if (!t) return <Screen title="Task" back onRefresh={() => q.refetch()}>{q.isError ? <Problem q={q} what="This task" /> : <SkelPage />}</Screen>;
  const lateNow = isLate(t, today);
  const est = t.estimate_min ? t.estimate_min * 60 : 0;
  const people = [...(t.people_time || [])].filter((x: any) => x.secs > 0).sort((a: any, b: any) => b.secs - a.secs);
  const steps = t.steps_list || [];
  const names = (t.assignees || []).map((a: any) => a.name).join(', ') || t.assignee || 'No one yet';
  const reviewers = t.needs_review && t.approver?.names?.length ? t.approver.names.join(', ') : null;
  const kv = (label: string, value: string, first?: boolean, tone?: 'bad') => (
    <Row first={first} title={label} right={<Tx w="s" size={14.5} color={tone === 'bad' ? C.redText : C.text} numberOfLines={2} style={{ maxWidth: 210, textAlign: 'right' }}>{value}</Tx>} />
  );
  return (
    <Screen title={t.title} sub={`${t.key ? `${t.key} · ` : ''}${t.project || 'No project'}`} back onRefresh={() => q.refetch()}>
      <Card i={0} style={{ paddingBottom: 6 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
          {lateNow ? <Pill label="Late" tone="bad" /> : null}
          <Pill label={STATUS[t.status] || t.status} tone={t.status === 'done' ? 'ok' : 'mute'} />
          {t.priority === 'urgent' ? <Pill label="Urgent" tone="bad" /> : t.priority === 'high' ? <Pill label="High" tone="warn" /> : null}
        </View>
        {kv(t.assignees && t.assignees.length > 1 ? 'People' : 'Assigned to', names, true)}
        {kv(lateNow ? 'Was due' : 'Due', t.due_day ? dayLong(t.due_day, f) : 'No due date', false, lateNow ? 'bad' : undefined)}
        {reviewers ? kv('Reviewed by', reviewers) : null}
        {t.status === 'done' && t.completed_at ? kv('Done', dayLong(dayOf(t.completed_at, f), f)) : null}
      </Card>
      <Card i={1}>
        <CardTitle title="Time" right={est ? `${Math.round((100 * (t.tracked_secs || 0)) / est)}% of the estimate` : 'No estimate'} />
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 6 }}>
          <Fig value={dur(t.tracked_secs)} size={30} />
          {est ? <Tx size={13.5} color={C.mute}>{`of ${dur(est)}`}</Tx> : null}
        </View>
        {est ? <Meter pct={(100 * (t.tracked_secs || 0)) / est} tone={(t.tracked_secs || 0) > est ? 'warn' : undefined} /> : null}
        {people.map((x: any, n: number) => <Row key={x.id} first={n === 0} title={x.name} right={<Fig value={dur(x.secs)} size={15} />} />)}
      </Card>
      {steps.length ? (
        <Card i={2}>
          <CardTitle title="Steps" right={`${steps.filter((s: any) => s.done).length} of ${steps.length}`} />
          {steps.map((s: any, n: number) => (
            <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, borderTopWidth: n ? 1 : 0, borderTopColor: C.track }}>
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: s.done ? C.green : C.line3, backgroundColor: s.done ? C.green : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {s.done ? <Icon name="tick" size={14} color={C.bg} /> : null}
              </View>
              <Tx size={14.5} color={s.done ? C.soft : C.text} style={{ flex: 1, textDecorationLine: s.done ? 'line-through' : 'none' }}>{s.title}</Tx>
            </View>
          ))}
        </Card>
      ) : null}
      {t.description ? (
        <Card i={3}><CardTitle title="What to do" /><Tx size={14.5} color={C.soft} style={{ marginTop: 6 }} numberOfLines={12}>{String(t.description).trim()}</Tx></Card>
      ) : null}
      <Note>To change a task, open Staffwarden on your computer.</Note>
    </Screen>
  );
}
