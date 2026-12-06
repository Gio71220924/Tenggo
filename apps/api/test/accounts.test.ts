// Prelogin, email codes and account creation (milestone 2 criteria 3 and 4, decisions 23, 24, 29, 30).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { Ok, PreloginResponse, fakeKdfSalt, fakeRecoverySalt, fromHex } from '@tenggo/core/server';
import en from '../../../docs/strings/en.json';
import { deviceLabel } from '../src/auth';
import { SAFARI_MAC, b64, codeFrom, errorOf, harness, kdfParams, newDevice, parse, rand, signUp } from './helpers';

const MINUTE = 60_000;
const prelogin = (h: ReturnType<typeof harness>, email: string) => h.call('POST', '/v1/auth/prelogin', { email });
const sendCode = (h: ReturnType<typeof harness>, email: string, ip?: string) => h.call('POST', '/v1/accounts/email-code', { email }, ip ? { ip } : {});
const accountBody = async (email: string, code: string) => ({
  email,
  code,
  kdfSalt: rand(16),
  kdfParams,
  authHash: rand(32),
  recoverySalt: rand(16),
  recoveryAuthHash: rand(32),
  recoveryWrap: rand(72),
  device: { ...(await newDevice()).body, vkSeal: rand(80) },
});

describe('prelogin', () => {
  it('answers unknown emails with stable fake salts', async () => {
    const h = harness();
    const a = parse(PreloginResponse, await prelogin(h, 'nobody@example.com'));
    expect(parse(PreloginResponse, await prelogin(h, '  Nobody@Example.COM '))).toEqual(a);
    const secret = fromHex(env.FAKE_SALT_SECRET);
    expect(a.kdfSalt).toBe(b64(await fakeKdfSalt(secret, 'nobody@example.com')));
    expect(a.recoverySalt).toBe(b64(await fakeRecoverySalt(secret, 'nobody@example.com')));
    expect(a.kdfParams).toEqual(kdfParams);
  });

  it('answers known emails with their real salts, in the same shape', async () => {
    const h = harness();
    const user = await signUp(h);
    const known = await prelogin(h, user.email);
    const unknown = await prelogin(h, 'nobody@example.com');
    expect(known.status).toBe(unknown.status);
    expect(Object.keys(known.body as object)).toEqual(Object.keys(unknown.body as object));
    const body = parse(PreloginResponse, known);
    expect(body.kdfSalt).toBe(user.keys.kdfSalt);
    expect(body.recoverySalt).toBe(user.keys.recoverySalt);
  });

  it('rejects malformed bodies', async () => {
    const h = harness();
    expect(errorOf(await h.call('POST', '/v1/auth/prelogin', { email: 'not-an-email' }))).toEqual({ error: 'bad_request' });
    expect(errorOf(await h.call('POST', '/v1/auth/prelogin', { email: 'a@b.io', extra: 1 })).error).toBe('bad_request');
    expect((await h.call('GET', '/v1/nowhere')).status).toBe(404);
  });
});

describe('email code', () => {
  it('sends a code to a new address and stores only its HMAC', async () => {
    const h = harness();
    expect(parse(Ok, await sendCode(h, 'new@example.com'))).toEqual({ ok: true });
    const code = codeFrom(h.outbox[0]);
    expect(code).toMatch(/^\d{6}$/);
    expect(h.outbox[0]?.text).toContain(code);
    const rows = (await env.DB.prepare('select * from email_codes').all()).results;
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(JSON.stringify(rows)).not.toContain('new@example.com');
  });

  it('answers an existing address the same way, with a notice instead of a code', async () => {
    const h = harness();
    await signUp(h, 'taken@example.com');
    h.tick(MINUTE);
    const fresh = await sendCode(h, 'fresh@example.com');
    const taken = await sendCode(h, 'taken@example.com');
    expect(taken).toEqual(fresh);
    const notice = h.outbox.at(-1);
    expect(notice?.subject).toBe(en.emails.signupExistingSubject);
    expect(`${notice?.subject} ${notice?.text}`).not.toMatch(/\d{6}/);
  });

  it('waits 60 seconds between sends, the same for new and existing addresses', async () => {
    const h = harness();
    await signUp(h, 'taken@example.com');
    for (const email of ['fresh@example.com', 'taken@example.com']) {
      h.tick(MINUTE);
      expect((await sendCode(h, email)).status).toBe(200);
      const again = await sendCode(h, email);
      expect(again.status).toBe(429);
      expect(errorOf(again)).toEqual({ error: 'rate_limited', retryAfter: 60 });
      h.tick(MINUTE);
      expect((await sendCode(h, email)).status).toBe(200);
    }
  });

  it('sends at most 5 codes per address and 20 per IP in an hour', async () => {
    const h = harness();
    for (let i = 0; i < 5; i++) {
      expect((await sendCode(h, 'busy@example.com')).status).toBe(200);
      h.tick(MINUTE);
    }
    expect((await sendCode(h, 'busy@example.com')).status).toBe(429);
    for (let i = 0; i < 15; i++) expect((await sendCode(h, `u${i}@example.com`)).status).toBe(200);
    expect((await sendCode(h, 'one-more@example.com')).status).toBe(429);
    expect((await sendCode(h, 'one-more@example.com', '198.51.100.9')).status).toBe(200);
  });
});

describe('create account', () => {
  it('creates the account and its first active device with a valid code', async () => {
    const h = harness();
    await sendCode(h, 'gio@example.com');
    const r = await h.call('POST', '/v1/accounts', await accountBody('gio@example.com', codeFrom(h.outbox[0])), { ua: SAFARI_MAC });
    expect(r.status).toBe(201);
    const { accountId, deviceId } = r.body as { accountId: string; deviceId: string };
    const account = await env.DB.prepare('select email_norm, vk_version, items_version from accounts where id = ?').bind(accountId).first();
    expect(account).toEqual({ email_norm: 'gio@example.com', vk_version: 1, items_version: 0 });
    const device = await env.DB.prepare('select status, label, vk_version from devices where id = ?').bind(deviceId).first();
    expect(device).toEqual({ status: 'active', label: 'Safari on Mac', vk_version: 1 });
    expect((await env.DB.prepare('select count(*) as n from email_codes').first())?.n).toBe(0);
  });

  it('counts wrong codes down, then the code is spent', async () => {
    const h = harness();
    await sendCode(h, 'gio@example.com');
    const right = codeFrom(h.outbox[0]);
    const wrong = right === '000000' ? '111111' : '000000';
    for (const left of [4, 3, 2, 1]) {
      expect(errorOf(await h.call('POST', '/v1/accounts', await accountBody('gio@example.com', wrong)))).toEqual({ error: 'invalid_code', triesLeft: left });
    }
    expect(errorOf(await h.call('POST', '/v1/accounts', await accountBody('gio@example.com', wrong))).error).toBe('code_expired');
    expect(errorOf(await h.call('POST', '/v1/accounts', await accountBody('gio@example.com', right))).error).toBe('code_expired');
  });

  it('spends tries atomically, so parallel guesses get at most 5', async () => {
    const h = harness();
    await sendCode(h, 'gio@example.com');
    const right = codeFrom(h.outbox[0]);
    const wrong = right === '000000' ? '111111' : '000000';
    const bodies = await Promise.all(Array.from({ length: 10 }, () => accountBody('gio@example.com', wrong)));
    const replies = await Promise.all(bodies.map((b) => h.call('POST', '/v1/accounts', b)));
    expect(replies.filter((r) => errorOf(r).error === 'invalid_code').length).toBeLessThanOrEqual(4);
    expect((await env.DB.prepare('select tries from email_codes').first())?.tries).toBe(5);
    expect(errorOf(await h.call('POST', '/v1/accounts', await accountBody('gio@example.com', right))).error).toBe('code_expired');
  });

  it('expires codes after 10 minutes', async () => {
    const h = harness();
    await sendCode(h, 'gio@example.com');
    h.tick(10 * MINUTE);
    expect(errorOf(await h.call('POST', '/v1/accounts', await accountBody('gio@example.com', codeFrom(h.outbox[0])))).error).toBe('code_expired');
  });

  it('never creates a second account for an address, and a used code is gone', async () => {
    const h = harness();
    const user = await signUp(h, 'taken@example.com');
    h.tick(MINUTE);
    await sendCode(h, 'taken@example.com');
    expect(errorOf(await h.call('POST', '/v1/accounts', await accountBody('taken@example.com', '123456')))).toEqual({ error: 'invalid_code', triesLeft: 4 });
    expect((await env.DB.prepare('select count(*) as n from accounts').first())?.n).toBe(1);
    expect(user.accountId).toBeTruthy();
  });

  it('labels devices from the User-Agent', () => {
    expect(deviceLabel(SAFARI_MAC, 'web')).toBe('Safari on Mac');
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36 Edg/140.0', 'web')).toBe('Edge on Windows');
    expect(deviceLabel('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'web')).toBe('Firefox on Linux');
    expect(deviceLabel(undefined, 'web')).toBe('Browser');
    expect(deviceLabel(SAFARI_MAC, 'ios')).toBe('iPhone');
  });
});
