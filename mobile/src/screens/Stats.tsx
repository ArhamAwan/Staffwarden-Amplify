import React from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { dur } from '../lib/format';
import { useFmt, useLeaderboard, useTeamDash } from '../lib/hooks';
import { C } from '../lib/theme';
import { Avatar, Banner, Card, CardTitle, Fig, KRow, Lead, Row, Screen, SkelPage, Tx } from '../ui/kit';
import { boardValue } from './Board';

export default function Stats() {
  useFmt();
  const q = useTeamDash();
  const lb = useLeaderboard();
  const d = q.data;
  if (!d) return <Screen title="Stats" onRefresh={() => q.refetch()}>{q.isError ? <Banner>{q.error.offline ? 'No connection.' : q.error.message}</Banner> : <SkelPage />}</Screen>;
  const k = d.kpis, ms: any[] = (d.members || []).filter((m: any) => m.week_expected_secs > 0 || m.week_secs > 0);
  const by = lb.data?.settings?.rank_by || 'hours';
  const low = ms.filter((m) => m.activity_pct != null).sort((a, b) => a.activity_pct - b.activity_pct)[0];
  const behind = ms.map((m) => ({ m, gap: (m.week_expected_secs || 0) - (m.week_secs || 0) })).sort((a, b) => b.gap - a.gap)[0];
  return (
    <Screen title="Stats" sub="This week" onRefresh={() => Promise.all([q.refetch(), lb.refetch()])}>
      <Card i={0}>
        <CardTitle title="The team this week" />
        <KRow items={[{ label: 'Of plan', value: k.week_pace_pct == null ? '–' : `${k.week_pace_pct}%` }, { label: 'Activity', value: k.activity_pct == null ? '–' : `${k.activity_pct}%` }, { label: 'Tasks done', value: String(k.tasks?.done_30 ?? 0) }]} />
        <Tx size={14} color={C.soft} style={{ marginTop: 12 }}>{`${dur(k.week_secs)} worked of ${dur(k.week_expected_secs)} planned so far. Tasks are counted over 30 days.`}</Tx>
      </Card>
      {lb.data?.rows?.length ? (
        <Card i={1}>
          <CardTitle title="Leaderboard" right={`by ${by}`} />
          {lb.data.rows.slice(0, 4).map((r: any, i: number) => <Row key={r.id} first={i === 0} lead={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Tx size={15} color={C.mute} style={{ width: 20, textAlign: 'center' }}>{r.place}</Tx><Avatar name={r.name} size={32} /></View>} title={r.name} right={<Fig value={boardValue(r, by)} size={15} />} label={`${r.place}. ${r.name}, ${boardValue(r, by)}`} />)}
          <Row lead={<Lead icon="cup" />} title="See everyone" chevron onPress={() => router.push('/leaderboard')} />
        </Card>
      ) : null}
      {low || (behind && behind.gap > 0) ? (
        <Card tight i={2}>
          {low ? <Row first lead={<Lead icon="pulse" />} title="Lowest activity" sub={`${low.name}, ${low.activity_pct}% today`} chevron onPress={() => router.push(`/person/${low.user_id}`)} /> : null}
          {behind && behind.gap > 0 ? <Row first={!low} lead={<Lead icon="clock" />} title="Most hours behind" sub={`${behind.m.name}, ${dur(behind.gap)} behind plan`} chevron onPress={() => router.push(`/person/${behind.m.user_id}`)} /> : null}
        </Card>
      ) : null}
    </Screen>
  );
}
