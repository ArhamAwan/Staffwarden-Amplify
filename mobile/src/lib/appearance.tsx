import React, { createContext, useContext, useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, usePathname } from 'expo-router';
import { scheme as current, Scheme, setPalette } from './theme';
import { restyle } from '../ui/kit';

// Light or dark. "phone" follows the phone's own setting; light or dark is a choice kept on this phone.
export type Pref = 'phone' | 'light' | 'dark';
const KEY = 'sw.appearance';
const Ctx = createContext<{ pref: Pref; scheme: Scheme; setPref: (p: Pref) => void }>({ pref: 'phone', scheme: 'dark', setPref: () => {} });
export const useAppearance = () => useContext(Ctx);

// When the look changes the screens are drawn again from the start, so the screen someone was on is kept
// here and opened again straight after.
let lastPath = '/';
let reopen: string | null = null;
export function KeepPlace() {
  const path = usePathname();
  useEffect(() => { lastPath = path; }, [path]);
  useEffect(() => {
    const to = reopen; reopen = null;
    if (to && to !== '/') {
      const t = setTimeout(() => {
        try {
          // a screen opened from a tab goes back to that tab
          if (to === '/phone') router.navigate('/you');
          router.push(to as any);
        } catch { /* stays on the first screen */ }
      }, 0);
      return () => clearTimeout(t);
    }
  }, []);
  return null;
}

export function Appearance({ children }: { children: (scheme: Scheme) => React.ReactNode }) {
  const sys = useColorScheme();
  const [pref, setP] = useState<Pref | null>(null);
  useEffect(() => {
    AsyncStorage.getItem(KEY).then((v) => setP(v === 'light' || v === 'dark' ? v : 'phone'), () => setP('phone'));
  }, []);
  const want: Scheme = pref === 'light' || pref === 'dark' ? pref : sys === 'light' ? 'light' : 'dark';
  if (pref !== null && want !== current) {
    // swap the colours before anything below is drawn with them
    if (lastPath !== '/') reopen = lastPath;
    setPalette(want);
    restyle();
  }
  if (pref === null) return null;
  const setPref = (p: Pref) => { setP(p); AsyncStorage.setItem(KEY, p).catch(() => {}); };
  return <Ctx.Provider value={{ pref, scheme: want, setPref }}>{children(want)}</Ctx.Provider>;
}
