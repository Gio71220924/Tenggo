// Item sync (milestone 2 criterion 7, decision 25).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ItemConflict, ItemVersionResponse, ItemsResponse } from '@tenggo/core/server';
import { errorOf, harness, parse, rand, signUp, tokenFor, type Harness } from './helpers';

const uuid4 = () => crypto.randomUUID();

async function session(h: Harness, email = 'gio@example.com', ip?: string) {
  const user = await signUp(h, email, ip ? { ip } : {});
  return { user, token: await tokenFor(h, user.deviceId, user.device) };
}

const put = (h: Harness, token: string, id: string, baseVersion: number, extra: Record<string, unknown> = {}) =>
  h.call('PUT', `/v1/items/${id}`, { kind: 'entry', vkVersion: 1, nonce: rand(24), ciphertext: rand(64), baseVersion, ...extra }, { token });
const pull = (h: Harness, token: string, since: number) => h.call('GET', `/v1/items?since=${since}`, undefined, { token }).then((r) => parse(ItemsResponse, r));
const counter = async (accountId: string) => (await env.DB.prepare('select items_version from accounts where id = ?').bind(accountId).first<{ items_version: number }>())?.items_version;

describe('items', () => {
  it('numbers every write with the account counter and pulls changes after a cursor', async () => {
    const h = harness();
    const { user, token } = await session(h);
    const a = uuid4();
    const b = uuid4();
    expect(parse(ItemVersionResponse, await put(h, token, a, 0))).toEqual({ version: 1 });
    expect(parse(ItemVersionResponse, await put(h, token, b, 0, { kind: 'app_list' }))).toEqual({ version: 2 });
    expect(parse(ItemVersionResponse, await put(h, token, a, 1))).toEqual({ version: 3 });
    const all = await pull(h, token, 0);
    expect(all.items.map((i) => [i.id, i.version])).toEqual([
      [b, 2],
      [a, 3],
    ]);
    expect(all).toMatchObject({ cursor: 3, more: false });
    expect((await pull(h, token, 2)).items.map((i) => i.id)).toEqual([a]);
    expect(await pull(h, token, 3)).toEqual({ items: [], cursor: 3, more: false });
    expect(await counter(user.accountId)).toBe(3);
  });

  it('returns 409 with the stored item when baseVersion is stale, and the counter does not move', async () => {
    const h = harness();
    const { user, token } = await session(h);
    const id = uuid4();
    await put(h, token, id, 0);
    await put(h, token, id, 1);
    const stale = await put(h, token, id, 1);
    expect(stale.status).toBe(409);
    expect(parse(ItemConflict, stale)).toMatchObject({ error: 'conflict', current: { id, version: 2, deleted: false } });
    const again = await put(h, token, id, 0);
    expect(parse(ItemConflict, again).current?.version).toBe(2);
    expect(parse(ItemConflict, await put(h, token, uuid4(), 7))).toEqual({ error: 'conflict', current: null });
    expect(await counter(user.accountId)).toBe(2);
  });

  it('lets exactly one of two parallel writes on the same version win', async () => {
    const h = harness();
    const { token } = await session(h);
    const id = uuid4();
    await put(h, token, id, 0);
    const replies = await Promise.all([put(h, token, id, 1), put(h, token, id, 1), put(h, token, id, 1)]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  });

  it('rejects a write under an old vault key, and a change of kind', async () => {
    const h = harness();
    const { user, token } = await session(h);
    const id = uuid4();
    await put(h, token, id, 0);
    expect(parse(ItemConflict, await put(h, token, id, 1, { kind: 'day_off' })).error).toBe('conflict');
    await env.DB.prepare('update accounts set vk_version = 2 where id = ?').bind(user.accountId).run();
    expect(parse(ItemConflict, await put(h, token, id, 1))).toMatchObject({ error: 'vault_rotated', current: { version: 1 } });
    expect(parse(ItemConflict, await put(h, token, uuid4(), 0)).error).toBe('vault_rotated');
  });

  it('turns a delete into a tombstone that the next pull returns', async () => {
    const h = harness();
    const { token } = await session(h);
    const id = uuid4();
    await put(h, token, id, 0);
    expect(parse(ItemConflict, await h.call('DELETE', `/v1/items/${id}?baseVersion=5`, undefined, { token })).error).toBe('conflict');
    expect(parse(ItemVersionResponse, await h.call('DELETE', `/v1/items/${id}?baseVersion=1`, undefined, { token }))).toEqual({ version: 2 });
    const { items } = await pull(h, token, 1);
    expect(items).toEqual([expect.objectContaining({ id, version: 2, deleted: true, nonce: null, ciphertext: null })]);
    expect(parse(ItemConflict, await h.call('DELETE', `/v1/items/${id}?baseVersion=2`, undefined, { token })).current?.deleted).toBe(true);
  });

  it('pages after 500 items', async () => {
    const h = harness();
    const { user, token } = await session(h);
    const rows = Array.from({ length: 502 }, (_, i) =>
      env.DB.prepare(
        `insert into items (account_id, id, kind, vk_version, nonce, ciphertext, version, updated_at, updated_by) values (?, ?, 'entry', 1, ?, ?, ?, 0, ?)`,
      ).bind(user.accountId, uuid4(), rand(24), rand(32), i + 1, user.deviceId),
    );
    await env.DB.batch([...rows, env.DB.prepare('update accounts set items_version = 502 where id = ?').bind(user.accountId)]);
    const first = await pull(h, token, 0);
    expect([first.items.length, first.cursor, first.more]).toEqual([500, 500, true]);
    const second = await pull(h, token, first.cursor);
    expect([second.items.length, second.cursor, second.more]).toEqual([2, 502, false]);
  });

  it('keeps each account’s items to itself', async () => {
    const h = harness();
    const one = await session(h);
    const two = await session(h, 'other@example.com', '198.51.100.9');
    const id = uuid4();
    await put(h, one.token, id, 0);
    expect(parse(ItemVersionResponse, await put(h, two.token, id, 0))).toEqual({ version: 1 });
    expect((await pull(h, two.token, 0)).items).toHaveLength(1);
    expect(errorOf(await h.call('GET', '/v1/items?since=0'))).toEqual({ error: 'unauthorized' });
    expect(errorOf(await put(h, one.token, 'not-a-uuid', 0)).error).toBe('bad_request');
  });
});
