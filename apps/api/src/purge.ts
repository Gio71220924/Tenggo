// Daily cleanup (decision 70): only what has outlived its purpose. Account tombstones and item tombstones stay
// 30 days, so a device that was away that long still learns to wipe or delete (spec "Sync and conflicts").
import { rules } from './limits';

const DAY = 24 * 60 * 60_000;
export const TOMBSTONE_MS = 30 * DAY;
/** Rate-limit rows are only useful inside their window; the longest window is the one to wait out. */
const LONGEST_WINDOW = Math.max(...Object.values(rules).map((r) => r.windowMs));

export async function purge(db: D1Database, now: number) {
  const cutoff = now - TOMBSTONE_MS;
  const gone = 'select id from accounts where deleted_at is not null and deleted_at < ?';
  await db.batch([
    db.prepare(`delete from reminders where account_id in (${gone})`).bind(cutoff),
    db.prepare(`delete from devices where account_id in (${gone})`).bind(cutoff),
    db.prepare(`delete from items where account_id in (${gone})`).bind(cutoff),
    db.prepare(`delete from security_events where account_id in (${gone})`).bind(cutoff),
    db.prepare('delete from accounts where deleted_at is not null and deleted_at < ?').bind(cutoff),
    db.prepare('delete from items where deleted = 1 and updated_at < ?').bind(cutoff),
    db.prepare('delete from email_codes where expires_at < ?').bind(now),
    db.prepare('delete from auth_attempts where window_start < ? and (locked_until is null or locked_until <= ?)').bind(now - LONGEST_WINDOW, now),
    // A day after the request: the waiting device has long stopped asking, so a denied or expired row has no reader.
    db.prepare(`delete from devices where status in ('pending', 'denied') and created_at < ?`).bind(now - DAY),
  ]);
}
