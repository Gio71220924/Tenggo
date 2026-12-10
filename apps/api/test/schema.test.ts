// D1 schema from migrations/ (decisions 24 to 26).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const columns = async (table: string) =>
  (await env.DB.prepare(`select name, "notnull" as nn, pk from pragma_table_info(?)`).bind(table).all<{ name: string; nn: number; pk: number }>()).results;

describe('schema', () => {
  it('has the five spec tables plus email_codes and reminders', async () => {
    const { results } = await env.DB.prepare(`select name from sqlite_master where type = 'table' and name not like '\\_%' escape '\\' and name not like 'sqlite\\_%' escape '\\' and name != 'd1_migrations' order by name`).all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(['accounts', 'auth_attempts', 'devices', 'email_codes', 'items', 'reminders', 'security_events']);
  });

  it('keeps a sync counter on accounts and a challenge on devices', async () => {
    expect((await columns('accounts')).map((c) => c.name)).toContain('items_version');
    expect((await columns('devices')).map((c) => c.name)).toEqual(expect.arrayContaining(['challenge', 'challenge_expires_at', 'expires_at', 'vk_seal']));
  });

  it('indexes items for the reminder cron (decision 94)', async () => {
    const { results } = await env.DB.prepare(`select name from pragma_index_list('items')`).all<{ name: string }>();
    expect(results.map((r) => r.name)).toContain('items_account_kind_updated');
  });

  it('scopes item ids to their account', async () => {
    const pk = (await columns('items')).filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
    expect(pk.map((c) => c.name)).toEqual(['account_id', 'id']);
  });

  it('rejects values outside the allowed sets', async () => {
    await env.DB.prepare(`insert into accounts (id, email_norm, created_at) values ('a', 'a@x.io', 0)`).run();
    const device = (platform: string, status: string) =>
      env.DB.prepare(`insert into devices (id, account_id, label, platform, x25519_pub, ed25519_pub, status, created_at) values (?, 'a', 'l', ?, 'x', 'e', ?, 0)`)
        .bind(crypto.randomUUID(), platform, status)
        .run();
    await expect(device('web', 'pending')).resolves.toBeTruthy();
    await expect(device('android', 'pending')).rejects.toThrow();
    await expect(device('web', 'gone')).rejects.toThrow();
    await expect(
      env.DB.prepare(`insert into items (account_id, id, kind, vk_version, version, updated_at, updated_by) values ('a', 'i', 'note', 1, 1, 0, 'd')`).run(),
    ).rejects.toThrow();
  });

  it('keeps email addresses unique, but allows many deleted accounts', async () => {
    await env.DB.prepare(`insert into accounts (id, email_norm, created_at) values ('b1', 'b@x.io', 0)`).run();
    await expect(env.DB.prepare(`insert into accounts (id, email_norm, created_at) values ('b2', 'b@x.io', 0)`).run()).rejects.toThrow();
    await env.DB.prepare(`insert into accounts (id, email_norm, created_at, deleted_at) values ('c1', null, 0, 1), ('c2', null, 0, 1)`).run();
  });
});
