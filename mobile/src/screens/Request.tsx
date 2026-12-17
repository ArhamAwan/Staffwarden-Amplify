import React from 'react';
import { View } from 'react-native';
import { clock, dayOf, dayShort, md, plural } from '../lib/format';
import { useBalances, useFmt, useHolidays, useLeaveAll, useTeamDash, useTimeOff } from '../lib/hooks';
import { C } from '../lib/theme';
import { Avatar, Card, CardTitle, Empty, KRow, Note, Pill, Problem, Screen, SkelPage, Tx } from '../ui/kit';
import { KV } from './More';

const KIND: Record<string, string> = { paid: 'paid leave', unpaid: 'unpaid leave', sick: 'sick leave', emergency: 'emergency leave' };
const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);

// One time-off request, opened: everything needed to decide, read from the same records as the website.
// The decision itself is made on the website.
export default function Request({ id }: { id: number }) {
  const f = useFmt();
  const q = useTimeOff();
  const r = (q.data || []).find((x: any) => x.id === id);
  const team = useTeamDash().data;
  const bal = useBalances(r ? r.start_day.slice(0, 7) : null, !!r).data;
  const others = useLeaveAll(r ? r.start_day : null, !!r).data;
  const hol = useHolidays(r ? r.start_day.slice(0, 4) : null).data;
  if (!q.data) return <Screen title="Time off" back onRefresh={() => q.refetch()}>{q.isError ? <Problem q={q} what="The request" /> : <SkelPage />}</Screen>;
  if (!r) return <Screen title="Time off" back><Empty title="Already decided" text="This request is no longer waiting. Its outcome is on the website." /></Screen>;
  const first = r.user_name.split(' ')[0];
  const ms: any[] = team?.members || [];
  const mine = ms.find((m) => m.user_id === r.user_id);
  const mates = ms.filter((m) => m.user_id !== r.user_id && (!mine || m.team_id === mine.team_id));
  const overlap = (x: any) => x.user_id !== r.user_id && x.status === 'approved' && x.start_day <= r.end_day && x.end_day >= r.start_day;
  const alsoAway = (others || []).filter(overlap).filter((x: any) => mates.some((m) => m.user_id === x.user_id));
  const cover = mates.filter((m) => !alsoAway.some((x: any) => x.user_id === m.user_id));
  const b = (bal || []).find((x: any) => x.user_id === r.user_id);
  const month = r.start_day.slice(0, 7);
  const hols = (hol || []).filter((h: any) => h.day.slice(0, 7) === month);
  const when = r.start_day === r.end_day ? dayShort(r.start_day, f) : `${md(r.start_day, f)} to ${md(r.end_day, f)}`;
  const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(`${r.start_day}T12:00:00Z`));
  return (
    <Screen title="Time off" sub={r.user_name} back onRefresh={() => q.refetch()}>
      <Card i={0}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={r.user_name} size={56} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Tx w="b" size={18}>{when}</Tx>
            <Tx size={14} color={C.mute}>{`${plural(r.working_days || 1, 'working day')} · ${KIND[r.kind] || (r.paid ? 'paid leave' : 'unpaid leave')}`}</Tx>
          </View>
        </View>
        {r.note ? <Tx size={14.5} color={C.soft} style={{ marginTop: 12 }}>{`“${r.note}”`}</Tx> : null}
        <View style={{ marginTop: 12, flexDirection: 'row' }}><Pill label="Waiting for a decision" /></View>
      </Card>
      {b ? (
        <Card i={1}>
          <CardTitle title={`${first}’s balance`} right={monthName} />
          <KRow items={[{ label: 'Allowed', value: days(b.allowance) }, { label: 'Taken', value: String(b.taken) }, { label: 'Left', value: days(b.left) }]} />
          {b.asked ? <Tx size={13.5} color={C.mute} style={{ marginTop: 10 }}>{`${days(b.asked)} asked for and waiting, this one included.`}</Tx> : null}
        </Card>
      ) : null}
      <Card i={2}>
        <CardTitle title={mine?.team ? `Those days on ${mine.team}` : 'Those days'} />
        <View style={{ marginTop: 6 }}>
          <KV k="Also away" v={alsoAway.length ? alsoAway.map((x: any) => x.user_name).join(', ') : 'Nobody'} first />
          <KV k="Left to cover" v={cover.length ? cover.map((m) => m.name).join(', ') : 'Nobody else'} />
          {hols.length ? <KV k="Company holiday" v={hols.map((h: any) => md(h.day, f)).join(', ')} /> : null}
          <KV k="Asked" v={`${dayShort(dayOf(r.created_at, f), f)}, ${clock(r.created_at, f)}`} />
        </View>
      </Card>
      <Note>{`Decide on the website. ${first} is told the moment you do.`}</Note>
    </Screen>
  );
}
