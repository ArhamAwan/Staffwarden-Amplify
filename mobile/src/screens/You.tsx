import React, { useEffect, useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAppearance } from '../lib/appearance';
import { disablePush, enablePush, pushIsOn, pushWorksHere } from '../lib/push';
import { useAlerts, useLeaderboard, useMyDash, usePrefs, useProjects, useTeamTasks } from '../lib/hooks';
import { C } from '../lib/theme';
import { Avatar, Card, CardTitle, ErrorText, Lead, Row, Screen, Seg, Sw, Tx } from '../ui/kit';

// what the Projects and tasks row says: projects, open tasks, late ones
export function workSub(projects: any[] | undefined, tasks: any[] | undefined): string {
  if (!projects || !tasks) return 'Where each project stands';
  const open = tasks.filter((t) => t.status !== 'done'), late = open.filter((t) => t.overdue).length;
  const active = projects.filter((p) => p.status === 'active' && !p.archived).length;
  const bits = [active ? `${active} ${active === 1 ? 'project' : 'projects'}` : 'No projects yet', `${open.length} open ${open.length === 1 ? 'task' : 'tasks'}`, late ? `${late} late` : null];
  return bits.filter(Boolean).join(' · ');
}
export const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
// this phone: Face ID, which alerts reach it, and signing out. Part of You for staff, its own screen for managers.
export function PhoneSettings({ i = 2 }: { i?: number }) {
  const a = useAuth();
  const look = useAppearance();
  const qc = useQueryClient();
  const prefs = usePrefs();
  const [push, setPush] = useState(false);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  useEffect(() => { pushIsOn().then(setPush); }, []);
  const togglePush = async (on: boolean) => {
    if (busy) return;
    setBusy(true); setWhy(null);
    if (on) { const r = await enablePush(); setPush(r.ok); if (!r.ok) setWhy(r.why || 'Alerts could not be turned on.'); else prefs.refetch(); }
    else { await disablePush(); setPush(false); prefs.refetch(); }
    setBusy(false);
  };
  const setCat = async (key: string, on: boolean) => {
    qc.setQueryData(['prefs'], (p: any) => (p ? { ...p, categories: p.categories.map((c: any) => (c.key === key ? { ...c, channels: { ...c.channels, phone: on } } : c)) } : p));
    try { qc.setQueryData(['prefs'], await api('/api/me/notify-prefs', { method: 'PUT', body: { channels: { [key]: { phone: on } } } })); }
    catch { prefs.refetch(); setWhy('That change was not saved. Check your connection and try again.'); }
  };
  const out = () => {
    if (Platform.OS === 'web') { a.signOut(); return; }
    Alert.alert('Sign out?', 'You will need your password to sign in again.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: () => { a.signOut(); } }]);
  };
  return (
    <>
      <Card i={i} style={{ paddingBottom: 6 }}>
        <CardTitle title="On this phone" />
        {a.bioKind ? <Row first lead={<Lead icon="lock" />} title={`Unlock with ${a.bioKind}`} sub={a.isManager && a.me?.role === 'owner' ? 'Always asked before Payroll' : 'Asked when you open the app'} right={<Sw label={`Unlock with ${a.bioKind}`} value={a.bio} onChange={async (v) => { setWhy((await a.setBio(v)) ? null : 'That could not be changed.'); }} />} /> : null}
        <Row first={!a.bioKind} lead={<Lead icon="bell" />} title="Alerts on this phone" sub={!pushWorksHere ? 'Works in the installed app, not here' : push ? 'On. Choose which ones below' : 'Reminders and announcements'} right={<Sw label="Alerts on this phone" value={push} disabled={busy || !pushWorksHere} onChange={togglePush} />} />
        {push ? (prefs.data?.categories || []).map((c: any) => (
          <Row key={c.key} wrap title={c.label} sub={c.sub || undefined} right={<Sw label={c.label} value={!!c.channels?.phone} disabled={c.locked} onChange={(v) => setCat(c.key, v)} />} />
        )) : null}
        <View style={{ paddingBottom: why ? 12 : 0 }}><ErrorText>{why}</ErrorText></View>
      </Card>
      <Card i={i + 1} style={{ paddingVertical: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Tx w="b" size={15} style={{ flex: 1 }}>Appearance</Tx>
          <View style={{ width: 214 }}>
            <Seg label="Appearance" options={['Phone', 'Light', 'Dark']} value={look.pref === 'light' ? 'Light' : look.pref === 'dark' ? 'Dark' : 'Phone'}
              onChange={(v) => look.setPref(v === 'Light' ? 'light' : v === 'Dark' ? 'dark' : 'phone')} />
          </View>
        </View>
      </Card>
      <Card tight i={i + 2}>
        <Row first lead={<Lead icon="out" />} title="Sign out" sub={a.saved?.email} onPress={out} label="Sign out" />
      </Card>
      {a.isManager ? <Tx size={13} color={C.mute} style={{ marginTop: 2, marginBottom: 6 }}>Pushes carry the headline only. Anything about pay says “open the app”.</Tx> : null}
      <Tx size={12.5} color={C.mute} style={{ textAlign: 'center', marginTop: 4 }}>{`Staffwarden ${Constants.expoConfig?.version || ''} · ${(a.saved?.base || '').replace(/^https?:\/\//, '')}`}</Tx>
    </>
  );
}

export default function You() {
  const a = useAuth();
  const { me, isManager } = a;
  const prefs = usePrefs();
  const lb = useLeaderboard();
  const alerts = useAlerts();
  const dash = useMyDash(!isManager).data;
  const projects = useProjects(true, isManager).data;
  const tasks = useTeamTasks(isManager).data;
  const mine = (lb.data?.rows || []).find((r: any) => r.id === lb.data?.me);
  const role = me.role === 'owner' ? 'Owner' : me.role === 'manager' ? 'Manager' : me.title || 'Employee';
  return (
    <Screen title="You" onRefresh={() => Promise.all([a.refreshMe(), prefs.refetch(), lb.refetch()])}>
      <Card i={0}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={me.name} size={56} />
          <View style={{ flex: 1, minWidth: 0 }}><Tx w="b" size={19} numberOfLines={1}>{me.name}</Tx><Tx size={14} color={C.mute} numberOfLines={1}>{`${role} · ${a.saved?.company.name || ''}`}</Tx></View>
        </View>
      </Card>
      <Card tight i={1}>
        {isManager ? <Row first lead={<Lead icon="tasks" />} title="Projects and tasks" sub={workSub(projects, tasks)} chevron onPress={() => router.push('/work')} /> : null}
        {isManager && me.tracks_time ? <Row lead={<Lead icon="grid" />} title="My own day" sub="Your hours, breaks and activity" chevron onPress={() => router.push('/me')} /> : null}
        {me.leaderboard !== false ? <Row first={!isManager} lead={<Lead icon="cup" />} title="Leaderboard" sub={mine && mine.place ? `${nth(mine.place)} this week` : 'This week'} chevron onPress={() => router.push('/leaderboard')} /> : null}
        <Row first={me.leaderboard === false && !isManager} lead={<Lead icon="bell" />} title="Alerts" sub={alerts.data?.unread ? `${alerts.data.unread} new` : 'Nothing new'} chevron onPress={() => router.push('/alerts')} />
        {!isManager && dash?.kpis?.activity_pct != null ? <Row lead={<Lead icon="bolt" />} title="Activity today" sub={`${dash.kpis.activity_pct}% of tracked time with keyboard or mouse`} /> : null}
      </Card>
      <PhoneSettings i={2} />
    </Screen>
  );
}
