import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import { focusManager, QueryClient } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { ApiError } from './api';

// What was last shown is kept on the phone for a day, so the screens open at once and still say something with no
// connection. It is wiped when the person signs out. Screenshot pictures are never kept.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000, gcTime: 24 * 3600_000, refetchOnReconnect: true,
      retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
    },
  },
});
export const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: 'sw.cache', throttleTime: 1500 });
// alerts (they can mention pay), alert settings and screenshot lists are asked for fresh every time, never kept
const NEVER_KEPT = new Set(['alerts', 'prefs', 'day']);   // 'day' is one person's day, which carries their screenshot list
export const keepOnPhone = (q: { state: { status: string }; queryKey: readonly unknown[] }) => q.state.status === 'success' && !NEVER_KEPT.has(String(q.queryKey[0]));
export async function wipeCache() {
  queryClient.clear();
  try { await persister.removeClient(); } catch { /* nothing kept */ }
}

// coming back to the app counts as looking at it again: anything older than half a minute is asked for afresh
if (Platform.OS !== 'web') AppState.addEventListener('change', (st) => focusManager.setFocused(st === 'active'));
