import React, { useEffect } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { AuthProvider, useAuth } from '../lib/auth';
import { keepOnPhone, persister, queryClient } from '../lib/query';
import { usePushTaps } from '../lib/push';
import { C } from '../lib/theme';
import { Appearance, KeepPlace } from '../lib/appearance';

SplashScreen.preventAutoHideAsync().catch(() => {});

function Nav() {
  const a = useAuth();
  useEffect(() => { if (a.status !== 'loading') SplashScreen.hideAsync().catch(() => {}); }, [a.status]);
  const signedIn = a.status === 'in';
  const must = signedIn && !!a.me?.must_change_pw;          // came in with a one-time password
  const intro = signedIn && !must && !a.introSeen;           // first time on this phone
  const ready = signedIn && !must && !intro;
  usePushTaps(ready);
  if (a.status === 'loading') return <View style={{ flex: 1, backgroundColor: C.bg }} />;
  return (
    <>
    <KeepPlace />
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: 'slide_from_right' }}>
      <Stack.Protected guard={a.status === 'out'}><Stack.Screen name="signin" options={{ animation: 'fade' }} /></Stack.Protected>
      <Stack.Protected guard={a.status === 'locked'}><Stack.Screen name="locked" options={{ animation: 'fade' }} /></Stack.Protected>
      <Stack.Protected guard={must}><Stack.Screen name="choose" /></Stack.Protected>
      <Stack.Protected guard={intro}><Stack.Screen name="intro" /></Stack.Protected>
      <Stack.Protected guard={ready}>
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="leaderboard" />
        <Stack.Screen name="alerts" />
        <Stack.Screen name="me" />
        <Stack.Screen name="person/[id]" />
        <Stack.Screen name="work/index" />
        <Stack.Screen name="work/project/[id]" />
        <Stack.Screen name="work/task/[id]" />
        <Stack.Screen name="request/[id]" />
        <Stack.Screen name="away" />
        <Stack.Screen name="checkins" />
        <Stack.Screen name="payroll" />
        <Stack.Screen name="company" />
        <Stack.Screen name="phone" />
        <Stack.Screen name="shots/[id]" />
        <Stack.Screen name="shot/[id]" options={{ animation: 'fade', presentation: 'modal' }} />
      </Stack.Protected>
    </Stack>
    </>
  );
}

export default function Root() {
  const [loaded] = useFonts({
    'Archivo-400': require('../../assets/fonts/Archivo-400.ttf'), 'Archivo-500': require('../../assets/fonts/Archivo-500.ttf'),
    'Archivo-600': require('../../assets/fonts/Archivo-600.ttf'), 'Archivo-700': require('../../assets/fonts/Archivo-700.ttf'),
    'ArchivoCond-900': require('../../assets/fonts/ArchivoCond-900.ttf'), SWDots: require('../../assets/fonts/SWDots.ttf'),
  });
  return (
    <Appearance>
      {(scheme) => (
        <GestureHandlerRootView style={{ flex: 1, backgroundColor: C.bg }}>
          <SafeAreaProvider>
            <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: 24 * 3600_000, buster: '1', dehydrateOptions: { shouldDehydrateQuery: keepOnPhone } }}>
              <AuthProvider>
                <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
                {/* a new look draws every screen again, from the colours of that look */}
                {loaded ? <Nav key={scheme} /> : <View style={{ flex: 1, backgroundColor: C.bg }} />}
              </AuthProvider>
            </PersistQueryClientProvider>
          </SafeAreaProvider>
        </GestureHandlerRootView>
      )}
    </Appearance>
  );
}
