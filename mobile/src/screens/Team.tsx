import React from 'react';
import { router } from 'expo-router';
import { useAuth } from '../lib/auth';
import { clock, dayShort, dur, hm, lateBy, md } from '../lib/format';
import { offlineSince, useFmt, useTeamDash, useTimeOff } from '../lib/hooks';
import { C } from '../lib/theme';
import { Avatar, Banner, Big, Btn, Card, Empty, Fig, IconBtn, KRow, Lead, Note, Pill, Row, Screen, SkelPage, Status, Tx } from '../ui/kit';
import { kept } from './Today';

const pct = (n: number | null | undefined) => (n == null ? '–' : `${n}%`);
export const LIVE: Record<string, string> = { working: 'Working', break: 'On a break', idle: 'Idle', no_signal: 'No signal', offline: 'Not working' };

// what a manager should look at first: people who are late or have not started, and requests waiting for them
export function useNeeds() {
  const { isManager } = useAuth();
  const team = useTeamDash(isManager), off = useTimeOff(isManager);
  const ms: any[] = team.data?.members || [];
  const people = ms.filter((m) => ['not_started', 'absent', 'late'].includes(m.attendance) || m.state === 'no_signal')
    .sort((a, b) => Number(a.attendance === 'late') - Number(b.attendance === 'late'));
  const requests: any[] = off.data || [];
  const k = team.data?.kpis;
  const more = (k?.pending_requests || 0) + (k?.tasks?.in_review || 0);
  return { team, off, people, requests, k, count: people.length + requests.length + (k?.pending_requests ? 1 : 0) + (k?.tasks?.in_review ? 1 : 0), more };
}

export function Team() {
  const f = useFmt();
  const q = useTeamDash();
  const d = q.data;
  const stale = offlineSince(q);
  const refresh = <IconBtn icon="ref" label="Refresh" onPress={() => q.refetch()} />;
  if (!d) return <Screen title="Team" right={refresh} onRefresh={() => q.refetch()}>{q.isError ? <><Banner>{q.error.offline ? 'No connection. Your team will show when you are back online.' : q.error.message}</Banner><Btn ghost label="Try again" onPress={() => q.refetch()} busy={q.isFetching} /></> : <SkelPage />}</Screen>;
  const k = d.kpis, ms: any[] = d.members || [];
  const due = ms.filter((m) => ['present', 'late', 'not_started', 'absent'].includes(m.attendance));
  const working = ms.filter((m) => ['working', 'idle'].includes(m.state)).length;
  const onTime = due.filter((m) => m.attendance === 'present').length;
  const order = (m: any) => (m.attendance === 'leave' || m.attendance === 'holiday' ? 3 : ['not_started', 'absent'].includes(m.attendance) ? 2 : m.state === 'offline' ? 1.5 : 0);
  const list = ms.slice().sort((a, b) => order(a) - order(b) || (b.worked_secs || 0) - (a.worked_secs || 0));
  return (
    <Screen title="Team" sub={`${dayShort(d.day, f)} · ${clock(d.generated_at, f)}`} right={refresh} onRefresh={() => q.refetch()}>
      {stale ? <Banner><Tx w="b" size={14}>No connection. </Tx>Showing your team as of {kept(stale, f)}.</Banner> : null}
      <Card i={0}>
        <Status label={stale ? `As of ${kept(stale, f)}` : 'Live'} tone={stale ? 'mute' : 'ok'} />
        <Big size={50} color={stale ? C.soft : C.text} style={{ marginTop: 6 }}>{`${working} of ${due.length || ms.length} working`}</Big>
        {k.on_break ? <Tx size={14} color={C.soft} style={{ marginTop: 8 }}>{`${k.on_break} on a break${k.on_leave ? `, ${k.on_leave} away today` : ''}.`}</Tx> : k.on_leave ? <Tx size={14} color={C.soft} style={{ marginTop: 8 }}>{`${k.on_leave} away today.`}</Tx> : null}
        <KRow items={[{ label: 'Worked', value: dur(k.worked_secs) }, { label: 'On time', value: `${onTime} of ${due.length}` }, { label: 'Activity', value: pct(k.activity_pct) }]} />
      </Card>
      <Card tight i={1}>
        {list.map((m, i) => {
          const away = ['leave', 'holiday'].includes(m.attendance), missing = ['not_started', 'absent'].includes(m.attendance);
          const sub = away ? (m.attendance === 'holiday' ? 'Holiday' : 'On time off') : missing ? `Shift began ${hm(m.shift_start, f)}` : m.attendance === 'upcoming' ? `Shift starts ${hm(m.shift_start, f)}`
            : m.attendance === 'late' ? `${LIVE[m.state] || 'Working'} · started ${lateBy(m.late_by_min)} late` : m.state === 'offline' ? (m.first_start ? 'Stopped for the day' : 'Not working today') : `${LIVE[m.state] || 'Working'} · since ${clock(m.since, f)}`;
          return <Row key={m.user_id} first={i === 0} lead={<Avatar name={m.name} />} title={m.name} sub={sub} subTone={m.attendance === 'late' ? 'warn' : m.state === 'no_signal' ? 'bad' : undefined}
            right={away ? <Pill label="On leave" /> : missing ? <Pill tone="bad" label="Not started" /> : <Fig value={dur(m.worked_secs)} size={15} />} onPress={() => router.push(`/person/${m.user_id}`)} />;
        })}
        {!ms.length ? <Tx size={14} color={C.mute} style={{ paddingVertical: 14 }}>Nobody on your team tracks time yet.</Tx> : null}
      </Card>
    </Screen>
  );
}

export function Needs() {
  const f = useFmt();
  const n = useNeeds();
  const d = n.team.data;
  if (!d) return <Screen title="Needs you" onRefresh={() => n.team.refetch()}>{n.team.isError ? <Banner>{n.team.error.offline ? 'No connection.' : n.team.error.message}</Banner> : <SkelPage />}</Screen>;
  return (
    <Screen title="Needs you" sub={n.count ? `${n.count} ${n.count === 1 ? 'thing' : 'things'}` : 'All clear'} onRefresh={() => Promise.all([n.team.refetch(), n.off.refetch()])}>
      {n.count ? (
        <Card tight i={0}>
          {n.people.map((m, i) => {
            const late = m.attendance === 'late', lost = m.state === 'no_signal' && !late && !['not_started', 'absent'].includes(m.attendance);
            return <Row key={`p${m.user_id}`} wrap first={i === 0} lead={<Avatar name={m.name} />} onPress={() => router.push(`/person/${m.user_id}`)}
              title={late ? `${m.name} started late` : lost ? `${m.name}: no signal` : `${m.name} has not started`}
              sub={late ? `${clock(m.first_start, f)}, ${lateBy(m.late_by_min)} after the shift began.` : lost ? `The timer is on, but nothing has arrived from the computer since ${clock(m.since, f)}.` : `The shift began at ${hm(m.shift_start, f)}.`}
              under={<Pill tone={late ? 'warn' : 'bad'} label={late ? 'Late' : lost ? 'No signal' : 'Not started'} />} />;
          })}
          {n.requests.map((r, i) => <Row key={`r${r.id}`} wrap first={!n.people.length && i === 0} lead={<Avatar name={r.user_name} />} title={`${r.user_name} asked for time off`}
            sub={`${r.start_day === r.end_day ? md(r.start_day, f) : `${md(r.start_day, f)} to ${md(r.end_day, f)}`}. Waiting for a decision.`} under={<Pill label="Request" />} />)}
          {n.k?.pending_requests ? <Row wrap first={!n.people.length && !n.requests.length} lead={<Lead icon="clock" />} title={`${n.k.pending_requests} ${n.k.pending_requests === 1 ? 'request' : 'requests'} to add missing time`} sub="Waiting for a decision." under={<Pill label="Request" />} /> : null}
          {n.k?.tasks?.in_review ? <Row wrap first={!n.people.length && !n.requests.length && !n.k?.pending_requests} lead={<Lead icon="tasks" />} title={`${n.k.tasks.in_review} ${n.k.tasks.in_review === 1 ? 'task is' : 'tasks are'} waiting for review`} sub="Sent in by your team." under={<Pill label="Review" />} /> : null}
        </Card>
      ) : <Empty title="All clear" text="Nobody is late, and nothing is waiting for you." />}
      <Note>This app is for looking. To approve time off or change hours, open Staffwarden on your computer.</Note>
    </Screen>
  );
}

