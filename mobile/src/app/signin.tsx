import React, { useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Linking, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, PLATFORM } from '../lib/api';
import { Company, useAuth } from '../lib/auth';
import { C } from '../lib/theme';
import { Big, Btn, ErrorText, Field, IconBtn, LinkTx, Note, Owl, Rise, Tap, Tx } from '../ui/kit';

export function CompanyCard({ name, sub, onPress }: { name: string; sub: string; onPress?: () => void }) {
  const body = (
    <>
      <View style={{ width: 40, height: 40, borderRadius: 11, backgroundColor: C.violet, alignItems: 'center', justifyContent: 'center' }}><Tx w="b" size={18} color={C.ink}>{(name || '?')[0].toUpperCase()}</Tx></View>
      <View style={{ flex: 1, minWidth: 0 }}><Tx w="b" size={15.5} numberOfLines={1}>{name}</Tx><Tx size={13} color={C.mute} numberOfLines={1}>{sub}</Tx></View>
    </>
  );
  const style = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, marginTop: 14, padding: 14, borderWidth: 1, borderColor: C.line2, borderRadius: 14, backgroundColor: C.panel };
  return onPress ? <Tap onPress={onPress} label={`${name}, ${sub}`} style={style}>{body}</Tap> : <View style={style}>{body}</View>;
}
const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/.*$/, '');

export default function SignIn() {
  const ins = useSafeAreaInsets();
  const a = useAuth();
  const back = a.lastCompany;   // signed in here before: straight to the password
  const [step, setStep] = useState<'email' | 'pick' | 'password'>(back ? 'password' : 'email');
  const [email, setEmail] = useState(back?.email || '');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [company, setCompany] = useState<Company | null>(back ? { name: back.name, url: back.url } : null);
  const [password, setPassword] = useState('');
  const [byName, setByName] = useState(false);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const returning = !!back && !!company && company.url === back.url && email.trim().toLowerCase() === back.email;
  const expired = a.reason === 'expired' && returning;

  const find = async () => {
    const e = email.trim().toLowerCase();
    if (!e) { setErr('Type your work email or username.'); return; }
    // a username (no @) belongs to one company: its address says which
    if (!e.includes('@')) {
      if (!byName) { setByName(true); setErr(null); return; }
      let h = address.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      if (!h) { setErr('Type your company’s address, like yourcompany.staffwarden.com.'); return; }
      if (!h.includes('.')) h = `${h}.${host(PLATFORM)}`;
      const url = `${/^(localhost|127\.)/.test(h) ? 'http' : 'https'}://${h}`;
      setBusy(true); setErr(null);
      try { const c = await api('/api/auth/company', { base: url, auth: false }); setCompany({ name: c.name || h, url }); setStep('password'); }
      catch (x) { setErr((x as ApiError).offline ? 'We couldn’t reach that address. Check it, and your internet.' : 'We couldn’t find a company at that address.'); }
      finally { setBusy(false); }
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { setErr('That doesn’t look like an email address.'); return; }
    setBusy(true); setErr(null);
    try {
      const r = await api('/api/platform/find', { base: PLATFORM, auth: false, body: { email: e } });
      const list: Company[] = (r.companies || []).map((c: any) => ({ name: c.name, url: c.url }));
      if (!list.length) setErr('No company uses this email. Check the email in your invite, or ask whoever runs Staffwarden at your company.');
      else if (list.length === 1) { setCompany(list[0]); setStep('password'); }
      else { setCompanies(list); setStep('pick'); }
    } catch (x) {
      const er = x as ApiError;
      // a server that runs one company has no list: the password is asked for there
      if (er.status === 404) {
        let name = host(PLATFORM);
        try { name = (await api('/api/auth/company', { base: PLATFORM, auth: false })).name || name; } catch { /* the address will do */ }
        setCompany({ name, url: PLATFORM }); setStep('password');
      }
      else setErr(er.offline ? 'No connection. Check your internet and try again.' : er.message);
    } finally { setBusy(false); }
  };
  const go = async () => {
    if (!company || !password) { setErr('Type your password.'); return; }
    setBusy(true); setErr(null);
    try { await a.signIn(company, email.trim().toLowerCase(), password); }
    catch (x) { const er = x as ApiError; setErr(er.offline ? 'No connection. Check your internet and try again.' : er.message); setBusy(false); }
  };
  const other = () => { setStep('email'); setCompany(null); setPassword(''); setErr(null); };
  useEffect(() => {
    if (step === 'email') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { other(); return true; });
    return () => sub.remove();
  }, [step]);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior="padding">
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingTop: ins.top + 26, paddingBottom: ins.bottom + 24, paddingHorizontal: 24 }}>
        {step === 'email' ? (
          <Rise key="email" style={{ flex: 1 }}>
            <Owl size={48} />
            <Big size={58} style={{ marginTop: 22 }}>{'Welcome\nback'}</Big>
            <Tx size={15.5} color={C.soft} style={{ marginTop: 12 }}>Sign in with the email or username your company gave you for Staffwarden.</Tx>
            <Field label="Work email or username" value={email} onChange={(v) => { setEmail(v); if (v.includes('@')) setByName(false); }} email kind="username" onSubmit={find} />
            {byName ? <Field label="Company address" value={address} onChange={setAddress} onSubmit={find} hint="Signing in with a username? Type your company’s address too, like yourcompany.staffwarden.com." /> : null}
            <ErrorText>{err}</ErrorText>
            <Btn label="Continue" onPress={find} busy={busy} />
            <View style={{ flex: 1, minHeight: 28 }} />
            <Note>This app is for people whose company already uses Staffwarden. New companies start on staffwarden.com.</Note>
          </Rise>
        ) : step === 'pick' ? (
          <Rise key="pick" style={{ flex: 1 }}>
            <IconBtn icon="left" label="Back" onPress={other} />
            <Big size={58} style={{ marginTop: 18 }}>{'Which\ncompany?'}</Big>
            <Tx size={15.5} color={C.soft} style={{ marginTop: 12 }}>This email belongs to more than one. Choose the one to open.</Tx>
            <View style={{ marginTop: 8 }}>{companies.map((c) => <CompanyCard key={c.url} name={c.name} sub={host(c.url)} onPress={() => { setCompany(c); setErr(null); setStep('password'); }} />)}</View>
          </Rise>
        ) : (
          <Rise key="password" style={{ flex: 1 }}>
            {returning ? <Owl size={48} /> : <IconBtn icon="left" label="Back" onPress={other} />}
            <Big size={58} style={{ marginTop: 20 }}>{expired ? 'Sign in\nagain' : returning ? 'Welcome\nback' : 'Your\npassword'}</Big>
            {expired ? <Tx size={15.5} color={C.soft} style={{ marginTop: 12 }}>You were signed out. That happens after 30 days, after 14 days without opening the app, or when your password changes. Nothing was lost.</Tx> : null}
            <View style={{ marginTop: 8 }}><CompanyCard name={company?.name || ''} sub={returning ? email : host(company?.url || '')} /></View>
            <Field label="Password" value={password} onChange={setPassword} secure kind="password" onSubmit={go} auto={Platform.OS !== 'web'} />
            <ErrorText>{err}</ErrorText>
            <Btn label="Sign in" onPress={go} busy={busy} />
            <View style={{ marginTop: 6 }}>
              <LinkTx label="Forgot your password?" onPress={() => Linking.openURL(`${PLATFORM}/forgot`).catch(() => {})} />
              {returning ? <LinkTx label="Use a different email" onPress={other} /> : null}
            </View>
          </Rise>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
