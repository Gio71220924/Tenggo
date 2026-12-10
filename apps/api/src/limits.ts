// Rate limits in auth_attempts (spec "Account and authentication", decision 29).
// Each key allows one attempt at a time: an attempt claims the key atomically before anything is checked,
// so parallel requests cannot all slip past the limit before the first failure is counted.
import type { Context } from 'hono';
import { HttpError, clientNetwork, fail, hashKey, type AppEnv } from './http';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How long a claim holds a key if the Worker dies before releasing it. */
const LEASE_MS = 10_000;

export interface Rule {
  windowMs: number;
  /** When to lock after this many counted hits, or null to stay open. */
  lockUntil: (count: number, windowStart: number, now: number) => number | null;
}

export const rules = {
  /** 3 wrong tries per email on one network, then a 1-minute wait that doubles up to 60 minutes (decision 91). */
  loginPair: { windowMs: DAY, lockUntil: (n, _w, now) => (n >= 3 ? now + Math.min(HOUR, MINUTE * 2 ** (n - 3)) : null) },
  /** The ceiling across networks: 20 failures per email a day, then 60 minutes. */
  loginEmail: { windowMs: DAY, lockUntil: (n, _w, now) => (n >= 20 ? now + HOUR : null) },
  /** 5 successful logins per hour, per email and per network. */
  loginOk: { windowMs: HOUR, lockUntil: (n, w) => (n >= 5 ? w + HOUR : null) },
  /** One "new device" email per account per 15 minutes. */
  newDeviceEmail: { windowMs: 15 * MINUTE, lockUntil: (n, w) => (n >= 1 ? w + 15 * MINUTE : null) },
  /** 20 failures per IP per hour, then a 1-hour wait. */
  loginIp: { windowMs: HOUR, lockUntil: (n, _w, now) => (n >= 20 ? now + HOUR : null) },
  /** 5 code emails per address per hour. */
  codeEmail: { windowMs: HOUR, lockUntil: (n, w) => (n >= 5 ? w + HOUR : null) },
  /** 20 code emails per IP per hour. */
  codeIp: { windowMs: HOUR, lockUntil: (n, w) => (n >= 20 ? w + HOUR : null) },
} satisfies Record<string, Rule>;

export interface Claim {
  key: string;
  rule: Rule;
  count: number;
  windowStart: number;
}

/** Claims one key, or throws 429 while it is locked or another attempt holds it. */
async function claim(db: D1Database, key: string, rule: Rule, now: number): Promise<Claim> {
  const row = await db
    .prepare(
      `insert into auth_attempts (key, window_start, count, locked_until) values (?1, ?2, 0, ?4)
       on conflict (key) do update set
         locked_until = ?4,
         window_start = case when ?2 - window_start >= ?3 then ?2 else window_start end,
         count = case when ?2 - window_start >= ?3 then 0 else count end
       where auth_attempts.locked_until is null or auth_attempts.locked_until <= ?2
       returning count, window_start`,
    )
    .bind(key, now, rule.windowMs, now + LEASE_MS)
    .first<{ count: number; window_start: number }>();
  if (!row) {
    const held = await db.prepare('select locked_until from auth_attempts where key = ?').bind(key).first<{ locked_until: number | null }>();
    throw fail(429, 'rate_limited', { retryAfter: Math.max(1, Math.ceil(((held?.locked_until ?? now) - now) / 1000)) });
  }
  return { key, rule, count: row.count, windowStart: row.window_start };
}

/**
 * Ends an attempt. A counted one adds a hit and may lock the key; otherwise the key is just freed. The hit is an
 * atomic increment (decision 91), so it counts even if the lease ran out and another attempt claimed the key.
 */
export async function release(db: D1Database, c: Claim, now: number, counted: boolean): Promise<void> {
  if (!counted) {
    await db.prepare('update auth_attempts set locked_until = null where key = ?').bind(c.key).run();
    return;
  }
  const row = await db.prepare('update auth_attempts set count = count + 1 where key = ? returning count').bind(c.key).first<{ count: number }>();
  await db.prepare('update auth_attempts set locked_until = ? where key = ?').bind(c.rule.lockUntil(row?.count ?? c.count + 1, c.windowStart, now), c.key).run();
}

/** Claims every key, or none: a failed claim frees the ones already taken. */
export async function claimAll(db: D1Database, wanted: [string, Rule][], now: number): Promise<Claim[]> {
  const claims: Claim[] = [];
  try {
    for (const [key, rule] of wanted) claims.push(await claim(db, key, rule, now));
    return claims;
  } catch (err) {
    await releaseAll(db, claims, now, false);
    throw err;
  }
}

export async function releaseAll(db: D1Database, claims: Claim[], now: number, counted: boolean): Promise<void> {
  for (const c of claims) await release(db, c, now, counted);
}

/** After a right passphrase: the email starts counting from zero. */
export const clear = (db: D1Database, key: string) => db.prepare('delete from auth_attempts where key = ?').bind(key).run();

/**
 * Runs `check` (true for the right key) under the failure limits for `purpose`: per subject on this network, per
 * subject, and per network. A wrong key counts on all three; a right one clears the subject's count on this network.
 * With `countSuccess`, right keys are limited too, per subject and per network (decision 91).
 */
export async function limitedCheck(c: Context<AppEnv>, now: number, purpose: string, subject: string, check: () => Promise<boolean>, countSuccess = false) {
  const network = clientNetwork(c);
  const [pair, one, net] = await Promise.all([hashKey(c.env, `${subject}|${network}`), hashKey(c.env, subject), hashKey(c.env, network)]);
  const failures: [string, Rule][] = [
    [`${purpose}:en:${pair}`, rules.loginPair],
    [`${purpose}:e:${one}`, rules.loginEmail],
    [`${purpose}:ip:${net}`, rules.loginIp],
  ];
  const successes: [string, Rule][] = countSuccess
    ? [
        [`${purpose}-ok:e:${one}`, rules.loginOk],
        [`${purpose}-ok:ip:${net}`, rules.loginOk],
      ]
    : [];
  const claims = await claimAll(c.env.DB, [...failures, ...successes], now);
  const [pairClaim, ...others] = claims.slice(0, failures.length);
  const okClaims = claims.slice(failures.length);
  let ok = false;
  try {
    ok = await check();
  } finally {
    if (ok) {
      if (pairClaim) await clear(c.env.DB, pairClaim.key);
      await releaseAll(c.env.DB, others, now, false);
      await releaseAll(c.env.DB, okClaims, now, true);
    } else {
      await releaseAll(c.env.DB, claims.slice(0, failures.length), now, true);
      await releaseAll(c.env.DB, okClaims, now, false);
    }
  }
  return ok;
}

/** Counts one use of `key`; false while it is locked or held (one new-device email per 15 minutes). */
export async function take(db: D1Database, key: string, rule: Rule, now: number): Promise<boolean> {
  try {
    await release(db, await claim(db, key, rule, now), now, true);
    return true;
  } catch (err) {
    if (err instanceof HttpError && err.status === 429) return false;
    throw err;
  }
}
