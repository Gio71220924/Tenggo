// Sends the web reminders that are due (decisions 80 to 82). Runs every 15 minutes: a reminder goes out when its
// local time fell in the last 15 minutes, on one of its days, once per local day, unless the account already wrote
// an entry item since local midnight. The push has no body; the service worker shows fixed text.
import { vapidAuthorization } from '@tenggo/core/server';

const WINDOW_MINUTES = 15;

export type PushSender = (endpoint: string, init: RequestInit) => Promise<Response>;

interface Row {
  device_id: string;
  endpoint: string;
  time: string;
  days: number;
  time_zone: string;
  last_sent: string | null;
  last_entry: number | null;
}

/** The local calendar date, weekday (0 = Monday) and time for `now` in `timeZone`. */
export function localClock(now: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  const seconds = minutes * 60 + Number(get('second'));
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')),
    minutes,
    /** Unix ms of this local day's midnight (to the second). */
    midnight: now - (now % 1000) - seconds * 1000,
  };
}

export async function sendDueReminders(env: Cloudflare.Env, now: number, sendPush: PushSender) {
  const { results } = await env.DB.prepare(
    `select r.device_id, r.endpoint, r.time, r.days, r.time_zone, r.last_sent,
       (select max(i.updated_at) from items i where i.account_id = r.account_id and i.kind = 'entry') as last_entry
     from reminders r join devices d on d.id = r.device_id and d.status = 'active'`,
  ).all<Row>();

  for (const r of results) {
    try {
      await sendOne(env, now, sendPush, r);
    } catch (err) {
      // Decision 94: one bad row doesn't stop the run. Name only.
      console.error('Reminder failed:', err instanceof Error ? err.name : 'unknown');
    }
  }
}

async function sendOne(env: Cloudflare.Env, now: number, sendPush: PushSender, r: Row) {
  const local = localClock(now, r.time_zone);
  const [hh, mm] = r.time.split(':').map(Number);
  const since = local.minutes - ((hh ?? 0) * 60 + (mm ?? 0));
  if (since < 0 || since >= WINDOW_MINUTES) return;
  if (!(r.days & (1 << local.weekday)) || r.last_sent === local.date) return;
  if ((r.last_entry ?? 0) >= local.midnight) {
    // Already written today: nothing to remind, and nothing to check again today.
    await env.DB.prepare('update reminders set last_sent = ? where device_id = ?').bind(local.date, r.device_id).run();
    return;
  }
  const authorization = await vapidAuthorization(r.endpoint, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.WEB_ORIGIN, Math.floor(now / 1000));
  let status = 0;
  try {
    // Decision 94: a redirect is not followed; it counts as a failure.
    status = (await sendPush(r.endpoint, { method: 'POST', redirect: 'manual', headers: { Authorization: authorization, TTL: '3600', Urgency: 'normal' } })).status;
  } catch {
    // Network trouble: logged below; that day's reminder is skipped.
  }
  if (status === 404 || status === 410) {
    // The browser unsubscribed or the subscription expired (decision 80).
    await env.DB.prepare('delete from reminders where device_id = ?').bind(r.device_id).run();
  } else if (status >= 200 && status < 300) {
    await env.DB.prepare('update reminders set last_sent = ? where device_id = ?').bind(local.date, r.device_id).run();
  } else {
    // Status only: never the endpoint, which identifies the browser.
    console.error('Reminder push failed:', status || 'network');
  }
}
