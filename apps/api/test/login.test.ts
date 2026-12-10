// Login, rate limits and access tokens (milestone 2 criteria 5 and 6, decisions 21, 28, 29).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ChallengeResponse, TokenResponse, base64UrlNoPad, fromBase64Url, fromHex, loginMessage, readAccessToken, sha256, utf8 } from '@tenggo/core/server';
import en from '../../../docs/strings/en.json';
import { START, b64, errorOf, harness, login, newDevice, parse, rand, signUp, tokenFor, type Harness } from './helpers';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const attempt = (h: Harness, email: string, authKey: string, ip?: string) =>
  newDevice().then((d) => h.call('POST', '/v1/auth/login', { email, authKey, device: d.body }, ip ? { ip } : {}));

describe('login', () => {
  it('registers a pending device that expires in 5 minutes', async () => {
    const h = harness();
    const user = await signUp(h);
    const r = await login(h, user);
    expect(r.expiresAt).toBe((START + 5 * MINUTE) / 1000);
    const row = await env.DB.prepare('select status, account_id, vk_seal from devices where id = ?').bind(r.deviceId).first();
    expect(row).toEqual({ status: 'pending', account_id: user.accountId, vk_seal: null });
  });

  it('answers a wrong passphrase and an unknown email exactly the same way', async () => {
    const h = harness();
    const user = await signUp(h);
    const wrong = await attempt(h, user.email, rand(32));
    const unknown = await attempt(h, 'nobody@example.com', rand(32));
    expect(wrong).toEqual({ status: 401, body: { error: 'unauthorized' } });
    expect(unknown).toEqual(wrong);
  });

  it('locks an email after 3 wrong tries for 1 minute, then 2, even for the right passphrase', async () => {
    const h = harness();
    const user = await signUp(h);
    for (let i = 0; i < 3; i++) expect((await attempt(h, user.email, rand(32))).status).toBe(401);
    expect(errorOf(await attempt(h, user.email, b64(user.authKey)))).toEqual({ error: 'rate_limited', retryAfter: 60 });
    h.tick(MINUTE);
    expect((await attempt(h, user.email, rand(32))).status).toBe(401);
    expect(errorOf(await attempt(h, user.email, b64(user.authKey)))).toEqual({ error: 'rate_limited', retryAfter: 120 });
    h.tick(2 * MINUTE);
    expect((await attempt(h, user.email, b64(user.authKey))).status).toBe(201);
  });

  it('checks parallel guesses one at a time, so they cannot get past the limit', async () => {
    const h = harness();
    const user = await signUp(h);
    const replies = await Promise.all(Array.from({ length: 10 }, () => attempt(h, user.email, rand(32))));
    const checked = replies.filter((r) => r.status === 401).length;
    expect(checked).toBeGreaterThanOrEqual(1);
    expect(checked).toBeLessThanOrEqual(3);
    expect(replies.every((r) => r.status === 401 || r.status === 429)).toBe(true);
    for (let i = checked; i < 3; i++) await attempt(h, user.email, rand(32));
    expect(errorOf(await attempt(h, user.email, b64(user.authKey))).error).toBe('rate_limited');
  });

  it('locks unknown emails the same way', async () => {
    const h = harness();
    for (let i = 0; i < 3; i++) await attempt(h, 'nobody@example.com', rand(32));
    expect(errorOf(await attempt(h, 'nobody@example.com', rand(32)))).toEqual({ error: 'rate_limited', retryAfter: 60 });
  });

  it('starts counting again after the right passphrase', async () => {
    const h = harness();
    const user = await signUp(h);
    await attempt(h, user.email, rand(32));
    await attempt(h, user.email, rand(32));
    expect((await attempt(h, user.email, b64(user.authKey))).status).toBe(201);
    await attempt(h, user.email, rand(32));
    expect((await attempt(h, user.email, rand(32))).status).toBe(401);
  });

  it('locks an IP after 20 failures for an hour', async () => {
    const h = harness();
    const user = await signUp(h);
    for (let i = 0; i < 20; i++) expect((await attempt(h, `guess${i}@example.com`, rand(32))).status).toBe(401);
    expect(errorOf(await attempt(h, user.email, b64(user.authKey)))).toEqual({ error: 'rate_limited', retryAfter: 3600 });
    expect((await attempt(h, user.email, b64(user.authKey), '198.51.100.9')).status).toBe(201);
  });
});

describe('body limits (decision 93)', () => {
  it('takes 16 KB on auth routes and the item size on item writes', async () => {
    const h = harness();
    expect((await h.call('POST', '/v1/auth/prelogin', { email: 'gio@example.com', pad: 'x'.repeat(17 * 1024) })).status).toBe(413);
    expect((await h.call('POST', '/v1/auth/prelogin', { email: 'gio@example.com', pad: 'x'.repeat(8 * 1024) })).status).toBe(400);
    expect((await h.call('PUT', `/v1/items/${crypto.randomUUID()}`, { ciphertext: 'x'.repeat(400 * 1024) })).status).toBe(413);
    expect((await h.call('PUT', `/v1/items/${crypto.randomUUID()}`, { ciphertext: 'x'.repeat(300 * 1024) })).status).toBe(401);
  });
});

describe('login limits (decision 91)', () => {
  it('caps the lockout at 60 minutes, for this email on this network only', async () => {
    const h = harness();
    const user = await signUp(h);
    for (let i = 0; i < 9; i++) {
      expect((await attempt(h, user.email, rand(32))).status).toBe(401);
      h.tick(HOUR);
    }
    h.tick(-HOUR);
    expect(errorOf(await attempt(h, user.email, b64(user.authKey)))).toEqual({ error: 'rate_limited', retryAfter: 3600 });
    expect((await attempt(h, user.email, b64(user.authKey), '198.51.100.9')).status).toBe(201);
  });

  it('locks an email for an hour after 20 failures a day across networks', async () => {
    const h = harness();
    const user = await signUp(h);
    for (let i = 0; i < 20; i++) expect((await attempt(h, user.email, rand(32), `198.51.100.${i + 1}`)).status).toBe(401);
    expect(errorOf(await attempt(h, user.email, b64(user.authKey), '192.0.2.50'))).toEqual({ error: 'rate_limited', retryAfter: 3600 });
  });

  it('keys an IPv6 client on its /64', async () => {
    const h = harness();
    const user = await signUp(h);
    for (const ip of ['2001:db8::1', '2001:db8:0:0:1::2', '2001:DB8:0000:0000:ffff:0:0:3']) expect((await attempt(h, user.email, rand(32), ip)).status).toBe(401);
    expect(errorOf(await attempt(h, user.email, b64(user.authKey), '2001:db8::4')).error).toBe('rate_limited');
    expect((await attempt(h, user.email, b64(user.authKey), '2001:db8:0:1::1')).status).toBe(201);
  });

  it('counts successful logins: 5 an hour per email and per network', async () => {
    const h = harness();
    const user = await signUp(h);
    for (let i = 0; i < 5; i++) expect((await attempt(h, user.email, b64(user.authKey), `198.51.100.${i + 1}`)).status).toBe(201);
    expect(errorOf(await attempt(h, user.email, b64(user.authKey), '198.51.100.9')).error).toBe('rate_limited');
    h.tick(HOUR);
    for (let i = 0; i < 5; i++) {
      const other = await signUp(h, `other${i}@example.com`, { ip: `192.0.2.${i + 1}` });
      expect((await attempt(h, other.email, b64(other.authKey))).status).toBe(201);
    }
    expect(errorOf(await attempt(h, user.email, b64(user.authKey))).error).toBe('rate_limited');
  });

  it('keeps 3 live requests per account and sends one new-device email per 15 minutes', async () => {
    const h = harness();
    const user = await signUp(h);
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push((await login(h, user, { ip: `198.51.100.${i + 1}` })).deviceId);
    const status = async (id: string) => (await env.DB.prepare('select status from devices where id = ?').bind(id).first<{ status: string }>())?.status;
    expect(await Promise.all(ids.map(status))).toEqual(['denied', 'pending', 'pending', 'pending']);
    const newDevice = (m: { subject: string }) => m.subject === en.emails.newDeviceSubject;
    expect(h.outbox.filter(newDevice)).toHaveLength(1);
    h.tick(15 * MINUTE);
    await login(h, user, { ip: '198.51.100.9' });
    expect(h.outbox.filter(newDevice)).toHaveLength(2);
  });

  it('gives account deletion its own count, and keys rate limits by HMAC', async () => {
    const h = harness();
    const user = await signUp(h);
    const token = await tokenFor(h, user.deviceId, user.device);
    for (let i = 0; i < 3; i++) expect((await h.call('DELETE', '/v1/account', { authKey: rand(32) }, { token })).status).toBe(401);
    expect((await attempt(h, user.email, b64(user.authKey))).status).toBe(201);
    const { results } = await env.DB.prepare('select key from auth_attempts').all<{ key: string }>();
    expect(results.length).toBeGreaterThan(0);
    const plain = base64UrlNoPad(await sha256(utf8(user.email)));
    expect(results.some((r) => r.key.includes(plain))).toBe(false);
  });
});

describe('access token', () => {
  it('gives an active device a 15-minute token for its signed challenge', async () => {
    const h = harness();
    const user = await signUp(h);
    const token = await tokenFor(h, user.deviceId, user.device);
    const claims = await readAccessToken(fromHex(env.ACCESS_TOKEN_SECRET), token, START / 1000);
    expect(claims).toEqual({ deviceId: user.deviceId, accountId: user.accountId, expiresAt: START / 1000 + 15 * 60 });
  });

  it('uses each challenge once, and only for 60 seconds', async () => {
    const h = harness();
    const user = await signUp(h);
    const ask = async () => parse(ChallengeResponse, await h.call('POST', '/v1/auth/token', { deviceId: user.deviceId })).challenge;
    const answer = async (challenge: string) =>
      h.call('POST', '/v1/auth/token', { deviceId: user.deviceId, challenge, signature: b64(await user.device.sign(loginMessage(user.deviceId, fromBase64Url(challenge)))) });
    const first = await ask();
    expect(parse(TokenResponse, await answer(first)).accessToken).toBeTruthy();
    expect(errorOf(await answer(first))).toEqual({ error: 'unauthorized' });
    const late = await ask();
    h.tick(MINUTE);
    expect(errorOf(await answer(late))).toEqual({ error: 'unauthorized' });
    const replaced = await ask();
    await ask();
    expect(errorOf(await answer(replaced))).toEqual({ error: 'unauthorized' });
  });

  it('rejects a wrong signature, and pending or unknown devices', async () => {
    const h = harness();
    const user = await signUp(h);
    const { challenge } = parse(ChallengeResponse, await h.call('POST', '/v1/auth/token', { deviceId: user.deviceId }));
    const stranger = await newDevice();
    const forged = b64(await stranger.sign(loginMessage(user.deviceId, fromBase64Url(challenge))));
    expect(errorOf(await h.call('POST', '/v1/auth/token', { deviceId: user.deviceId, challenge, signature: forged }))).toEqual({ error: 'unauthorized' });
    const pending = await login(h, user);
    expect(errorOf(await h.call('POST', '/v1/auth/token', { deviceId: pending.deviceId }))).toEqual({ error: 'unauthorized' });
    expect(errorOf(await h.call('POST', '/v1/auth/token', { deviceId: crypto.randomUUID() }))).toEqual({ error: 'unauthorized' });
  });

  it('tells a removed device, or one whose account was deleted, that it was removed', async () => {
    const h = harness();
    const user = await signUp(h);
    await env.DB.prepare(`update devices set status = 'removed' where id = ?`).bind(user.deviceId).run();
    expect(errorOf(await h.call('POST', '/v1/auth/token', { deviceId: user.deviceId }))).toEqual({ error: 'device_removed' });
    const other = await signUp(h, 'other@example.com', { ip: '198.51.100.9' });
    await env.DB.prepare('update accounts set deleted_at = 1 where id = ?').bind(other.accountId).run();
    expect(errorOf(await h.call('POST', '/v1/auth/token', { deviceId: other.deviceId }))).toEqual({ error: 'device_removed' });
  });
});
