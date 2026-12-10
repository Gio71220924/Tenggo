// Vault rotation, passphrase change, recovery and account deletion (spec "Recovery, rotation and revocation").
import { Hono, type Context } from 'hono';
import {
  DeleteAccountRequest,
  Ok,
  PassphraseRequest,
  RecoveryCompleteRequest,
  RecoveryCompleteResponse,
  RecoveryStartRequest,
  RecoveryStartResponse,
  RotateRequest,
  RotateResponse,
  checkAuthKey,
  fromBase64Url,
  normalizeEmail,
} from '@tenggo/core/server';
import { securityEmail } from './alerts';
import { deviceLabel, securityEvent } from './auth';
import { fail, readJson, send, type AppEnv, type Deps } from './http';
import { limitedCheck } from './limits';
import { requireSession } from './session';

/** Compared against when there is no account, so both paths hash and compare. */
const NO_HASH = new Uint8Array(32);

/**
 * Checks a key against a stored hash under the failure limits for `purpose` and `subject`. Actions behind a session
 * (passphrase change, deletion, rotation, device removal) share one `stepup` count per account (decisions 91, 92), so a
 * stolen session can't lock the owner's login, and gets one guessing budget, not one per action.
 */
export async function checkLimited(c: Context<AppEnv>, deps: Deps, purpose: string, subject: string, key: string, storedHash: string | null) {
  const ok = await limitedCheck(c, deps.now(), purpose, subject, async () => (await checkAuthKey(fromBase64Url(key), storedHash ? fromBase64Url(storedHash) : NO_HASH)) && storedHash !== null);
  if (!ok) throw fail(401, 'unauthorized');
}

interface AccountRow {
  id: string;
  email_norm: string;
  auth_hash: string;
  recovery_auth_hash: string;
  recovery_wrap: string;
  vk_version: number;
  items_version: number;
}

const denyPending = (db: D1Database, accountId: string) =>
  db.prepare(`update devices set status = 'denied', expires_at = null where account_id = ? and status = 'pending'`).bind(accountId);

const accountById = (db: D1Database, id: string) => db.prepare('select * from accounts where id = ? and deleted_at is null').bind(id).first<AccountRow>();
const accountByEmail = (db: D1Database, email: string) =>
  db.prepare('select * from accounts where email_norm = ? and deleted_at is null').bind(email).first<AccountRow>();

export function accountRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  const session = requireSession(deps);

  // All or nothing (decision 31), with the new recovery key's salt, hash and wrap (decision 67). The last statement sets the new vault key version only if every live item
  // and every active device moved to it and nothing else wrote in between; otherwise it writes NULL into a
  // NOT NULL column, the batch fails, and D1 rolls every statement back.
  app.post('/v1/vault/rotate', session, async (c) => {
    const { accountId, deviceId } = c.get('session');
    const body = await readJson(c, RotateRequest);
    const account = await accountById(c.env.DB, accountId);
    if (!account) throw fail(401, 'device_removed');
    const oldVk = account.vk_version;
    const newVk = body.vkVersion;
    await checkLimited(c, deps, 'stepup', accountId, body.authKey, account.auth_hash);
    if (newVk !== oldVk + 1 || (body.roster && body.roster.vkVersion !== newVk)) throw fail(409, 'conflict');
    const base = account.items_version;
    const now = deps.now();
    const db = c.env.DB;
    const statements = [
      ...body.items.map((item, k) =>
        db
          .prepare(
            `update items set vk_version = ?, nonce = ?, ciphertext = ?, version = ?, updated_at = ?, updated_by = ?
             where account_id = ? and id = ? and version = ? and deleted = 0`,
          )
          .bind(newVk, item.nonce, item.ciphertext, base + k + 1, now, deviceId, accountId, item.id, item.baseVersion),
      ),
      ...body.seals.map((s) =>
        db.prepare(`update devices set vk_seal = ?, vk_version = ? where id = ? and account_id = ? and status = 'active'`).bind(s.vkSeal, newVk, s.deviceId, accountId),
      ),
      securityEvent(db, accountId, 'vault_rotated', deviceId, now),
      db
        .prepare(
          `update accounts set
             recovery_wrap = ?1,
             recovery_salt = ?7,
             recovery_auth_hash = ?8,
             items_version = ?2,
             roster = coalesce(?9, roster),
             roster_version = coalesce(?10, roster_version),
             rotation_proof = ?11,
             vk_version = case when
               items_version = ?3 and vk_version = ?4 and (?10 is null or roster_version = ?10 - 1)
               and (select count(*) from items where account_id = ?5 and deleted = 0 and vk_version != ?6) = 0
               and (select count(*) from devices where account_id = ?5 and status = 'active' and (vk_version is null or vk_version != ?6)) = 0
             then ?6 else null end
           where id = ?5`,
        )
        .bind(
          body.recoveryWrap,
          base + body.items.length,
          base,
          oldVk,
          accountId,
          newVk,
          body.recoverySalt,
          body.recoveryAuthHash,
          body.roster ? JSON.stringify(body.roster) : null,
          body.roster?.version ?? null,
          body.rotationProof ?? null,
        ),
    ];
    try {
      await db.batch(statements);
    } catch {
      throw fail(409, 'conflict');
    }
    return send(c, RotateResponse, { vkVersion: newVk, cursor: base + body.items.length });
  });

  // Session plus the current passphrase's authKey. The vault key stays. Other browsers re-approve once
  // (decision 36): their device secret was wrapped under the old passphrase, so their rows are removed and
  // they sign in again. iPhones keep working (Keychain). Waiting requests are denied.
  app.put('/v1/account/passphrase', session, async (c) => {
    const { accountId, deviceId } = c.get('session');
    const body = await readJson(c, PassphraseRequest);
    const account = await accountById(c.env.DB, accountId);
    if (!account) throw fail(401, 'device_removed');
    await checkLimited(c, deps, 'stepup', account.id, body.authKey, account.auth_hash);
    await c.env.DB.batch([
      // Decision 36 removes the other web devices below; their reminders go with them.
      c.env.DB.prepare(`delete from reminders where account_id = ? and device_id != ? and device_id in (select id from devices where platform = 'web')`).bind(
        accountId,
        deviceId,
      ),
      c.env.DB.prepare('update accounts set kdf_salt = ?, kdf_params = ?, auth_hash = ? where id = ?').bind(
        body.kdfSalt,
        JSON.stringify(body.kdfParams),
        body.authHash,
        accountId,
      ),
      c.env.DB.prepare(
        `update devices set status = 'removed', vk_seal = null, challenge = null, challenge_expires_at = null, push_token = null
         where account_id = ? and id != ? and status = 'active' and platform = 'web'`,
      ).bind(accountId, deviceId),
      denyPending(c.env.DB, accountId),
      securityEvent(c.env.DB, accountId, 'passphrase_changed', deviceId, deps.now()),
    ]);
    const changer = await c.env.DB.prepare('select label from devices where id = ?').bind(deviceId).first<{ label: string }>();
    await securityEmail(c, deps, account.email_norm, 'passphraseChanged', changer?.label ?? '');
    return send(c, Ok, { ok: true });
  });

  // The recovery auth key releases the recovery wrap. Unknown emails fail the same way as a wrong key.
  app.post('/v1/recovery/start', async (c) => {
    const body = await readJson(c, RecoveryStartRequest);
    const email = normalizeEmail(body.email);
    const account = await accountByEmail(c.env.DB, email);
    await checkLimited(c, deps, 'recovery', email, body.recoveryAuthKey, account?.recovery_auth_hash ?? null);
    if (!account) throw fail(401, 'unauthorized');
    return send(c, RecoveryStartResponse, { recoveryWrap: account.recovery_wrap, vkVersion: account.vk_version });
  });

  // New passphrase, new recovery key, and this device registered with the vault key it sealed to itself.
  // Tied to the old recovery hash, so the same recovery can only complete once; the device row is inserted
  // only if that update happened (the account then carries the new recovery hash).
  app.post('/v1/recovery/complete', async (c) => {
    const body = await readJson(c, RecoveryCompleteRequest);
    const email = normalizeEmail(body.email);
    const account = await accountByEmail(c.env.DB, email);
    await checkLimited(c, deps, 'recovery', email, body.recoveryAuthKey, account?.recovery_auth_hash ?? null);
    if (!account) throw fail(401, 'unauthorized');
    const now = deps.now();
    const deviceId = crypto.randomUUID();
    const d = body.device;
    // Active devices stay signed in (spec); waiting requests are denied (decision 37).
    const [updated] = await c.env.DB.batch([
      c.env.DB.prepare(
        `update accounts set kdf_salt = ?, kdf_params = ?, auth_hash = ?, recovery_salt = ?, recovery_auth_hash = ?, recovery_wrap = ?
         where id = ? and recovery_auth_hash = ?`,
      ).bind(body.kdfSalt, JSON.stringify(body.kdfParams), body.authHash, body.recoverySalt, body.recoveryAuthHash, body.recoveryWrap, account.id, account.recovery_auth_hash),
      // Decision 93: right after the update, and only if it changed the row: a lost race (even one that sent the same
      // new hash) adds no device.
      c.env.DB.prepare(
        `insert into devices (id, account_id, label, platform, x25519_pub, ed25519_pub, status, vk_seal, vk_version, push_token, created_at, last_seen_at)
         select ?, ?, ?, ?, ?, ?, 'active', ?, vk_version, ?, ?, ? from accounts where id = ? and recovery_auth_hash = ? and changes() = 1`,
      ).bind(
        deviceId,
        account.id,
        deviceLabel(c.req.header('user-agent'), d.platform),
        d.platform,
        d.boxPublicKey,
        d.signPublicKey,
        d.vkSeal,
        d.pushToken ?? null,
        now,
        now,
        account.id,
        body.recoveryAuthHash,
      ),
      denyPending(c.env.DB, account.id),
      securityEvent(c.env.DB, account.id, 'recovery_used', deviceId, now),
    ]);
    if (updated?.meta.changes !== 1) throw fail(409, 'conflict');
    await securityEmail(c, deps, email, 'recoveryUsed', deviceLabel(c.req.header('user-agent'), d.platform));
    return send(c, RecoveryCompleteResponse, { deviceId }, 201);
  });

  // Session plus a fresh authKey. Content goes; devices stay as removed rows and the account row stays as a
  // tombstone (no email, no keys), so every device learns to wipe on its next contact.
  app.delete('/v1/account', session, async (c) => {
    const { accountId } = c.get('session');
    const body = await readJson(c, DeleteAccountRequest);
    const account = await accountById(c.env.DB, accountId);
    if (!account) throw fail(401, 'device_removed');
    await checkLimited(c, deps, 'stepup', account.id, body.authKey, account.auth_hash);
    await c.env.DB.batch([
      c.env.DB.prepare('delete from items where account_id = ?').bind(accountId),
      c.env.DB.prepare('delete from reminders where account_id = ?').bind(accountId),
      c.env.DB.prepare('delete from security_events where account_id = ?').bind(accountId),
      c.env.DB.prepare(
        `update devices set status = 'removed', vk_seal = null, push_token = null, challenge = null, challenge_expires_at = null, expires_at = null
         where account_id = ?`,
      ).bind(accountId),
      c.env.DB.prepare(
        `update accounts set email_norm = null, kdf_salt = null, kdf_params = null, auth_hash = null, recovery_salt = null,
           recovery_auth_hash = null, recovery_wrap = null, deleted_at = ? where id = ?`,
      ).bind(deps.now(), accountId),
    ]);
    await securityEmail(c, deps, account.email_norm, 'accountDeleted');
    return send(c, Ok, { ok: true });
  });

  return app;
}
