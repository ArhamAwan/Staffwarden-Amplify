import React, { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { router } from 'expo-router';
import * as LocalAuthentication from 'expo-local-authentication';
import { auditWords } from '../lib/audit';
import { useAuth } from '../lib/auth';
import { addDays, clock, dayOf, dayShort, dom, md, wdShort } from '../lib/format';
import { useAudit, useBalances, useCheckins, useExpenses, useFmt, useHolidays, useLeaderboard, useLeaveAll, usePayroll, usePayRun, useProjects, useTeamDash, useTeamTasks } from '../lib/hooks';
import { C } from '../lib/theme';
import { Avatar, Btn, Card, CardTitle, Chips, Empty, KRow, Lead, Note, Pill, Problem, Row, Screen, SkelPage, Tx } from '../ui/kit';
import { nth, PhoneSettings, workSub } from './You';

// a label on the left and its value on the right, one line under the other
export function KV({ k, v, first }: { k: string; v: string; first?: boolean }) {
  return (
    <View accessible accessibilityLabel={`${k}: ${v}`} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 14, paddingVertical: 9, borderTopWidth: first ? 0 : 1, borderTopColor: C.track }}>
      <Tx size={14} color={C.mute}>{k}</Tx>
      <Tx size={14} w="s" style={{ flexShrink: 1, textAlign: 'right' }}>{v}</Tx>
    </View>
  );
}
function Group({ title, right }: { title: string; right?: string }) {
  return (
    <View accessibilityRole="header" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, paddingTop: 12, paddingBottom: 2 }}>
      <Tx w="b" size={13.5} color={C.soft}>{title}</Tx>{right ? <Tx size={13} color={C.mute}>{right}</Tx> : null}
    </View>
  );
}
// the times and dates kept in an entry's details read as "Tue, Dec 8, 6:30 AM", never as raw stamps
const tidy = (d: string | null | undefined, f: any) => String(d || '')
  .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z/g, (iso) => `${dayShort(dayOf(iso, f), f)}, ${clock(iso, f)}`)
  .replace(/\b(\d{4}-\d{2}-\d{2}) to \1\b/g, '$1')
  .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => md(d, f))
  .replace(/^(\d{4})-(\d{2})$/, (_, y, m) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${y}-${m}-15T12:00:00Z`)));
const money = (n: number, cur: string) => { try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur || 'GBP' }).format(n); } catch { return `${cur} ${n.toFixed(2)}`; } };
const when = (a: string, b: string, f: any) => (a === b ? dayShort(a, f) : `${md(a, f)} to ${md(b, f)}`);
const KIND: Record<string, string> = { paid: 'Paid leave', unpaid: 'Unpaid leave', sick: 'Sick leave', emergency: 'Emergency leave' };
export const isOwner = (me: any) => me?.role === 'owner';
const seesCompany = (me: any) => me?.role === 'owner' || !!me?.hr;

// ---------- More: everything else a manager reads. The last group is only there for an owner ----------
export default function More() {
  const a = useAuth();
  const { me } = a;
  const f = useFmt();
  const team = useTeamDash().data;
  const today: string | undefined = team?.day;
  const projects = useProjects(true).data;
  const tasks = useTeamTasks().data;
  const leave = useLeaveAll(today ? `${today.slice(0, 7)}-01` : null).data;
  const ck = useCheckins(today ? addDays(today, -1) : null).data;
  const lb = useLeaderboard().data;
  const co = seesCompany(me);
  const pay = usePayroll(co).data;
  const exp = useExpenses(co).data;
  const log = useAudit(co).data;
  const awayToday = (team?.members || []).filter((m: any) => ['leave', 'holiday'].includes(m.attendance));
  const booked = (leave || []).filter((x: any) => x.status === 'approved' && today && x.start_day > today).length;
  const awaySub = [awayToday.length ? (awayToday.length === 1 ? `${awayToday[0].name} today` : `${awayToday.length} away today`) : 'Nobody away today', booked ? `${booked} booked this month` : null].filter(Boolean).join(' · ');
  const ckSub = ck ? `Yesterday: ${ck.counts?.checked ?? ck.items.length} of ${ck.counts?.expected ?? ck.items.length + ck.missing.length} written` : 'What people wrote at the end of the shift';
  const lead = (lb?.rows || []).find((r: any) => r.place === 1);
  const mine = (lb?.rows || []).find((r: any) => r.id === lb?.me);
  const run = pay?.runs?.[0];
  const waitingExp = (exp || []).filter((e: any) => e.status === 'pending' || e.status === 'manager_ok');
  const expTotal = waitingExp.reduce((n: number, e: any) => n + e.amount, 0);
  const changesToday = (log || []).filter((x: any) => today && dayOf(x.at, f) === today).length;
  const role = isOwner(me) ? 'Owner' : me.role === 'manager' ? 'Manager' : me.title || 'Employee';
  return (
    <Screen title="More" onRefresh={() => a.refreshMe()}>
      <Card i={0}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={me.name} size={56} />
          <View style={{ flex: 1, minWidth: 0 }}><Tx w="b" size={19} numberOfLines={1}>{me.name}</Tx><Tx size={14} color={C.mute} numberOfLines={1}>{`${role} · ${a.saved?.company.name || ''}`}</Tx></View>
        </View>
      </Card>
      <Card tight i={1}>
        <Row first lead={<Lead icon="tasks" />} title="Projects and tasks" sub={workSub(projects, tasks)} chevron onPress={() => router.push('/work')} />
        <Row lead={<Lead icon="sun" />} title="Who is away" sub={awaySub} chevron onPress={() => router.push('/away')} />
        <Row lead={<Lead icon="mega" />} title="Check-ins" sub={ckSub} chevron onPress={() => router.push('/checkins')} />
        {me.leaderboard !== false ? <Row lead={<Lead icon="cup" />} title="Leaderboard" sub={lead ? `${lead.name} leads this week` : mine?.place ? `${nth(mine.place)} this week` : 'This week'} chevron onPress={() => router.push('/leaderboard')} /> : null}
        {me.tracks_time ? <Row lead={<Lead icon="grid" />} title="My own day" sub="Your hours, breaks and activity" chevron onPress={() => router.push('/me')} /> : null}
        <Row lead={<Lead icon="bell" />} title="Alerts" sub="What was sent to you" chevron onPress={() => router.push('/alerts')} />
      </Card>
      {co ? (
        <Card tight i={2}>
          <Group title="The company" right={isOwner(me) ? 'Owner only' : 'HR'} />
          <Row first lead={<Lead icon="tick" />} title="Payroll" sub={run ? `${run.name} · ${run.status === 'paid' ? 'paid' : run.status === 'approved' ? 'approved' : 'not approved yet'}` : 'No month started yet'} chevron onPress={() => router.push('/payroll')} />
          <Row lead={<Lead icon="info" />} title="Expenses" sub={exp ? (waitingExp.length ? `${waitingExp.length} waiting · ${money(expTotal, waitingExp[0].currency)}` : 'Nothing waiting') : 'Claims waiting'} chevron onPress={() => router.push('/company')} />
          <Row lead={<Lead icon="pulse" />} title="Changes" sub={`Who changed what${log ? ` · ${changesToday} today` : ''}`} chevron onPress={() => router.push({ pathname: '/company', params: { show: 'changes' } })} />
        </Card>
      ) : null}
      <Card tight i={3}>
        <Row first lead={<Lead icon="lock" />} title="This phone" sub={a.bioKind ? `${a.bioKind.replace(/^your /, '').replace(/^./, (c) => c.toUpperCase())}, alerts, sign out` : 'Alerts, sign out'} chevron onPress={() => router.push('/phone')} />
      </Card>
    </Screen>
  );
}

// ---------- This phone ----------
export function Phone() {
  return <Screen title="This phone" back><PhoneSettings i={0} /></Screen>;
}

// ---------- Who is away: today, what is booked, the holidays coming, and what each person has left ----------
export function Away() {
  const f = useFmt();
  const team = useTeamDash();
  const today: string | undefined = team.data?.day;
  const leave = useLeaveAll(today || null);
  const hol = useHolidays(today ? today.slice(0, 4) : null).data;
  const hol2 = useHolidays(today ? String(Number(today.slice(0, 4)) + 1) : null).data;
  const bal = useBalances(null).data;
  if (!today || !leave.data) return <Screen title="Away" back>{leave.isError ? <Problem q={leave} what="Time off" /> : <SkelPage />}</Screen>;
  const ms: any[] = team.data?.members || [];
  const now = (leave.data || []).filter((x: any) => x.status === 'approved' && x.start_day <= today && x.end_day >= today);
  const holidayToday = ms.some((m) => m.attendance === 'holiday');
  const next = (leave.data || []).filter((x: any) => ['approved', 'pending'].includes(x.status) && x.start_day > today).sort((a: any, b: any) => (a.start_day < b.start_day ? -1 : 1));
  const hols = [...(hol || []), ...(hol2 || [])].filter((h: any) => h.day >= today).slice(0, 4);
  // people with the same days left, on one line
  const groups = new Map<string, string[]>();
  for (const b of (bal || []).slice().sort((x: any, y: any) => y.left - x.left)) {
    const k = `${b.left} of ${b.allowance}${b.asked ? ' once approved' : ''}`;
    groups.set(k, [...(groups.get(k) || []), b.name]);
  }
  const names = (l: string[]) => (l.length === 1 ? l[0] : l.length <= 4 ? l.map((n) => n.split(' ')[0]).join(', ') : `${l.slice(0, 3).map((n) => n.split(' ')[0]).join(', ')} and ${l.length - 3} more`);
  const month = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(`${today}T12:00:00Z`));
  return (
    <Screen title="Away" sub={month} back onRefresh={() => Promise.all([leave.refetch(), team.refetch()])}>
      <Card tight i={0}>
        <Group title="Today" right={String(now.length)} />
        {now.map((x: any, i: number) => <Row key={x.id} first={i === 0} lead={<Avatar name={x.user_name} />} title={x.user_name} sub={`${KIND[x.kind] || 'Time off'} · ${when(x.start_day, x.end_day, f)}`} right={<Pill label="On leave" />} onPress={() => router.push(`/person/${x.user_id}`)} />)}
        {!now.length ? <Tx size={14} color={C.mute} style={{ paddingVertical: 12 }}>{holidayToday ? 'A company holiday today.' : 'Nobody is away today.'}</Tx> : null}
        <Group title="Coming up" right={String(next.length + hols.length)} />
        {next.map((x: any, i: number) => <Row key={x.id} first={i === 0} lead={<Avatar name={x.user_name} />} title={x.user_name} sub={`${when(x.start_day, x.end_day, f)} · ${(KIND[x.kind] || 'time off').toLowerCase()}`}
          right={<Pill tone={x.status === 'approved' ? 'ok' : 'mute'} label={x.status === 'approved' ? 'Approved' : 'Waiting'} />} onPress={x.status === 'pending' ? () => router.push(`/request/${x.id}`) : () => router.push(`/person/${x.user_id}`)} />)}
        {hols.map((h: any, i: number) => <Row key={h.day} first={!next.length && i === 0} lead={<Lead icon="sun" />} title={h.name || 'Company holiday'} sub={dayShort(h.day, f)} />)}
        {!next.length && !hols.length ? <Tx size={14} color={C.mute} style={{ paddingVertical: 12 }}>Nothing booked.</Tx> : null}
      </Card>
      {groups.size ? (
        <Card i={1}>
          <CardTitle title="Paid days left this month" />
          <View style={{ marginTop: 6 }}>{[...groups.entries()].map(([k, l], i) => <KV key={k} first={i === 0} k={names(l)} v={k} />)}</View>
        </Card>
      ) : null}
      <Note>To approve or book time off, open Staffwarden on your computer.</Note>
    </Screen>
  );
}

// ---------- Check-ins: what people wrote at the end of the shift, and who has not written yet ----------
const MOOD: Record<string, string> = { smooth: 'smooth', busy: 'busy', rough: 'rough' };
export function Checkins() {
  const f = useFmt();
  const team = useTeamDash().data;
  const today: string | undefined = team?.day;
  const days = today ? [0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => addDays(today, -n)).filter((d, i) => i === 0 || ![0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())).slice(0, 5) : [];
  const [pick, setPick] = useState<string | null>(null);
  const day = pick || days[1] || null;
  const q = useCheckins(day);
  const d = q.data;
  return (
    <Screen title="Check-ins" sub={day ? dayShort(day, f) : undefined} back onRefresh={() => q.refetch()}>
      {days.length ? <Chips value={day || ''} onChange={setPick} options={days.map((x, i) => ({ key: x, label: i === 0 ? 'Today' : `${wdShort(x)} ${dom(x)}` }))} /> : null}
      {!d ? (q.isError ? <Problem q={q} what="Check-ins" /> : <SkelPage />) : (
        <>
          <Card i={0} style={{ paddingTop: 2 }}>
            <KRow items={[{ label: 'Written', value: `${d.counts?.checked ?? d.items.length} of ${d.counts?.expected ?? d.items.length + d.missing.length}` }, { label: 'Smooth', value: String(d.items.filter((c: any) => c.mood === 'smooth').length) }, { label: 'Blocked', value: String(d.items.filter((c: any) => c.blockers).length) }]} />
          </Card>
          {d.items.length ? (
            <Card tight i={1}>
              {d.items.map((c: any, i: number) => (
                <Row key={c.id} first={i === 0} wrap lines={6} lead={<Avatar name={c.user.name} />} title={`${c.user.name}${c.mood ? ` · ${MOOD[c.mood] || c.mood}` : ''}`}
                  sub={[c.did, c.blockers ? `Blocked: ${c.blockers}` : null, c.next ? `Next: ${c.next}` : null].filter(Boolean).join('\n')}
                  under={c.blockers ? <Pill tone="bad" label="Blocked" /> : undefined} onPress={() => router.push(`/person/${c.user.id}`)} />
              ))}
            </Card>
          ) : <Empty title="None written" text={day === today ? 'Check-ins come in at the end of the shift.' : `Nobody wrote one for ${md(day!, f)}.`} />}
          {d.missing.filter((m: any) => m.state !== 'off').length ? (
            <Note>{`Not written yet: ${d.missing.filter((m: any) => m.state !== 'off').map((m: any) => m.user.name).join(', ')}.`}</Note>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// ---------- Payroll, for the owner: the month before it is approved. Only after Face ID ----------
export function Payroll() {
  const f = useFmt();
  const a = useAuth();
  const [open, setOpen] = useState(Platform.OS === 'web' || !a.bioKind);
  const [asked, setAsked] = useState(false);
  const ask = async () => {
    setAsked(true);
    try { const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Open payroll', cancelLabel: 'Cancel' }); if (r.success) setOpen(true); } catch { /* stays closed */ }
  };
  useEffect(() => { if (!open && !asked) ask(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const list = usePayroll(open && seesCompany(a.me));
  const run = list.data?.runs?.[0];
  const d = usePayRun(open && run ? run.id : null);
  if (!seesCompany(a.me)) return <Screen title="Payroll" back><Empty title="Only for the owner" text="Payroll is shown to the owner and HR." /></Screen>;
  if (!open) return <Screen title="Payroll" back><Empty title="Locked" text={`Payroll opens after ${a.bioKind || 'your screen lock'}.`} /><Btn label="Unlock" onPress={ask} /></Screen>;
  if (!list.data) return <Screen title="Payroll" back>{list.isError ? <Problem q={list} what="Payroll" /> : <SkelPage />}</Screen>;
  if (!run) return <Screen title="Payroll" back><Empty title="No month started" text="Start a payroll month on the website. It shows here as soon as it is started." /></Screen>;
  if (!d.data) return <Screen title="Payroll" sub={run.name} back>{d.isError ? <Problem q={d} what="Payroll" /> : <SkelPage />}</Screen>;
  const slips: any[] = d.data.slips || [];
  const curs = Object.keys(d.data.totals || {});
  const cur = curs[0] || 'GBP';
  const t = d.data.totals?.[cur] || { gross: 0, deductions: 0, tax: 0, net: 0 };
  const mine = slips.filter((s) => s.currency === cur);
  const base = mine.reduce((n, s) => n + (s.lines || []).filter((l: any) => l.counted && l.kind === 'base').reduce((m: number, l: any) => m + l.amount, 0), 0);
  const added = mine.reduce((n, s) => n + (s.lines || []).filter((l: any) => l.counted && l.kind !== 'base' && l.amount > 0).reduce((m: number, l: any) => m + l.amount, 0), 0);
  const st = d.data.run.status;
  const stLabel = st === 'paid' ? 'Paid' : st === 'approved' ? 'Approved' : st === 'review' ? 'Sent for approval' : 'Not approved yet';
  return (
    <Screen title="Payroll" sub={run.name} back onRefresh={() => Promise.all([list.refetch(), d.refetch()])}>
      <Card i={0}>
        <CardTitle title="To pay" right={d.data.run.pay_day ? `from ${md(d.data.run.pay_day, f)}` : undefined} />
        <Tx w="b" size={34} style={{ marginTop: 6, letterSpacing: -0.5 }}>{money(t.net, cur)}</Tx>
        <View style={{ marginTop: 8 }}>
          <KV first k="Base pay" v={money(base, cur)} />
          {added ? <KV k="Added" v={`+ ${money(added, cur)}`} /> : null}
          <KV k="Taken off" v={`− ${money(t.deductions, cur)}`} />
          <KV k="Tax" v={t.tax ? `− ${money(t.tax, cur)}` : 'None'} />
        </View>
        <View style={{ flexDirection: 'row', marginTop: 8 }}><Pill tone={st === 'paid' || st === 'approved' ? 'ok' : 'warn'} label={stLabel} /></View>
        {curs.length > 1 ? <Tx size={13} color={C.mute} style={{ marginTop: 8 }}>{`Also paid in ${curs.slice(1).join(', ')}: see the website.`}</Tx> : null}
      </Card>
      <Card tight i={1}>
        {slips.map((s, i) => <Row key={s.id} first={i === 0} lead={<Avatar name={s.name} />} title={s.name} sub={`Base ${money(s.gross, s.currency)}${s.deductions ? ` · − ${money(s.deductions, s.currency)}` : ''}`} right={<Tx w="s" size={15}>{money(s.net, s.currency)}</Tx>} />)}
      </Card>
      {(d.data.checks || []).length ? (
        <Card tight i={2}>
          <Group title="Before it is approved" right={String(d.data.checks.length)} />
          {d.data.checks.map((c: any, i: number) => <Row key={c.kind} first={i === 0} wrap lines={3} lead={<Lead icon="warn" />} title={c.text} />)}
        </Card>
      ) : null}
      <Note icon="shield">To change or approve payroll, open Staffwarden on your computer.</Note>
    </Screen>
  );
}

// ---------- Expenses and changes, for the owner ----------
export function Company({ show }: { show?: string }) {
  const f = useFmt();
  const a = useAuth();
  const co = seesCompany(a.me);
  const exp = useExpenses(co);
  const log = useAudit(co);
  const people = new Map<number, string>(((useTeamDash().data?.members || []) as any[]).map((m) => [m.user_id, m.name]));
  const [tab, setTab] = useState(show === 'changes' ? 'changes' : 'expenses');
  if (!co) return <Screen title="Company" back><Empty title="Only for the owner" text="Expenses and changes are shown to the owner and HR." /></Screen>;
  const waiting = (exp.data || []).filter((e: any) => e.status === 'pending' || e.status === 'manager_ok');
  const total = waiting.reduce((n: number, e: any) => n + e.amount, 0);
  // the record, a day at a time, newest first
  const byDay = new Map<string, any[]>();
  for (const x of (log.data || []).slice(0, 60)) { const k = dayOf(x.at, f); byDay.set(k, [...(byDay.get(k) || []), x]); }
  return (
    <Screen title="Company" sub="Expenses and changes" back onRefresh={() => Promise.all([exp.refetch(), log.refetch()])}>
      <Chips value={tab} onChange={setTab} options={[{ key: 'expenses', label: `Expenses${waiting.length ? ` ${waiting.length}` : ''}` }, { key: 'changes', label: 'Changes' }]} />
      {tab === 'expenses' ? (!exp.data ? (exp.isError ? <Problem q={exp} what="Expenses" /> : <SkelPage />) : (
        <>
          <Card tight i={0}>
            <Group title="Waiting" right={waiting.length ? `${waiting.length} · ${money(total, waiting[0].currency)}` : '0'} />
            {waiting.map((e: any, i: number) => <Row key={e.id} first={i === 0} wrap lead={<Avatar name={e.user_name} />} title={`${e.user_name} · ${e.category[0].toUpperCase()}${e.category.slice(1)}`}
              sub={`${md(e.spent_on, f)}${e.note ? ` · ${e.note}` : ''}${e.has_receipt ? ' · receipt' : ''}`} right={<Tx w="s" size={15}>{money(e.amount, e.currency)}</Tx>} />)}
            {!waiting.length ? <Tx size={14} color={C.mute} style={{ paddingVertical: 12 }}>No claims are waiting.</Tx> : null}
          </Card>
          {(exp.data || []).filter((e: any) => !waiting.includes(e)).length ? (
            <Card tight i={1}>
              <Group title="Decided" />
              {(exp.data || []).filter((e: any) => !waiting.includes(e)).slice(0, 8).map((e: any, i: number) => <Row key={e.id} first={i === 0} lead={<Avatar name={e.user_name} />} title={e.user_name} sub={`${md(e.spent_on, f)} · ${e.category}`}
                right={<Pill tone={e.status === 'declined' ? 'bad' : 'ok'} label={e.status === 'declined' ? 'Declined' : e.status === 'paid' ? 'Paid' : 'Approved'} />} />)}
            </Card>
          ) : null}
        </>
      )) : (!log.data ? (log.isError ? <Problem q={log} what="The record of changes" /> : <SkelPage />) : (
        <Card tight i={0}>
          {[...byDay.entries()].map(([day, list]) => (
            <View key={day}>
              <Group title={dayShort(day, f)} right={String(list.length)} />
              {list.map((x: any, i: number) => {
                const said = auditWords(x.action).replace(/^./, (c) => c.toLowerCase()), target = x.target_user_id ? people.get(x.target_user_id) : null;
                const ends = / for$/.test(said);
                const title = `${x.actor_name || 'Staffwarden'}: ${ends ? `${said} ${target ? (target === x.actor_name ? 'themselves' : target) : 'someone'}` : said}`;
                return <Row key={x.id} first={i === 0} wrap lines={3} lead={<Lead icon="pulse" />} title={title}
                  sub={[!ends && target && target !== x.actor_name ? `For ${target}` : null, tidy(x.detail, f), clock(x.at, f)].filter(Boolean).join(' · ')} />;
              })}
            </View>
          ))}
          {!byDay.size ? <Tx size={14} color={C.mute} style={{ paddingVertical: 12 }}>Nothing has changed yet.</Tx> : null}
        </Card>
      ))}
    </Screen>
  );
}
