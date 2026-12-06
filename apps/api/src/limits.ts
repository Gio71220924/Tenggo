// Rate limits in auth_attempts (spec "Account and authentication", decision 29).
import { fail } from './http';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

interface Rule {
  windowMs: number;
  /** When to lock after this hit, or null to stay open. */
  lockUntil: (count: number, windowStart: number, now: number) => number | null;
}

export const rules = {
  /** 3 wrong tries per email, then a 1-minute wait that doubles with each further failure. */
  loginEmail: { windowMs: 24 * HOUR, lockUntil: (n, _w, now) => (n >= 3 ? now + MINUTE * 2 ** (n - 3) : null) },
  /** 20 failures per IP per hour, then a 1-hour wait. */
  loginIp: { windowMs: HOUR, lockUntil: (n, _w, now) => (n >= 20 ? now + HOUR : null) },
  /** 5 code emails per address per hour. */
  codeEmail: { windowMs: HOUR, lockUntil: (n, w) => (n >= 5 ? w + HOUR : null) },
  /** 20 code emails per IP per hour. */
  codeIp: { windowMs: HOUR, lockUntil: (n, w) => (n >= 20 ? w + HOUR : null) },
} satisfies Record<string, Rule>;

interface Row {
  window_start: number;
  count: number;
  locked_until: number | null;
}

/** Throws 429 with `retryAfter` (seconds) while any of the keys is locked. */
export async function assertOpen(db: D1Database, keys: string[], now: number): Promise<void> {
  for (const key of keys) {
    const row = await db.prepare('select locked_until from auth_attempts where key = ?').bind(key).first<Pick<Row, 'locked_until'>>();
    if (row?.locked_until && row.locked_until > now) throw fail(429, 'rate_limited', { retryAfter: Math.ceil((row.locked_until - now) / 1000) });
  }
}

/** Counts one hit (a failure, or a code sent) against `key`. */
export async function hit(db: D1Database, key: string, rule: Rule, now: number): Promise<void> {
  const row = await db.prepare('select window_start, count, locked_until from auth_attempts where key = ?').bind(key).first<Row>();
  const fresh = !row || now - row.window_start >= rule.windowMs;
  const windowStart = fresh ? now : row.window_start;
  const count = fresh ? 1 : row.count + 1;
  await db
    .prepare(
      `insert into auth_attempts (key, window_start, count, locked_until) values (?1, ?2, ?3, ?4)
       on conflict (key) do update set window_start = ?2, count = ?3, locked_until = ?4`,
    )
    .bind(key, windowStart, count, rule.lockUntil(count, windowStart, now))
    .run();
}

export const clear = (db: D1Database, key: string) => db.prepare('delete from auth_attempts where key = ?').bind(key).run();
