import { createApp } from './app';
import { sendEmail } from './email';
import { purge } from './purge';
import { sendDueReminders } from './reminders-cron';

const app = createApp({ now: () => Date.now(), sendEmail });

/** One cron, every 15 minutes (decision 82): due reminders each time, and the daily cleanup at 03:00 UTC (decision 70). */
export async function onCron(env: Cloudflare.Env, now: number, sendPush = (url: string, init: RequestInit) => fetch(url, init)) {
  try {
    await sendDueReminders(env, now, sendPush);
  } catch (err) {
    // The cleanup below still runs (decision 94). Name only.
    console.error('Reminders failed:', err instanceof Error ? err.name : 'unknown');
  }
  const t = new Date(now);
  if (t.getUTCHours() === 3 && t.getUTCMinutes() < 15) await purge(env.DB, now);
}

export default {
  fetch: app.fetch,
  scheduled: (controller, env, ctx) => ctx.waitUntil(onCron(env, controller.scheduledTime)),
} satisfies ExportedHandler<Cloudflare.Env>;
