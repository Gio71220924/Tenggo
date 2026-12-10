// The reminder cron (decisions 80 to 82), with a fake clock and a fake push service: due only in the 15 minutes after
// the local time, on a chosen day, once per day, not after an entry that day; gone endpoints are dropped.
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onCron } from '../src/index';

const DAY = 24 * 60 * 60_000;
/** Monday 8 Feb 2027, 10:05 UTC = 17:05 in Jakarta (UTC+7). */
const MONDAY_1705_WIB = Date.UTC(2027, 1, 8, 10, 5);
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/cron-test';

let sent: { url: string; init: RequestInit }[] = [];
let reply = 201;
const fakePush = async (url: string, init: RequestInit) => {
  sent.push({ url, init });
  return new Response(null, { status: reply });
};

const run = (sql: string, ...args: (string | number | null)[]) => env.DB.prepare(sql).bind(...args).run();
const reminder = async () => (await env.DB.prepare('select last_sent from reminders').first<{ last_sent: string | null }>()) ?? null;

async function seed({ days = 31, status = 'active', time = '17:00' } = {}) {
  await run(`insert into accounts (id, email_norm, created_at) values ('acc', 'gio@example.com', 0)`);
  await run(`insert into devices (id, account_id, label, platform, x25519_pub, ed25519_pub, status, created_at) values ('dev', 'acc', 'Chrome on Mac', 'web', 'x', 'e', ?, 0)`, status);
  await run(
    `insert into reminders (device_id, account_id, endpoint, time, days, time_zone, created_at) values ('dev', 'acc', ?, ?, ?, 'Asia/Jakarta', 0)`,
    ENDPOINT,
    time,
    days,
  );
}

beforeEach(() => {
  sent = [];
  reply = 201;
});

describe('reminder cron', () => {
  it('follows no redirect, and one bad row does not stop the others (decision 94)', async () => {
    await seed();
    await run(`insert into devices (id, account_id, label, platform, x25519_pub, ed25519_pub, status, created_at) values ('bad', 'acc', 'l', 'web', 'x', 'e', 'active', 0)`);
    await run(`insert into reminders (device_id, account_id, endpoint, time, days, time_zone, created_at) values ('bad', 'acc', ?, '17:00', 127, 'Not/AZone', 0)`, `${ENDPOINT}-bad`);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await onCron(env, MONDAY_1705_WIB, fakePush);
    const logged = errors.mock.calls;
    errors.mockRestore();
    expect(sent.map((s) => [s.url, s.init.redirect])).toEqual([[ENDPOINT, 'manual']]);
    expect(logged).toEqual([['Reminder failed:', 'RangeError']]);
  });

  it('sends a signed, empty push once in the 15 minutes after the local time', async () => {
    await seed();
    await onCron(env, MONDAY_1705_WIB, fakePush);
    expect(sent).toHaveLength(1);
    const { url, init } = sent[0] ?? { url: '', init: {} };
    expect(url).toBe(ENDPOINT);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    expect(headers.TTL).toBe('3600');
    expect((await reminder())?.last_sent).toBe('2027-02-08');

    await onCron(env, MONDAY_1705_WIB + 5 * 60_000, fakePush);
    expect(sent).toHaveLength(1);
  });

  it('waits for the time and lets the window pass', async () => {
    await seed();
    await onCron(env, MONDAY_1705_WIB - 10 * 60_000, fakePush);
    await onCron(env, MONDAY_1705_WIB + 15 * 60_000, fakePush);
    expect(sent).toHaveLength(0);
  });

  it('skips days that are not chosen', async () => {
    await seed({ days: 31 });
    await onCron(env, MONDAY_1705_WIB + 5 * DAY, fakePush);
    expect(sent).toHaveLength(0);
  });

  it('skips a day that already has an entry, and counts only today', async () => {
    await seed();
    await run(`insert into items (account_id, id, kind, vk_version, nonce, ciphertext, version, updated_at, updated_by) values ('acc', 'old', 'entry', 1, 'n', 'c', 1, ?, 'dev')`, MONDAY_1705_WIB - DAY);
    await run(`insert into items (account_id, id, kind, vk_version, nonce, ciphertext, version, updated_at, updated_by) values ('acc', 'app', 'app_list', 1, 'n', 'c', 2, ?, 'dev')`, MONDAY_1705_WIB - 60_000);
    await onCron(env, MONDAY_1705_WIB, fakePush);
    expect(sent).toHaveLength(1);

    await run(`update reminders set last_sent = null`);
    await run(`insert into items (account_id, id, kind, vk_version, nonce, ciphertext, version, updated_at, updated_by) values ('acc', 'today', 'entry', 1, 'n', 'c', 3, ?, 'dev')`, MONDAY_1705_WIB - 60 * 60_000);
    await onCron(env, MONDAY_1705_WIB, fakePush);
    expect(sent).toHaveLength(1);
    expect((await reminder())?.last_sent).toBe('2027-02-08');
  });

  it('drops a subscription the push service reports gone, and ignores removed devices', async () => {
    await seed();
    reply = 410;
    await onCron(env, MONDAY_1705_WIB, fakePush);
    expect(await reminder()).toBeNull();

    sent = [];
    await run(`update devices set status = 'removed'`);
    await run(`insert into reminders (device_id, account_id, endpoint, time, days, time_zone, created_at) values ('dev', 'acc', ?, '17:00', 31, 'Asia/Jakarta', 0)`, ENDPOINT);
    await onCron(env, MONDAY_1705_WIB, fakePush);
    expect(sent).toHaveLength(0);
  });
});
