import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '../lib/auth';
import { addDays, clock, dayLong, dom, dur, firstWeekday, hm, lateBy, mdLong, monthLong, monthYear, plural, range, wdLong, wdShort, weekdayIndex } from '../lib/format';
import { monthOf, offlineSince, useFmt, useGrid, useMyDash, useTeamDash, weekOf } from '../lib/hooks';
import { C } from '../lib/theme';
import { Avatar, Banner, Btn, Card, CardTitle, Fig, KRow, Lead, Meter, Pill, Ring, Row, Screen, Seg, SkelPage, Tx, useCountUp, WeekBars } from '../ui/kit';
import { kept } from './Today';

const worked = (c: any) => (c ? c.worked_secs || 0 : 0);
const isWork = (c: any) => !!c && (c.expected_secs > 0 || c.worked_secs > 0);

function Total({ secs, right, title }: { secs: number; right?: string; title: string }) {
  const n = useCountUp(secs);
  return (<><CardTitle title={title} right={right} /><Fig value={dur(n)} size={40} style={{ marginTop: 8 }} /></>);
}
function Problem({ q }: { q: any }) {
  return <><Banner>{q.error?.offline ? 'No connection. This will show when you are back online.' : q.error?.message || 'That could not be loaded.'}</Banner><Btn ghost label="Try again" onPress={() => q.refetch()} busy={q.isFetching} /></>;
}

// ---------- an employee's own week ----------
function MyWeek({ day, uid }: { day: string; uid: number }) {
  const f = useFmt();
  const w = weekOf(day, f.weekStart);
  const q = useGrid(uid, w.from, w.to);
  const dash = useMyDash().data;
  if (!q.data) return q.isError ? <Problem q={q} /> : <SkelPage />;
  const cells = q.data.rows[0]?.cells || {};
  const days: string[] = q.data.days.filter((d: string) => isWork(cells[d]) || d === day);
  const total = days.reduce((n, d) => n + worked(cells[d]), 0);
  const planned = q.data.days.reduce((n: number, d: string) => n + (cells[d]?.expected_secs || 0), 0);
  const pace = dash?.kpis?.week_pace_pct;
  const behind = (dash?.kpis?.week_expected_secs || 0) - (dash?.kpis?.week_secs || 0);
  return (
    <>
      <Card i={0}>
        <Total title="Worked this week" right={planned ? `of ${Math.round(planned / 3600)}h planned` : 'Nothing planned'} secs={total} />
        {pace != null && planned ? <Tx size={14} color={behind > 1800 ? C.amber : C.green} style={{ marginTop: 6 }}>{behind > 1800 ? `${dur(behind)} behind the plan so far.` : `On pace: ${pace}% of the hours planned so far.`}</Tx> : null}
        {days.length > 1 ? <WeekBars items={days.map((d) => ({ label: wdShort(d), value: worked(cells[d]), on: d === day }))} /> : null}
      </Card>
      <Card tight i={1}>
        {days.filter((d) => d <= day).reverse().map((d, i) => {
          const c = cells[d] || {};
          const sub = c.status === 'leave' ? 'Time off' : c.status === 'holiday' ? (c.holiday || 'Holiday') : c.first_in ? (c.running ? `${clock(c.first_in, f)}, still working` : `${clock(c.first_in, f)} to ${clock(c.last_out, f)}`) : d === day ? 'Not started yet' : 'Nothing tracked';
          return <Row key={d} first={i === 0} title={d === day ? `${wdLong(d)}, today` : wdLong(d)} sub={c.late_by_min > 0 ? `${sub} · ${lateBy(c.late_by_min)} late` : sub} subTone={c.status === 'absent' && d !== day ? 'bad' : undefined} right={<Fig value={dur(worked(c))} size={15} />} />;
        })}
      </Card>
    </>
  );
}
// ---------- an employee's month ----------
function MyMonth({ day, uid }: { day: string; uid: number }) {
  const f = useFmt();
  const m = monthOf(day);
  const q = useGrid(uid, m.from, m.to);
  if (!q.data) return q.isError ? <Problem q={q} /> : <SkelPage />;
  const cells = q.data.rows[0]?.cells || {};
  const days: string[] = q.data.days;
  const past = days.filter((d) => d <= day);
  const present = past.filter((d) => ['present', 'late'].includes(cells[d]?.status)), late = past.filter((d) => cells[d]?.status === 'late'), absent = past.filter((d) => cells[d]?.status === 'absent');
  const lead = (weekdayIndex(days[0]) - firstWeekday(f.weekStart) + 7) % 7;
  const grid: (string | null)[] = [...Array(lead).fill(null), ...days];
  while (grid.length % 7) grid.push(null);
  const heads = Array.from({ length: 7 }, (_, i) => wdShort(addDays(days[0], i - lead))[0]);
  const hasHoliday = days.some((d) => ['holiday', 'leave'].includes(cells[d]?.status));
  return (
    <>
      <Card i={0}>
        <CardTitle title={monthLong(day)} right={`${plural(present.length, 'day')} worked so far`} />
        <View style={{ flexDirection: 'row', marginTop: 12 }}>{heads.map((h, i) => <Tx key={i} size={12.5} color={C.mute} style={{ flex: 1, textAlign: 'center' }}>{h}</Tx>)}</View>
        {Array.from({ length: grid.length / 7 }, (_, r) => (
          <View key={r} style={{ flexDirection: 'row', marginTop: 4 }}>
            {grid.slice(r * 7, r * 7 + 7).map((d, i) => {
              const c = d ? cells[d] : null, st = c?.status, today = d === day;
              const dot = st === 'present' ? C.green : st === 'late' ? C.amber : st === 'absent' && d! < day ? C.red : null;
              const ring = st === 'holiday' || st === 'leave';
              const says = !d ? undefined : `${mdLong(d, f)}: ${today ? 'today, ' : ''}${st === 'present' ? 'worked' : st === 'late' ? 'late' : st === 'absent' && d < day ? 'absent' : st === 'holiday' ? 'holiday' : st === 'leave' ? 'time off' : st === 'off' ? 'day off' : 'to come'}`;
              return (
                <View key={i} accessible={!!d} accessibilityLabel={says} style={{ flex: 1, height: 42, marginHorizontal: 2, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: today ? C.violet : 'transparent' }}>
                  {d ? <Tx size={14.5} w={st === 'off' ? 'm' : 's'} color={today ? C.ink : st === 'off' || d > day ? C.mute : C.text} style={{ lineHeight: 18 }}>{dom(d)}</Tx> : null}
                  {dot || ring ? <View style={{ position: 'absolute', bottom: 4, width: 6, height: 6, borderRadius: 3, backgroundColor: ring ? 'transparent' : today ? C.ink : dot!, borderWidth: ring ? 1.5 : 0, borderColor: today ? C.ink : C.mute }} /> : null}
                </View>
              );
            })}
          </View>
        ))}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 8, marginTop: 12 }}>
          {[['Present', C.green, false], ['Late', C.amber, false], ...(absent.length ? [['Absent', C.red, false]] : []), ...(hasHoliday ? [['Holiday or time off', C.mute, true]] : [])].map(([l, col, hollow]) => (
            <View key={String(l)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: hollow ? 'transparent' : String(col), borderWidth: hollow ? 1.5 : 0, borderColor: String(col) }} /><Tx size={13} color={C.mute}>{String(l)}</Tx></View>
          ))}
        </View>
      </Card>
      <Card i={1} style={{ paddingTop: 2 }}><KRow items={[{ label: 'Present', value: String(present.length) }, { label: 'Late', value: String(late.length) }, { label: 'Absent', value: String(absent.length) }]} /></Card>
      {late.length ? (
        <Card tight i={2}>
          {late.slice().reverse().map((d, i) => <Row key={d} first={i === 0} lead={<Lead icon="clock" />} title={`Late on ${dayLong(d, f)}`} sub={`Started at ${clock(cells[d].first_in, f)}, ${lateBy(cells[d].late_by_min)} late`} />)}
        </Card>
      ) : null}
    </>
  );
}
// ---------- the team's week, for a manager ----------
function TeamWeek({ day }: { day: string }) {
  const f = useFmt();
  const w = weekOf(day, f.weekStart);
  const q = useGrid('all', w.from, w.to);
  const rows = useMemo(() => (q.data?.rows || []).map((r: any) => {
    const list = Object.values(r.cells || {}) as any[];
    return { id: r.user_id, name: r.name, secs: list.reduce((n, c) => n + worked(c), 0), plan: list.reduce((n, c) => n + (c.expected_secs || 0), 0) };
  }).sort((a: any, b: any) => b.secs - a.secs), [q.data]);
  if (!q.data) return q.isError ? <Problem q={q} /> : <SkelPage />;
  const days: string[] = q.data.days.filter((d: string) => q.data.rows.some((r: any) => isWork(r.cells[d])) || d === day);
  const total = rows.reduce((n: number, r: any) => n + r.secs, 0);
  return (
    <>
      <Card i={0}>
        <Total title="Worked this week" right={plural(rows.length, 'person', 'people')} secs={total} />
        <WeekBars height={84} items={days.map((d) => ({ label: wdShort(d), value: q.data.rows.reduce((n: number, r: any) => n + worked(r.cells[d]), 0), on: d === day }))} />
      </Card>
      <Card tight i={1}>
        {rows.map((r: any, i: number) => (
          <Row key={r.id} first={i === 0} lead={<Avatar name={r.name} />} title={r.name} label={`${r.name}, ${dur(r.secs)} this week`} under={<View style={{ alignSelf: 'stretch', marginTop: -8 }}><Meter pct={r.plan ? (r.secs / r.plan) * 100 : 0} /></View>} right={<Fig value={dur(r.secs)} size={15} />} onPress={() => router.push(`/person/${r.id}`)} />
        ))}
        {!rows.length ? <Tx size={14} color={C.mute} style={{ paddingVertical: 14 }}>Nobody on your team tracks time yet.</Tx> : null}
      </Card>
    </>
  );
}
// ---------- who is in today, for a manager ----------
export const ATT: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'mute'; rank: number }> = {
  late: { label: 'Late', tone: 'warn', rank: 0 }, not_started: { label: 'Not started', tone: 'bad', rank: 1 }, absent: { label: 'Absent', tone: 'bad', rank: 1 },
  leave: { label: 'On leave', tone: 'mute', rank: 3 }, holiday: { label: 'Holiday', tone: 'mute', rank: 3 }, off: { label: 'Day off', tone: 'mute', rank: 4 }, upcoming: { label: 'Not due yet', tone: 'mute', rank: 4 }, before: { label: 'Not joined yet', tone: 'mute', rank: 5 },
  present: { label: 'On time', tone: 'ok', rank: 2 },
};
function TeamToday() {
  const f = useFmt();
  const q = useTeamDash();
  if (!q.data) return q.isError ? <Problem q={q} /> : <SkelPage />;
  const ms: any[] = q.data.members || [];
  const due = ms.filter((m) => ['present', 'late', 'not_started', 'absent'].includes(m.attendance));
  const present = due.filter((m) => ['present', 'late'].includes(m.attendance)), late = due.filter((m) => m.attendance === 'late'), missing = due.filter((m) => ['not_started', 'absent'].includes(m.attendance));
  const away = ms.filter((m) => ['leave', 'holiday'].includes(m.attendance));
  const list = ms.slice().sort((a, b) => (ATT[a.attendance]?.rank ?? 9) - (ATT[b.attendance]?.rank ?? 9) || a.name.localeCompare(b.name));
  return (
    <>
      <Card i={0}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
          <Ring pct={due.length ? present.length / due.length : 0} label={`${present.length} of ${due.length}`} />
          <View style={{ flex: 1 }}><Tx w="b" size={18}>{`${present.length} of ${due.length} present`}</Tx>{away.length ? <Tx size={13.5} color={C.mute} style={{ marginTop: 2 }}>{`${away.length} more ${away.length === 1 ? 'is' : 'are'} away today`}</Tx> : null}</View>
        </View>
        <KRow items={[{ label: 'On time', value: String(present.length - late.length) }, { label: 'Late', value: String(late.length) }, { label: 'Not started', value: String(missing.length) }]} />
      </Card>
      <Card tight i={1}>
        {list.map((m, i) => {
          const a = ATT[m.attendance] || ATT.upcoming;
          const sub = m.first_start ? `Started ${clock(m.first_start, f)}` : ['not_started', 'absent'].includes(m.attendance) ? `Shift began ${hm(m.shift_start, f)}` : m.attendance === 'upcoming' ? `Shift starts ${hm(m.shift_start, f)}` : a.label;
          return <Row key={m.user_id} first={i === 0} lead={<Avatar name={m.name} />} title={m.name} sub={sub} right={<Pill tone={a.tone} label={m.attendance === 'late' && m.late_by_min ? `Late ${lateBy(m.late_by_min)}` : a.label} />} onPress={() => router.push(`/person/${m.user_id}`)} />;
        })}
      </Card>
    </>
  );
}

export default function Time() {
  const { me, isManager } = useAuth();
  const f = useFmt();
  const [tab, setTab] = useState('Week');
  const mine = useMyDash(!isManager), team = useTeamDash(isManager);
  const base = isManager ? team : mine;
  const day: string | undefined = base.data?.day;
  const stale = offlineSince(base);
  const w = weekOf(day, f.weekStart);
  const sub = !day ? undefined : tab === 'Week' ? range(w.from!, w.to!, f) : isManager ? dayLong(day, f) : monthYear(day);
  return (
    <Screen title="Time" sub={sub} onRefresh={() => base.refetch()}>
      <Seg label="View" options={['Week', 'Attendance']} value={tab} onChange={setTab} />
      {stale ? <Banner><Tx w="b" size={14}>No connection. </Tx>Showing what was last loaded at {kept(stale, f)}.</Banner> : null}
      {!day ? (base.isError ? <Problem q={base} /> : <SkelPage />)
        : isManager ? (tab === 'Week' ? <TeamWeek key="tw" day={day} /> : <TeamToday key="tt" />)
          : tab === 'Week' ? <MyWeek key="mw" day={day} uid={me.id} /> : <MyMonth key="mm" day={day} uid={me.id} />}
    </Screen>
  );
}

