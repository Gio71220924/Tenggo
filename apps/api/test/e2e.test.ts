// End-to-end run over all 18 endpoints with every console line captured (standing rule: no plaintext entry
// content, passphrase key, recovery key or code in logs; hard rule 3: no request bodies in logs).
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import {
  DevicesResponse,
  ItemVersionResponse,
  ItemsResponse,
  RecoveryCompleteResponse,
  RecoveryStartResponse,
  RotateResponse,
  StatusResponse,
  approvalMessage,
  fromBase64Url,
  randomBytes,
  sha256,
  statusMessage,
} from '@tenggo/core/server';
import V from '../../../docs/crypto/test-vectors.json';
import en from '../../../docs/strings/en.json';
import { createApp, type EmailMessage } from '../src/app';
import { b64, codeFrom, harness, nextRoster, kdfParams, login, newDevice, parse, rand, signUp, tokenFor } from './helpers';

const ALERTS = ['newDevice', 'deviceApproved', 'passphraseChanged', 'recoveryUsed', 'accountDeleted'] as const;

/** The entry text from the test vectors. The server only ever receives its ciphertext. */
const SAMPLE = JSON.parse(V.itemEncryption.plaintext).did as string;
const TABLES = ['accounts', 'devices', 'items', 'auth_attempts', 'security_events', 'email_codes'];

const dumpStorage = async () => JSON.stringify(await Promise.all(TABLES.map((t) => env.DB.prepare(`select * from ${t}`).all())));

describe('end-to-end', () => {
  it('runs every endpoint and leaks no secret into the logs or the database', async () => {
    const lines: string[] = [];
    const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
    const spies = methods.map((m) => vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' '))));
    const secrets: string[] = [SAMPLE];
    const seen = new Set<string>();
    const hit = (route: string, status: number, expected: number) => {
      expect(status, route).toBe(expected);
      seen.add(route);
    };
    let storage: string | undefined;
    let mails: EmailMessage[] | undefined;
    let address: string | undefined;
    try {
      const h = harness();
      mails = h.outbox;
      hit('POST /auth/prelogin', (await h.call('POST', '/v1/auth/prelogin', { email: 'gio@example.com' })).status, 200);
      const user = await signUp(h);
      address = user.email;
      seen.add('POST /accounts/email-code').add('POST /accounts');
      secrets.push(b64(user.authKey), b64(user.recoveryAuthKey), codeFrom(h.outbox[0]));
      // A rejected body that carries the entry text must not be logged either.
      hit('POST /auth/prelogin (bad)', (await h.call('POST', '/v1/auth/prelogin', { email: user.email, did: SAMPLE })).status, 400);

      // Decision 74: a security email that fails to send doesn't fail the action, and only its error name is logged.
      const failingAlerts = createApp({
        now: () => h.now(),
        sendEmail: async () => {
          throw new Error(`could not send to ${user.email}`);
        },
      });
      const extra = await newDevice();
      const loginRes = await failingAlerts.fetch(
        new Request('http://api.test/v1/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.2' },
          body: JSON.stringify({ email: user.email, authKey: b64(user.authKey), device: extra.body }),
        }),
        env,
      );
      expect(loginRes.status).toBe(201);
      // Decision 91: one new-device email per account per 15 minutes; the failed one above used this window.
      h.tick(15 * 60_000);
      const token = await tokenFor(h, user.deviceId, user.device);
      seen.add('POST /auth/token');
      const second = await login(h, user);
      seen.add('POST /auth/login');
      const t = Math.floor(h.now() / 1000);
      const statusUrl = `/v1/devices/${second.deviceId}/status?t=${t}&sig=${b64(await second.device.sign(statusMessage(second.deviceId, t)))}`;
      hit('GET /devices/:id/status', (await h.call('GET', statusUrl)).status, 200);
      const vkSeal = rand(80);
      const approval = { vkSeal, vkVersion: 1, signature: b64(await user.device.sign(approvalMessage(second.deviceId, 1, fromBase64Url(vkSeal)))), roster: await nextRoster(second.deviceId) };
      hit('POST /devices/:id/approve', (await h.call('POST', `/v1/devices/${second.deviceId}/approve`, approval, { token })).status, 200);
      expect(parse(StatusResponse, await h.call('GET', statusUrl)).status).toBe('approved');
      const third = await login(h, user);
      hit('POST /devices/:id/deny', (await h.call('POST', `/v1/devices/${third.deviceId}/deny`, undefined, { token })).status, 200);
      hit('GET /devices', (await h.call('GET', '/v1/devices', undefined, { token })).status, 200);

      const entryId = crypto.randomUUID();
      const put = await h.call('PUT', `/v1/items/${entryId}`, { kind: 'entry', vkVersion: 1, nonce: rand(24), ciphertext: rand(200), baseVersion: 0 }, { token });
      hit('PUT /items/:id', put.status, 200);
      const doomed = crypto.randomUUID();
      await h.call('PUT', `/v1/items/${doomed}`, { kind: 'day_off', vkVersion: 1, nonce: rand(24), ciphertext: rand(40), baseVersion: 0 }, { token });
      hit('DELETE /items/:id', (await h.call('DELETE', `/v1/items/${doomed}?baseVersion=2`, undefined, { token })).status, 200);
      const pulled = parse(ItemsResponse, await h.call('GET', '/v1/items?since=0', undefined, { token }));
      seen.add('GET /items');
      expect(pulled.items).toHaveLength(2);

      const devices = parse(DevicesResponse, await h.call('GET', '/v1/devices', undefined, { token })).devices.filter((d) => d.status === 'active');
      const rotate = {
        authKey: b64(user.authKey),
        roster: await nextRoster(user.deviceId, 2),
        rotationProof: rand(32),
        vkVersion: 2,
        items: [{ id: entryId, nonce: rand(24), ciphertext: rand(200), baseVersion: parse(ItemVersionResponse, put).version }],
        seals: devices.map((d) => ({ deviceId: d.id, vkSeal: rand(80) })),
        // Same recovery key here, so the recovery calls below still use it (decision 67 lets a rotation set a new one).
        recoverySalt: rand(16),
        recoveryAuthHash: b64(await sha256(user.recoveryAuthKey)),
        recoveryWrap: rand(72),
      };
      expect(parse(RotateResponse, await h.call('POST', '/v1/vault/rotate', rotate, { token })).vkVersion).toBe(2);
      seen.add('POST /vault/rotate');

      const newAuthKey = randomBytes(32);
      secrets.push(b64(newAuthKey));
      const change = { authKey: b64(user.authKey), kdfSalt: rand(16), kdfParams, authHash: b64(await sha256(newAuthKey)) };
      hit('PUT /account/passphrase', (await h.call('PUT', '/v1/account/passphrase', change, { token })).status, 200);

      expect(parse(RecoveryStartResponse, await h.call('POST', '/v1/recovery/start', { email: user.email, recoveryAuthKey: b64(user.recoveryAuthKey) })).vkVersion).toBe(2);
      seen.add('POST /recovery/start');
      const finalAuthKey = randomBytes(32);
      const newRecovery = randomBytes(32);
      secrets.push(b64(finalAuthKey), b64(newRecovery));
      const recovered = parse(
        RecoveryCompleteResponse,
        await h.call('POST', '/v1/recovery/complete', {
          email: user.email,
          recoveryAuthKey: b64(user.recoveryAuthKey),
          kdfSalt: rand(16),
          kdfParams,
          authHash: b64(await sha256(finalAuthKey)),
          recoverySalt: rand(16),
          recoveryAuthHash: b64(await sha256(newRecovery)),
          recoveryWrap: rand(72),
          device: { ...(await newDevice('ios')).body, vkSeal: rand(80) },
        }),
      );
      seen.add('POST /recovery/complete');
      hit('DELETE /devices/:id', (await h.call('DELETE', `/v1/devices/${recovered.deviceId}`, { authKey: b64(finalAuthKey) }, { token })).status, 200);

      storage = await dumpStorage();
      hit('DELETE /account', (await h.call('DELETE', '/v1/account', { authKey: b64(finalAuthKey) }, { token })).status, 200);

      // An unexpected failure whose message carries a code: only the error's name may reach the log.
      const broken = createApp({
        now: () => h.now(),
        sendEmail: async (_env, m) => {
          throw new Error(`could not send "${m.subject}": ${m.text}`);
        },
      });
      const res = await broken.fetch(
        new Request('http://api.test/v1/accounts/email-code', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1' },
          body: JSON.stringify({ email: 'fresh@example.com' }),
        }),
        env,
      );
      expect(res.status).toBe(500);
    } finally {
      for (const s of spies) s.mockRestore();
    }

    expect(seen.size).toBeGreaterThanOrEqual(18);
    const logs = lines.join('\n');
    expect(lines).toEqual(['Security email failed: Error', 'Unhandled error: Error']);
    expect(storage).toBeTypeOf('string');
    for (const s of secrets) {
      expect(logs).not.toContain(s);
      expect(storage).not.toContain(s);
    }
    expect(logs).not.toMatch(/\d{6}/);

    // Decision 73: one email per security event, to the account, from en.json, carrying no secret or entry text.
    const alerts = (mails ?? []).filter((m) => ALERTS.some((a) => m.subject === en.emails[`${a}Subject`]));
    // Three sign-ins, but one new-device email per 15 minutes (decision 91): the failed one, then one sent. Every other event once.
    expect(alerts.map((m) => m.subject).sort()).toEqual(ALERTS.map((a) => en.emails[`${a}Subject`]).sort());
    for (const m of alerts) {
      expect(m.to).toBe(address);
      expect(m.text).not.toContain('{device}');
      for (const s of secrets) expect(m.text).not.toContain(s);
      expect(m.text).not.toMatch(/\d{6}/);
    }
  });
});
