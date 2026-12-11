import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

// Small secrets (the session) live in the phone's keychain. In a browser (used only for checking the screens) they
// fall back to the page's own storage.
const web = Platform.OS === 'web';
export async function getItem(key: string): Promise<string | null> {
  try { return web ? globalThis.localStorage?.getItem(key) ?? null : await SecureStore.getItemAsync(key); } catch { return null; }
}
export async function setItem(key: string, value: string): Promise<void> {
  try { if (web) globalThis.localStorage?.setItem(key, value); else await SecureStore.setItemAsync(key, value); } catch { /* nothing to do */ }
}
export async function delItem(key: string): Promise<void> {
  try { if (web) globalThis.localStorage?.removeItem(key); else await SecureStore.deleteItemAsync(key); } catch { /* nothing to do */ }
}
