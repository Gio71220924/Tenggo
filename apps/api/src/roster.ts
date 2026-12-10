// The device roster's storage (decision 95). The server can't read or check its MAC; it only keeps each change to the
// stored version + 1 under the current key version, so two devices can't overwrite each other's change.
import { Hono } from 'hono';
import { PutRosterRequest, RosterResponse, type RosterBody } from '@tenggo/core/server';
import type { z } from 'zod';
import { fail, readJson, send, type AppEnv, type Deps } from './http';
import { requireSession } from './session';

type Roster = z.infer<typeof RosterBody>;

/**
 * Stores `roster` if its version is the stored one + 1 and its key version the account's. Otherwise it writes NULL
 * into the NOT NULL `vk_version`, so the batch it is part of fails and D1 rolls every statement back.
 */
export const rosterUpdate = (db: D1Database, accountId: string, roster: Roster) =>
  db
    .prepare(
      `update accounts set roster = ?1, roster_version = ?2,
         vk_version = case when roster_version = ?2 - 1 and vk_version = ?3 then vk_version else null end
       where id = ?4 and deleted_at is null`,
    )
    .bind(JSON.stringify(roster), roster.version, roster.vkVersion, accountId);

export function rosterRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  const session = requireSession(deps);

  app.get('/v1/roster', session, async (c) => {
    const row = await c.env.DB.prepare('select roster from accounts where id = ?').bind(c.get('session').accountId).first<{ roster: string | null }>();
    return send(c, RosterResponse, { roster: row?.roster ? (JSON.parse(row.roster) as Roster) : null });
  });

  // First roster (setup, recovery, decision 96) or a change outside approve, remove and rotate.
  app.put('/v1/roster', session, async (c) => {
    const { roster } = await readJson(c, PutRosterRequest);
    try {
      await c.env.DB.batch([rosterUpdate(c.env.DB, c.get('session').accountId, roster)]);
    } catch {
      throw fail(409, 'conflict');
    }
    return send(c, RosterResponse, { roster });
  });

  return app;
}
