import React from 'react';
import { router } from 'expo-router';
import { useAuth } from '../lib/auth';
import { clock, dur, hm, hmToMin, lateBy, plural } from '../lib/format';
import { monthOf, useFmt, useGrid, useTeamDash, useUserDay } from '../lib/hooks';
import { C } from '../lib/theme';
import { Banner, Card, CardTitle, Fig, KRow, Lead, Row, Screen, ShiftBar, SkelPage, Tx, useCountUp } from '../ui/kit';
import { barOf } from './Today';
import { LIVE } from './Team';

// One person's day, for their manager: the day on one bar, then the numbers under it.
export default function Person({ id }: { id: number }) {
  const { me } = useAuth();
  const f = useFmt();
  const q = useUserDay(id);
  const team = useTeamDash().data;
  const d = q.data;
  const m = (team?.members || []).find((x: any) => x.user_id === id);
  const mo = monthOf(d?.day);
  const month = useGrid(id, mo.from, mo.to).data;
  const worked = useCountUp(d?.worked_secs || 0);
  if (!d) return <Screen title={m?.name || 'Person'} back onRefresh={() => q.refetch()}>{q.isError ? <Banner>{q.error.offline ? 'No connection.' : q.error.message}</Banner> : <SkelPage />}</Screen>;
  const u = d.user, att = d.attendance || {}, live = d.live || { state: 'offline' };
  const bar = barOf(d.segs, u.shift_start, u.shift_end, f);
  const lateDays = month ? Object.values(month.rows[0]?.cells || {}).filter((c: any) => c.status === 'late').length : null;
  const line = att.status === 'leave' ? 'On time off today.' : att.status === 'holiday' ? 'A holiday today.' : att.status === 'off' ? 'A day off.' : !d.first_start ? (att.status === 'upcoming' ? `The shift starts at ${hm(u.shift_start, f)}.` : `Not started. The shift began at ${hm(u.shift_start, f)}.`)
    : att.late_by_min > 0 ? `Started at ${clock(d.first_start, f)}, ${lateBy(att.late_by_min)} late.` : `Started at ${clock(d.first_start, f)}, on time.`;
  const tone = att.late_by_min > 0 ? C.amber : !d.first_start && ['not_started', 'absent'].includes(att.status) ? C.redText : C.soft;
  const hide = me?.capabilities?.hide_shots && me.role !== 'owner';
  return (
    <Screen title={u.name} back sub={`${m?.team || u.title || 'Team'} · ${(LIVE[live.state] || 'Not working').toLowerCase()}${live.state !== 'offline' ? ' now' : ''}`} onRefresh={() => q.refetch()}>
      <Card i={0}>
        <CardTitle title="Today" right={`${hm(u.shift_start, f, true)} to ${hm(u.shift_end, f, true)}`} />
        <Fig value={dur(worked)} size={40} style={{ marginTop: 8 }} />
        <Tx size={14} color={tone} style={{ marginTop: 6 }}>{line}</Tx>
        <ShiftBar segs={bar.list} from={bar.from} to={bar.to} ticks={bar.ticks} lateFrom={att.late_by_min > 0 ? hmToMin(u.shift_start) : null} />
        <KRow items={[{ label: 'Breaks', value: dur(d.break_secs) }, { label: 'Activity', value: d.activity_pct == null ? '–' : `${d.activity_pct}%` }, { label: 'Screens', value: String(d.shots ?? 0) }]} />
      </Card>
      {(d.by_task || []).length || (d.breaks || []).length ? (
        <Card tight i={1}>
          {(d.by_task || []).slice(0, 4).map((t: any, i: number) => <Row key={`t${i}`} first={i === 0} lead={<Lead icon="tasks" />} title={t.title || 'No task chosen'} sub={`${t.project || 'No project'}${live.task === t.title && live.state !== 'offline' ? ' · working on it now' : ''}`} right={<Fig value={dur(t.secs)} size={15} />} />)}
          {(d.breaks || []).slice(0, 3).map((b: any, i: number) => <Row key={`b${i}`} first={!(d.by_task || []).length && i === 0} lead={<Lead icon="mug" />} title={b.reason ? b.reason[0].toUpperCase() + b.reason.slice(1) : 'Break'} sub={`${clock(b.started_at, f)}${b.open ? ', still out' : ` to ${clock(b.ended_at, f)}`}`} right={<Fig value={dur(b.secs)} size={15} />} />)}
        </Card>
      ) : null}
      <Card tight i={2}>
        {m ? <Row first lead={<Lead icon="clock" />} title="This week" sub={`${dur(m.week_secs)} of ${Math.round(m.week_target_secs / 3600)}h planned`} /> : null}
        {hide ? null : <Row first={!m} lead={<Lead icon="cam" />} title="Screenshots" sub={`${d.shots ?? 0} today`} chevron onPress={() => router.push({ pathname: '/shots/[id]', params: { id: String(id), name: u.name } })} />}
        {lateDays != null ? <Row first={!m && hide} lead={<Lead icon="cal" />} title="Attendance" sub={lateDays ? `${plural(lateDays, 'late day')} this month` : 'No late days this month'} /> : null}
      </Card>
    </Screen>
  );
}
