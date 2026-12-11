import React, { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { when, dayOf } from '../lib/format';
import { useAlerts, useFmt } from '../lib/hooks';
import { Banner, Card, Empty, Lead, Pill, Row, Screen, SkelPage } from '../ui/kit';

const ICON = (kind: string) => (kind === 'announcement' ? 'mega' : /^task|^project/.test(kind) ? 'tasks' : /^timeoff|^remote/.test(kind) ? 'sun' : /shift|break|time_request|ts_|no_signal/.test(kind) ? 'clock' : /pay|expense|advance/.test(kind) ? 'tick' : 'bell');
export default function Alerts() {
  const f = useFmt();
  const qc = useQueryClient();
  const q = useAlerts();
  const items: any[] = q.data?.items || [];
  const fresh = q.data?.unread || 0;
  // what was new stays marked while the list is open; the bell is cleared when the person leaves
  useEffect(() => () => {
    api('/api/notifications/read', { body: { all: true } }).then(() => qc.invalidateQueries({ queryKey: ['alerts'] })).catch(() => {});
  }, [qc]);
  const today = dayOf(new Date().toISOString(), f);
  return (
    <Screen title="Alerts" back sub={q.data ? (fresh ? `${fresh} new` : 'Nothing new') : undefined} onRefresh={() => q.refetch()}>
      {!q.data ? (q.isError ? <Banner>{q.error.offline ? 'No connection.' : q.error.message}</Banner> : <SkelPage />) : items.length ? (
        <Card tight i={0}>
          {items.map((n, i) => <Row key={n.id} wrap first={i === 0} lead={<Lead icon={ICON(n.kind)} />} title={n.title} sub={`${n.body ? `${n.body}\n` : ''}${when(n.created_at, today, f)}`} under={n.read ? undefined : <Pill tone="new" label="New" />} />)}
        </Card>
      ) : <Empty asleep title="Nothing yet" text="Announcements, task changes and answers to your requests show here." />}
    </Screen>
  );
}
