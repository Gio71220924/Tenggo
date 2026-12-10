// Sign in on a new browser (docs/screens.md, Unlock new browser and WebApprove). The passphrase proves the account;
// the vault key comes only from another device's approval. Until then the keys stay in memory (decision 56).
import {
  LoginResponse,
  PreloginResponse,
  StatusResponse,
  approvalCode,
  base64UrlNoPad,
  deriveDeviceKeys,
  derivePassphraseKeys,
  formatApprovalCode,
  fromBase64Url,
  generateDeviceSeed,
  keyCheck,
  normalizeEmail,
  openVaultKey,
  signStatus,
  wrapDeviceSeed,
  type DeviceKeys,
  type Sodium,
} from '@tenggo/core';
import { request } from './api';
import { getDevice, setDevice, wipeLocal, type DeviceRecord, type TenggoDb } from './db';
import { dropPushSubscription } from './reminders';
import { openSession, sodium } from './session';
import { markRosterBorn } from './roster';

export interface Waiting {
  s: Sodium;
  email: string;
  kdfSalt: string;
  kdfParams: DeviceRecord['kdfParams'];
  kek: Uint8Array;
  seed: Uint8Array;
  keys: DeviceKeys;
  deviceId: string;
  /** Unix seconds. */
  expiresAt: number;
  /** "YJEQ-PDYW-DCW1", computed here from this browser's own keys (decision 86). */
  code: string;
  /** The approved seal, opened but not yet trusted: kept until the owner compares the key check (decision 87). */
  opened?: { vkSeal: string; vkVersion: number; vaultKey: Uint8Array };
}

let waiting: Waiting | null = null;
export const currentWaiting = () => waiting;

/** Prelogin, Argon2id, login. Throws ApiError 401 for a wrong email or passphrase. */
export async function signIn(email: string, passphrase: string): Promise<Waiting> {
  discardWaiting();
  const s = await sodium();
  const pre = await request(PreloginResponse, 'POST', '/v1/auth/prelogin', { body: { email } });
  const { kek, authKey } = derivePassphraseKeys(s, passphrase, fromBase64Url(pre.kdfSalt), pre.kdfParams);
  const seed = generateDeviceSeed(s);
  const keys = deriveDeviceKeys(s, seed);
  try {
    const login = await request(LoginResponse, 'POST', '/v1/auth/login', {
      body: { email, authKey: base64UrlNoPad(authKey), device: { platform: 'web', boxPublicKey: base64UrlNoPad(keys.box.publicKey), signPublicKey: base64UrlNoPad(keys.sign.publicKey) } },
    });
    const code = formatApprovalCode(approvalCode(s, keys.box.publicKey, keys.sign.publicKey, login.deviceId));
    waiting = { s, email, kdfSalt: pre.kdfSalt, kdfParams: pre.kdfParams, kek, seed, keys, deviceId: login.deviceId, expiresAt: login.expiresAt, code };
    return waiting;
  } catch (err) {
    for (const k of [kek, seed, keys.box.privateKey, keys.sign.privateKey]) k.fill(0);
    throw err;
  } finally {
    authKey.fill(0);
  }
}

/** One poll of GET /devices/:id/status, signed with this browser's key (decision 22). */
export function checkStatus(w: Waiting) {
  const t = Math.floor(Date.now() / 1000);
  const sig = base64UrlNoPad(signStatus(w.s, w.keys.sign.privateKey, w.deviceId, t));
  return request(StatusResponse, 'GET', `/v1/devices/${w.deviceId}/status?t=${t}&sig=${sig}`);
}

/**
 * Approved: opens the seal (a bad seal throws, nothing stored) and returns the key check to compare with the approving
 * browser (decision 87). Nothing is stored until `finishApproval`.
 */
export function openApproval(w: Waiting, vkSeal: string, vkVersion: number): string {
  const vaultKey = openVaultKey(w.s, fromBase64Url(vkSeal), w.keys.box);
  w.opened?.vaultKey.fill(0);
  w.opened = { vkSeal, vkVersion, vaultKey };
  return keyCheck(w.s, vaultKey, vkVersion, w.deviceId);
}

/** The owner saw matching key checks: wrap the seed under kek, store the device, open the session. */
export async function finishApproval(db: TenggoDb, w: Waiting) {
  if (!w.opened) throw new Error('Nothing approved yet');
  const { vkSeal, vkVersion, vaultKey } = w.opened;
  vaultKey.fill(0);
  const record: DeviceRecord = {
    accountId: null,
    deviceId: w.deviceId,
    email: w.email,
    kdfSalt: w.kdfSalt,
    kdfParams: w.kdfParams,
    seedWrap: base64UrlNoPad(wrapDeviceSeed(w.s, w.kek, w.seed, w.deviceId)),
    prfSeedWrap: null,
    credentialId: null,
    vkSeal,
    vkVersion,
    recoveryKeyWrap: null,
  };
  // The session now owns the seed and device keys; only kek is left to clear.
  openSession(w.s, record, w.seed);
  // Switch (decision 77): another account's device and data go before the new one is stored; the same account keeps
  // its items and unsynced changes (decision 90).
  const previous = await getDevice(db);
  if (previous && normalizeEmail(previous.email) !== normalizeEmail(w.email)) {
    await wipeLocal(db);
    void dropPushSubscription();
  }
  await setDevice(db, record);
  // Decision 96: a browser that joins now never takes the server's device list as its roster.
  await markRosterBorn(db);
  w.kek.fill(0);
  waiting = null;
}

/** Denied, expired, or left: overwrite the keys. Nothing was stored. */
export function discardWaiting() {
  if (!waiting) return;
  for (const k of [waiting.kek, waiting.seed, waiting.keys.box.privateKey, waiting.keys.sign.privateKey]) k.fill(0);
  waiting.opened?.vaultKey.fill(0);
  waiting = null;
}
