// Item sync (spec "Sync and conflicts", decision 25). Every write and its counter bump run in one D1 batch
// (a transaction), with the conditions inside the SQL, so two writers can never both pass.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { DeleteItemQuery, ItemConflict, ItemVersionResponse, ItemsQuery, ItemsResponse, PutItemRequest, type ItemRecordBody } from '@tenggo/core/server';
import { fail, readJson, readQuery, seconds, send, type AppEnv, type Deps } from './http';
import { requireSession } from './session';

const PAGE = 500;

interface ItemRow {
  id: string;
  kind: 'entry' | 'app_list' | 'day_off';
  vk_version: number;
  nonce: string | null;
  ciphertext: string | null;
  version: number;
  updated_at: number;
  deleted: number;
}

const toRecord = (r: ItemRow): ItemRecordBody => ({
  id: r.id,
  kind: r.kind,
  vkVersion: r.vk_version,
  nonce: r.deleted ? null : r.nonce,
  ciphertext: r.deleted ? null : r.ciphertext,
  version: r.version,
  updatedAt: seconds(r.updated_at),
  deleted: r.deleted === 1,
});

const itemIdParam = (c: Context<AppEnv>) => {
  const id = z.uuidv4().safeParse(c.req.param('id'));
  if (!id.success) throw fail(400, 'bad_request');
  return id.data;
};

/** Raises the account's counter only if the write before it gave the item the next number. */
const bump = (db: D1Database, accountId: string, id: string) =>
  db
    .prepare(
      `update accounts set items_version = items_version + 1
       where id = ?1 and (select version from items where account_id = ?1 and id = ?2) = items_version + 1
       returning items_version`,
    )
    .bind(accountId, id);

/** The 409 answer: the stored item, so the client can merge, or `vault_rotated` after a rotation. */
async function conflict(c: Context<AppEnv>, accountId: string, id: string, vkVersion?: number) {
  const [current, account] = await Promise.all([
    c.env.DB.prepare('select * from items where account_id = ? and id = ?').bind(accountId, id).first<ItemRow>(),
    c.env.DB.prepare('select vk_version from accounts where id = ?').bind(accountId).first<{ vk_version: number }>(),
  ]);
  const error = vkVersion !== undefined && account && account.vk_version !== vkVersion ? 'vault_rotated' : 'conflict';
  return send(c, ItemConflict, { error, current: current ? toRecord(current) : null }, 409);
}

export function itemRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  app.use('/v1/items/*', requireSession(deps));
  app.use('/v1/items', requireSession(deps));

  app.get('/v1/items', async (c) => {
    const { accountId } = c.get('session');
    const { since } = readQuery(c, ItemsQuery);
    const [rows, account] = await c.env.DB.batch<ItemRow & { items_version: number }>([
      c.env.DB.prepare('select * from items where account_id = ? and version > ? order by version limit ?').bind(accountId, since, PAGE + 1),
      c.env.DB.prepare('select items_version from accounts where id = ?').bind(accountId),
    ]);
    const page = (rows?.results ?? []).slice(0, PAGE);
    const more = (rows?.results.length ?? 0) > PAGE;
    const cursor = more ? (page.at(-1)?.version ?? since) : Math.max(since, account?.results[0]?.items_version ?? 0);
    return send(c, ItemsResponse, { items: page.map(toRecord), cursor, more });
  });

  // baseVersion 0 creates; otherwise it must match. The vault key version must be the account's current one.
  app.put('/v1/items/:id', async (c) => {
    const id = itemIdParam(c);
    const { accountId, deviceId } = c.get('session');
    const b = await readJson(c, PutItemRequest);
    const now = deps.now();
    const write =
      b.baseVersion === 0
        ? c.env.DB.prepare(
            `insert into items (account_id, id, kind, vk_version, nonce, ciphertext, version, updated_at, updated_by, deleted)
             select ?1, ?2, ?3, ?4, ?5, ?6, a.items_version + 1, ?7, ?8, 0 from accounts a where a.id = ?1 and a.vk_version = ?4
             on conflict (account_id, id) do nothing`,
          ).bind(accountId, id, b.kind, b.vkVersion, b.nonce, b.ciphertext, now, deviceId)
        : c.env.DB.prepare(
            `update items set vk_version = ?4, nonce = ?5, ciphertext = ?6, deleted = 0, updated_at = ?7, updated_by = ?8,
               version = (select items_version + 1 from accounts where id = ?1)
             where account_id = ?1 and id = ?2 and kind = ?3 and version = ?9 and ?4 = (select vk_version from accounts where id = ?1)`,
          ).bind(accountId, id, b.kind, b.vkVersion, b.nonce, b.ciphertext, now, deviceId, b.baseVersion);
    const [written, bumped] = await c.env.DB.batch<{ items_version: number }>([write, bump(c.env.DB, accountId, id)]);
    const version = bumped?.results[0]?.items_version;
    if (written?.meta.changes !== 1 || version === undefined) return conflict(c, accountId, id, b.vkVersion);
    return send(c, ItemVersionResponse, { version });
  });

  app.delete('/v1/items/:id', async (c) => {
    const id = itemIdParam(c);
    const { accountId, deviceId } = c.get('session');
    const { baseVersion } = readQuery(c, DeleteItemQuery);
    const [written, bumped] = await c.env.DB.batch<{ items_version: number }>([
      c.env.DB.prepare(
        `update items set deleted = 1, nonce = null, ciphertext = null, updated_at = ?3, updated_by = ?4,
           version = (select items_version + 1 from accounts where id = ?1)
         where account_id = ?1 and id = ?2 and version = ?5 and deleted = 0`,
      ).bind(accountId, id, deps.now(), deviceId, baseVersion),
      bump(c.env.DB, accountId, id),
    ]);
    const version = bumped?.results[0]?.items_version;
    if (written?.meta.changes !== 1 || version === undefined) return conflict(c, accountId, id);
    return send(c, ItemVersionResponse, { version });
  });

  return app;
}
