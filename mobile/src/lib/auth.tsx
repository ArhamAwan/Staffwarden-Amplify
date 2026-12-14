import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { api, ApiError, onUnauthorized, setSession } from './api';
import { delItem, getItem, setItem } from './store';
import { wipeCache } from './query';
import { disablePush } from './push';

export type Company = { name: string; url: string };
type Saved = { base: string; token: string; company: Company; me: any; email: string };
type State = {
  status: 'loading' | 'out' | 'locked' | 'in';
  saved: Saved | null;
  reason: 'expired' | null;        // why the sign-in screen is showing again
  lastCompany: (Company & { email: string }) | null;
  bio: boolean; bioKind: string | null; introSeen: boolean;
};
type Ctx = State & {
  me: any; isManager: boolean; otp: React.MutableRefObject<string>;
  signIn: (company: Company, email: string, password: string) => Promise<void>;
  signOut: (reason?: 'expired') => Promise<void>;
  refreshMe: (from?: any) => Promise<void>;
  choosePassword: (current: string, next: string) => Promise<void>;
  unlock: () => Promise<boolean>;
  setBio: (on: boolean) => Promise<boolean>;
  finishIntro: () => void;
};
const AuthCtx = createContext<Ctx>(null as any);
export const useAuth = () => useContext(AuthCtx);

const KEY = 'sw.session', BIO = 'sw.bio', INTRO = 'sw.intro', LAST = 'sw.last', ME = 'sw.me';

// The keychain holds the secret part (the session) and has room for little else. Who the person is (name, role, how
// their company writes dates) is not secret and is kept beside the other kept numbers.
async function store(saved: Saved): Promise<void> {
  const { me, ...secret } = saved;
  await setItem(KEY, JSON.stringify(secret));
  try { await AsyncStorage.setItem(ME, JSON.stringify(me)); } catch { /* asked for again next time */ }
}
async function load(): Promise<Saved | null> {
  let saved: any = null;
  try { const raw = await getItem(KEY); saved = raw ? JSON.parse(raw) : null; } catch { saved = null; }
  if (!saved || !saved.token || !saved.base) return null;
  if (!saved.me) { try { const raw = await AsyncStorage.getItem(ME); saved.me = raw ? JSON.parse(raw) : null; } catch { saved.me = null; } }
  return saved as Saved;
}

async function bioKindNow(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return null;
    const kinds = await LocalAuthentication.supportedAuthenticationTypesAsync();
    if (kinds.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return Platform.OS === 'ios' ? 'Face ID' : 'your face';
    if (kinds.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return Platform.OS === 'ios' ? 'Touch ID' : 'your fingerprint';
    return 'your screen lock';
  } catch { return null; }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [s, setS] = useState<State>({ status: 'loading', saved: null, reason: null, lastCompany: null, bio: false, bioKind: null, introSeen: true });
  const ref = useRef(s); ref.current = s;
  // a one-time password just typed, kept only in memory until the person has chosen their own
  const otp = useRef('');

  const signOut = useCallback(async (reason?: 'expired') => {
    const had = ref.current.saved;
    ref.current = { ...ref.current, saved: null };   // several screens can find out at once that the session ended: sign out once
    // this phone stops getting alerts for the account, whether the session still works or not
    if (had) disablePush(had.base).catch(() => {});
    // told to the server in passing: signing out must not wait for a connection
    if (had && !reason) api('/api/auth/logout', { method: 'POST', timeoutMs: 8000 }).catch(() => {});
    setSession(null);
    await delItem(KEY);
    try { await AsyncStorage.removeItem(ME); } catch { /* nothing kept */ }
    await wipeCache();
    const last = had ? { ...had.company, email: had.email } : ref.current.lastCompany;
    if (last) await setItem(LAST, JSON.stringify(last));
    setS((p) => ({ ...p, status: 'out', saved: null, reason: reason || null, lastCompany: last }));
  }, []);

  const keep = useCallback(async (saved: Saved) => {
    setSession({ base: saved.base, token: saved.token });
    await store(saved);
  }, []);

  const refreshMe = useCallback(async (from?: Saved) => {
    const cur = from || ref.current.saved; if (!cur) return;
    try {
      const me = await api('/api/me');
      const next = { ...cur, me };
      await store(next);
      setS((p) => (p.saved && p.saved.token === cur.token ? { ...p, saved: next } : p));
    } catch { /* offline: what we have is shown; a 401 signs out by itself */ }
  }, []);

  // open: the saved session, behind Face ID if the person asked for that
  useEffect(() => {
    onUnauthorized(() => { if (ref.current.saved) signOut('expired'); });
    (async () => {
      const [found, bio, intro, last, kind] = await Promise.all([load(), getItem(BIO), getItem(INTRO), getItem(LAST), bioKindNow()]);
      let saved: Saved | null = found;
      // the session is there but who it belongs to is not (the phone cleared it): ask, or go back to the password
      if (saved && !saved.me) {
        setSession({ base: saved.base, token: saved.token });
        try { saved = { ...saved, me: await api('/api/me', { timeoutMs: 8000 }) }; await store(saved); } catch { setSession(null); await delItem(KEY); saved = null; }
      }
      let lastCompany = null; try { lastCompany = last ? JSON.parse(last) : null; } catch { /* none */ }
      const bioOn = bio === '1' && !!kind;
      if (saved) setSession({ base: saved.base, token: saved.token });
      setS({ status: saved ? (bioOn ? 'locked' : 'in') : 'out', saved, reason: null, lastCompany, bio: bioOn, bioKind: kind, introSeen: intro === '1' });
      ref.current = { ...ref.current, saved };   // so a session that ended while the app was closed is noticed at once
      if (saved && !bioOn) refreshMe(saved);
    })();
  }, [signOut, refreshMe]);

  // coming back to the app: lock again if asked, and look for changes to the account
  useEffect(() => {
    let away = 0;
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') { if (!away) away = Date.now(); return; }
      const gone = away ? Date.now() - away : 0; away = 0;
      const cur = ref.current;
      if (cur.status === 'in' && cur.bio && gone > 60_000) setS((p) => ({ ...p, status: 'locked' }));
      else if (cur.status === 'in') refreshMe();
    });
    return () => sub.remove();
  }, [refreshMe]);

  const signIn = useCallback(async (company: Company, email: string, password: string) => {
    const base = company.url.replace(/\/+$/, '');
    const r = await api('/api/auth/login', { base, auth: false, body: { email, password, can_set_password: true } });
    if (r.user && r.user.kind === 'client') {
      setSession({ base, token: r.token });
      try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* fine */ }
      setSession(null);
      throw new ApiError(403, 'This app is for people who work at the company. Clients sign in on the website.');
    }
    const saved: Saved = { base, token: r.token, company, me: r.user, email };
    otp.current = r.user && r.user.must_change_pw ? password : '';
    await keep(saved);
    setS((p) => ({ ...p, status: 'in', saved, reason: null }));
  }, [keep]);

  const choosePassword = useCallback(async (current: string, next: string) => {
    await api('/api/me/password', { body: { current_password: current, new_password: next } });
    otp.current = '';
    await refreshMe();
  }, [refreshMe]);

  const unlock = useCallback(async () => {
    try {
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock Staffwarden', cancelLabel: 'Cancel' });
      if (!r.success) return false;
    } catch { return false; }
    setS((p) => ({ ...p, status: p.saved ? 'in' : 'out' }));
    refreshMe();
    return true;
  }, [refreshMe]);

  const setBio = useCallback(async (on: boolean) => {
    if (on) {
      const kind = await bioKindNow();
      if (!kind) return false;
      try { const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Turn on unlocking', cancelLabel: 'Cancel' }); if (!r.success) return false; } catch { return false; }
    }
    await setItem(BIO, on ? '1' : '0');
    setS((p) => ({ ...p, bio: on }));
    return true;
  }, []);

  const finishIntro = useCallback(() => { setItem(INTRO, '1'); setS((p) => ({ ...p, introSeen: true })); }, []);

  const value = useMemo<Ctx>(() => {
    const me = s.saved?.me || null;
    return { ...s, me, isManager: !!me && (me.role === 'owner' || me.role === 'manager'), otp, signIn, signOut, refreshMe, choosePassword, unlock, setBio, finishIntro };
  }, [s, signIn, signOut, refreshMe, choosePassword, unlock, setBio, finishIntro]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
