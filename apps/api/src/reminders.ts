// Web reminders (decisions 80 to 85): the VAPID public key, and one reminder schedule per browser. The schedule and
// the push endpoint are all the server keeps; the cron in reminders-cron.ts sends them.
import { Hono } from 'hono';
import { Ok, PushKeyResponse, ReminderRequest, isPushEndpoint } from '@tenggo/core/server';
import { fail, readJson, send, type AppEnv, type Deps } from './http';
import { requireSession } from './session';

/** A zone the runtime knows; anything else would make the cron's local time meaningless. */
function knownZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function reminderRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  const session = requireSession(deps);

  app.get('/v1/push/key', (c) => send(c, PushKeyResponse, { publicKey: c.env.VAPID_PUBLIC_KEY }));

  app.put('/v1/reminders', session, async (c) => {
    const { accountId, deviceId } = c.get('session');
    const body = await readJson(c, ReminderRequest);
    if (!isPushEndpoint(body.endpoint) || !knownZone(body.timeZone)) throw fail(400, 'bad_request');
    await c.env.DB.prepare(
      `insert into reminders (device_id, account_id, endpoint, time, days, time_zone, last_sent, created_at) values (?1, ?2, ?3, ?4, ?5, ?6, null, ?7)
       on conflict (device_id) do update set endpoint = ?3, time = ?4, days = ?5, time_zone = ?6`,
    )
      .bind(deviceId, accountId, body.endpoint, body.time, body.days, body.timeZone, deps.now())
      .run();
    return send(c, Ok, { ok: true });
  });

  app.delete('/v1/reminders', session, async (c) => {
    const { deviceId } = c.get('session');
    await c.env.DB.prepare('delete from reminders where device_id = ?').bind(deviceId).run();
    return send(c, Ok, { ok: true });
  });

  return app;
}
