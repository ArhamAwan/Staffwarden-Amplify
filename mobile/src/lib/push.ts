import { useEffect } from 'react';
import { Platform } from 'react-native';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import { router } from 'expo-router';
import { api, ApiError, getSession } from './api';
import { delItem, getItem, setItem } from './store';

// Alerts on this phone. The phone asks Apple or Google for an address, and the company's server sends to it.
const TOKEN = 'sw.push', SECRET = 'sw.pushkey';
const native = Platform.OS !== 'web';
// Expo Go (the app used to try things out) cannot receive pushes, and warns if the push library is even loaded.
// So the library is only loaded in the real app, the first time it is needed.
const inExpoGo = isRunningInExpoGo();   // the same test the push library itself uses
export const pushWorksHere = native && !inExpoGo;
type Lib = typeof import('expo-notifications');
let lib: Lib | null = null;
function notifications(): Lib | null {
  if (!pushWorksHere) return null;
  if (!lib) {
    lib = require('expo-notifications') as Lib;
    lib.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });
  }
  return lib;
}

async function deviceKey(): Promise<string> {
  let k = await getItem(SECRET);
  if (!k) { k = Array.from(await Crypto.getRandomBytesAsync(18)).map((b) => b.toString(16).padStart(2, '0')).join(''); await setItem(SECRET, k); }
  return k;
}
export const pushIsOn = async () => pushWorksHere && !!(await getItem(TOKEN));

export async function enablePush(): Promise<{ ok: boolean; why?: string }> {
  if (!native) return { ok: false, why: 'Alerts work in the app on a phone, not in a browser.' };
  const Notifications = notifications();
  if (!Notifications) return { ok: false, why: 'Alerts work in the installed Staffwarden app, not in Expo Go.' };
  if (!Device.isDevice) return { ok: false, why: 'Alerts need a real phone, not a simulator.' };
  try {
    let p = await Notifications.getPermissionsAsync();
    if (!p.granted && p.canAskAgain !== false) p = await Notifications.requestPermissionsAsync();
    if (!p.granted) return { ok: false, why: 'Notifications are off for Staffwarden. Turn them on in your phone’s settings, then try again.' };
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'Alerts', importance: Notifications.AndroidImportance.HIGH, lightColor: '#8C78E8' });
    const projectId = (Constants.expoConfig?.extra as any)?.eas?.projectId ?? (Constants as any).easConfig?.projectId;
    if (!projectId) return { ok: false, why: 'This build of the app is not set up for alerts yet.' };
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await api('/api/push/app', { body: { token, key: await deviceKey(), device: `${Platform.OS === 'ios' ? 'iPhone' : 'Android'}: ${Device.modelName || 'Staffwarden app'}` } });
    await setItem(TOKEN, token);
    return { ok: true };
  } catch (e: any) {
    // what the phone or the server said goes to the log; the person gets a sentence they can act on
    if (__DEV__) console.warn('[push]', e);
    if (e instanceof ApiError) return { ok: false, why: e.offline ? 'No connection. Try again when you are online.' : e.status === 404 ? 'Your company’s Staffwarden needs an update before alerts work on phones.' : e.message };
    return { ok: false, why: 'Alerts could not be turned on on this phone. Nothing else is affected.' };
  }
}
// works with or without a session: the phone proves itself with the key it registered with
export async function disablePush(base?: string): Promise<void> {
  if (!native) return;
  const token = await getItem(TOKEN);
  if (!token) return;
  const b = base || getSession()?.base;
  try { if (b) await api('/api/push/app/off', { base: b, auth: false, body: { token, key: await deviceKey() } }); } catch { /* the server lets a dead address go by itself */ }
  await delItem(TOKEN);
}
// Each time the app opens signed in, a phone that has alerts on tells the server its address again: Google and
// Apple change it now and then, and an address the server no longer has means alerts silently stop arriving.
async function refreshPush(): Promise<void> {
  const Notifications = notifications();
  if (!Notifications || !Device.isDevice) return;
  const old = await getItem(TOKEN);
  if (!old) return;
  try {
    const p = await Notifications.getPermissionsAsync();
    if (!p.granted) return;
    const projectId = (Constants.expoConfig?.extra as any)?.eas?.projectId ?? (Constants as any).easConfig?.projectId;
    if (!projectId) return;
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await api('/api/push/app', { body: { token, key: await deviceKey(), device: `${Platform.OS === 'ios' ? 'iPhone' : 'Android'}: ${Device.modelName || 'Staffwarden app'}` } });
    if (token !== old) await setItem(TOKEN, token);
  } catch (e) { if (__DEV__) console.warn('[push refresh]', e); }
}
// tapping an alert opens the list of alerts
export function usePushTaps(ready: boolean) {
  useEffect(() => { if (ready) refreshPush(); }, [ready]);
  useEffect(() => {
    const Notifications = ready ? notifications() : null;
    if (!Notifications) return;
    const sub = Notifications.addNotificationResponseReceivedListener(() => { router.push('/alerts'); });
    return () => sub.remove();
  }, [ready]);
}
