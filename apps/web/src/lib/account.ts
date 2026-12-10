// Account creation (docs/screens.md, Setup): every key is made in this browser; the server gets hashes, wraps and
// public keys only.
import {
  DEFAULT_KDF_PARAMS,
  authHash,
  base64UrlNoPad,
  deriveDeviceKeys,
  derivePassphraseKeys,
  deriveRecoveryKeys,
  formatRecoveryKey,
  generateDeviceSeed,
  generateRecoveryKey,
  generateVaultKey,
  recoveryKeyText,
  sealVaultKey,
  wrapDeviceSeed,
  wrapRecovery,
  wrapRecoveryKeyLocal,
  type Sodium,
} from '@tenggo/core';
import { setDevice, type DeviceRecord, type TenggoDb } from './db';
import { openSession, sodium } from './session';
import { markRosterBorn } from './roster';

/** Keys made in step 1, kept in memory until the account exists. */
export interface PendingAccount {
  s: Sodium;
  email: string;
  kek: Uint8Array;
  seed: Uint8Array;
  recoveryKey: Uint8Array;
  /** The POST /accounts body without the email code. */
  body: {
    email: string;
    kdfSalt: string;
    kdfParams: typeof DEFAULT_KDF_PARAMS;
    authHash: string;
    recoverySalt: string;
    recoveryAuthHash: string;
    recoveryWrap: string;
    device: { platform: 'web'; boxPublicKey: string; signPublicKey: string; vkSeal: string };
  };
}

export async function prepareAccount(email: string, passphrase: string): Promise<PendingAccount> {
  const s = await sodium();
  const b64 = base64UrlNoPad;
  const kdfSalt = s.randombytes_buf(16);
  const { kek, authKey } = derivePassphraseKeys(s, passphrase, kdfSalt, DEFAULT_KDF_PARAMS);
  const recoveryKey = generateRecoveryKey(s);
  const recoverySalt = s.randombytes_buf(16);
  const recovery = deriveRecoveryKeys(s, recoveryKey, recoverySalt);
  const vaultKey = generateVaultKey(s);
  const seed = generateDeviceSeed(s);
  const keys = deriveDeviceKeys(s, seed);
  const body: PendingAccount['body'] = {
    email,
    kdfSalt: b64(kdfSalt),
    kdfParams: DEFAULT_KDF_PARAMS,
    authHash: b64(authHash(s, authKey)),
    recoverySalt: b64(recoverySalt),
    recoveryAuthHash: b64(authHash(s, recovery.authKey)),
    recoveryWrap: b64(wrapRecovery(s, recovery.wrapKey, vaultKey, 1)),
    device: { platform: 'web', boxPublicKey: b64(keys.box.publicKey), signPublicKey: b64(keys.sign.publicKey), vkSeal: b64(sealVaultKey(s, vaultKey, keys.box.publicKey)) },
  };
  for (const secret of [authKey, vaultKey, recovery.master, recovery.wrapKey, recovery.authKey, keys.box.privateKey, keys.sign.privateKey]) secret.fill(0);
  return { s, email, kek, seed, recoveryKey, body };
}

/**
 * After POST /accounts: wraps the device seed under kek and keeps the recovery key copy for this browser
 * (decision 39), stores the device and opens the session. Returns the recovery key as shown to the owner.
 */
export async function finishAccount(db: TenggoDb, p: PendingAccount, accountId: string, deviceId: string): Promise<string> {
  const { s } = p;
  const record: DeviceRecord = {
    accountId,
    deviceId,
    email: p.email,
    kdfSalt: p.body.kdfSalt,
    kdfParams: p.body.kdfParams,
    seedWrap: base64UrlNoPad(wrapDeviceSeed(s, p.kek, p.seed, deviceId)),
    prfSeedWrap: null,
    credentialId: null,
    vkSeal: p.body.device.vkSeal,
    vkVersion: 1,
    recoveryKeyWrap: base64UrlNoPad(wrapRecoveryKeyLocal(s, p.seed, p.recoveryKey, deviceId)),
    recoveryKeySavedAt: Date.now(),
  };
  await setDevice(db, record);
  // Decision 96: a browser that joins now never takes the server's device list as its roster.
  await markRosterBorn(db);
  openSession(s, record, p.seed);
  const shown = formatRecoveryKey(recoveryKeyText(p.recoveryKey));
  p.kek.fill(0);
  p.recoveryKey.fill(0);
  return shown;
}
