import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { addDays, clock, dayLong, dayShort, dur, hm, hmToMin, lateBy, md, plural, range, wdLong, wdShort } from '../lib/format';
import { useBalances, useFmt, useGrid, useLeaveAll, useTeamDash, useTeams, useUser, useUserDay, useUserTasks, weekOf } from '../lib/hooks';
import { C } from '../lib/theme';
import { Card, CardTitle, Fig, Icon, KRow, Lead, Problem, Row, Screen, Seg, ShiftBar, SkelPage, Tap, Tx, useCountUp, WeekBars } from '../ui/kit';
import { barOf } from './Today';
import { LIVE } from './Team';
import { MyMonth } from './Time';
import { KV } from './More';

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// "1,2,3,4,5" as "Mon to Fri"; anything uneven as a list
export function workDays(s: string | null | undefined): string {
  const d = String(s || '').split(',').map(Number).filter((n) => n >= 0 && n <= 6).sort((a, b) => a - b);
  if (!d.length) return 'No set days';
  const run = d.every((n, i) => i === 0 || n === d[i - 1] + 1);
  return run && d.length > 2 ? `${WD[d[0]]} to ${WD[d[d.length - 1]]}` : d.map((n) => WD[n]).join(', ');
}
const hourIn = (iso: string, tz: string) => {
  try { return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(new Date(iso))) % 24; } catch { return new Date(iso).getUTCHours(); }
};
const minuteIn = (iso: string, tz: string) => {
  try { const p = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).formatToParts(new Date(iso)); return (Number(p.find((x) => x.type === 'hour')?.value) % 24) * 60 + Number(p.find((x) => x.type === 'minute')?.value); } catch { return 0; }
};
const hourLabel = (h: number, h12: boolean) => (h12 ? String(h % 12 || 12) : String(h).padStart(2, '0'));

// ---------- the day: what they did, hour by hour, and each stretch of work and break ----------
function Day({ id, today }: { id: number; today: string }) {
  const f = useFmt();
  const [day, setDay] = useState(today);
  const q = useUserDay(id, day === today ? null : day);
  const d = q.data;
  const worked = useCountUp(d?.worked_secs || 0);
  const hours = useMemo(() => {
    if (!d) return [];
    const u = d.user, act: any[] = d.activity || [], brk: any[] = d.breaks || [];
    const s = Math.floor(hmToMin(u.shift_start) / 60), e = Math.ceil(hmToMin(u.shift_end) / 60);
    const seen = act.map((a) => hourIn(a.slot_start, f.tz));
    let from = Math.min(s, ...(seen.length ? seen : [s])), to = Math.max(e > s ? e - 1 : s + 8, ...(seen.length ? seen : [s]));
    if (to - from > 13) { from = Math.min(...seen); to = Math.max(...seen); }
    const out: { label: string; value: number; warn?: boolean; on?: boolean; at: string }[] = [];
    const nowH = day === today ? hourIn(new Date().toISOString(), f.tz) : -1;
    for (let h = from; h <= to; h++) {
      const here = act.filter((a) => hourIn(a.slot_start, f.tz) === h);
      const tr = here.reduce((n, a) => n + (a.tracked_secs || 0), 0), ac = here.reduce((n, a) => n + (a.active_secs || 0), 0);
      const inBreak = brk.reduce((n, b) => {
        const bs = Date.parse(b.started_at), be = b.ended_at ? Date.parse(b.ended_at) : Date.now();
        let secs = 0;
        for (let t = bs; t < be; t += 60000) if (hourIn(new Date(t).toISOString(), f.tz) === h) secs += 60;
        return n + secs;
      }, 0);
      out.push({ at: f.h12 ? `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}` : `${String(h).padStart(2, '0')}:00`, label: hourLabel(h, f.h12), value: tr ? Math.round((100 * ac) / tr) : inBreak >= 1800 ? 100 : 0, warn: !tr && inBreak >= 1800, on: h === nowH });
    }
    return out;
  }, [d, f.tz, f.h12, day, today]);
  if (!d) return q.isError ? <Problem q={q} what="That day" /> : <SkelPage />;
  const u = d.user, att = d.attendance || {};
  const bar = barOf(d.segs, u.shift_start, u.shift_end, f, d.day_start_min ?? u.day_start_min ?? 0);
  const line = att.status === 'leave' ? 'On time off.' : att.status === 'holiday' ? 'A holiday.' : att.status === 'off' ? 'A day off.' : !d.first_start ? (att.status === 'upcoming' ? `The shift starts at ${hm(u.shift_start, f)}.` : `Not started. The shift began at ${hm(u.shift_start, f)}.`)
    : att.late_by_min > 0 ? `Started at ${clock(d.first_start, f)}, ${lateBy(att.late_by_min)} late.` : `Started at ${clock(d.first_start, f)}, on time.`;
  const tone = att.late_by_min > 0 ? C.amber : !d.first_start && ['not_started', 'absent'].includes(att.status) ? C.redText : C.soft;
  const best = hours.filter((h) => !h.warn && h.value > 0).sort((a, b) => b.value - a.value)[0];
  const lunch = (d.breaks || []).find((b: any) => b.reason === 'lunch' || b.reason === 'dinner');
  const stretches = [
    ...(d.entries || []).map((e: any) => ({ at: e.started_at, end: e.ended_at, icon: 'tasks', title: e.task || e.project || 'No task chosen', secs: e.worked_secs, k: `e${e.id}` })),
    ...(d.breaks || []).map((b: any) => ({ at: b.started_at, end: b.ended_at, icon: 'mug', title: b.reason ? b.reason[0].toUpperCase() + b.reason.slice(1) : 'Break', secs: b.secs, k: `b${b.id}` })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));
  const step = (n: number) => { const to = addDays(day, n); if (to <= today) setDay(to); };
  const arrow = (dir: -1 | 1) => {
    const off = dir === 1 && day >= today;
    return (
      <Tap label={dir < 0 ? 'The day before' : 'The day after'} disabled={off} onPress={() => step(dir)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: off ? 0.3 : 1 }}>
        <Icon name={dir < 0 ? 'left' : 'right'} size={20} color={C.soft} />
      </Tap>
    );
  };
  return (
    <>
      <Card i={0}>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: -12, marginTop: -8 }}>
          {arrow(-1)}
          <Tx w="b" size={16} style={{ flex: 1, textAlign: 'center' }}>{day === today ? `Today, ${md(day, f)}` : dayShort(day, f)}</Tx>
          {arrow(1)}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 4 }}>
          <Fig value={dur(worked)} size={40} />
          <Tx size={13.5} color={C.mute} style={{ marginBottom: 6 }}>{`${hm(u.shift_start, f, true)} to ${hm(u.shift_end, f, true)}`}</Tx>
        </View>
        <Tx size={14} color={tone} style={{ marginTop: 6 }}>{line}</Tx>
        <ShiftBar segs={bar.list} from={bar.from} to={bar.to} ticks={bar.ticks} lateFrom={att.late_by_min > 0 ? bar.shiftFrom : null} />
        <KRow items={[{ label: 'Breaks', value: dur(d.break_secs) }, { label: 'Activity', value: d.activity_pct == null ? '–' : `${d.activity_pct}%` }, { label: 'Idle', value: dur(d.idle_secs) }]} />
      </Card>
      {hours.some((h) => h.value > 0) ? (
        <Card i={1}>
          <CardTitle title="Hour by hour" right="keyboard and mouse" />
          <WeekBars height={80} max={100} gap={hours.length > 10 ? 4 : 6} items={hours} />
          <Tx size={14} color={C.soft} style={{ marginTop: 10 }}>
            {[lunch ? `${lunch.reason === 'dinner' ? 'Dinner' : 'Lunch'} from ${clock(lunch.started_at, f)}${lunch.ended_at ? ` to ${clock(lunch.ended_at, f)}` : ''}.` : null, best ? `Most active at ${best.at}, ${best.value}%.` : null].filter(Boolean).join(' ')}
          </Tx>
        </Card>
      ) : null}
      {stretches.length ? (
        <Card tight i={2}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 12 }}><Tx w="b" size={15}>Work and breaks</Tx><Tx size={13} color={C.mute}>{plural((d.entries || []).length, 'session')}</Tx></View>
          {stretches.map((s, i) => <Row key={s.k} first={i === 0} lead={<Lead icon={s.icon} />} title={s.title} sub={`${clock(s.at, f)}${s.end ? ` to ${clock(s.end, f)}` : ', still going'}`} right={<Fig value={dur(s.secs)} size={15} />} />)}
        </Card>
      ) : null}
      {d.first_start ? (
        <Card i={3}>
          <CardTitle title="Where the time went" />
          <View style={{ marginTop: 6 }}>
            {(d.by_project || []).slice(0, 4).map((p: any, i: number) => <KV key={p.project_id ?? i} k={p.name || 'No project'} v={dur(p.secs)} first={i === 0} />)}
            <KV k="Idle, taken off" v={d.idle_secs ? `${dur(d.idle_secs)} in ${plural(d.idle_count || 1, 'stretch', 'stretches')}` : 'None'} first={!(d.by_project || []).length} />
            <KV k="Screenshots" v={d.shots ? `${d.shots} · last at ${clock(d.last_shot_at, f)}` : 'None'} />
          </View>
        </Card>
      ) : null}
      <Card tight i={4}>
        <Row first lead={<Lead icon="cam" />} title="Screenshots" sub={day === today ? `${d.shots ?? 0} today` : `${d.shots ?? 0} on ${md(day, f)}`} chevron onPress={() => router.push({ pathname: '/shots/[id]', params: { id: String(id), name: u.name } })} />
      </Card>
    </>
  );
}

// ---------- the week: every day against the plan ----------
function Week({ id, today }: { id: number; today: string }) {
  const f = useFmt();
  const w = weekOf(today, f.weekStart);
  const q = useGrid(id, w.from, w.to);
  const total = useCountUp(q.data?.rows?.[0]?.totals?.worked_secs || 0);
  if (!q.data) return q.isError ? <Problem q={q} what="The week" /> : <SkelPage />;
  const r = q.data.rows[0] || { cells: {}, totals: {} };
  const cells = r.cells || {}, t = r.totals || {};
  const days: string[] = q.data.days.filter((d: string) => (cells[d]?.expected_secs || 0) > 0 || (cells[d]?.worked_secs || 0) > 0 || d === today);
  const planned = q.data.days.reduce((n: number, d: string) => n + (cells[d]?.expected_secs || 0), 0);
  const behind = (t.expected_done_secs || 0) - (t.worked_secs || 0);
  const starts = days.map((d) => cells[d]?.first_in).filter(Boolean).map((iso: string) => minuteIn(iso, f.tz));
  const avg = starts.length ? Math.round(starts.reduce((a, b) => a + b, 0) / starts.length) : null;
  const avgTx = avg == null ? '–' : hm(`${String(Math.floor(avg / 60)).padStart(2, '0')}:${String(avg % 60).padStart(2, '0')}`, f);
  const present = days.filter((d) => cells[d]?.first_in).length;
  return (
    <>
      <Card i={0}>
        <CardTitle title={range(w.from!, w.to!, f)} right={planned ? `of ${Math.round(planned / 3600)}h planned` : undefined} />
        <Fig value={dur(total)} size={40} style={{ marginTop: 8 }} />
        {planned ? <Tx size={14} color={behind > 1800 ? C.amber : C.green} style={{ marginTop: 6 }}>{behind > 1800 ? `${dur(behind)} behind the plan so far.` : 'On pace with the plan so far.'}</Tx> : null}
        {days.length > 1 ? <WeekBars height={64} items={days.map((d) => ({ label: wdShort(d), value: cells[d]?.worked_secs || 0, on: d === today }))} /> : null}
      </Card>
      <Card tight i={1}>
        {days.filter((d) => d <= today).reverse().map((d, i) => {
          const c = cells[d] || {};
          const sub = c.status === 'leave' ? 'Time off' : c.status === 'holiday' ? (c.holiday || 'Holiday') : c.first_in ? `${clock(c.first_in, f)}${c.running ? ', still working' : ` to ${clock(c.last_out, f)}`}${c.late_by_min > 0 ? ` · late ${lateBy(c.late_by_min)}` : ''}` : d === today ? 'Not started yet' : 'Nothing tracked';
          return <Row key={d} first={i === 0} title={d === today ? `${wdLong(d)}, today` : wdLong(d)} sub={sub} subTone={c.late_by_min > 0 ? 'warn' : c.status === 'absent' && d !== today ? 'bad' : undefined} right={<Fig value={dur(c.worked_secs || 0)} size={15} />} />;
        })}
      </Card>
      <Card i={2} style={{ paddingTop: 2 }}>
        <KRow items={[{ label: 'Days worked', value: String(present) }, { label: 'Breaks a day', value: present ? dur((t.break_secs || 0) / present) : '–' }, { label: 'Activity', value: t.activity_pct == null ? '–' : `${t.activity_pct}%` }]} />
        {avg != null ? <Tx size={14} color={C.soft} style={{ marginTop: 10 }}>{`Usually starts at ${avgTx}.`}</Tx> : null}
      </Card>
    </>
  );
}

// ---------- about: their schedule, time off, open work and the app on their computer ----------
function About({ id, today }: { id: number; today: string }) {
  const f = useFmt();
  const q = useUser(id);
  const teams = useTeams().data;
  const bal = useBalances(null).data;
  const leave = useLeaveAll(today).data;
  const tasks = useUserTasks(id).data;
  const u = q.data;
  if (!u) return q.isError ? <Problem q={q} what="Their details" /> : <SkelPage />;
  const e = u.effective || u;
  const team = (teams || []).find((t: any) => t.id === u.team_id);
  const heads = (team?.managers || []).map((m: any) => m.name);
  const b = (bal || []).find((x: any) => x.user_id === id);
  const next = (leave || []).filter((x: any) => x.user_id === id && x.status === 'approved' && x.end_day >= today).sort((a: any, c: any) => (a.start_day < c.start_day ? -1 : 1))[0];
  const waiting = (leave || []).filter((x: any) => x.user_id === id && x.status === 'pending').length;
  const open = (tasks || []).filter((t: any) => t.status !== 'done');
  const late = open.filter((t: any) => t.overdue).length;
  const plat = u.app_platform === 'darwin' ? 'Mac' : u.app_platform === 'win32' ? 'Windows' : u.app_platform === 'linux' ? 'Linux' : u.app_platform;
  const seen = u.last_seen_at ? (Date.now() - Date.parse(u.last_seen_at) < 120000 ? 'seen just now' : `seen ${ago(u.last_seen_at, f)}`) : 'not seen yet';
  return (
    <>
      <Card i={0}>
        <CardTitle title="Schedule" />
        <View style={{ marginTop: 6 }}>
          <KV first k="Team" v={u.team ? `${u.team}${heads.length ? ` · ${heads.join(', ')} ${heads.length === 1 ? 'manages' : 'manage'}` : ''}` : 'No team'} />
          <KV k="Shift" v={`${workDays(e.work_days)}, ${hm(e.shift_start, f)} to ${hm(e.shift_end, f)}`} />
          {e.break_start && e.break_end ? <KV k="Break" v={`${hm(e.break_start, f)} to ${hm(e.break_end, f)}`} /> : null}
          <KV k="Time zone" v={(e.tz_name || 'Company time').replace(/^.*\//, '').replace(/_/g, ' ')} />
        </View>
      </Card>
      <Card i={1}>
        <CardTitle title="Time off" right={new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(`${today}T12:00:00Z`))} />
        <View style={{ marginTop: 6 }}>
          {b ? <KV first k="Left this month" v={`${b.left} of ${b.allowance} ${b.allowance === 1 ? 'day' : 'days'}`} /> : null}
          <KV first={!b} k="Booked next" v={next ? (next.start_day === next.end_day ? dayShort(next.start_day, f) : `${md(next.start_day, f)} to ${md(next.end_day, f)}`) : 'Nothing booked'} />
          {waiting ? <KV k="Waiting" v={plural(waiting, 'request')} /> : null}
        </View>
      </Card>
      <Card i={2}>
        <CardTitle title="Open work" />
        <View style={{ marginTop: 6 }}>
          <KV first k="Tasks" v={tasks ? `${open.length} open${late ? ` · ${late} overdue` : ''}` : '–'} />
          <KV k="Desktop app" v={u.app_version ? `${u.app_version}${plat ? ` on ${plat}` : ''} · ${seen}` : u.last_seen_at ? `${seen.replace(/^./, (c) => c.toUpperCase())}` : 'Not installed yet'} />
        </View>
      </Card>
    </>
  );
}
const ago = (iso: string, f: any) => { const mins = Math.round((Date.now() - Date.parse(iso)) / 60000); return mins < 60 ? `${mins} min ago` : mins < 24 * 60 ? `at ${clock(iso, f)}` : `${dayLong(iso.slice(0, 10), f)}`; };

// One person, for their manager: four views of the same person.
export default function Person({ id }: { id: number }) {
  const team = useTeamDash().data;
  const m = (team?.members || []).find((x: any) => x.user_id === id);
  const u = useUser(id).data;
  const [view, setView] = useState('Day');
  const today: string | undefined = team?.day;
  const name = m?.name || u?.name || 'Person';
  const sub = m ? `${m.team || 'No team'} · ${(LIVE[m.state] || 'Not working').toLowerCase()}${m.state !== 'offline' ? ' now' : ''}` : u?.team || undefined;
  return (
    <Screen title={name} back sub={sub}>
      <Seg label="View" options={['Day', 'Week', 'Month', 'About']} value={view} onChange={setView} />
      {!today ? <SkelPage />
        : view === 'Day' ? <Day key="d" id={id} today={today} />
          : view === 'Week' ? <Week key="w" id={id} today={today} />
            : view === 'Month' ? <MyMonth key="m" day={today} uid={id} withHours />
              : <About key="a" id={id} today={today} />}
    </Screen>
  );
}
