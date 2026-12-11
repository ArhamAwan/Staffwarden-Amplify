import { useEffect } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { api, getSession } from './api';
import { delItem, getItem, setItem } from './store';

// Alerts on this phone. The phone asks Apple or Google for an address, and the company's server sends to it.
const TOKEN = 'sw.push', SECRET = 'sw.pushkey';
const native = Platform.OS !== 'web';

if (native) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

async function deviceKey(): Promise<string> {
  let k = await getItem(SECRET);
  if (!k) { k = Array.from(await Crypto.getRandomBytesAsync(18)).map((b) => b.toString(16).padStart(2, '0')).join(''); await setItem(SECRET, k); }
  return k;
}
export const pushIsOn = async () => native && !!(await getItem(TOKEN));

export async function enablePush(): Promise<{ ok: boolean; why?: string }> {
  if (!native) return { ok: false, why: 'Alerts work in the app on a phone, not in a browser.' };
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
    return { ok: false, why: e && e.offline ? 'No connection. Try again when you are online.' : (e && e.message) || 'Alerts could not be turned on.' };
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
// tapping an alert opens the list of alerts
export function usePushTaps(ready: boolean) {
  useEffect(() => {
    if (!native || !ready) return;
    const sub = Notifications.addNotificationResponseReceivedListener(() => { router.push('/alerts'); });
    return () => sub.remove();
  }, [ready]);
}
