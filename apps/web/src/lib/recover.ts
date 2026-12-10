// Recovery with the recovery key (docs/screens.md, WebRecovery). The key is checked here: the server gets only the
// recovery auth key, returns the recovery wrap, and this browser registers itself with a new passphrase and a new
// recovery key (decision 59: a device this browser held before is removed; decision 60: it keeps the new key's copy).
import {
  DEFAULT_KDF_PARAMS,
  PreloginResponse,
  RecoveryCompleteResponse,
  RecoveryStartResponse,
  type Sodium,
  authHash,
  base64UrlNoPad,
  deriveDeviceKeys,
  derivePassphraseKeys,
  deriveRecoveryKeys,
  formatRecoveryKey,
  fromBase64Url,
  generateDeviceSeed,
  generateRecoveryKey,
  normalizeEmail,
  parseRecoveryKey,
  recoveryKeyText,
  sealVaultKey,
  unwrapRecovery,
  unwrapRecoveryKeyLocal,
  wrapDeviceSeed,
  wrapRecovery,
  wrapRecoveryKeyLocal,
} from '@tenggo/core';
import { ApiError, request } from './api';
import { setDevice, wipeLocal, type DeviceRecord, type TenggoDb } from './db';
import { markRosterBorn, removeDevice } from './roster';
import { checkPassphrase, lock, openSession, sodium, type Session } from './session';

/** Thrown when the text isn't a recovery key at all; the API answers 401 for a key that doesn't match. */
export class BadRecoveryKey extends Error {}

/** Returns the new recovery key, formatted, to show once. */
export async function recover(db: TenggoDb, email: string, keyText: string, passphrase: string, previous: DeviceRecord | null): Promise<string> {
  const s = await sodium();
  let oldKey: Uint8Array;
  try {
    oldKey = parseRecoveryKey(keyText);
  } catch {
    throw new BadRecoveryKey();
  }
  const secrets: Uint8Array[] = [oldKey];
  try {
    return await recoverWith(db, s, email, oldKey, passphrase, previous, secrets);
  } finally {
    for (const k of secrets) k.fill(0);
  }
}

async function recoverWith(db: TenggoDb, s: Sodium, email: string, oldKey: Uint8Array, passphrase: string, previous: DeviceRecord | null, secrets: Uint8Array[]) {
  const b64 = base64UrlNoPad;
  const pre = await request(PreloginResponse, 'POST', '/v1/auth/prelogin', { body: { email } });
  const old = deriveRecoveryKeys(s, oldKey, fromBase64Url(pre.recoverySalt));
  secrets.push(old.master, old.wrapKey, old.authKey);
  const recoveryAuthKey = b64(old.authKey);
  const start = await request(RecoveryStartResponse, 'POST', '/v1/recovery/start', { body: { email, recoveryAuthKey } });
  const vaultKey = unwrapRecovery(s, old.wrapKey, fromBase64Url(start.recoveryWrap), start.vkVersion);
  secrets.push(vaultKey);

  const kdfSalt = s.randombytes_buf(16);
  const { kek, authKey } = derivePassphraseKeys(s, passphrase, kdfSalt, DEFAULT_KDF_PARAMS);
  const newKey = generateRecoveryKey(s);
  const recoverySalt = s.randombytes_buf(16);
  const fresh = deriveRecoveryKeys(s, newKey, recoverySalt);
  secrets.push(kek, authKey, newKey, fresh.master, fresh.wrapKey, fresh.authKey);
  const seed = generateDeviceSeed(s);
  const keys = deriveDeviceKeys(s, seed);
  const vkSeal = b64(sealVaultKey(s, vaultKey, keys.box.publicKey));
  const { deviceId } = await request(RecoveryCompleteResponse, 'POST', '/v1/recovery/complete', {
    body: {
      email,
      recoveryAuthKey,
      kdfSalt: b64(kdfSalt),
      kdfParams: DEFAULT_KDF_PARAMS,
      authHash: b64(authHash(s, authKey)),
      recoverySalt: b64(recoverySalt),
      recoveryAuthHash: b64(authHash(s, fresh.authKey)),
      recoveryWrap: b64(wrapRecovery(s, fresh.wrapKey, vaultKey, start.vkVersion)),
      device: { platform: 'web', boxPublicKey: b64(keys.box.publicKey), signPublicKey: b64(keys.sign.publicKey), vkSeal },
    },
  });

  // Same account: the local ciphertext stays (same vault key). Another account's data never mixes in.
  const sameAccount = previous !== null && normalizeEmail(previous.email) === normalizeEmail(email);
  lock();
  if (previous && !sameAccount) await wipeLocal(db);
  const record: DeviceRecord = {
    accountId: sameAccount ? previous.accountId : null,
    deviceId,
    email,
    kdfSalt: b64(kdfSalt),
    kdfParams: DEFAULT_KDF_PARAMS,
    seedWrap: b64(wrapDeviceSeed(s, kek, seed, deviceId)),
    prfSeedWrap: null,
    credentialId: null,
    vkSeal,
    vkVersion: start.vkVersion,
    recoveryKeyWrap: b64(wrapRecoveryKeyLocal(s, seed, newKey, deviceId)),
    recoveryKeySavedAt: Date.now(),
  };
  await setDevice(db, record);
  // Decision 96: a browser that joins now never takes the server's device list as its roster.
  await markRosterBorn(db);
  const x = openSession(s, record, seed);
  if (sameAccount) {
    // Decision 59. Best effort: a failure leaves an unused row the owner can remove in Settings.
    await removeDevice(db, x, previous.deviceId, false, authKey).catch(() => undefined);
  }
  return formatRecoveryKey(recoveryKeyText(newKey));
}

/**
 * Decision 60: shows this browser's copy of the recovery key after the passphrase, once the server confirms it is
 * still the working key. A stale copy is dropped and null comes back, so only Create a New Key is offered.
 */
export async function revealRecoveryKey(db: TenggoDb, x: Session, passphrase: string): Promise<string | null> {
  checkPassphrase(x, passphrase);
  const { s, device } = x;
  if (!device.recoveryKeyWrap) return null;
  const key = unwrapRecoveryKeyLocal(s, x.seed, fromBase64Url(device.recoveryKeyWrap), device.deviceId);
  try {
    const pre = await request(PreloginResponse, 'POST', '/v1/auth/prelogin', { body: { email: device.email } });
    const r = deriveRecoveryKeys(s, key, fromBase64Url(pre.recoverySalt));
    try {
      await request(RecoveryStartResponse, 'POST', '/v1/recovery/start', { body: { email: device.email, recoveryAuthKey: base64UrlNoPad(r.authKey) } });
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) throw err;
      x.device = { ...device, recoveryKeyWrap: null, recoveryKeySavedAt: null };
      await setDevice(db, x.device);
      return null;
    } finally {
      for (const k of [r.master, r.wrapKey, r.authKey]) k.fill(0);
    }
    return formatRecoveryKey(recoveryKeyText(key));
  } finally {
    key.fill(0);
  }
}
