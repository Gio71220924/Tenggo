// Dates as the screens show them. Entry dates are the device's local calendar day (YYYY-MM-DD).

const pad = (n: number) => String(n).padStart(2, '0');

export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const at = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`);

function parts(iso: string, opts: Intl.DateTimeFormatOptions) {
  const p = new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).formatToParts(at(iso));
  return (type: Intl.DateTimeFormatPartTypes) => p.find((x) => x.type === type)?.value ?? '';
}

/** "Tuesday, 1 December". */
export function longDay(iso: string) {
  const get = parts(iso, { weekday: 'long', day: 'numeric', month: 'long' });
  return `${get('weekday')}, ${get('day')} ${get('month')}`;
}

/** "T" for Tuesday. */
export const narrowWeekday = (iso: string) => parts(iso, { weekday: 'narrow' })('weekday');

export const dayOfMonth = (iso: string) => Number(iso.slice(8, 10));

/** The wall-clock time written in an ISO timestamp, in its own offset. */
export const timeOf = (iso: string) => iso.slice(11, 16);

export function addDays(iso: string, days: number) {
  const d = at(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday to Sunday of the week that holds `iso`. */
export function weekOf(iso: string): string[] {
  const monday = addDays(iso, -((at(iso).getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export const isWorkday = (iso: string) => at(iso).getUTCDay() % 6 !== 0;

/** "2 min. ago", "yesterday". */
export function ago(ms: number, now = Date.now()) {
  const rtf = new Intl.RelativeTimeFormat('en', { style: 'short', numeric: 'auto' });
  const s = Math.round((ms - now) / 1000);
  if (Math.abs(s) < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (Math.abs(s) < 86_400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86_400), 'day');
}

/** "6 Dec, 17:42" from unix seconds (device rows, Remove device). */
export const dayTime = (unixSeconds: number) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(unixSeconds * 1000));
