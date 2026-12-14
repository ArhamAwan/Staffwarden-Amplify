import React from 'react';
import { router } from 'expo-router';
import { useAuth } from '../lib/auth';
import { clock, dayShort, dur, hm, hmToMin, lateBy, minsLabel, wdLong, when } from '../lib/format';
import { offlineSince, useAlerts, useAnnouncements, useFmt, useMyDash } from '../lib/hooks';
import { Banner, Big, Btn, Card, CardTitle, Empty, IconBtn, KRow, Lead, Rise, Row, Screen, ShiftBar, SkelPage, Status, Tx, useCountUp } from '../ui/kit';
import { C } from '../lib/theme';

export const STATE: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'mute' }> = {
  working: { label: 'Tracking on your computer', tone: 'ok' }, break: { label: 'On a break', tone: 'warn' }, idle: { label: 'Idle: no keyboard or mouse', tone: 'warn' },
  no_signal: { label: 'No signal from your computer', tone: 'bad' }, offline: { label: 'Timer is off', tone: 'mute' },
};
// The server counts a day's minutes from where that person's day begins (midnight for a day shift, mid-morning for a
// night shift), so a shift that runs past midnight stays in one piece. `dayStart` puts them back on the clock.
export function barOf(segs: any[] | undefined, shiftStart: string, shiftEnd: string, f: any, dayStart = 0) {
  const list: [number, number, string][] = (segs || []).map((s: any) => [Number(s[0]) + dayStart, Number(s[1]) + dayStart, String(s[2] || 'w')]);
  let from = hmToMin(shiftStart), to = hmToMin(shiftEnd);
  if (from < dayStart) from += 1440;
  while (to <= from) to += 1440;
  for (const s of list) { from = Math.min(from, Math.floor(s[0] / 60) * 60); to = Math.max(to, Math.ceil(s[1] / 60) * 60); }
  // the two ends, and every third hour of the clock between them (not crowding the ends)
  const span = to - from, step = span > 14 * 60 ? 360 : 180;
  const ticks = [{ at: from, label: minsLabel(from, f, true) }];
  for (let m = Math.ceil((from + 1) / step) * step; m < to; m += step) if (m - from > span * 0.14 && to - m > span * 0.14) ticks.push({ at: m, label: minsLabel(m, f, true) });
  ticks.push({ at: to, label: minsLabel(to, f, true) });
  return { list, from, to, ticks, shiftFrom: hmToMin(shiftStart) + (hmToMin(shiftStart) < dayStart ? 1440 : 0) };
}
export const kept = (at: number, f: { h12: boolean }) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: f.h12 }).format(new Date(at));

export default function Today({ back }: { back?: boolean }) {
  const { me } = useAuth();
  const f = useFmt();
  const q = useMyDash();
  const alerts = useAlerts();
  const ann = useAnnouncements();
  const d = q.data;
  const worked = useCountUp(d?.kpis?.worked_secs || 0);
  const stale = offlineSince(q);
  const bell = <IconBtn icon="bell" label="Alerts" badge={alerts.data?.unread || 0} onPress={() => router.push('/alerts')} />;
  const refresh = () => Promise.all([q.refetch(), alerts.refetch(), ann.refetch()]);
  if (!d) {
    return (
      <Screen title="Your shift" back={back} right={bell} onRefresh={refresh}>
        {q.isError ? (<><Banner>{q.error.offline ? 'No connection. Your numbers will show when you are back online.' : q.error.message}</Banner><Btn ghost label="Try again" onPress={() => q.refetch()} busy={q.isFetching} /></>) : <SkelPage />}
      </Screen>
    );
  }
  const u = d.user, k = d.kpis, att = d.attendance, live = d.live || { state: 'offline' };
  const sub = `${dayShort(d.day, f)} · ${hm(u.shift_start, f, true)} to ${hm(u.shift_end, f, true)}`;
  const dayOff = ['off', 'holiday', 'leave'].includes(att.status) && !k.worked_secs;
  const week = (
    <Card tight i={1}>
      <Row first lead={<Lead icon="clock" />} title="This week" sub={`${dur(k.week_secs)} worked so far`} chevron onPress={() => router.navigate('/time')} />
    </Card>
  );
  if (dayOff) {
    return (
      <Screen title="Your shift" sub={dayShort(d.day, f)} back={back} right={bell} onRefresh={refresh}>
        {stale ? <Banner><Tx w="b" size={14}>No connection. </Tx>Showing what was last loaded at {kept(stale, f)}.</Banner> : null}
        <Rise><Empty asleep title={att.status === 'holiday' ? 'A holiday today' : att.status === 'leave' ? 'Time off today' : 'No shift today'}
          text={att.status === 'holiday' ? `${att.holiday || 'Today'} is a company holiday.` : att.status === 'leave' ? 'You are on approved time off.' : `${wdLong(d.day)} is a day off.`} /></Rise>
        {week}
      </Screen>
    );
  }
  const st = live.state === 'offline' && att.status === 'upcoming' ? { label: `Your shift starts at ${hm(u.shift_start, f)}`, tone: 'mute' as const }
    : live.state === 'offline' && att.status === 'not_started' ? { label: 'Not started yet', tone: 'bad' as const }
      : live.state === 'offline' && att.last_out ? { label: `Stopped at ${clock(att.last_out, f)}`, tone: 'mute' as const } : STATE[live.state] || STATE.offline;
  const hours = Math.round((att.expected_secs || k.daily_target_secs) / 360) / 10;
  const behind = (att.expected_done_secs || 0) - k.worked_secs;
  const pace = !att.first_in ? (att.status === 'upcoming' ? 'Start your shift in the Staffwarden app on your computer.' : 'Nothing tracked yet today.')
    : att.late_by_min > 0 ? `Started at ${clock(att.first_in, f)}, ${lateBy(att.late_by_min)} late.`
      : behind > 900 ? `${dur(behind)} behind your ${hours} hours so far. You started at ${clock(att.first_in, f)}.`
        : `On pace for your ${hours} hours. You started at ${clock(att.first_in, f)}.`;
  const bar = barOf(d.today?.segs, u.shift_start, u.shift_end, f, u.day_start_min || 0);
  const news = (ann.data || [])[0];
  return (
    <Screen title="Your shift" sub={sub} back={back} right={bell} onRefresh={refresh}>
      {stale ? <Banner><Tx w="b" size={14}>No connection. </Tx>Showing your numbers from {kept(stale, f)}.</Banner> : null}
      <Card i={0}>
        <Status label={stale ? `As of ${kept(stale, f)}` : st.label} tone={stale ? 'mute' : st.tone} />
        <Big size={50} color={stale ? C.soft : C.text} style={{ marginTop: 6 }}>{`${dur(worked)} worked`}</Big>
        <Tx size={14} color={C.soft} style={{ marginTop: 8 }}>{pace}</Tx>
        <ShiftBar segs={bar.list} from={bar.from} to={bar.to} ticks={bar.ticks} dim={!!stale} lateFrom={att.late_by_min > 0 ? bar.shiftFrom : null} />
        <KRow items={[{ label: 'Breaks', value: dur(k.break_secs) }, { label: 'Activity', value: k.activity_pct == null ? '–' : `${k.activity_pct}%` }, { label: 'Left', value: dur(Math.max(0, (att.expected_secs || k.daily_target_secs) - k.worked_secs)) }]} />
      </Card>
      {live.task || live.project ? (
        <Card i={1}>
          <CardTitle title={live.state === 'offline' ? 'Last worked on' : 'Working on'} />
          <Row first lead={<Lead icon="tasks" />} title={live.task || 'No task chosen'} sub={live.project || undefined} />
        </Card>
      ) : null}
      <Card tight i={2}>
        {me?.capabilities?.hide_shots ? null : <Row first lead={<Lead icon="cam" />} title={`${k.shots} ${k.shots === 1 ? 'screenshot' : 'screenshots'} today`} sub={me?.shots_per_10 === 0 ? 'Switched off for you' : `${me?.shots_per_10 || 1} every ${me?.shots_window || 10} minutes of work`} chevron onPress={() => router.navigate('/screens')} />}
        <Row first={!!me?.capabilities?.hide_shots} lead={<Lead icon="clock" />} title="This week" sub={`${dur(k.week_secs)} of ${Math.round(k.week_target_secs / 3600)}h planned`} chevron onPress={() => router.navigate('/time')} />
        {news ? <Row lines={3} lead={<Lead icon="mega" />} title={news.title} sub={`Announcement · ${when(news.created_at, d.day, f)}`} chevron onPress={() => router.push('/alerts')} /> : null}
      </Card>
    </Screen>
  );
}
