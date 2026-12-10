// Prelogin, email codes and account creation.
import { Hono } from 'hono';
import {
  ACCESS_TOKEN_SECONDS,
  ChallengeResponse,
  CreateAccountRequest,
  CreateAccountResponse,
  EmailCodeRequest,
  LoginRequest,
  LoginResponse,
  Ok,
  PreloginRequest,
  PreloginResponse,
  TokenRequest,
  TokenResponse,
  base64UrlNoPad,
  checkAuthKey,
  checkLoginSignature,
  constantTimeEqual,
  emailCodeDigest,
  fakeKdfSalt,
  fakeRecoverySalt,
  fromBase64Url,
  normalizeEmail,
  randomBytes,
  signAccessToken,
} from '@tenggo/core/server';
import en from '../../../docs/strings/en.json';
import { securityEmail } from './alerts';
import { clientNetwork, fail, hashKey, readJson, seconds, secret, send, type AppEnv, type Deps } from './http';
import { claimAll, limitedCheck, releaseAll, rules, take } from './limits';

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
    const emailKey = await hashKey(c.env, email);
    const claims = await claimAll(
      c.env.DB,
      [
        [`code:e:${emailKey}`, rules.codeEmail],
        [`code:ip:${await hashKey(c.env, clientNetwork(c))}`, rules.codeIp],
      ],
      now,
    );
    let sent = false;
    try {
      const last = await c.env.DB.prepare('select sent_at from email_codes where email_hash = ?').bind(emailKey).first<{ sent_at: number }>();
      if (last && now - last.sent_at < RESEND_AFTER) throw fail(429, 'rate_limited', { retryAfter: Math.ceil((last.sent_at + RESEND_AFTER - now) / 1000) });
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
      sent = true;
    } finally {
      await releaseAll(c.env.DB, claims, now, sent);
    }
    return send(c, Ok, { ok: true });
  });

  app.post('/v1/accounts', async (c) => {
    const body = await readJson(c, CreateAccountRequest);
    const email = normalizeEmail(body.email);
    const now = deps.now();
    const emailKey = await hashKey(c.env, email);
    // Spend one try atomically before comparing, so parallel guesses cannot get past the 5 tries.
    const row = await c.env.DB.prepare(
      'update email_codes set tries = tries + 1 where email_hash = ? and tries < ? and expires_at > ? returning code_hash, tries',
    )
      .bind(emailKey, CODE_TRIES, now)
      .first<{ code_hash: string; tries: number }>();
    if (!row) throw fail(400, 'code_expired');
    const given = await emailCodeDigest(secret(c.env.EMAIL_CODE_SECRET), email, body.code);
    if (!constantTimeEqual(given, fromBase64Url(row.code_hash))) {
      const triesLeft = CODE_TRIES - row.tries;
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

  // Decision 28: always registers a new pending device. Unknown emails do the same work and fail the same way.
  app.post('/v1/auth/login', async (c) => {
    const body = await readJson(c, LoginRequest);
    const email = normalizeEmail(body.email);
    const now = deps.now();
    let account = null as { id: string; auth_hash: string } | null;
    const ok = await limitedCheck(
      c,
      now,
      'login',
      email,
      async () => {
        account = await c.env.DB.prepare('select id, auth_hash from accounts where email_norm = ? and deleted_at is null')
          .bind(email)
          .first<{ id: string; auth_hash: string }>();
        return (await checkAuthKey(fromBase64Url(body.authKey), account ? fromBase64Url(account.auth_hash) : NO_HASH)) && account !== null;
      },
      true,
    );
    if (!ok || !account) throw fail(401, 'unauthorized');

    const deviceId = crypto.randomUUID();
    const d = body.device;
    await c.env.DB.batch([
      // At most 3 live requests per account (decision 91): a 4th denies the oldest.
      c.env.DB.prepare(
        `update devices set status = 'denied', expires_at = null where id in (
           select id from devices where account_id = ? and status = 'pending' and expires_at > ? order by created_at desc, rowid desc limit -1 offset 2)`,
      ).bind(account.id, now),
      c.env.DB.prepare(
        `insert into devices (id, account_id, label, platform, x25519_pub, ed25519_pub, status, push_token, created_at, expires_at)
         values (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      ).bind(deviceId, account.id, deviceLabel(c.req.header('user-agent'), d.platform), d.platform, d.boxPublicKey, d.signPublicKey, d.pushToken ?? null, now, now + PENDING_TTL),
      securityEvent(c.env.DB, account.id, 'device_request', deviceId, now),
    ]);
    if (await take(c.env.DB, `alert:nd:${await hashKey(c.env, account.id)}`, rules.newDeviceEmail, now)) {
      await securityEmail(c, deps, email, 'newDevice', deviceLabel(c.req.header('user-agent'), d.platform));
    }
    return send(c, LoginResponse, { deviceId, expiresAt: seconds(now + PENDING_TTL) }, 201);
  });

  // Decision 21: { deviceId } gets a challenge; { deviceId, challenge, signature } gets an access token.
  app.post('/v1/auth/token', async (c) => {
    const body = await readJson(c, TokenRequest);
    const now = deps.now();
    const device = await c.env.DB.prepare(
      `select d.account_id, d.status, d.ed25519_pub, d.challenge, d.challenge_expires_at, a.deleted_at
       from devices d join accounts a on a.id = d.account_id where d.id = ?`,
    )
      .bind(body.deviceId)
      .first<{ account_id: string; status: string; ed25519_pub: string; challenge: string | null; challenge_expires_at: number | null; deleted_at: number | null }>();
    if (!device) throw fail(401, 'unauthorized');
    if (device.status === 'removed' || device.deleted_at !== null) throw fail(401, 'device_removed');
    if (device.status !== 'active') throw fail(401, 'unauthorized');

    if (!('signature' in body)) {
      const challenge = base64UrlNoPad(randomBytes(32));
      await c.env.DB.prepare('update devices set challenge = ?, challenge_expires_at = ? where id = ?').bind(challenge, now + CHALLENGE_TTL, body.deviceId).run();
      return send(c, ChallengeResponse, { challenge, expiresAt: seconds(now + CHALLENGE_TTL) });
    }

    const fresh = device.challenge === body.challenge && (device.challenge_expires_at ?? 0) > now;
    const signed = await checkLoginSignature(fromBase64Url(device.ed25519_pub), body.deviceId, fromBase64Url(body.challenge), fromBase64Url(body.signature));
    if (!fresh || !signed) throw fail(401, 'unauthorized');
    // One use: only the request that clears this exact challenge gets a token.
    const used = await c.env.DB.prepare(
      `update devices set challenge = null, challenge_expires_at = null, last_seen_at = ?, push_token = coalesce(?, push_token)
       where id = ? and challenge = ?`,
    )
      .bind(now, body.pushToken ?? null, body.deviceId, body.challenge)
      .run();
    if (used.meta.changes !== 1) throw fail(401, 'unauthorized');
    const expiresAt = seconds(now) + ACCESS_TOKEN_SECONDS;
    const accessToken = await signAccessToken(secret(c.env.ACCESS_TOKEN_SECRET), { deviceId: body.deviceId, accountId: device.account_id, expiresAt });
    return send(c, TokenResponse, { accessToken, expiresAt });
  });

  return app;
}

/** Compared against when the email is unknown, so both paths hash and compare. */
const NO_HASH = new Uint8Array(32);
const PENDING_TTL = 5 * MINUTE;
const CHALLENGE_TTL = MINUTE;

export const securityEvent = (db: D1Database, accountId: string, type: string, deviceId: string | null, now: number) =>
  db.prepare('insert into security_events (id, account_id, type, device_id, created_at) values (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), accountId, type, deviceId, now);
