// How times and dates are written: in the person's own time zone, the way their company chose.
export type Fmt = { tz: string; h12: boolean; mdy: boolean };
export const defaultFmt: Fmt = { tz: 'UTC', h12: true, mdy: true };

const pad = (n: number) => String(n).padStart(2, '0');
export function dur(secs: number | null | undefined): string {
  const m = Math.max(0, Math.floor((secs || 0) / 60));
  return `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}
export function minsLabel(mins: number, f: Fmt, short = false): string {
  const h = Math.floor(mins / 60) % 24, m = Math.round(mins % 60);
  if (!f.h12) return `${pad(h)}:${pad(m)}`;
  const h12 = h % 12 || 12, ap = h < 12 ? 'AM' : 'PM';
  return short && m === 0 ? `${h12} ${ap}` : `${h12}:${pad(m)} ${ap}`;
}
export const hm = (s: string | null | undefined, f: Fmt, short = false) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(s || ''); return m ? minsLabel(Number(m[1]) * 60 + Number(m[2]), f, short) : '';
};
export const hmToMin = (s: string | null | undefined) => { const m = /^(\d{1,2}):(\d{2})/.exec(s || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
// Making a formatter is the slow part on a phone, and a long list asks for the same few again and again.
const made: Record<string, Intl.DateTimeFormat> = {};
const fmtr = (key: string, o: Intl.DateTimeFormatOptions) => made[key] || (made[key] = new Intl.DateTimeFormat('en-US', o));
export function clock(iso: string | null | undefined, f: Fmt): string {
  if (!iso) return '';
  try {
    const s = fmtr(`c|${f.tz}|${f.h12}`, { hour: f.h12 ? 'numeric' : '2-digit', minute: '2-digit', hour12: f.h12, timeZone: f.tz }).format(new Date(iso));
    // some phones write midnight as 24:05 on a 24-hour clock, and put an unusual space before AM
    return s.replace(/[\u202f\u00a0]/g, ' ').replace(/^24:/, '00:');
  } catch { return new Date(iso).toISOString().slice(11, 16); }
}
// "2026-12-10" as that calendar day, wherever the phone is
const noon = (day: string) => new Date(`${day}T12:00:00Z`);
const part = (day: string, o: Intl.DateTimeFormatOptions) => fmtr(`p|${JSON.stringify(o)}`, { ...o, timeZone: 'UTC' }).format(noon(day));
export const dayOf = (iso: string, f: Fmt) => {
  try {
    const p = fmtr(`d|${f.tz}`, { timeZone: f.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
    const g = (t: string) => p.find((x) => x.type === t)?.value || '';
    const d = `${g('year')}-${g('month')}-${g('day')}`;
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : iso.slice(0, 10);
  } catch { return iso.slice(0, 10); }
};
export const addDays = (day: string, n: number) => new Date(noon(day).getTime() + n * 86400000).toISOString().slice(0, 10);
export const weekdayIndex = (day: string) => noon(day).getUTCDay();   // 0 = Sunday
export const firstWeekday = (start: string = 'mon') => (start === 'sun' ? 0 : start === 'sat' ? 6 : 1);
export const weekStart = (day: string, start: string = 'mon') => addDays(day, -((weekdayIndex(day) - firstWeekday(start) + 7) % 7));
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
export const monthEnd = (day: string) => { const d = noon(monthStart(day)); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
export const dom = (day: string) => Number(day.slice(8, 10));
export const wdShort = (day: string) => part(day, { weekday: 'short' });
export const wdLong = (day: string) => part(day, { weekday: 'long' });
export const monthLong = (day: string) => part(day, { month: 'long' });
export const monthYear = (day: string) => part(day, { month: 'long', year: 'numeric' });
export const md = (day: string, f: Fmt) => (f.mdy ? `${part(day, { month: 'short' })} ${dom(day)}` : `${dom(day)} ${part(day, { month: 'short' })}`);
export const mdLong = (day: string, f: Fmt) => (f.mdy ? `${monthLong(day)} ${dom(day)}` : `${dom(day)} ${monthLong(day)}`);
export const dayShort = (day: string, f: Fmt) => (f.mdy ? `${wdShort(day)}, ${md(day, f)}` : `${wdShort(day)} ${md(day, f)}`);
export const dayLong = (day: string, f: Fmt) => (f.mdy ? `${wdLong(day)}, ${mdLong(day, f)}` : `${wdLong(day)} ${mdLong(day, f)}`);
export const range = (from: string, to: string, f: Fmt) => `${md(from, f)} to ${md(to, f)}`;
// when something happened, said the way a person would: "Today, 11:40 AM", "Yesterday, 10:05 AM", "Dec 3, 9:12 AM"
export function when(iso: string, today: string, f: Fmt): string {
  const d = dayOf(iso, f);
  const lead = d === today ? 'Today' : d === addDays(today, -1) ? 'Yesterday' : md(d, f);
  return `${lead}, ${clock(iso, f)}`;
}
export function since(fromIso: string, toIso: string): string {
  const m = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}
export const lateBy = (min: number) => (min < 60 ? `${min} min` : min % 60 === 0 ? `${min / 60}h` : `${Math.floor(min / 60)}h ${pad(min % 60)}m`);
export const initials = (name: string) => (name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
