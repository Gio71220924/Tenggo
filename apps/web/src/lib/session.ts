// The unlocked session: keys live only here, in memory, and lock() overwrites them (acceptance: locking clears the
// vault key and every decrypted value). All crypto goes through packages/core (hard rule 1).
import {
  ChallengeResponse,
  TokenResponse,
  base64UrlNoPad,
  deriveDeviceKeys,
  derivePassphraseKeys,
  fromBase64Url,
  loadSodium,
  openVaultKey,
  signLoginChallenge,
  unwrapDeviceSeed,
  type DeviceKeys,
  type Sodium,
} from '@tenggo/core';
import { request } from './api';
import type { DeviceRecord } from './db';

export interface Session {
  s: Sodium;
  device: DeviceRecord;
  seed: Uint8Array;
  keys: DeviceKeys;
  vaultKey: Uint8Array;
  vkVersion: number;
  token: { value: string; expiresAt: number } | null;
}

let session: Session | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

export const subscribeSession = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export const currentSession = () => session;

export const sodium = (() => {
  let loading: Promise<Sodium> | null = null;
  return () => (loading ??= loadSodium());
})();

/** Opens the session from the device seed: derives the device keys and opens the sealed vault key, all locally. */
export function openSession(s: Sodium, device: DeviceRecord, seed: Uint8Array): Session {
  const keys = deriveDeviceKeys(s, seed);
  const vaultKey = openVaultKey(s, fromBase64Url(device.vkSeal), keys.box);
  session = { s, device, seed, keys, vaultKey, vkVersion: device.vkVersion, token: null };
  emit();
  return session;
}

/** Argon2id → kek → device seed. Throws DecryptionError on a wrong passphrase; nothing is sent anywhere. */
export async function unlockWithPassphrase(device: DeviceRecord, passphrase: string): Promise<Session> {
  const s = await sodium();
  const { kek, authKey } = derivePassphraseKeys(s, passphrase, fromBase64Url(device.kdfSalt), device.kdfParams);
  authKey.fill(0);
  try {
    return openSession(s, device, unwrapDeviceSeed(s, kek, fromBase64Url(device.seedWrap), device.deviceId));
  } finally {
    kek.fill(0);
  }
}

/**
 * The passphrase's authKey once it unwraps this browser's own device seed; throws DecryptionError if not. For the
 * actions that need it besides a session (decision 92). The caller zeroes it.
 */
export function stepUpKey(x: Session, passphrase: string): Uint8Array {
  const { s, device } = x;
  const { kek, authKey } = derivePassphraseKeys(s, passphrase, fromBase64Url(device.kdfSalt), device.kdfParams);
  try {
    unwrapDeviceSeed(s, kek, fromBase64Url(device.seedWrap), device.deviceId).fill(0);
    return authKey;
  } catch (err) {
    authKey.fill(0);
    throw err;
  } finally {
    kek.fill(0);
  }
}

/** Presence check: the passphrase must unwrap this browser's own device seed. Throws DecryptionError if not. */
export const checkPassphrase = (x: Session, passphrase: string): void => void stepUpKey(x, passphrase).fill(0);

/** After a rotation: the session moves to the new vault key and device record; the old key is overwritten. */
export function adoptVaultKey(x: Session, device: DeviceRecord, vaultKey: Uint8Array): void {
  x.vaultKey.fill(0);
  x.vaultKey = vaultKey;
  x.vkVersion = device.vkVersion;
  x.device = device;
  emit();
}

/** Ends the session at once: nothing new can start with it. Its keys stay intact for work already running. */
export function detachSession(): Session | null {
  const x = session;
  session = null;
  emit();
  return x;
}

/** Overwrites a detached session's keys, once nothing that started with it is still running. */
export function zeroSession(x: Session): void {
  for (const secret of [x.vaultKey, x.seed, x.keys.box.privateKey, x.keys.sign.privateKey]) secret.fill(0);
  x.token = null;
}

export function lock(): void {
  const x = detachSession();
  if (x) zeroSession(x);
}

/** A 15-minute access token, renewed by signing a fresh challenge. */
export async function accessToken(): Promise<string> {
  const x = session;
  if (!x) throw new Error('Locked');
  if (x.token && x.token.expiresAt - 60 > Date.now() / 1000) return x.token.value;
  const deviceId = x.device.deviceId;
  const { challenge } = await request(ChallengeResponse, 'POST', '/v1/auth/token', { body: { deviceId } });
  const signature = base64UrlNoPad(signLoginChallenge(x.s, x.keys.sign.privateKey, deviceId, fromBase64Url(challenge)));
  const t = await request(TokenResponse, 'POST', '/v1/auth/token', { body: { deviceId, challenge, signature } });
  x.token = { value: t.accessToken, expiresAt: t.expiresAt };
  return t.accessToken;
}
