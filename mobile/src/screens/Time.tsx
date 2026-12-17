import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '../lib/auth';
import { addDays, clock, dayLong, dom, dur, firstWeekday, hm, lateBy, mdLong, monthLong, monthYear, plural, range, wdLong, wdShort, weekdayIndex } from '../lib/format';
import { monthOf, offlineSince, useFmt, useGrid, useMyDash, useTeamDash, weekOf } from '../lib/hooks';
import { C } from '../lib/theme';
import { Avatar, Banner, Btn, Card, CardTitle, Chips, Fig, KRow, Lead, Meter, Pill, Ring, Row, Screen, Seg, SkelPage, Tx, useCountUp, WeekBars } from '../ui/kit';
import { Dot } from './Team';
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
export function MyMonth({ day, uid, withHours }: { day: string; uid: number; withHours?: boolean }) {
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
      {withHours ? (() => {
        const t = q.data.rows[0]?.totals || {};
        return <Card i={1} style={{ paddingTop: 2 }}><KRow items={[{ label: 'Hours', value: dur(t.worked_secs || 0) }, { label: 'Of plan', value: t.expected_done_secs ? `${Math.round((100 * (t.worked_secs || 0)) / t.expected_done_secs)}%` : '–' }, { label: 'Activity', value: t.activity_pct == null ? '–' : `${t.activity_pct}%` }]} /></Card>;
      })() : null}
      {late.length ? (
        <Card tight i={2}>
          {late.slice().reverse().map((d, i) => <Row key={d} first={i === 0} lead={<Lead icon="clock" />} title={`Late on ${dayLong(d, f)}`} sub={`Started at ${clock(cells[d].first_in, f)}, ${lateBy(cells[d].late_by_min)} late`} />)}
        </Card>
      ) : null}
    </>
  );
}
// ---------- the team's week as a grid, for a manager: every person against every day ----------
const short = (secs: number) => `${Math.floor(secs / 3600)}:${String(Math.floor((secs % 3600) / 60)).padStart(2, '0')}`;
function TeamWeek({ day }: { day: string }) {
  const f = useFmt();
  const w = weekOf(day, f.weekStart);
  const q = useGrid('all', w.from, w.to);
  const [width, setWidth] = useState(0);
  const total = useCountUp((q.data?.rows || []).reduce((n: number, r: any) => n + (r.totals?.worked_secs || 0), 0));
  if (!q.data) return q.isError ? <Problem q={q} /> : <SkelPage />;
  const rows: any[] = q.data.rows.slice().sort((a: any, b: any) => (b.totals?.worked_secs || 0) - (a.totals?.worked_secs || 0));
  const days: string[] = q.data.days.filter((d: string) => d <= day && rows.some((r) => isWork(r.cells[d])));
  if (!days.includes(day)) days.push(day);
  const done = rows.reduce((n, r) => n + (r.totals?.expected_done_secs || 0), 0);
  const gaps = rows.map((r) => ({ name: r.name, gap: (r.totals?.expected_done_secs || 0) - (r.totals?.worked_secs || 0) })).sort((a, b) => b.gap - a.gap);
  const behind = done - rows.reduce((n, r) => n + (r.totals?.worked_secs || 0), 0);
  const of = done ? Math.round((100 * (done - Math.max(0, behind))) / done) : null;
  // the cells fit the card when they can; on a narrow phone, or a long week, the grid scrolls sideways
  const nameW = 66, totW = 50, gap = 4;
  const fit = width ? Math.floor((width - nameW - totW - gap * (days.length + 1)) / days.length) : 42;
  const cw = Math.max(34, Math.min(46, fit));
  const scroll = fit < 34;
  const cell = (r: any, d: string) => {
    const c = r.cells[d] || {}, past = d < day;
    const off = ['leave', 'holiday', 'off'].includes(c.status) && !c.worked_secs;
    const none = (c.expected_secs || 0) > 0 && !c.worked_secs && (past || ['absent', 'not_started'].includes(c.status));
    const under = !none && past && (c.expected_secs || 0) > 0 && c.worked_secs < c.expected_secs * 0.9;
    const today = d === day;
    const v = off ? 'Off' : !c.worked_secs && !(c.expected_secs > 0) ? '–' : short(c.worked_secs || 0);
    return (
      <View key={d} style={{ width: cw, height: 30, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: today ? '#2A2450' : none || under ? 'transparent' : C.track, borderWidth: none || under ? 1 : 0, borderColor: none ? '#6B2F26' : C.amberLine }}>
        <Tx size={12.5} color={none ? C.redText : under ? C.amber : off ? C.mute : C.text}>{v}</Tx>
      </View>
    );
  };
  const grid = (
    <View>
      <View style={{ flexDirection: 'row', gap, alignItems: 'center', marginBottom: 6 }}>
        <Tx size={12.5} color={C.mute} style={{ width: nameW }}>Person</Tx>
        {days.map((d) => <Tx key={d} size={12.5} color={d === day ? C.text : C.mute} style={{ width: cw, textAlign: 'center' }}>{wdShort(d)}</Tx>)}
        <Tx size={12.5} color={C.mute} style={{ width: totW, textAlign: 'right' }}>Week</Tx>
      </View>
      {rows.map((r) => (
        <View key={r.user_id} accessible accessibilityLabel={`${r.name}: ${dur(r.totals?.worked_secs || 0)} this week`} style={{ flexDirection: 'row', gap, alignItems: 'center', marginBottom: 4 }}>
          <Tx w="b" size={13.5} numberOfLines={1} style={{ width: nameW }}>{`${r.name.split(' ')[0]} ${(r.name.split(' ')[1] || '').slice(0, 1)}${r.name.includes(' ') ? '.' : ''}`}</Tx>
          {days.map((d) => cell(r, d))}
          <Tx w="s" size={12.5} style={{ width: totW, textAlign: 'right' }}>{short(r.totals?.worked_secs || 0)}</Tx>
        </View>
      ))}
      <View style={{ flexDirection: 'row', gap, alignItems: 'center', borderTopWidth: 1, borderTopColor: C.line, paddingTop: 6, marginTop: 2 }}>
        <Tx w="b" size={13.5} color={C.soft} style={{ width: nameW }}>All</Tx>
        {days.map((d) => <Tx key={d} size={12.5} color={C.soft} style={{ width: cw, textAlign: 'center' }}>{short(rows.reduce((n, r) => n + worked(r.cells[d]), 0))}</Tx>)}
        <Tx size={12.5} color={C.soft} style={{ width: totW, textAlign: 'right' }}>{short(rows.reduce((n, r) => n + (r.totals?.worked_secs || 0), 0))}</Tx>
      </View>
    </View>
  );
  return (
    <>
      <Card i={0}>
        <Total title="Worked this week" right={done ? `of ${Math.round(done / 3600)}h planned so far` : plural(rows.length, 'person', 'people')} secs={total} />
        {of != null ? <Meter pct={of} tone={of < 90 ? 'warn' : undefined} /> : null}
        {of != null ? <Tx size={14} color={C.soft} style={{ marginTop: 10 }}>{behind > 1800 ? `${of}% of the plan. ${dur(behind)} behind${gaps[0]?.gap > 1800 ? `, most of it ${gaps[0].name}` : ''}.` : 'On pace with the plan so far.'}</Tx> : null}
      </Card>
      <Card i={1}>
        <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          {scroll ? <ScrollView horizontal showsHorizontalScrollIndicator={false}>{grid}</ScrollView> : grid}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6, marginTop: 10 }}>
          {[['Today', '#2A2450', false], ['Under the day’s plan', C.amber, true], ['Nothing tracked', C.red, true]].map(([l, col, hollow]) => (
            <View key={String(l)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><View style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: hollow ? 'transparent' : String(col), borderWidth: hollow ? 1 : 0, borderColor: String(col) }} /><Tx size={13} color={C.mute}>{String(l)}</Tx></View>
          ))}
        </View>
      </Card>
      <Card tight i={2}>
        {rows.map((r, i) => <Row key={r.user_id} first={i === 0} lead={<Avatar name={r.name} />} title={r.name} label={`${r.name}, ${dur(r.totals?.worked_secs || 0)} this week`}
          under={<View style={{ alignSelf: 'stretch', marginTop: -8 }}><Meter pct={r.totals?.expected_secs ? (100 * (r.totals.worked_secs || 0)) / r.totals.expected_secs : 0} /></View>}
          right={<Fig value={dur(r.totals?.worked_secs || 0)} size={15} />} chevron onPress={() => router.push(`/person/${r.user_id}`)} />)}
      </Card>
    </>
  );
}
// ---------- attendance on a day, for a manager: today live, or any of the last working days ----------
export const ATT: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'mute'; rank: number }> = {
  late: { label: 'Late', tone: 'warn', rank: 0 }, not_started: { label: 'Not started', tone: 'bad', rank: 1 }, absent: { label: 'Absent', tone: 'bad', rank: 1 },
  leave: { label: 'On leave', tone: 'mute', rank: 3 }, holiday: { label: 'Holiday', tone: 'mute', rank: 3 }, off: { label: 'Day off', tone: 'mute', rank: 4 }, upcoming: { label: 'Not due yet', tone: 'mute', rank: 4 }, before: { label: 'Not joined yet', tone: 'mute', rank: 5 },
  present: { label: 'On time', tone: 'ok', rank: 2 },
};
function TeamDay({ today }: { today: string }) {
  const f = useFmt();
  const [pick, setPick] = useState(today);
  const live = useTeamDash();
  const w = useGrid('all', addDays(today, -10), today);
  const past = pick !== today;
  const g = useGrid('all', past ? pick : null, past ? pick : null);
  // the working days to choose from: today and the last few days somebody was due
  const days = [today, ...((w.data?.days || []) as string[]).filter((d) => d < today && (w.data.rows || []).some((r: any) => (r.cells[d]?.expected_secs || 0) > 0)).reverse().slice(0, 4)];
  const ms: any[] = past
    ? (g.data?.rows || []).map((r: any) => { const c = r.cells[pick] || {}; return { user_id: r.user_id, name: r.name, attendance: c.status, first_start: c.first_in, late_by_min: c.late_by_min, state: 'offline', worked_secs: c.worked_secs }; })
    : live.data?.members || [];
  const ready = past ? !!g.data : !!live.data;
  const due = ms.filter((m) => ['present', 'late', 'not_started', 'absent'].includes(m.attendance));
  const present = due.filter((m) => ['present', 'late'].includes(m.attendance)), late = due.filter((m) => m.attendance === 'late'), missing = due.filter((m) => ['not_started', 'absent'].includes(m.attendance));
  const away = ms.filter((m) => ['leave', 'holiday'].includes(m.attendance));
  const list = ms.slice().sort((a, b) => (ATT[a.attendance]?.rank ?? 9) - (ATT[b.attendance]?.rank ?? 9) || a.name.localeCompare(b.name));
  return (
    <>
      <Chips value={pick} onChange={setPick} options={days.map((d, i) => ({ key: d, label: i === 0 ? 'Today' : `${wdShort(d)} ${dom(d)}` }))} />
      {!ready ? ((past ? g : live).isError ? <Problem q={past ? g : live} /> : <SkelPage />) : (
        <>
          <Card i={0}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
              <Ring pct={due.length ? present.length / due.length : 0} label={`${present.length} of ${due.length}`} />
              <View style={{ flex: 1 }}><Tx w="b" size={18}>{`${present.length} of ${due.length} present`}</Tx>{away.length ? <Tx size={13.5} color={C.mute} style={{ marginTop: 2 }}>{`${away.length} more ${past ? `${away.length === 1 ? 'was' : 'were'} away` : `${away.length === 1 ? 'is' : 'are'} away today`}`}</Tx> : null}</View>
            </View>
            <KRow items={[{ label: 'On time', value: String(present.length - late.length) }, { label: 'Late', value: String(late.length) }, { label: past ? 'Absent' : 'Not started', value: String(missing.length) }]} />
          </Card>
          <Card tight i={1}>
            {list.map((m, i) => {
              const a = ATT[m.attendance] || ATT.upcoming;
              const sub = m.first_start ? `Started ${clock(m.first_start, f)}${past ? ` · ${dur(m.worked_secs || 0)}` : ''}` : ['not_started', 'absent'].includes(m.attendance) ? (past ? 'Nothing tracked' : `Shift began ${hm(m.shift_start, f)}`) : m.attendance === 'upcoming' ? `Shift starts ${hm(m.shift_start, f)}` : a.label;
              const tone = ['leave', 'holiday', 'off', 'upcoming', 'before'].includes(m.attendance) ? null : ['not_started', 'absent'].includes(m.attendance) ? 'bad' : past ? null : m.state === 'working' ? 'ok' : m.state === 'break' ? 'warn' : 'mute';
              return <Row key={m.user_id} first={i === 0} lead={<Dot name={m.name} tone={tone as any} />} title={m.name} sub={sub} right={<Pill tone={a.tone} label={m.attendance === 'late' && m.late_by_min ? `Late ${lateBy(m.late_by_min)}` : m.attendance === 'not_started' && past ? 'Absent' : a.label} />} onPress={() => router.push(`/person/${m.user_id}`)} />;
            })}
          </Card>
        </>
      )}
    </>
  );
}
// ---------- the month by person: one dot per working day so far ----------
function TeamMonth({ day }: { day: string }) {
  const m = monthOf(day);
  const q = useGrid('all', m.from, m.to);
  if (!q.data) return q.isError ? <Problem q={q} /> : <SkelPage />;
  const days: string[] = q.data.days.filter((d: string) => d <= day);
  const rows = q.data.rows.map((r: any) => {
    const dots = days.filter((d) => (r.cells[d]?.expected_secs || 0) > 0 || ['leave', 'holiday'].includes(r.cells[d]?.status) || r.cells[d]?.worked_secs > 0).map((d) => {
      const st = r.cells[d]?.status;
      return { d, k: st === 'late' ? 'l' : st === 'absent' || (st === 'not_started' && d < day) ? 'a' : st === 'leave' || st === 'holiday' ? 'o' : st === 'present' ? 'p' : 'n' };
    }).filter((x: any) => x.k !== 'n');
    const p = dots.filter((x: any) => x.k === 'p').length, l = dots.filter((x: any) => x.k === 'l').length;
    return { id: r.user_id, name: r.name, dots, onTime: p + l ? Math.round((100 * p) / (p + l)) : null, p, l, a: dots.filter((x: any) => x.k === 'a').length };
  });
  const P = rows.reduce((n: number, r: any) => n + r.p, 0), L = rows.reduce((n: number, r: any) => n + r.l, 0), A = rows.reduce((n: number, r: any) => n + r.a, 0);
  const col: Record<string, string> = { p: C.green, l: C.amber, a: C.red, o: 'transparent' };
  return (
    <>
      <Card i={0} style={{ paddingTop: 2 }}>
        <KRow items={[{ label: 'Attendance', value: P + L + A ? `${Math.round((100 * (P + L)) / (P + L + A))}%` : '–' }, { label: 'On time', value: P + L ? `${Math.round((100 * P) / (P + L))}%` : '–' }, { label: 'Late days', value: String(L) }]} />
      </Card>
      <Card tight i={1}>
        {rows.map((r: any, i: number) => (
          <Row key={r.id} first={i === 0} lead={<Avatar name={r.name} />} title={r.name} onPress={() => router.push(`/person/${r.id}`)}
            label={`${r.name}: ${plural(r.p + r.l, 'day')} present, ${r.l} late, ${r.a} absent`}
            under={<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: -6 }}>{r.dots.map((x: any) => <View key={x.d} style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: col[x.k], borderWidth: x.k === 'o' ? 1.5 : 0, borderColor: C.mute }} />)}</View>}
            right={<View style={{ alignItems: 'flex-end' }}><Fig value={r.onTime == null ? '–' : `${r.onTime}%`} size={15} /><Tx size={12.5} color={C.mute}>on time</Tx></View>} />
        ))}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6, paddingVertical: 12 }}>
          {[['Present', C.green, false], ['Late', C.amber, false], ['Absent', C.red, false], ['Away', C.mute, true]].map(([l, c, hollow]) => (
            <View key={String(l)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: hollow ? 'transparent' : String(c), borderWidth: hollow ? 1.5 : 0, borderColor: String(c) }} /><Tx size={13} color={C.mute}>{String(l)}</Tx></View>
          ))}
        </View>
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
  const sub = !day ? undefined : tab === 'Week' ? range(w.from!, w.to!, f) : tab === 'Month' ? monthYear(day) : isManager ? 'Who came in, and when' : monthYear(day);
  const tabs = isManager ? ['Week', 'Attendance', 'Month'] : ['Week', 'Attendance'];
  return (
    <Screen title="Time" sub={sub} onRefresh={() => base.refetch()}>
      <Seg label="View" options={tabs} value={tab} onChange={setTab} />
      {stale ? <Banner><Tx w="b" size={14}>No connection. </Tx>Showing what was last loaded at {kept(stale, f)}.</Banner> : null}
      {!day ? (base.isError ? <Problem q={base} /> : <SkelPage />)
        : isManager ? (tab === 'Week' ? <TeamWeek key="tw" day={day} /> : tab === 'Month' ? <TeamMonth key="tm" day={day} /> : <TeamDay key="tt" today={day} />)
          : tab === 'Week' ? <MyWeek key="mw" day={day} uid={me.id} /> : <MyMonth key="mm" day={day} uid={me.id} />}
    </Screen>
  );
}
