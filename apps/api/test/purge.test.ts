// Daily cleanup (decision 70): removes exactly what has outlived its purpose and keeps everything younger.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { purge, TOMBSTONE_MS } from '../src/purge';

const NOW = Date.UTC(2027, 0, 31, 3);
const DAY = 24 * 60 * 60_000;
const old = NOW - TOMBSTONE_MS - DAY;
const young = NOW - TOMBSTONE_MS + DAY;

const run = (sql: string, ...args: (string | number | null)[]) => env.DB.prepare(sql).bind(...args).run();
const ids = async (table: string, key = 'id') =>
  ((await env.DB.prepare(`select ${key} as k from ${table} order by ${key}`).all<{ k: string }>()).results ?? []).map((r) => r.k);

async function account(id: string, deletedAt: number | null) {
  await run('insert into accounts (id, email_norm, created_at, deleted_at) values (?, ?, ?, ?)', id, deletedAt ? null : `${id}@example.com`, old - DAY, deletedAt);
}
async function device(id: string, accountId: string, status: string, createdAt: number) {
  await run(
    `insert into devices (id, account_id, label, platform, x25519_pub, ed25519_pub, status, created_at) values (?, ?, 'Chrome on Mac', 'web', 'x', 'e', ?, ?)`,
    id,
    accountId,
    status,
    createdAt,
  );
}
async function item(accountId: string, id: string, deleted: 0 | 1, updatedAt: number) {
  await run(
    `insert into items (account_id, id, kind, vk_version, nonce, ciphertext, version, updated_at, updated_by, deleted) values (?, ?, 'entry', 1, ?, ?, 1, ?, 'd', ?)`,
    accountId,
    id,
    deleted ? null : 'n',
    deleted ? null : 'c',
    updatedAt,
    deleted,
  );
}

describe('daily purge', () => {
  it('removes old tombstones and expired rows, and keeps everything younger', async () => {
    await account('gone-old', old);
    await account('gone-young', young);
    await account('live', null);
    await device('dev-gone-old', 'gone-old', 'removed', old);
    await device('dev-gone-young', 'gone-young', 'removed', young);
    await device('dev-live', 'live', 'active', old);
    await device('dev-removed', 'live', 'removed', old);
    await device('req-old', 'live', 'pending', NOW - 2 * DAY);
    await device('req-denied-old', 'live', 'denied', NOW - 2 * DAY);
    await device('req-new', 'live', 'pending', NOW - 60_000);
    await item('gone-old', 'i-gone', 1, old);
    await item('live', 'i-live', 0, old);
    await item('live', 'i-tomb-old', 1, old);
    await item('live', 'i-tomb-young', 1, young);
    await run(`insert into security_events (id, account_id, type, created_at) values ('e-gone', 'gone-old', 'device_request', ?)`, old);
    await run(`insert into security_events (id, account_id, type, created_at) values ('e-live', 'live', 'device_request', ?)`, old);
    await run(`insert into email_codes (email_hash, code_hash, expires_at, sent_at) values ('c-old', 'h', ?, ?)`, NOW - 1, NOW - DAY);
    await run(`insert into email_codes (email_hash, code_hash, expires_at, sent_at) values ('c-new', 'h', ?, ?)`, NOW + 60_000, NOW);
    await run(`insert into auth_attempts (key, window_start, count, locked_until) values ('a-old', ?, 3, null)`, NOW - 2 * DAY);
    await run(`insert into auth_attempts (key, window_start, count, locked_until) values ('a-locked', ?, 9, ?)`, NOW - 2 * DAY, NOW + DAY);
    await run(`insert into auth_attempts (key, window_start, count, locked_until) values ('a-new', ?, 1, null)`, NOW - 60_000);

    await purge(env.DB, NOW);

    expect(await ids('accounts')).toEqual(['gone-young', 'live']);
    expect(await ids('devices')).toEqual(['dev-gone-young', 'dev-live', 'dev-removed', 'req-new']);
    expect(await ids('items')).toEqual(['i-live', 'i-tomb-young']);
    expect(await ids('security_events')).toEqual(['e-live']);
    expect(await ids('email_codes', 'email_hash')).toEqual(['c-new']);
    expect(await ids('auth_attempts', 'key')).toEqual(['a-locked', 'a-new']);
  });
});
