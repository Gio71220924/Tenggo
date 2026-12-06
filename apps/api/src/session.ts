// "Session" in the spec: a valid access token from an active device. A removed device gets 401 forever.
import type { MiddlewareHandler } from 'hono';
import { readAccessToken } from '@tenggo/core/server';
import { fail, seconds, secret, type AppEnv, type Deps } from './http';

export const requireSession =
  (deps: Deps): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const claims = token ? await readAccessToken(secret(c.env.ACCESS_TOKEN_SECRET), token, seconds(deps.now())) : null;
    if (!claims) throw fail(401, 'unauthorized');
    const row = await c.env.DB.prepare(
      'select d.status, a.deleted_at from devices d join accounts a on a.id = d.account_id where d.id = ? and d.account_id = ?',
    )
      .bind(claims.deviceId, claims.accountId)
      .first<{ status: string; deleted_at: number | null }>();
    // A device that is gone or removed, or whose account was deleted, is told so and wipes its local data.
    if (!row || row.status === 'removed' || row.deleted_at !== null) throw fail(401, 'device_removed');
    if (row.status !== 'active') throw fail(401, 'unauthorized');
    c.set('session', { deviceId: claims.deviceId, accountId: claims.accountId });
    await next();
  };
