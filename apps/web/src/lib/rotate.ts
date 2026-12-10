// Vault key rotation on the web (spec "Recovery, rotation and revocation"; decisions 61, 62, 67). Starting one:
// every live item re-encrypted under a new vault key, sealed to every active device, with a new recovery key, in one
// POST /vault/rotate. Following one: a browser that sees a newer key version fetches its own new seal.
import {
  DevicesResponse,
  RotateResponse,
  StatusResponse,
  authHash,
  base64UrlNoPad,
  decryptItem,
  deriveRecoveryKeys,
  encryptItem,
  formatRecoveryKey,
  fromBase64Url,
  generateRecoveryKey,
  generateVaultKey,
  openVaultKey,
  recoveryKeyText,
  sealVaultKey,
  signStatus,
  wrapRecovery,
  wrapRecoveryKeyLocal,
  type ItemKind,
} from '@tenggo/core';
import { request } from './api';
import { setDevice, setMeta, syncStore, type DeviceRecord, type TenggoDb } from './db';
import { accessToken, adoptVaultKey, currentSession, type Session } from './session';

/** Changes are still queued after a sync, so a rotation would race them (decision 61). */
export class OutboxNotEmpty extends Error {}

const reseal = (x: Session, key: Uint8Array, m: { id: string; kind: ItemKind; vkVersion: number }, nonce: string, ciphertext: string, vkVersion: number) => {
  const text = decryptItem(x.s, x.vaultKey, { ...m, schema: 1 }, fromBase64Url(nonce), fromBase64Url(ciphertext));
  const sealed = encryptItem(x.s, key, { id: m.id, kind: m.kind, vkVersion, schema: 1 }, text);
  return { nonce: base64UrlNoPad(sealed.nonce), ciphertext: base64UrlNoPad(sealed.ciphertext) };
};

/**
 * Runs a rotation from an empty outbox (the caller syncs first). Returns the new recovery key, formatted, to show once.
 * On a 409 nothing was committed and the old key stays.
 */
export async function rotateVault(db: TenggoDb, x: Session, authKey: Uint8Array): Promise<string> {
  if ((await db.outbox.count()) > 0) throw new OutboxNotEmpty();
  const { s } = x;
  const b64 = base64UrlNoPad;
  const token = await accessToken();
  const active = (await request(DevicesResponse, 'GET', '/v1/devices', { token })).devices.filter((d) => d.status === 'active');
  const vkVersion = x.vkVersion + 1;
  const vaultKey = generateVaultKey(s);
  const items = (await db.items.toArray())
    .filter((i) => !i.deleted && i.nonce && i.ciphertext)
    .map((i) => ({ id: i.id, baseVersion: i.version, ...reseal(x, vaultKey, i, i.nonce ?? '', i.ciphertext ?? '', vkVersion) }));
  const seals = active.map((d) => ({ deviceId: d.id, vkSeal: b64(sealVaultKey(s, vaultKey, fromBase64Url(d.boxPublicKey))) }));
  const recoveryKey = generateRecoveryKey(s);
  const recoverySalt = s.randombytes_buf(16);
  const recovery = deriveRecoveryKeys(s, recoveryKey, recoverySalt);
  try {
    await request(RotateResponse, 'POST', '/v1/vault/rotate', {
      token,
      body: {
        authKey: b64(authKey),
        vkVersion,
        items,
        seals,
        recoverySalt: b64(recoverySalt),
        recoveryAuthHash: b64(authHash(s, recovery.authKey)),
        recoveryWrap: b64(wrapRecovery(s, recovery.wrapKey, vaultKey, vkVersion)),
      },
    });
  } catch (err) {
    vaultKey.fill(0);
    recoveryKey.fill(0);
    throw err;
  } finally {
    for (const k of [recovery.master, recovery.wrapKey, recovery.authKey]) k.fill(0);
  }

  const own = seals.find((d) => d.deviceId === x.device.deviceId)?.vkSeal ?? b64(sealVaultKey(s, vaultKey, x.keys.box.publicKey));
  const record: DeviceRecord = { ...x.device, vkSeal: own, vkVersion, recoveryKeyWrap: b64(wrapRecoveryKeyLocal(s, x.seed, recoveryKey, x.device.deviceId)), recoveryKeySavedAt: Date.now() };
  await setDevice(db, record);
  adoptVaultKey(x, record, vaultKey);
  // The server renumbered every item: start the local copy over from the server's.
  await db.items.clear();
  await setMeta(db, 'cursor', 0);
  const shown = formatRecoveryKey(recoveryKeyText(recoveryKey));
  recoveryKey.fill(0);
  return shown;
}

/**
 * Decision 62: another device rotated. Fetch this device's new seal, move queued changes to the new key, drop the now
 * stale recovery key copy (decision 60). Returns false when there is nothing newer.
 */
export async function pickUpVaultKey(db: TenggoDb, x: Session): Promise<boolean> {
  const t = Math.floor(Date.now() / 1000);
  const sig = base64UrlNoPad(signStatus(x.s, x.keys.sign.privateKey, x.device.deviceId, t));
  const r = await request(StatusResponse, 'GET', `/v1/devices/${x.device.deviceId}/status?t=${t}&sig=${sig}`);
  // Locked or wiped while asking (decision 90): nothing is written for a session that is gone.
  if (currentSession() !== x) return false;
  if (r.status !== 'approved' || !r.vkSeal || !r.vkVersion || r.vkVersion <= x.vkVersion) return false;
  if (r.vkVersion !== x.vkVersion + 1) {
    // Decision 88: a rotation moves one version at a time; anything else is not adopted.
    console.warn('Ignored a vault key that skips a version');
    return false;
  }
  const vaultKey = openVaultKey(x.s, fromBase64Url(r.vkSeal), x.keys.box);
  const store = syncStore(db);
  for (const op of await store.outbox()) {
    if (op.vkVersion >= r.vkVersion) continue;
    const moved = op.op === 'put' && op.nonce && op.ciphertext ? reseal(x, vaultKey, op, op.nonce, op.ciphertext, r.vkVersion) : {};
    await store.saveOp({ ...op, ...moved, vkVersion: r.vkVersion });
  }
  const record: DeviceRecord = { ...x.device, vkSeal: r.vkSeal, vkVersion: r.vkVersion, recoveryKeyWrap: null, recoveryKeySavedAt: null };
  await setDevice(db, record);
  adoptVaultKey(x, record, vaultKey);
  return true;
}
