// Web reminders API (decisions 80, 81, 85): the public key, one schedule per browser, only known push services,
// and the rows go with the device or the account.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PushKeyResponse } from '@tenggo/core/server';
import { b64, harness, login, parse, signUp, tokenFor } from './helpers';

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/test-subscription';
const schedule = { endpoint: ENDPOINT, time: '17:00', days: 31, timeZone: 'Asia/Jakarta' };
const rows = async () =>
  (await env.DB.prepare('select device_id, endpoint, time, days, time_zone from reminders order by device_id').all<Record<string, string | number>>()).results;

describe('reminders', () => {
  it('serves the VAPID public key without a session', async () => {
    const h = harness();
    expect(parse(PushKeyResponse, await h.call('GET', '/v1/push/key')).publicKey).toBe(env.VAPID_PUBLIC_KEY);
  });

  it('stores one schedule per browser, updates it, and removes it', async () => {
    const h = harness();
    const user = await signUp(h);
    const token = await tokenFor(h, user.deviceId, user.device);
    expect((await h.call('PUT', '/v1/reminders', schedule, { token })).status).toBe(200);
    expect((await h.call('PUT', '/v1/reminders', { ...schedule, time: '18:30', days: 127 }, { token })).status).toBe(200);
    expect(await rows()).toEqual([{ device_id: user.deviceId, endpoint: ENDPOINT, time: '18:30', days: 127, time_zone: 'Asia/Jakarta' }]);
    expect((await h.call('DELETE', '/v1/reminders', undefined, { token })).status).toBe(200);
    expect(await rows()).toEqual([]);
  });

  it('needs a session, a known push service and a known time zone', async () => {
    const h = harness();
    const user = await signUp(h);
    const token = await tokenFor(h, user.deviceId, user.device);
    expect((await h.call('PUT', '/v1/reminders', schedule)).status).toBe(401);
    for (const endpoint of ['https://evil.example/push', 'http://fcm.googleapis.com/fcm/send/x', 'https://fcm.googleapis.com.evil.example/x']) {
      expect((await h.call('PUT', '/v1/reminders', { ...schedule, endpoint }, { token })).status, endpoint).toBe(400);
    }
    expect((await h.call('PUT', '/v1/reminders', { ...schedule, timeZone: 'Mars/Olympus' }, { token })).status).toBe(400);
    expect((await h.call('PUT', '/v1/reminders', { ...schedule, time: '17:10' }, { token })).status).toBe(400);
    expect(await rows()).toEqual([]);
  });

  it('removes the rows of a removed device and of a deleted account', async () => {
    const h = harness();
    const user = await signUp(h);
    const token = await tokenFor(h, user.deviceId, user.device);
    const second = await login(h, user);
    await env.DB.prepare(`update devices set status = 'active', vk_seal = 'x', vk_version = 1 where id = ?`).bind(second.deviceId).run();
    const secondToken = await tokenFor(h, second.deviceId, second.device);
    await h.call('PUT', '/v1/reminders', schedule, { token });
    await h.call('PUT', '/v1/reminders', schedule, { token: secondToken });
    expect(await rows()).toHaveLength(2);

    expect((await h.call('DELETE', `/v1/devices/${second.deviceId}`, { authKey: b64(user.authKey) }, { token })).status).toBe(200);
    expect((await rows()).map((r) => r.device_id)).toEqual([user.deviceId]);

    expect((await h.call('DELETE', '/v1/account', { authKey: b64(user.authKey) }, { token })).status).toBe(200);
    expect(await rows()).toEqual([]);
  });
});
