// Daily reminder on the web (decisions 80 to 84): this browser's push subscription and its schedule on the API.
// The schedule is also kept locally (unencrypted, like Auto-Lock), so Settings shows it offline.
import { Ok, PushKeyResponse, fromBase64Url } from '@tenggo/core';
import { request } from './api';
import { getMeta, setMeta, type TenggoDb } from './db';
import { accessToken } from './session';

export interface Reminder {
  /** "HH:MM", 15-minute steps. */
  time: string;
  /** Bit 0 = Monday ... bit 6 = Sunday. */
  days: number;
}

export const WEEKDAYS = 0b0011111;
export const EVERY_DAY = 0b1111111;
export const DEFAULT_REMINDER: Reminder = { time: '17:00', days: WEEKDAYS };
export const REMINDER_TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);

export type Support = 'ok' | 'install' | 'unsupported' | 'blocked';

/** Decision 84: iPhone Safari delivers Web Push only to an installed app. */
export function reminderSupport(): Support {
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  if ('standalone' in navigator && !standalone) return 'install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return Notification.permission === 'denied' ? 'blocked' : 'ok';
}

export const getReminder = (db: TenggoDb) => getMeta<Reminder | null>(db, 'reminder');

/** Throws 'blocked' when the user refuses notifications. */
export async function enableReminder(db: TenggoDb, reminder: Reminder) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('blocked');
  const registration = await navigator.serviceWorker.ready;
  const { publicKey } = await request(PushKeyResponse, 'GET', '/v1/push/key');
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(fromBase64Url(publicKey)) }));
  await request(Ok, 'PUT', '/v1/reminders', {
    token: await accessToken(),
    body: { endpoint: subscription.endpoint, ...reminder, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
  });
  await setMeta(db, 'reminder', reminder);
}

export async function disableReminder(db: TenggoDb) {
  await request(Ok, 'DELETE', '/v1/reminders', { token: await accessToken() });
  const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  await subscription?.unsubscribe();
  await setMeta(db, 'reminder', null);
}

/** Wipe or Switch (decision 90): this browser stops receiving the old account's reminders. Best effort. */
export async function dropPushSubscription() {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    await (await registration?.pushManager.getSubscription())?.unsubscribe();
  } catch {
    // No service worker or no push here: nothing to drop.
  }
}
