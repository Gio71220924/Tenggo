// Prelogin, email codes and account creation.
import { Hono } from 'hono';
import {
  CreateAccountRequest,
  CreateAccountResponse,
  EmailCodeRequest,
  Ok,
  PreloginRequest,
  PreloginResponse,
  base64UrlNoPad,
  constantTimeEqual,
  emailCodeDigest,
  fakeKdfSalt,
  fakeRecoverySalt,
  fromBase64Url,
  normalizeEmail,
  randomBytes,
} from '@tenggo/core/server';
import en from '../../../docs/strings/en.json';
import { clientIp, fail, hashKey, readJson, secret, send, type AppEnv, type Deps } from './http';
import { assertOpen, hit, rules } from './limits';

const MINUTE = 60_000;
const CODE_TTL = 10 * MINUTE;
const CODE_TRIES = 5;
const RESEND_AFTER = MINUTE;
const DEFAULT_KDF_PARAMS = { opslimit: 3, memlimit: 64 * 1024 * 1024 };

const fill = (template: string, vars: Record<string, string>) => template.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

/** Six uniform digits (rejection sampling, no modulo bias). */
function sixDigits(): string {
  const limit = 4_294_000_000; // the largest multiple of 1,000,000 below 2^32
  for (;;) {
    const n = new DataView(randomBytes(4).buffer).getUint32(0);
    if (n < limit) return String(n % 1_000_000).padStart(6, '0');
  }
}

/** "Safari on Mac" from the User-Agent; iPhones are just "iPhone". */
export function deviceLabel(userAgent: string | undefined, platform: 'ios' | 'web'): string {
  if (platform === 'ios') return 'iPhone';
  const ua = userAgent ?? '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : null;
  return os ? `${browser} on ${os}` : browser;
}

export function authRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();

  // Same shape and the same work for known and unknown emails: both fake salts are always computed.
  app.post('/v1/auth/prelogin', async (c) => {
    const email = normalizeEmail((await readJson(c, PreloginRequest)).email);
    const fakeSecret = secret(c.env.FAKE_SALT_SECRET);
    const [kdfSalt, recoverySalt, row] = await Promise.all([
      fakeKdfSalt(fakeSecret, email),
      fakeRecoverySalt(fakeSecret, email),
      c.env.DB.prepare('select kdf_salt, kdf_params, recovery_salt from accounts where email_norm = ? and deleted_at is null')
        .bind(email)
        .first<{ kdf_salt: string; kdf_params: string; recovery_salt: string }>(),
    ]);
    return send(
      c,
      PreloginResponse,
      row
        ? { kdfSalt: row.kdf_salt, kdfParams: JSON.parse(row.kdf_params), recoverySalt: row.recovery_salt }
        : { kdfSalt: base64UrlNoPad(kdfSalt), kdfParams: DEFAULT_KDF_PARAMS, recoverySalt: base64UrlNoPad(recoverySalt) },
    );
  });

  // Same response for new and existing emails. An existing address gets a notice instead of a code, and a
  // code row that can never match, so tries, expiry and resend limits look the same from outside.
  app.post('/v1/accounts/email-code', async (c) => {
    const email = normalizeEmail((await readJson(c, EmailCodeRequest)).email);
    const now = deps.now();
    const emailKey = await hashKey(email);
    const limitKeys = [`code:e:${emailKey}`, `code:ip:${await hashKey(clientIp(c))}`] as const;
    await assertOpen(c.env.DB, [...limitKeys], now);
    const last = await c.env.DB.prepare('select sent_at from email_codes where email_hash = ?').bind(emailKey).first<{ sent_at: number }>();
    if (last && now - last.sent_at < RESEND_AFTER) throw fail(429, 'rate_limited', { retryAfter: Math.ceil((last.sent_at + RESEND_AFTER - now) / 1000) });
    await hit(c.env.DB, limitKeys[0], rules.codeEmail, now);
    await hit(c.env.DB, limitKeys[1], rules.codeIp, now);

    const exists = await c.env.DB.prepare('select 1 from accounts where email_norm = ?').bind(email).first();
    const code = sixDigits();
    const codeHash = exists ? randomBytes(32) : await emailCodeDigest(secret(c.env.EMAIL_CODE_SECRET), email, code);
    await c.env.DB.prepare(
      `insert into email_codes (email_hash, code_hash, expires_at, tries, sent_at) values (?1, ?2, ?3, 0, ?4)
       on conflict (email_hash) do update set code_hash = ?2, expires_at = ?3, tries = 0, sent_at = ?4`,
    )
      .bind(emailKey, base64UrlNoPad(codeHash), now + CODE_TTL, now)
      .run();
    await deps.sendEmail(
      c.env,
      exists
        ? { to: email, subject: en.emails.signupExistingSubject, text: en.emails.signupExistingBody }
        : { to: email, subject: fill(en.emails.codeSubject, { code }), text: fill(en.emails.codeBody, { code }) },
    );
    return send(c, Ok, { ok: true });
  });

  app.post('/v1/accounts', async (c) => {
    const body = await readJson(c, CreateAccountRequest);
    const email = normalizeEmail(body.email);
    const now = deps.now();
    const emailKey = await hashKey(email);
    const row = await c.env.DB.prepare('select code_hash, expires_at, tries from email_codes where email_hash = ?')
      .bind(emailKey)
      .first<{ code_hash: string; expires_at: number; tries: number }>();
    if (!row || row.expires_at <= now || row.tries >= CODE_TRIES) throw fail(400, 'code_expired');
    const given = await emailCodeDigest(secret(c.env.EMAIL_CODE_SECRET), email, body.code);
    if (!constantTimeEqual(given, fromBase64Url(row.code_hash))) {
      await c.env.DB.prepare('update email_codes set tries = tries + 1 where email_hash = ?').bind(emailKey).run();
      const triesLeft = CODE_TRIES - row.tries - 1;
      throw triesLeft > 0 ? fail(400, 'invalid_code', { triesLeft }) : fail(400, 'code_expired');
    }

    const accountId = crypto.randomUUID();
    const deviceId = crypto.randomUUID();
    const d = body.device;
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `insert into accounts (id, email_norm, kdf_salt, kdf_params, auth_hash, recovery_salt, recovery_auth_hash, recovery_wrap, vk_version, items_version, created_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`,
        ).bind(accountId, email, body.kdfSalt, JSON.stringify(body.kdfParams), body.authHash, body.recoverySalt, body.recoveryAuthHash, body.recoveryWrap, now),
        c.env.DB.prepare(
          `insert into devices (id, account_id, label, platform, x25519_pub, ed25519_pub, status, vk_seal, vk_version, push_token, created_at, last_seen_at)
           values (?, ?, ?, ?, ?, ?, 'active', ?, 1, ?, ?, ?)`,
        ).bind(deviceId, accountId, deviceLabel(c.req.header('user-agent'), d.platform), d.platform, d.boxPublicKey, d.signPublicKey, d.vkSeal, d.pushToken ?? null, now, now),
        c.env.DB.prepare('delete from email_codes where email_hash = ?').bind(emailKey),
      ]);
    } catch {
      // The address was registered between the code and now.
      throw fail(400, 'code_expired');
    }
    return send(c, CreateAccountResponse, { accountId, deviceId }, 201);
  });

  return app;
}
