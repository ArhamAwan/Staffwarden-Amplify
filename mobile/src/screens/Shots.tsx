import React, { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { router } from 'expo-router';
import { useAuth } from '../lib/auth';
import { addDays, clock, dom, md, plural, wdShort } from '../lib/format';
import { useFmt, useMyDash, useTeamDash, useUserDay } from '../lib/hooks';
import { C } from '../lib/theme';
import { AuthImage } from '../ui/AuthImage';
import { Chips, Empty, Note, Problem, Screen, Skel, Tap, Tx, useNarrow } from '../ui/kit';

// A working day's screenshots for one person: their own, or (for a manager) someone on their team.
export default function Shots({ uid, name, back }: { uid: number; name?: string; back?: boolean }) {
  const { me, isManager } = useAuth();
  const f = useFmt();
  const own = uid === me.id;
  const mine = useMyDash(!isManager), team = useTeamDash(isManager);
  const today: string | undefined = (isManager ? team : mine).data?.day;
  const [pick, setPick] = useState<string | null>(null);
  const day = pick || today || null;
  // A day here is a working day, the same one the hours are counted for: a night shift's screenshots stay together
  // even though it crosses midnight.
  const q = useUserDay(uid, day);
  const list: any[] = (q.data?.shots_list || []).slice().sort((a: any, b: any) => (a.taken_at < b.taken_at ? 1 : -1));
  const first = (name || '').split(' ')[0];
  const narrow = useNarrow();
  const days = today ? [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(today, -n)) : [];
  const head = (
    <View style={{ gap: 12, paddingBottom: 12 }}>
      {days.length ? <Chips value={day || ''} onChange={setPick} options={days.map((d, i) => ({ key: d, label: i === 0 ? 'Today' : `${wdShort(d)} ${dom(d)}` }))} /> : null}
      {own
        ? <Note icon="shield">{me.shots_per_10 === 0 ? 'Screenshots are switched off for you, so none are being taken.' : `${me.shots_per_10 || 1} every ${me.shots_window || 10} minutes while your timer runs. Never during a break. Private windows are blacked out before anything leaves your computer.`}</Note>
        : <Note icon="shield">{me?.capabilities?.hide_shots ? 'None are taken during a break.' : `${first || 'This person'} can see these too. None are taken during a break.`}</Note>}
      {q.isError && !q.data ? <Problem q={q} what="Screenshots are not kept on the phone, so they" /> : null}
      {q.isPending && day ? <View style={{ flexDirection: 'row', gap: 10 }}><Skel h={136} w="48.5%" r={12} /><Skel h={136} w="48.5%" r={12} /></View> : null}
      {q.data && !list.length ? <Empty title="No screenshots" text={day === today ? 'None have been taken today yet.' : `None were taken on ${md(day!, f)}.`} /> : null}
    </View>
  );
  return (
    <Screen title="Screenshots" back={back} scroll={false} sub={`${own ? '' : `${name || ''} · `}${day === today ? 'Today' : day ? md(day, f) : ''}${q.data ? ` · ${plural(list.length, 'screenshot')}` : ''}`}>
      <FlatList data={list} keyExtractor={(s) => String(s.id)} numColumns={2} ListHeaderComponent={head} showsVerticalScrollIndicator={false}
        columnWrapperStyle={{ gap: 10 }} contentContainerStyle={{ paddingBottom: 24, gap: 10 }} initialNumToRender={8} windowSize={5}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={C.lilac} colors={[C.violet]} progressBackgroundColor={C.panel} />}
        renderItem={({ item: s }) => (
          <Tap onPress={() => router.push({ pathname: '/shot/[id]', params: { id: String(s.id), at: s.taken_at, act: s.activity == null ? '' : String(s.activity), who: s.user_name, task: s.task || '' } })}
            label={`Screenshot at ${clock(s.taken_at, f)}${s.activity == null ? '' : `, ${s.activity}% active`}`} style={{ flex: 1, maxWidth: '48.6%', borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: C.panel, overflow: 'hidden' }}>
            <AuthImage path={`/api/screenshots/${s.id}/thumb`} label="" style={{ height: 96, width: '100%' }} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingVertical: 8, paddingHorizontal: 10 }}>
              <Tx w="b" size={13}>{clock(s.taken_at, f)}</Tx>
              <Tx size={13} color={C.mute} numberOfLines={1}>{s.privacy ? (narrow ? 'Private' : 'Private hidden') : s.activity == null ? '' : narrow ? `${s.activity}%` : `${s.activity}% active`}</Tx>
            </View>
          </Tap>
        )} />
    </Screen>
  );
}
