// Devices: list, approval status, approve, deny, remove (spec "Device approval", decisions 22 and 27).
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  ApproveRequest,
  DevicesResponse,
  Ok,
  RemoveDeviceQuery,
  RemoveDeviceRequest,
  StatusQuery,
  StatusResponse,
  checkApprovalSignature,
  checkStatusSignature,
  fromBase64Url,
} from '@tenggo/core/server';
import { checkLimited } from './account';
import { securityEmail } from './alerts';
import { rosterUpdate } from './roster';
import { securityEvent } from './auth';
import { fail, readJson, readQuery, seconds, send, type AppEnv, type Deps } from './http';
import { requireSession } from './session';

const STATUS_SKEW_SECONDS = 60;

const deviceIdParam = (c: Context<AppEnv>) => {
  const id = z.uuid().safeParse(c.req.param('id'));
  if (!id.success) throw fail(400, 'bad_request');
  return id.data;
};

interface DeviceRow {
  id: string;
  account_id: string;
  label: string;
  platform: 'ios' | 'web';
  status: 'pending' | 'active' | 'denied' | 'removed';
  x25519_pub: string;
  ed25519_pub: string;
  vk_seal: string | null;
  vk_version: number | null;
  created_at: number;
  last_seen_at: number | null;
  expires_at: number | null;
}

const ownDevice = (db: D1Database, accountId: string, id: string) =>
  db.prepare('select * from devices where id = ? and account_id = ?').bind(id, accountId).first<DeviceRow>();

export function deviceRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  const session = requireSession(deps);

  app.get('/v1/devices', session, async (c) => {
    const { accountId, deviceId } = c.get('session');
    const { results } = await c.env.DB.prepare(
      `select * from devices where account_id = ? and (status = 'active' or (status = 'pending' and expires_at > ?)) order by created_at`,
    )
      .bind(accountId, deps.now())
      .all<DeviceRow>();
    return send(c, DevicesResponse, {
      devices: results.map((d) => ({
        id: d.id,
        label: d.label,
        platform: d.platform,
        status: d.status === 'active' ? ('active' as const) : ('pending' as const),
        current: d.id === deviceId,
        createdAt: seconds(d.created_at),
        lastSeenAt: d.last_seen_at === null ? null : seconds(d.last_seen_at),
        expiresAt: d.status === 'pending' && d.expires_at !== null ? seconds(d.expires_at) : null,
        boxPublicKey: d.x25519_pub,
        signPublicKey: d.ed25519_pub,
      })),
    });
  });

  // Polled by the waiting device itself, which has no session yet: it signs the time (decision 22).
  app.get('/v1/devices/:id/status', async (c) => {
    const id = deviceIdParam(c);
    const { t, sig } = readQuery(c, StatusQuery);
    const now = deps.now();
    if (Math.abs(t - seconds(now)) > STATUS_SKEW_SECONDS) throw fail(401, 'unauthorized');
    const d = await c.env.DB.prepare('select * from devices where id = ?').bind(id).first<DeviceRow>();
    if (!d || !(await checkStatusSignature(fromBase64Url(d.ed25519_pub), id, t, fromBase64Url(sig)))) throw fail(401, 'unauthorized');
    if (d.status === 'removed') throw fail(401, 'device_removed');
    if (d.status === 'active' && d.vk_seal !== null && d.vk_version !== null) {
      const account = await c.env.DB.prepare('select vk_version, rotation_proof from accounts where id = ?').bind(d.account_id).first<{ vk_version: number; rotation_proof: string | null }>();
      const proof = account?.vk_version === d.vk_version && account.rotation_proof ? { rotationProof: account.rotation_proof } : {};
      return send(c, StatusResponse, { status: 'approved', vkSeal: d.vk_seal, vkVersion: d.vk_version, ...proof });
    }
    if (d.status === 'denied') return send(c, StatusResponse, { status: 'denied' });
    return send(c, StatusResponse, { status: (d.expires_at ?? 0) > now ? 'pending' : 'expired' });
  });

  app.post('/v1/devices/:id/approve', session, async (c) => {
    const id = deviceIdParam(c);
    const { accountId, deviceId: approverId } = c.get('session');
    const body = await readJson(c, ApproveRequest);
    const now = deps.now();
    const [target, approver, account] = await Promise.all([
      ownDevice(c.env.DB, accountId, id),
      ownDevice(c.env.DB, accountId, approverId),
      c.env.DB.prepare('select vk_version, email_norm from accounts where id = ?').bind(accountId).first<{ vk_version: number; email_norm: string }>(),
    ]);
    if (!target || !approver || !account || target.status !== 'pending') throw fail(404, 'not_found');
    if ((target.expires_at ?? 0) <= now) throw fail(409, 'expired');
    if (body.vkVersion !== account.vk_version) throw fail(409, 'vault_rotated');
    const signed = await checkApprovalSignature(fromBase64Url(approver.ed25519_pub), id, body.vkVersion, fromBase64Url(body.vkSeal), fromBase64Url(body.signature));
    if (!signed) throw fail(400, 'bad_signature');
    // Decision 93: commits only while the account is still at the key version checked above, so a rotation that lands
    // in between can't leave this device active with a stale seal.
    if (body.roster && body.roster.vkVersion !== body.vkVersion) throw fail(400, 'bad_request');
    let update: D1Result | undefined;
    try {
      [update] = await c.env.DB.batch([
      c.env.DB.prepare(
        `update devices set status = 'active', vk_seal = ?, vk_version = ?, expires_at = null
         where id = ? and status = 'pending' and (select vk_version from accounts where id = ?) = ?`,
      ).bind(body.vkSeal, body.vkVersion, id, accountId, body.vkVersion),
      c.env.DB.prepare(`insert into security_events (id, account_id, type, device_id, created_at) select ?, ?, 'device_approved', ?, ? where changes() = 1`).bind(
        crypto.randomUUID(),
        accountId,
        id,
        now,
      ),
      // Decision 95: the approver's roster with this device, in the same batch.
      ...(body.roster ? [rosterUpdate(c.env.DB, accountId, body.roster)] : []),
    ]);
    } catch {
      throw fail(409, 'conflict');
    }
    if (update?.meta.changes !== 1) {
      const current = await c.env.DB.prepare('select vk_version from accounts where id = ?').bind(accountId).first<{ vk_version: number }>();
      throw fail(409, current?.vk_version !== body.vkVersion ? 'vault_rotated' : 'conflict');
    }
    await securityEmail(c, deps, account.email_norm, 'deviceApproved', target.label);
    return send(c, Ok, { ok: true });
  });

  app.post('/v1/devices/:id/deny', session, async (c) => {
    const id = deviceIdParam(c);
    const { accountId } = c.get('session');
    const target = await ownDevice(c.env.DB, accountId, id);
    if (!target || target.status !== 'pending') throw fail(404, 'not_found');
    await c.env.DB.prepare(`update devices set status = 'denied', expires_at = null where id = ?`).bind(id).run();
    return send(c, Ok, { ok: true });
  });

  // With ?rotate=true the client goes on to rotate the vault key (POST /vault/rotate).
  app.delete('/v1/devices/:id', session, async (c) => {
    const id = deviceIdParam(c);
    const { accountId } = c.get('session');
    const { rotate } = readQuery(c, RemoveDeviceQuery);
    const body = await readJson(c, RemoveDeviceRequest);
    const account = await c.env.DB.prepare('select auth_hash from accounts where id = ? and deleted_at is null').bind(accountId).first<{ auth_hash: string }>();
    if (!account) throw fail(401, 'device_removed');
    await checkLimited(c, deps, 'stepup', accountId, body.authKey, account.auth_hash);
    const target = await ownDevice(c.env.DB, accountId, id);
    if (!target) throw fail(404, 'not_found');
    if (body.roster && body.roster.devices.some((d) => d.id === id)) throw fail(400, 'bad_request');
    if (target.status !== 'removed') {
      const roster = body.roster ? [rosterUpdate(c.env.DB, accountId, body.roster)] : [];
      try {
        await c.env.DB.batch([
        ...roster,
        c.env.DB.prepare('delete from reminders where device_id = ?').bind(id),
        c.env.DB.prepare(
          `update devices set status = 'removed', vk_seal = null, challenge = null, challenge_expires_at = null, push_token = null, expires_at = null where id = ?`,
        ).bind(id),
        securityEvent(c.env.DB, accountId, rotate === 'true' ? 'device_removed_rotate' : 'device_removed', id, deps.now()),
      ]);
      } catch {
        throw fail(409, 'conflict');
      }
    }
    return send(c, Ok, { ok: true });
  });

  return app;
}
