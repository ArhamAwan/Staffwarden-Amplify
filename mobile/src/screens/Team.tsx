import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { clock, dayShort, dur, hm, lateBy, md, plural, wdShort } from '../lib/format';
import { offlineSince, useFmt, useSettings, useTeamDash, useTeamTasks, useTimeOff, useTimeRequests } from '../lib/hooks';
import { C } from '../lib/theme';
import { AuthImage } from '../ui/AuthImage';
import { Avatar, Banner, Big, Btn, Card, CardTitle, Chips, Empty, Fig, IconBtn, KRow, Lead, Note, Pill, Problem, Row, Screen, SkelPage, Status, Tap, Tx, WeekBars } from '../ui/kit';
import { kept } from './Today';

const mins = (secs: number) => (secs < 3600 ? `${Math.round(secs / 60)} minutes` : dur(secs));
const pct = (n: number | null | undefined) => (n == null ? '–' : `${n}%`);
export const LIVE: Record<string, string> = { working: 'Working', break: 'On a break', idle: 'Idle', no_signal: 'No signal', offline: 'Not working' };

// a face with a small light on it: green working, amber on a break or idle, coral missing or lost
export function Dot({ name, tone, size = 36 }: { name: string; tone?: 'ok' | 'warn' | 'bad' | 'mute' | null; size?: number }) {
  const col = tone === 'ok' ? C.green : tone === 'warn' ? C.amber : tone === 'bad' ? C.red : C.mute;
  return (
    <View>
      <Avatar name={name} size={size} />
      {tone ? <View style={{ position: 'absolute', right: -2, bottom: -2, width: 13, height: 13, borderRadius: 7, borderWidth: 2, borderColor: C.panel, backgroundColor: col }} /> : null}
    </View>
  );
}
const away = (m: any) => ['leave', 'holiday'].includes(m.attendance);
const missing = (m: any) => ['not_started', 'absent'].includes(m.attendance);
export const toneOf = (m: any): 'ok' | 'warn' | 'bad' | 'mute' | null =>
  away(m) ? null : missing(m) || m.state === 'no_signal' ? 'bad' : m.state === 'break' || m.state === 'idle' ? 'warn' : m.state === 'working' ? 'ok' : 'mute';

// timesheets waiting for this manager, when the company approves them (the server says no when it doesn't)
function useApprovals(on: boolean) {
  return useQuery<any, ApiError>({ queryKey: ['approvals'], queryFn: () => api('/api/approvals'), enabled: on, retry: false, refetchInterval: 10 * 60_000 });
}

// what a manager should look at, in groups: who is late or missing, requests, work waiting on them, and hours
export function useNeeds() {
  const { isManager } = useAuth();
  const team = useTeamDash(isManager), off = useTimeOff(isManager), added = useTimeRequests(isManager), tasks = useTeamTasks(isManager);
  const set = useSettings().data;
  const appr = useApprovals(isManager && !!set && set.ts_approval && set.ts_approval !== 'off');
  const ms: any[] = team.data?.members || [];
  const people = ms.filter((m) => ['not_started', 'absent', 'late'].includes(m.attendance) || m.state === 'no_signal')
    .sort((a, b) => Number(a.attendance === 'late') - Number(b.attendance === 'late'));
  const requests: any[] = off.data || [];
  const times: any[] = added.data || [];
  const open = (tasks.data || []).filter((t: any) => t.status !== 'done');
  const review = open.filter((t: any) => t.status === 'in_review');
  const late = open.filter((t: any) => t.overdue && t.status !== 'in_review');
  const hours = appr.data && !appr.error ? appr.data : null;
  const ready = hours?.counts?.ready || 0;
  const k = team.data?.kpis;
  const count = people.length + requests.length + times.length + (review.length ? 1 : 0) + (late.length ? 1 : 0) + (ready ? 1 : 0);
  return { team, off, added, tasks, people, requests, times, review, late, hours, ready, k, count, refetch: () => Promise.all([team.refetch(), off.refetch(), added.refetch(), tasks.refetch(), appr.refetch()]) };
}

function Group({ title, n, first }: { title: string; n: number; first?: boolean }) {
  return (
    <View accessibilityRole="header" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingTop: first ? 12 : 16, paddingBottom: 2 }}>
      <Tx w="b" size={13.5} color={C.soft}>{title}</Tx><Tx size={13} color={C.mute}>{String(n)}</Tx>
    </View>
  );
}
function Two({ a, b }: { a: string; b: string }) {
  return <View style={{ alignItems: 'flex-end' }}><Fig value={a} size={15} /><Tx size={12.5} color={C.mute}>{b}</Tx></View>;
}

type Filter = 'all' | 'working' | 'break' | 'missing';
export function Team() {
  const f = useFmt();
  const { me } = useAuth();
  const q = useTeamDash();
  const d = q.data;
  const stale = offlineSince(q);
  const [show, setShow] = useState<Filter>('all');
  const refresh = <IconBtn icon="ref" label="Refresh" onPress={() => q.refetch()} />;
  const ms: any[] = d?.members || [];
  const groups = useMemo(() => {
    const order = (m: any) => (away(m) ? 3 : missing(m) ? 2 : m.state === 'offline' ? 1.5 : 0);
    const by = new Map<string, any[]>();
    for (const m of ms.slice().sort((a, b) => order(a) - order(b) || (b.worked_secs || 0) - (a.worked_secs || 0))) {
      const t = m.team || 'No team';
      if (!by.has(t)) by.set(t, []);
      by.get(t)!.push(m);
    }
    return [...by.entries()].sort((a, b) => (a[0] === 'No team' ? 1 : b[0] === 'No team' ? -1 : a[0].localeCompare(b[0])));
  }, [ms]);
  if (!d) return <Screen title="Team" right={refresh} onRefresh={() => q.refetch()}>{q.isError ? <><Banner>{q.error.offline ? 'No connection. Your team will show when you are back online.' : q.error.message}</Banner><Btn ghost label="Try again" onPress={() => q.refetch()} busy={q.isFetching} /></> : <SkelPage />}</Screen>;
  const k = d.kpis;
  const due = ms.filter((m) => ['present', 'late', 'not_started', 'absent'].includes(m.attendance));
  const working = ms.filter((m) => ['working', 'idle'].includes(m.state)).length;
  const onBreak = ms.filter((m) => m.state === 'break').length;
  const gone = ms.filter(missing).length;
  const onTime = due.filter((m) => m.attendance === 'present').length;
  const pass = (m: any) => show === 'all' || (show === 'working' ? ['working', 'idle'].includes(m.state) : show === 'break' ? m.state === 'break' : missing(m));
  const many = groups.length > 1;
  const trend: any[] = (d.trend || []).slice(-7);
  const shots: any[] = (d.recent_shots || []).slice(0, 3);
  const bits = [onBreak ? `${onBreak} on a break` : null, gone ? `${gone} not started` : null, k.on_leave ? `${k.on_leave} away today` : null].filter(Boolean);
  let row = 0;
  return (
    <Screen title="Team" sub={`${dayShort(d.day, f)} · ${clock(d.generated_at, f)}`} right={refresh} onRefresh={() => q.refetch()}>
      {stale ? <Banner><Tx w="b" size={14}>No connection. </Tx>Showing your team as of {kept(stale, f)}.</Banner> : null}
      <Card i={0}>
        <Status label={stale ? `As of ${kept(stale, f)}` : 'Live'} tone={stale ? 'mute' : 'ok'} />
        <Big size={50} color={stale ? C.soft : C.text} style={{ marginTop: 6 }}>{`${working} of ${due.length || ms.length} working`}</Big>
        {bits.length ? <Tx size={14} color={C.soft} style={{ marginTop: 8 }}>{`${bits.join(' · ')}.`}</Tx> : null}
        <KRow items={[{ label: 'Worked', value: dur(k.worked_secs) }, { label: 'On time', value: `${onTime} of ${due.length}` }, { label: 'Activity', value: pct(k.activity_pct) }]} />
      </Card>
      {ms.length ? <Chips value={show} onChange={(v) => setShow(v as Filter)} options={[{ key: 'all', label: `All ${ms.length}` }, { key: 'working', label: `Working ${working}` }, ...(onBreak ? [{ key: 'break', label: `Break ${onBreak}` }] : []), ...(gone ? [{ key: 'missing', label: `Not started ${gone}` }] : [])]} /> : null}
      <Card tight i={1}>
        {groups.map(([team, list]) => {
          const shown = list.filter(pass);
          if (!shown.length) return null;
          const dueHere = list.filter((m) => !away(m)).length, on = list.filter((m) => ['working', 'idle'].includes(m.state)).length;
          return (
            <View key={team}>
              {many ? <View accessibilityRole="header" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, paddingTop: row ? 16 : 12, paddingBottom: 2 }}>
                <Tx w="b" size={13.5} color={C.soft}>{team}</Tx>
                <Tx size={12.5} color={C.mute}>{`${on} of ${dueHere} working · ${dur(list.reduce((n, m) => n + (m.worked_secs || 0), 0))}`}</Tx>
              </View> : null}
              {shown.map((m, i) => {
                row++;
                const sub = away(m) ? (m.attendance === 'holiday' ? 'Holiday' : 'On time off') : missing(m) ? `Shift began ${hm(m.shift_start, f)}` : m.attendance === 'upcoming' ? `Shift starts ${hm(m.shift_start, f)}`
                  : m.state === 'break' ? `On a break since ${clock(m.since, f)}` : m.state === 'offline' ? (m.first_start ? 'Stopped for the day' : 'Not working today')
                    : `${m.attendance === 'late' ? `Late ${lateBy(m.late_by_min)} · ` : ''}${[m.project, m.task].filter(Boolean).join(' · ') || LIVE[m.state] || 'Working'}`;
                return <Row key={m.user_id} first={i === 0 && (many || row === 1)} lead={<Dot name={m.name} tone={toneOf(m)} />} title={m.name} sub={sub} subTone={m.attendance === 'late' && !away(m) ? 'warn' : m.state === 'no_signal' ? 'bad' : undefined}
                  label={`${m.name}, ${sub}${away(m) || missing(m) ? '' : `, ${dur(m.worked_secs)}`}`}
                  right={away(m) ? <Pill label="On leave" /> : missing(m) ? <Pill tone="bad" label="Not started" /> : <Two a={dur(m.worked_secs)} b={pct(m.activity_pct)} />} onPress={() => router.push(`/person/${m.user_id}`)} />;
              })}
            </View>
          );
        })}
        {!ms.length ? <Tx size={14} color={C.mute} style={{ paddingVertical: 14 }}>Nobody on your team tracks time yet.</Tx> : null}
        {ms.length && !ms.some(pass) ? <Tx size={14} color={C.mute} style={{ paddingVertical: 14 }}>Nobody right now.</Tx> : null}
      </Card>
      {shots.length && !me?.capabilities?.hide_shots ? (
        <Card i={2}>
          <CardTitle title="Latest screenshots" right={k.shots ? `${k.shots} today` : undefined} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            {shots.map((s) => (
              <Tap key={s.id} label={`${s.user_name}, screenshot at ${clock(s.taken_at, f)}`} style={{ flex: 1 }}
                onPress={() => router.push({ pathname: '/shot/[id]', params: { id: String(s.id), at: s.taken_at, act: '', who: s.user_name, task: '' } })}>
                <AuthImage path={`/api/screenshots/${s.id}/thumb`} label="" style={{ height: 62, width: '100%', borderRadius: 8 }} />
                <Tx w="b" size={13} numberOfLines={1} style={{ marginTop: 6 }}>{s.user_name.split(' ')[0]}</Tx>
                <Tx size={12.5} color={C.mute}>{s.privacy ? 'Private' : clock(s.taken_at, f)}</Tx>
              </Tap>
            ))}
          </View>
        </Card>
      ) : null}
      {trend.length > 1 ? (
        <Card i={3}>
          <CardTitle title="The last 7 days" right="hours worked" />
          <WeekBars height={86} items={trend.map((t) => ({ label: wdShort(t.day), value: t.worked_secs, on: t.day === d.day }))} />
          {k.attendance_rate != null ? <Tx size={14} color={C.soft} style={{ marginTop: 10 }}>{`Today: attendance ${k.attendance_rate}%, on time ${pct(k.punctuality_rate)}.`}</Tx> : null}
        </Card>
      ) : null}
    </Screen>
  );
}

export function Needs() {
  const f = useFmt();
  const n = useNeeds();
  const d = n.team.data;
  if (!d) return <Screen title="Needs you" onRefresh={n.refetch}>{n.team.isError ? <Problem q={n.team} what="What needs you" /> : <SkelPage />}</Screen>;
  const ms: any[] = d.members || [];
  const lowAct = ms.filter((m) => m.state === 'working' && m.activity_pct != null && m.activity_pct < 60).sort((a, b) => a.activity_pct - b.activity_pct);
  const att = n.people.length, req = n.requests.length + n.times.length, work = (n.review.length ? 1 : 0) + (n.late.length ? 1 : 0);
  const tasksLine = (list: any[]) => list.slice(0, 2).map((t) => `${t.key ? `${t.key} ` : ''}${t.title}${t.assignee ? `, ${t.assignee.split(' ')[0]}` : ''}`).join(' · ') + (list.length > 2 ? ` and ${list.length - 2} more` : '');
  let first = true;
  const isFirst = () => { const v = first; first = false; return v; };
  return (
    <Screen title="Needs you" sub={n.count ? plural(n.count, 'thing') : 'All clear'} onRefresh={n.refetch}>
      {n.count ? (
        <Card tight i={0}>
          {att ? <Group title="Attendance" n={att} first={isFirst()} /> : null}
          {n.people.map((m, i) => {
            const late = m.attendance === 'late', lost = m.state === 'no_signal' && !late && !missing(m);
            return <Row key={`p${m.user_id}`} wrap first={i === 0} lead={<Dot name={m.name} tone={late ? 'ok' : 'bad'} />} onPress={() => router.push(`/person/${m.user_id}`)}
              title={late ? `${m.name} started late` : lost ? `${m.name}: no signal` : `${m.name} has not started`}
              sub={late ? `${clock(m.first_start, f)}, ${lateBy(m.late_by_min)} after the shift began.` : lost ? `The timer is on, but nothing has arrived from the computer since ${clock(m.since, f)}.` : `The shift began at ${hm(m.shift_start, f)}. No time off is booked.`}
              under={<Pill tone={late ? 'warn' : 'bad'} label={late ? 'Late' : lost ? 'No signal' : 'Not started'} />} />;
          })}
          {req ? <Group title="Requests" n={req} first={isFirst()} /> : null}
          {n.requests.map((r, i) => <Row key={`r${r.id}`} wrap first={i === 0} lead={<Avatar name={r.user_name} />} title={`${r.user_name} asked for time off`} chevron onPress={() => router.push(`/request/${r.id}`)}
            sub={`${r.start_day === r.end_day ? dayShort(r.start_day, f) : `${md(r.start_day, f)} to ${md(r.end_day, f)}`} · ${plural(r.working_days || 1, 'working day')} · ${r.paid ? 'paid leave' : 'unpaid'}`} under={<Pill label="Waiting" />} />)}
          {n.times.map((r, i) => <Row key={`t${r.id}`} wrap first={!n.requests.length && i === 0} lead={<Avatar name={r.user_name} />} title={`${r.user_name} asked to add ${mins((Date.parse(r.end_at) - Date.parse(r.start_at)) / 1000)}`}
            sub={`${dayShort(r.day, f)}, ${clock(r.start_at, f)} to ${clock(r.end_at, f)}${r.reason ? `. “${r.reason}”` : ''}`} lines={3} under={<Pill label="Missing time" />} />)}
          {work ? <Group title="Work" n={n.review.length + n.late.length} first={isFirst()} /> : null}
          {n.review.length ? <Row wrap first lead={<Lead icon="tasks" />} title={`${plural(n.review.length, 'task is', 'tasks are')} waiting for review`} sub={tasksLine(n.review)} lines={2} chevron onPress={() => router.push('/work')} /> : null}
          {n.late.length ? <Row wrap first={!n.review.length} lead={<Lead icon="clock" />} title={`${plural(n.late.length, 'task is', 'tasks are')} overdue`} sub={tasksLine(n.late)} subTone="bad" lines={2} chevron onPress={() => router.push('/work')} /> : null}
          {n.ready ? <Group title="Hours" n={1} first={isFirst()} /> : null}
          {n.ready ? <Row wrap first lead={<Lead icon="tick" />} title={`${plural(n.ready, 'timesheet')} ready to approve`} sub={n.hours?.period ? `${md(n.hours.period.start, f)} to ${md(n.hours.period.end, f)}` : 'Last period'} under={<Pill label="Waiting" />} /> : null}
        </Card>
      ) : <Empty title="All clear" text="Nobody is late, and nothing is waiting for you." />}
      {lowAct.length ? (
        <Card tight i={1}>
          <View style={{ paddingTop: 12 }}><Tx w="b" size={15}>Low activity today</Tx></View>
          {lowAct.slice(0, 3).map((m, i) => <Row key={m.user_id} first={i === 0} lead={<Dot name={m.name} tone="ok" />} title={m.name} sub={`${m.activity_pct}% of tracked time with keyboard or mouse`} chevron onPress={() => router.push(`/person/${m.user_id}`)} />)}
        </Card>
      ) : null}
      <Note>To approve, decline or change anything, open Staffwarden on your computer.</Note>
    </Screen>
  );
}
