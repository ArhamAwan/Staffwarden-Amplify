import React from 'react';
import { View } from 'react-native';
import { dur, range } from '../lib/format';
import { useFmt, useLeaderboard } from '../lib/hooks';
import { C } from '../lib/theme';
import { Avatar, Banner, Card, Fig, Meter, Note, Row, Screen, SkelPage, Tx } from '../ui/kit';

export const boardValue = (r: any, by: string) => (by === 'activity' ? (r.activity_pct == null ? '–' : `${r.activity_pct}%`) : by === 'points' && r.points != null ? String(r.points) : dur(r.hours_secs));
export default function Board() {
  const f = useFmt();
  const q = useLeaderboard();
  const d = q.data;
  const by = d?.settings?.rank_by || 'hours';
  const rows: any[] = d?.rows || [];
  const top = Math.max(1, ...rows.map((r) => (by === 'activity' ? r.activity_pct || 0 : by === 'points' ? r.points || 0 : r.hours_secs || 0)));
  const val = (r: any) => (by === 'activity' ? r.activity_pct || 0 : by === 'points' ? r.points || 0 : r.hours_secs || 0);
  return (
    <Screen title="Leaderboard" back sub={d ? `${d.label}, by ${by} · ${range(d.from, d.to, f)}` : undefined} onRefresh={() => q.refetch()}>
      {!d ? (q.isError ? <Banner>{q.error.offline ? 'No connection.' : q.error.message}</Banner> : <SkelPage />) : (
        <>
          <Card tight i={0}>
            {rows.map((r, i) => (
              <Row key={r.id} lines={2} first={i === 0} label={`${r.place}. ${r.name}${r.id === d.me ? ', you' : ''}, ${boardValue(r, by)}`}
                lead={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Tx size={15} color={C.mute} style={{ width: 20, textAlign: 'center' }}>{r.place}</Tx><Avatar name={r.name} size={32} /></View>}
                title={r.id === d.me ? `${r.name} (you)` : r.name} under={<View style={{ alignSelf: 'stretch', marginTop: -8 }}><Meter pct={(val(r) / top) * 100} /></View>} right={<Fig value={boardValue(r, by)} size={15} />} />
            ))}
            {!rows.length ? <Tx size={14} color={C.mute} style={{ paddingVertical: 14 }}>Nobody has tracked time in this period yet.</Tx> : null}
          </Card>
          {(d.not_tracked || []).length ? <Note>{`${d.not_tracked.map((p: any) => p.name).join(', ')} ${d.not_tracked.length === 1 ? 'is' : 'are'} not ranked this week.`}</Note> : null}
        </>
      )}
    </Screen>
  );
}
