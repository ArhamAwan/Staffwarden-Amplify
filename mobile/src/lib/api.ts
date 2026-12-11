import Constants from 'expo-constants';

// Where "find your company" is asked: the plain address. Each company then has its own address.
export const PLATFORM: string = String(process.env.EXPO_PUBLIC_SERVER || Constants.expoConfig?.extra?.server || 'https://staffwarden.com').replace(/\/+$/, '');

export class ApiError extends Error {
  status: number; data: any;
  constructor(status: number, message: string, data?: any) { super(message); this.status = status; this.data = data; }
  get offline() { return this.status === 0; }
}

let session: { base: string; token: string } | null = null;
let onSignedOut: (() => void) | null = null;
export const setSession = (s: { base: string; token: string } | null) => { session = s; };
export const getSession = () => session;
export const onUnauthorized = (fn: () => void) => { onSignedOut = fn; };

type Opts = { method?: string; body?: any; base?: string; auth?: boolean; timeoutMs?: number };
export async function api<T = any>(path: string, o: Opts = {}): Promise<T> {
  const base = o.base ?? session?.base;
  if (!base) throw new ApiError(401, 'Not signed in');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 15000);
  let res: Response;
  try {
    res = await fetch(base + path, {
      method: o.method || (o.body ? 'POST' : 'GET'), signal: ctl.signal,
      headers: { Accept: 'application/json', ...(o.body ? { 'Content-Type': 'application/json' } : {}), ...(o.auth !== false && session ? { Authorization: `Bearer ${session.token}` } : {}) },
      body: o.body ? JSON.stringify(o.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'No connection');
  } finally { clearTimeout(timer); }
  let data: any = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    // the session ended on the server (30 days, 14 days unused, or the password changed)
    if (res.status === 401 && o.auth !== false && session && onSignedOut) onSignedOut();
    throw new ApiError(res.status, (data && data.error) || `The server said ${res.status}`, data);
  }
  return data as T;
}

// A picture that needs the session (screenshots): the address and the header to send with it.
export const authed = (path: string) => (session ? { uri: session.base + path, headers: { Authorization: `Bearer ${session.token}` } } : null);
