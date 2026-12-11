import React from 'react';
import { addDays, dur, md, weekStart } from '../lib/format';
import { offlineSince, useFmt, useMyDash, useTasks } from '../lib/hooks';
import { Banner, Btn, Card, CardTitle, Empty, Fig, Lead, Note, Row, Screen, SkelPage, Tx } from '../ui/kit';
import { C } from '../lib/theme';
import { View } from 'react-native';
import { kept } from './Today';

const NAMES: Record<string, string> = { in_review: 'Waiting for review', blocked: 'Blocked' };
export default function Tasks() {
  const f = useFmt();
  const q = useTasks();
  const today: string | undefined = useMyDash().data?.day;
  const stale = offlineSince(q);
  const all = q.data || [];
  const week = today ? weekStart(today, f.weekStart) : '';
  const doing = all.filter((t) => ['in_progress', 'in_review'].includes(t.status)), done = all.filter((t) => t.status === 'done' && (!week || (t.completed_at || '').slice(0, 10) >= week));
  const todo = all.filter((t) => !['in_progress', 'in_review', 'done'].includes(t.status));
  const due = (t: any) => (!t.due_day ? 'No due date' : t.overdue ? `was due ${md(t.due_day, f)}` : t.due_day === today ? 'due today' : today && t.due_day === addDays(today, 1) ? 'due tomorrow' : `due ${md(t.due_day, f)}`);
  const row = (t: any, i: number, icon: string) => (
    <Row key={t.id} lines={2} first={i === 0} lead={<Lead icon={icon} />} title={t.title}
      sub={t.status === 'done' ? `${t.project || 'No project'} · done ${md((t.completed_at || '').slice(0, 10) || today || '', f)}` : `${NAMES[t.status] ? `${NAMES[t.status]} · ` : ''}${t.project || 'No project'} · ${due(t)}`} subTone={t.overdue && t.status !== 'done' ? 'bad' : undefined}
      right={<View style={{ alignItems: 'flex-end' }}><Fig value={dur(t.tracked_secs)} size={15} /><Tx size={12.5} color={C.mute}>tracked</Tx></View>} />
  );
  const section = (title: string, list: any[], icon: string, i: number) => (list.length ? <Card key={title} i={i}><CardTitle title={title} right={String(list.length)} />{list.map((t, n) => row(t, n, icon))}</Card> : null);
  return (
    <Screen title="Tasks" sub={q.data ? `${doing.length + todo.length} open` : undefined} onRefresh={() => q.refetch()}>
      {stale ? <Banner><Tx w="b" size={14}>No connection. </Tx>Showing what was last loaded at {kept(stale, f)}.</Banner> : null}
      {!q.data ? (q.isError ? <><Banner>{q.error.offline ? 'No connection. Your tasks will show when you are back online.' : q.error.message}</Banner><Btn ghost label="Try again" onPress={() => q.refetch()} busy={q.isFetching} /></> : <SkelPage />) : (
        <>
          {section('In progress', doing, 'tasks', 0)}
          {section('To do', todo, 'tasks', 1)}
          {section('Done this week', done, 'tick', 2)}
          {!doing.length && !todo.length && !done.length ? <Empty title="No tasks" text="Nothing is assigned to you right now." /> : null}
          <Note>To change a task, open Staffwarden on your computer.</Note>
        </>
      )}
    </Screen>
  );
}
