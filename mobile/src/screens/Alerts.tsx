import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { when, dayOf } from '../lib/format';
import { useAlerts, useFmt } from '../lib/hooks';
import { Btn, Card, Empty, Lead, Note, Pill, Problem, Row, Screen, SkelPage } from '../ui/kit';

const ICON = (kind: string) => (kind === 'announcement' ? 'mega' : /^task|^project/.test(kind) ? 'tasks' : /^timeoff|^remote/.test(kind) ? 'sun' : /shift|break|time_request|ts_|no_signal/.test(kind) ? 'clock' : /pay|expense|advance/.test(kind) ? 'tick' : 'bell');
export default function Alerts() {
  const f = useFmt();
  const qc = useQueryClient();
  const [limit, setLimit] = useState(30);
  const q = useAlerts(limit);
  const items: any[] = q.data?.items || [];
  const fresh = q.data?.unread || 0;
  // What was new stays marked while the list is open. On leaving, only what was actually on the list is marked as read,
  // so alerts further back than the list went are still new the next time.
  const shown = useRef<number[]>([]);
  shown.current = items.filter((n) => !n.read).map((n) => n.id);
  useEffect(() => () => {
    if (!shown.current.length) return;
    api('/api/notifications/read', { body: { ids: shown.current.slice(0, 200) } }).then(() => qc.invalidateQueries({ queryKey: ['alerts'] })).catch(() => {});
  }, [qc]);
  const today = dayOf(new Date().toISOString(), f);
  const more = items.length >= limit && limit < 100;
  return (
    <Screen title="Alerts" back sub={q.data ? (fresh ? `${fresh} new${fresh > items.length ? ` · the newest ${items.length} shown` : ''}` : 'Nothing new') : undefined} onRefresh={() => q.refetch()}>
      {!q.data ? (q.isError ? <Problem q={q} what="Your alerts" /> : <SkelPage />) : items.length ? (
        <>
          <Card tight i={0}>
            {items.map((n, i) => <Row key={n.id} wrap first={i === 0} lead={<Lead icon={ICON(n.kind)} />} title={n.title} sub={`${n.body ? `${n.body}\n` : ''}${when(n.created_at, today, f)}`} under={n.read ? undefined : <Pill tone="new" label="New" />} />)}
          </Card>
          {more ? <Btn ghost label="Show older alerts" busy={q.isFetching} onPress={() => setLimit((l) => Math.min(100, l + 35))} /> : fresh > items.length ? <Note>Older alerts are on the website, under the bell.</Note> : null}
        </>
      ) : <Empty asleep title="Nothing yet" text="Announcements, task changes and answers to your requests show here." />}
    </Screen>
  );
}
