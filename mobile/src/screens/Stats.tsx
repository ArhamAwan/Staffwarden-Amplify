import React, { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { addDays, dom, dur, monthStart, range, wdShort, weekdayIndex } from '../lib/format';
import { useFmt, useGrid, usePerf, useReport, useTeamDash, weekOf } from '../lib/hooks';
import { C } from '../lib/theme';
import { Card, CardTitle, Chips, Fig, KRow, Lead, Meter, Note, Problem, Row, Screen, Seg, SkelPage, Tx, WeekBars } from '../ui/kit';

type Period = 'Today' | 'Week' | 'Month';
// the period asked for, and the same stretch before it to compare with
function periodOf(p: Period, day: string, weekStartsOn: string) {
  if (p === 'Today') return { from: day, to: day, pFrom: addDays(day, -7), pTo: addDays(day, -7), vs: 'vs a week ago' };
  if (p === 'Week') { const w = weekOf(day, weekStartsOn); const n = Math.round((Date.parse(day) - Date.parse(w.from!)) / 86400000); return { from: w.from!, to: day, pFrom: addDays(w.from!, -7), pTo: addDays(w.from!, n - 7), vs: 'vs last week' }; }
  const from = monthStart(day), n = Number(day.slice(8, 10)) - 1;
  const pFrom = monthStart(addDays(from, -1));
  return { from, to: day, pFrom, pTo: addDays(pFrom, Math.min(n, 27)), vs: 'vs last month' };
}
// the six numbers, worked out from the attendance grid and the activity report
function numbers(g: any, perf: any) {
  const rows: any[] = g?.rows || [];
  const sum = (k: string) => rows.reduce((n, r) => n + (r.totals?.[k] || 0), 0);
  const worked = sum('worked_secs'), due = sum('expected_done_secs'), present = sum('days_present'), late = sum('days_late'), absent = sum('days_absent');
  return {
    plan: due ? Math.round((100 * worked) / due) : null,
    act: perf?.kpis?.activity_pct ?? null,
    onTime: present ? Math.round((100 * (present - late)) / present) : null,
    att: present + absent ? Math.round((100 * present) / (present + absent)) : null,
    brk: present ? sum('break_secs') / present : null,
    idle: sum('idle_secs'), worked, due,
  };
}
type N = ReturnType<typeof numbers>;
function Six({ cur, prev, vs }: { cur: N; prev: N | null; vs: string }) {
  const pc = (v: number | null) => (v == null ? '–' : `${v}%`);
  const items: { label: string; value: string; d: number | null; unit: 'pct' | 'secs'; better: 1 | -1 | 0 }[] = [
    { label: 'Of plan', value: pc(cur.plan), d: prev && cur.plan != null && prev.plan != null ? cur.plan - prev.plan : null, unit: 'pct', better: 1 },
    { label: 'Activity', value: pc(cur.act), d: prev && cur.act != null && prev.act != null ? cur.act - prev.act : null, unit: 'pct', better: 1 },
    { label: 'On time', value: pc(cur.onTime), d: prev && cur.onTime != null && prev.onTime != null ? cur.onTime - prev.onTime : null, unit: 'pct', better: 1 },
    { label: 'Attendance', value: pc(cur.att), d: prev && cur.att != null && prev.att != null ? cur.att - prev.att : null, unit: 'pct', better: 1 },
    { label: 'Breaks a day', value: cur.brk == null ? '–' : dur(cur.brk), d: prev && cur.brk != null && prev.brk != null ? cur.brk - prev.brk : null, unit: 'secs', better: 0 },
    { label: 'Idle taken off', value: dur(cur.idle), d: prev ? cur.idle - prev.idle : null, unit: 'secs', better: -1 },
  ];
  const say = (d: number, unit: 'pct' | 'secs') => {
    if (unit === 'pct') return d === 0 ? 'Same' : `${d > 0 ? '+' : '−'}${Math.abs(d)}`;
    const m = Math.round(Math.abs(d) / 60);
    return m === 0 ? 'Same' : `${d > 0 ? '+' : '−'}${m >= 60 ? dur(Math.abs(d)) : `${m}m`}`;
  };
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {items.map((it, i) => {
        const good = it.d == null || it.d === 0 || it.better === 0 ? null : (it.d > 0) === (it.better > 0);
        return (
          <View key={it.label} accessible accessibilityLabel={`${it.label}: ${it.value}${it.d != null ? `, ${say(it.d, it.unit)} ${vs}` : ''}`}
            style={{ width: '50%', paddingVertical: 12, paddingLeft: i % 2 ? 14 : 0, borderLeftWidth: i % 2 ? 1 : 0, borderLeftColor: C.line, borderTopWidth: i > 1 ? 1 : 0, borderTopColor: C.line }}>
            <Tx size={13} color={C.mute}>{it.label}</Tx>
            <Fig value={it.value} size={22} style={{ marginTop: 4 }} />
            {it.d != null ? <Tx size={12.5} color={C.mute} style={{ marginTop: 2 }}><Tx size={12.5} color={good === null ? C.soft : good ? C.green : C.amber}>{say(it.d, it.unit)}</Tx>{` ${vs}`}</Tx> : null}
          </View>
        );
      })}
    </View>
  );
}

const SPLIT = [C.violet, C.green, C.amber, C.line3, C.lilac];
type By = 'hours' | 'activity' | 'tasks';
export default function Stats() {
  const f = useFmt();
  const team = useTeamDash();
  const [p, setP] = useState<Period>('Week');
  const [by, setBy] = useState<By>('hours');
  const day: string | undefined = team.data?.day;
  const r = day ? periodOf(p, day, f.weekStart) : null;
  const g = useGrid('all', r?.from || null, r?.to || null);
  const gp = useGrid('all', r?.pFrom || null, r?.pTo || null);
  const perf = usePerf(r?.from || null, r?.to || null);
  const perfP = usePerf(r?.pFrom || null, r?.pTo || null);
  const proj = useReport(r?.from || null, r?.to || null, 'project');
  if (!r || !g.data || !perf.data) return <Screen title="Stats" onRefresh={() => team.refetch()}>{team.isError || g.isError || perf.isError ? <Problem q={team.isError ? team : g.isError ? g : perf} what="The numbers" /> : <><Seg label="Period" options={['Today', 'Week', 'Month']} value={p} onChange={(v) => setP(v as Period)} /><SkelPage /></>}</Screen>;
  const cur = numbers(g.data, perf.data);
  // nothing to compare with when nobody worked in the stretch before (a new company, or a new team)
  const prev0 = gp.data && perfP.data ? numbers(gp.data, perfP.data) : null;
  const prev = prev0 && prev0.worked > 0 ? prev0 : null;
  const rows: any[] = g.data.rows || [];
  const days: string[] = (g.data.days || []).filter((d: string) => rows.some((x) => (x.cells[d]?.expected_secs || 0) > 0 || (x.cells[d]?.worked_secs || 0) > 0) || d === day);
  const planDay = days.length ? Math.round(rows.reduce((n, x) => n + (x.totals?.expected_secs || 0), 0) / days.length / 3600) : 0;
  // team against team, for whoever sees more than one
  const ms: any[] = team.data?.members || [];
  const teamOf = new Map<number, string>(ms.map((m) => [m.user_id, m.team || 'No team']));
  const teams = [...new Set(rows.map((x) => teamOf.get(x.user_id) || 'No team'))].sort();
  const byTeam = teams.map((t) => {
    const here = rows.filter((x) => (teamOf.get(x.user_id) || 'No team') === t);
    const w = here.reduce((n, x) => n + (x.totals?.worked_secs || 0), 0), due = here.reduce((n, x) => n + (x.totals?.expected_done_secs || 0), 0);
    const pp = (perf.data.people || []).filter((x: any) => (teamOf.get(x.user_id) || 'No team') === t && x.activity_pct != null);
    const ws = pp.reduce((n: number, x: any) => n + x.worked_secs, 0);
    return { t, plan: due ? Math.round((100 * w) / due) : null, act: ws ? Math.round(pp.reduce((n: number, x: any) => n + x.activity_pct * x.worked_secs, 0) / ws) : null };
  });
  const projects: any[] = (proj.data?.rows || []).filter((x: any) => x.worked_secs > 0).sort((a: any, b: any) => b.worked_secs - a.worked_secs);
  const projTotal = projects.reduce((n, x) => n + x.worked_secs, 0);
  const shown = projects.length > 4 ? [...projects.slice(0, 3), { key: 'more', label: `${projects.length - 3} more`, worked_secs: projects.slice(3).reduce((n, x) => n + x.worked_secs, 0) }] : projects;
  const tk = perf.data.kpis?.tasks || {}, open = team.data?.kpis?.tasks || {};
  const people: any[] = (perf.data.people || []).filter((x: any) => x.worked_secs > 0 || x.tasks?.done).slice()
    .sort((a: any, b: any) => (by === 'hours' ? b.worked_secs - a.worked_secs : by === 'activity' ? (b.activity_pct ?? -1) - (a.activity_pct ?? -1) : (b.tasks?.done || 0) - (a.tasks?.done || 0)));
  const low = people.filter((x) => x.activity_pct != null).sort((a, b) => a.activity_pct - b.activity_pct)[0];
  const gap = rows.map((x) => ({ name: x.name, gap: (x.totals?.expected_done_secs || 0) - (x.totals?.worked_secs || 0) })).sort((a, b) => b.gap - a.gap)[0];
  const span = p === 'Today' ? 'today' : p === 'Week' ? 'this week' : 'this month';
  return (
    <Screen title="Stats" sub={p === 'Today' ? 'Today' : range(r.from, r.to, f)} onRefresh={() => Promise.all([team.refetch(), g.refetch(), perf.refetch(), proj.refetch()])}>
      <Seg label="Period" options={['Today', 'Week', 'Month']} value={p} onChange={(v) => setP(v as Period)} />
      <Card i={0} style={{ paddingTop: 4, paddingBottom: 4 }}><Six cur={cur} prev={prev} vs={r.vs} /></Card>
      {p !== 'Today' && days.length > 1 ? (
        <Card i={1}>
          <CardTitle title="Hours each day" right={planDay ? `plan ${planDay}h a day` : undefined} />
          <WeekBars height={84} gap={days.length > 10 ? 3 : 8} items={days.map((d) => ({ label: days.length > 10 ? (weekdayIndex(d) === 1 || d === days[0] ? String(dom(d)) : '') : wdShort(d), value: rows.reduce((n, x) => n + (x.cells[d]?.worked_secs || 0), 0), on: d === day }))} />
          <Tx size={14} color={C.soft} style={{ marginTop: 10 }}>{`${dur(cur.worked)} worked ${span}${cur.due ? ` of ${dur(cur.due)} planned so far` : ''}.`}</Tx>
        </Card>
      ) : null}
      {byTeam.length > 1 ? (
        <Card i={2}>
          <CardTitle title="By team" right="of plan · activity" />
          {byTeam.map((t, i) => (
            <View key={t.t} style={{ marginTop: i ? 14 : 10 }} accessible accessibilityLabel={`${t.t}: ${t.plan ?? '–'}% of plan, ${t.act ?? '–'}% activity`}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Tx w="b" size={14}>{t.t}</Tx><Tx size={14} color={C.soft}>{`${t.plan == null ? '–' : `${t.plan}%`} · ${t.act == null ? '–' : `${t.act}%`}`}</Tx></View>
              <Meter pct={t.plan || 0} tone={t.plan != null && t.plan < 90 ? 'warn' : undefined} />
            </View>
          ))}
        </Card>
      ) : null}
      {projects.length ? (
        <Card i={3}>
          <CardTitle title="By project" right={dur(projTotal)} />
          <View style={{ flexDirection: 'row', height: 12, borderRadius: 6, overflow: 'hidden', gap: 2, marginTop: 12 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {shown.map((x, i) => <View key={x.key} style={{ flex: x.worked_secs, backgroundColor: SPLIT[i % SPLIT.length] }} />)}
          </View>
          <View style={{ marginTop: 10, gap: 6 }}>
            {shown.map((x, i) => (
              <View key={x.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessible accessibilityLabel={`${x.label}, ${dur(x.worked_secs)}`}>
                <View style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: SPLIT[i % SPLIT.length] }} />
                <Tx size={13.5} color={C.soft} numberOfLines={1} style={{ flex: 1 }}>{x.label}</Tx>
                <Tx size={13.5} color={C.mute}>{dur(x.worked_secs)}</Tx>
              </View>
            ))}
          </View>
        </Card>
      ) : null}
      <Card i={4}>
        <CardTitle title="Tasks" right={span} />
        <KRow items={[{ label: 'Done', value: String(tk.done ?? 0) }, { label: 'On time', value: tk.on_time_pct == null ? '–' : `${tk.on_time_pct}%` }, { label: 'First time', value: tk.accuracy_pct == null ? '–' : `${tk.accuracy_pct}%` }]} />
      </Card>
      <Card tight i={4}>
        <Row first lead={<Lead icon="tasks" />} title="Projects and tasks" sub={`${open.open ?? 0} open · ${open.overdue ?? 0} overdue · ${open.in_review ?? 0} in review`} chevron onPress={() => router.push('/work')} />
      </Card>
      {people.length ? (
        <>
          <Chips value={by} onChange={(v) => setBy(v as By)} options={[{ key: 'hours', label: 'By hours' }, { key: 'activity', label: 'By activity' }, { key: 'tasks', label: 'By tasks' }]} />
          <Card tight i={5}>
            <View style={{ flexDirection: 'row', paddingTop: 12, paddingBottom: 4 }}>
              <Tx size={12.5} color={C.mute} style={{ flex: 1 }}>Person</Tx>
              {['Hours', 'Active', 'Done'].map((h) => <Tx key={h} size={12.5} color={C.mute} style={{ width: h === 'Hours' ? 70 : 52, textAlign: 'right' }}>{h}</Tx>)}
            </View>
            {people.map((x, i) => (
              <Row key={x.user_id} first={i === 0} onPress={() => router.push(`/person/${x.user_id}`)} label={`${i + 1}. ${x.name}: ${dur(x.worked_secs)}, ${x.activity_pct ?? '–'}% active, ${x.tasks?.done || 0} tasks done`}
                lead={<Tx size={14} color={C.mute} style={{ width: 18, textAlign: 'center' }}>{String(i + 1)}</Tx>} title={x.name}
                right={<View style={{ flexDirection: 'row' }}>
                  <Fig value={dur(x.worked_secs)} size={14} color={by === 'hours' ? C.text : C.soft} style={{ width: 70, textAlign: 'right' }} />
                  <Fig value={x.activity_pct == null ? '–' : `${x.activity_pct}%`} size={14} color={by === 'activity' ? C.text : C.soft} style={{ width: 52, textAlign: 'right' }} />
                  <Fig value={String(x.tasks?.done || 0)} size={14} color={by === 'tasks' ? C.text : C.soft} style={{ width: 52, textAlign: 'right' }} />
                </View>} />
            ))}
          </Card>
        </>
      ) : null}
      {low || (gap && gap.gap > 1800) ? <Note>{[low ? `Lowest activity ${span}: ${low.name}, ${low.activity_pct}%.` : null, gap && gap.gap > 1800 ? `Most hours behind: ${gap.name}, ${dur(gap.gap)}.` : null].filter(Boolean).join(' ')}</Note> : null}
      <Card tight i={6}>
        <Row first lead={<Lead icon="cup" />} title="Leaderboard" sub="Who leads this week" chevron onPress={() => router.push('/leaderboard')} />
      </Card>
    </Screen>
  );
}
