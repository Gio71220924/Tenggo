// Decision 93, forced: the winner of a race lands between a request's checks and its batch. The database is wrapped so
// that, right before the request's batch, the other side's change is applied; the batch must then change nothing.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { approvalMessage, fromBase64Url, randomBytes, sha256 } from '@tenggo/core/server';
import { createApp } from '../src/app';
import { b64, harness, kdfParams, login, newDevice, nextRoster, rand, signUp, tokenFor, type Harness } from './helpers';

/** The app over a database whose next `batch` first runs `interleave` (the race's winner), once. */
function racedApp(h: Harness, interleave: () => Promise<unknown>) {
  let pending: (() => Promise<unknown>) | null = interleave;
  const db = new Proxy(env.DB, {
    get(target, prop) {
      if (prop === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          const run = pending;
          pending = null;
          if (run) await run();
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  const app = createApp({ now: () => h.now(), sendEmail: async () => undefined });
  return (method: string, path: string, body: unknown, token?: string) =>
    app.fetch(
      new Request(`http://api.test${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.50', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      }),
      Object.create(env, { DB: { value: db } }) as Cloudflare.Env,
    );
}

describe('forced races (decision 93)', () => {
  it('an approval checked at key version 1 commits nothing once a rotation to 2 lands before its batch', async () => {
    const h = harness();
    const user = await signUp(h);
    const token = await tokenFor(h, user.deviceId, user.device);
    const pending = await login(h, user);
    const vkSeal = rand(80);
    const signature = b64(await user.device.sign(approvalMessage(pending.deviceId, 1, fromBase64Url(vkSeal))));
    const roster = await nextRoster(pending.deviceId);
    const call = racedApp(h, () => env.DB.prepare('update accounts set vk_version = 2 where id = ?').bind(user.accountId).run());
    const res = await call('POST', `/v1/devices/${pending.deviceId}/approve`, { vkSeal, vkVersion: 1, signature, roster }, token);
    // Refused by the key version guard or by the roster's compare-and-set, whichever trips first.
    expect(res.status).toBe(409);
    const row = await env.DB.prepare('select status, vk_version from devices where id = ?').bind(pending.deviceId).first();
    expect(row).toEqual({ status: 'pending', vk_version: null });
  });

  it('a recovery that loses to another with the same new hash adds no device', async () => {
    const h = harness();
    const user = await signUp(h);
    const newRecovery = randomBytes(32);
    const body = {
      email: user.email,
      recoveryAuthKey: b64(user.recoveryAuthKey),
      kdfSalt: rand(16),
      kdfParams,
      authHash: b64(await sha256(randomBytes(32))),
      recoverySalt: rand(16),
      recoveryAuthHash: b64(await sha256(newRecovery)),
      recoveryWrap: rand(72),
      device: { ...(await newDevice('ios')).body, vkSeal: rand(80) },
    };
    // The winner already moved the account to the same new recovery hash.
    const call = racedApp(h, () => env.DB.prepare('update accounts set recovery_auth_hash = ? where id = ?').bind(body.recoveryAuthHash, user.accountId).run());
    const res = await call('POST', '/v1/recovery/complete', body);
    expect(res.status).toBe(409);
    const active = await env.DB.prepare(`select count(*) as n from devices where account_id = ? and status = 'active'`).bind(user.accountId).first<{ n: number }>();
    expect(active?.n).toBe(1);
  });
});
