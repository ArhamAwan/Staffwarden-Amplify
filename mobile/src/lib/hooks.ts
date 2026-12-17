import { useMemo } from 'react';
import { useQuery, UseQueryResult } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { useAuth } from './auth';
import { addDays, Fmt, monthEnd, monthStart, weekStart } from './format';

const useGet = <T = any>(key: any[], path: string, o: { enabled?: boolean; every?: number } = {}) =>
  useQuery<T, ApiError>({ queryKey: key, queryFn: () => api<T>(path), enabled: o.enabled !== false, refetchInterval: o.every });

export const useSettings = () => useGet(['settings'], '/api/settings', { every: 10 * 60_000 });
// how this person's times and dates are written
export function useFmt(): Fmt & { weekStart: string } {
  const { me } = useAuth();
  const s = useSettings().data;
  return useMemo(() => ({ tz: me?.tz_name || s?.tz_name || 'UTC', h12: (s?.time_format || '12') !== '24', mdy: !['dmy', 'dot'].includes(s?.date_format || 'mdy'), weekStart: s?.week_start || 'mon' }), [me?.tz_name, s?.tz_name, s?.time_format, s?.date_format, s?.week_start]);
}
export const useMyDash = (on = true) => useGet(['dash', 'me'], '/api/dashboard/me', { every: 60_000, enabled: on });
export const useTeamDash = (on = true) => useGet(['dash', 'team'], '/api/dashboard/team', { every: 60_000, enabled: on });
export const useGrid = (who: number | 'all', from: string | null, to: string | null) =>
  useGet(['grid', who, from, to], `/api/attendance?user_id=${who}&from=${from}&to=${to}`, { enabled: !!from && !!to });
export const useTasks = () => useGet<any[]>(['tasks'], '/api/tasks');
export const useLeaderboard = () => useGet(['leaderboard'], '/api/leaderboard');
export const useAlerts = (limit = 30) => useQuery<any, ApiError>({ queryKey: ['alerts', limit], queryFn: () => api(`/api/notifications?limit=${limit}`), refetchInterval: 2 * 60_000, placeholderData: (prev: any) => prev });
export const useAnnouncements = () => useGet<any[]>(['announcements'], '/api/announcements');
export const useTimeOff = (on = true) => useGet<any[]>(['timeoff', 'pending'], '/api/timeoff?status=pending', { enabled: on });
export const useUserDay = (id: number | null, day?: string | null) => useGet(['day', id, day || 'today'], `/api/users/${id}/day${day ? `?day=${day}` : ''}`, { enabled: !!id, every: 60_000 });
export const usePerformance = (on = true) => useGet(['performance'], '/api/performance', { enabled: on });
// projects and the tasks across them, for managers and the owner (the server shows each only what they may see)
export const useProjects = (all = false, on = true) => useGet<any[]>(['projects', all], `/api/projects${all ? '?all=1' : ''}`, { every: 5 * 60_000, enabled: on });
export const useProject = (id: number) => useGet<any>(['project', id], `/api/projects/${id}`, { enabled: id > 0 });
export const useTeamTasks = (on = true) => useGet<any[]>(['tasks', 'team'], '/api/tasks?assignee=all&done_days=1', { every: 5 * 60_000, enabled: on });
export const useTask = (id: number) => useGet<any>(['task', id], `/api/tasks/${id}`, { enabled: id > 0 });
// the detailed manager and owner screens: each reads the same records the website does, and the server
// shows each person only what they may see
export const useUser = (id: number) => useGet<any>(['user', id], `/api/users/${id}`, { enabled: id > 0 });
export const useUserTasks = (id: number) => useGet<any[]>(['tasks', 'of', id], `/api/tasks?assignee=${id}`, { enabled: id > 0 });
export const useLeaveAll = (from: string | null, on = true) => useGet<any[]>(['timeoff', 'from', from], `/api/timeoff?from=${from}`, { enabled: on && !!from });
export const useLeave = (id: number) => useGet<any[]>(['timeoff', 'one', id], `/api/timeoff?status=pending`, { enabled: id > 0 });
export const useBalances = (month?: string | null, on = true) => useGet<any[]>(['balances', month || 'now'], `/api/timeoff/balances${month ? `?month=${month}` : ''}`, { enabled: on });
export const useHolidays = (year: string | null) => useGet<any[]>(['holidays', year], `/api/holidays?year=${year}`, { enabled: !!year });
export const useTimeRequests = (on = true) => useGet<any[]>(['timereq', 'pending'], '/api/time-requests?status=pending', { enabled: on, every: 5 * 60_000 });
export const useCheckins = (day: string | null, on = true) => useGet<any>(['checkins', day], `/api/checkins?day=${day}`, { enabled: on && !!day });
export const usePayroll = (on = true) => useGet<any>(['payroll'], '/api/payroll', { enabled: on });
export const usePayRun = (id: number | null) => useGet<any>(['payrun', id], `/api/payroll/runs/${id}`, { enabled: !!id });
export const useExpenses = (on = true) => useGet<any[]>(['expenses'], '/api/expenses', { enabled: on });
export const useAudit = (on = true) => useGet<any[]>(['audit'], '/api/audit?limit=60', { enabled: on });
export const useTeams = (on = true) => useGet<any[]>(['teams'], '/api/teams', { enabled: on });
export const usePerf = (from: string | null, to: string | null, on = true) => useGet<any>(['perf', from, to], `/api/performance?from=${from}&to=${to}`, { enabled: on && !!from && !!to });
export const useReport = (from: string | null, to: string | null, group: 'member' | 'project' | 'day', on = true) => useGet<any>(['report', group, from, to], `/api/reports?from=${from}&to=${to}&group=${group}`, { enabled: on && !!from && !!to });
export const usePrefs = () => useGet(['prefs'], '/api/me/notify-prefs');

export const weekOf = (day: string | undefined, start: string) => (day ? { from: weekStart(day, start), to: addDays(weekStart(day, start), 6) } : { from: null, to: null });
export const monthOf = (day: string | undefined) => (day ? { from: monthStart(day), to: monthEnd(day) } : { from: null, to: null });

// what to say when a screen is showing kept numbers because the phone can't reach the server
export function offlineSince(q: UseQueryResult<any, ApiError>): number | null {
  return q.error && q.error.offline && q.data ? q.dataUpdatedAt : null;
}
